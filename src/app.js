import express from "express";
import { fileURLToPath } from "node:url";
import { probeDb } from "./db.js";
import {
  AccountValidationError,
  validateProfileChange,
  validateThemeChange,
} from "./account-contract.js";
import { validateDiscoveryQuery } from "./task-discovery.js";
import {
  TaskValidationError,
  validateTaskDraft,
  validateTaskStatus,
} from "./task-contract.js";
import {
  createTask,
  deleteAllTasks,
  deleteSelectedTasks,
  deleteTask,
  getTask,
  listTasks,
  setTaskStatus,
  setSelectedTasksDone,
  updateTask,
} from "./task-repository.js";
import {
  validateRegistration,
  validateLogin,
  hashPassword,
  verifyPassword,
  newSession,
  tokenHash,
  readSessionCookie,
  setSessionCookie,
  clearSessionCookie,
} from "./auth.js";
import {
  createAccount,
  changeProfile,
  changeTheme,
  findCredentials,
  createSession,
  findSessionProfile,
  revokeSession,
} from "./account-repository.js";

const reportOnlyPolicy =
  "default-src 'none'; script-src 'self'; style-src-elem 'self'; style-src-attr 'none'; connect-src 'self'; img-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const documentRoute = /^\/[^/.]+(?:\/edit)?$/;

export function createApp(pool, { cookieSecure = false } = {}) {
  const app = express();
  const failedLogins = new Map();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "128kb" }));
  app.use((request, response, next) => {
    if (
      (request.method === "GET" || request.method === "HEAD") &&
      (request.path === "/" ||
        request.path === "/index.html" ||
        (documentRoute.test(request.path) &&
          !request.path.startsWith("/api/") &&
          request.path !== "/health"))
    ) {
      response.set("Content-Security-Policy-Report-Only", reportOnlyPolicy);
    }
    next();
  });
  app.use(
    "/vendor/quill",
    express.static(
      fileURLToPath(new URL("../node_modules/quill/dist/", import.meta.url)),
      { index: false },
    ),
  );
  app.use(express.static(fileURLToPath(new URL("./ui/", import.meta.url))));
  app.get("/health", async (_request, response) => {
    try {
      if (!(await probeDb(pool))) throw new Error("Database probe failed");
      response.status(200).json({ status: "ready" });
    } catch {
      response.status(503).json({ status: "unavailable" });
    }
  });
  function sameOrigin(request, response, next) {
    const origin = request.get("origin");
    if (!origin || origin !== `${request.protocol}://${request.get("host")}`) {
      return response.status(403).json({ error: "origin_forbidden" });
    }
    if (request.method !== "DELETE" && !request.is("application/json")) {
      return response.status(415).json({ error: "unsupported_media_type" });
    }
    next();
  }

  async function profileForRequest(request, response) {
    const token = readSessionCookie(request.get("cookie"));
    if (!token) {
      response.status(401).json({ error: "session_required" });
      return null;
    }
    try {
      const profile = await findSessionProfile(pool, tokenHash(token));
      if (!profile) response.status(401).json({ error: "session_required" });
      return profile;
    } catch {
      response.status(503).json({ error: "service_unavailable" });
      return null;
    }
  }

  app.post("/api/accounts", sameOrigin, async (request, response) => {
    const account = validateRegistration(request.body);
    if (!account)
      return response.status(400).json({ error: "validation_error" });
    try {
      const passwordHash = await hashPassword(account.password);
      const profile = await createAccount(pool, account, passwordHash);
      return response.status(201).json(profile);
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY")
        return response.status(409).json({ error: "email_taken" });
      return response.status(503).json({ error: "service_unavailable" });
    }
  });

  app.post("/api/sessions", sameOrigin, async (request, response) => {
    const input = validateLogin(request.body);
    if (!input) return response.status(400).json({ error: "validation_error" });
    const key = `${request.ip}:${input.email}`;
    const now = Date.now();
    for (const [entry, value] of failedLogins) {
      if (now - value.since >= 15 * 60 * 1000) failedLogins.delete(entry);
    }
    const attempts = failedLogins.get(key);
    if (attempts?.count >= 5)
      return response.status(429).json({ error: "too_many_attempts" });
    try {
      const credentials = await findCredentials(pool, input.email);
      if (
        !credentials ||
        !(await verifyPassword(input.password, credentials.password_hash))
      ) {
        const current = failedLogins.get(key);
        failedLogins.set(key, {
          count: (current?.count || 0) + 1,
          since: current?.since || now,
        });
        return response.status(401).json({ error: "invalid_credentials" });
      }
      const session = newSession();
      await createSession(pool, session.hash, credentials.id);
      failedLogins.delete(key);
      setSessionCookie(response, session.token, cookieSecure);
      return response.status(201).json({ status: "signed_in" });
    } catch {
      return response.status(503).json({ error: "service_unavailable" });
    }
  });

  app.get("/api/profile", async (request, response) => {
    const profile = await profileForRequest(request, response);
    if (profile) response.status(200).json(profile);
  });

  async function profileMutation(request, response, validate, write) {
    const profile = await profileForRequest(request, response);
    if (!profile) return;
    try {
      const value = validate(request.body);
      response.status(200).json(await write(profile.id, value));
    } catch (error) {
      if (error instanceof AccountValidationError) {
        response.status(400).json({
          error: "validation_error",
          field: error.field,
        });
      } else {
        response.status(503).json({ error: "service_unavailable" });
      }
    }
  }

  app.patch("/api/profile", sameOrigin, (request, response) =>
    profileMutation(request, response, validateProfileChange, (id, value) =>
      changeProfile(pool, id, value),
    ),
  );
  app.patch("/api/profile/theme", sameOrigin, (request, response) =>
    profileMutation(request, response, validateThemeChange, (id, value) =>
      changeTheme(pool, id, value),
    ),
  );

  function taskId(request, response) {
    const value = request.params.id;
    if (!/^[1-9]\d*$/.test(value) || BigInt(value) > 18446744073709551615n) {
      response.status(400).json({ error: "validation_error", field: "id" });
      return null;
    }
    return value;
  }

  function selectedTaskIds(body) {
    const values = body?.ids;
    if (!Array.isArray(values) || values.length < 1 || values.length > 50) {
      throw new TaskValidationError("ids");
    }
    const ids = values.map((value) => {
      const string =
        typeof value === "number" && Number.isSafeInteger(value)
          ? String(value)
          : value;
      if (
        typeof string !== "string" ||
        !/^[1-9]\d*$/.test(string) ||
        BigInt(string) > 18446744073709551615n
      ) {
        throw new TaskValidationError("ids");
      }
      return BigInt(string).toString();
    });
    if (new Set(ids).size !== ids.length) throw new TaskValidationError("ids");
    return ids;
  }

  async function taskRequest(request, response, action) {
    const profile = await profileForRequest(request, response);
    if (!profile) return;
    try {
      await action(profile.id);
    } catch (error) {
      if (error instanceof TaskValidationError) {
        response
          .status(400)
          .json({ error: "validation_error", field: error.field });
      } else {
        response.status(503).json({ error: "service_unavailable" });
      }
    }
  }

  app.post("/api/tasks", sameOrigin, (request, response) =>
    taskRequest(request, response, async (accountId) => {
      const draft = validateTaskDraft(request.body);
      response.status(201).json(await createTask(pool, accountId, draft));
    }),
  );
  app.get("/api/tasks", (request, response) =>
    taskRequest(request, response, async (accountId) => {
      const criteria = validateDiscoveryQuery(request.originalUrl);
      const result = await listTasks(pool, accountId, criteria);
      response.status(200).json(criteria ? result : { tasks: result });
    }),
  );
  app.delete("/api/tasks", sameOrigin, (request, response) =>
    taskRequest(request, response, async (accountId) => {
      await deleteAllTasks(pool, accountId);
      response.status(204).end();
    }),
  );
  app.post("/delete", sameOrigin, (request, response) =>
    taskRequest(request, response, async (accountId) => {
      const ids = selectedTaskIds(request.body);
      response
        .status(200)
        .json(await deleteSelectedTasks(pool, accountId, ids));
    }),
  );
  app.post("/api/tasks/selected/done", sameOrigin, (request, response) =>
    taskRequest(request, response, async (accountId) => {
      const ids = selectedTaskIds(request.body);
      response
        .status(200)
        .json(await setSelectedTasksDone(pool, accountId, ids));
    }),
  );
  app.get("/api/tasks/:id", (request, response) =>
    taskRequest(request, response, async (accountId) => {
      const id = taskId(request, response);
      if (!id) return;
      const task = await getTask(pool, id, accountId);
      response.status(task ? 200 : 404).json(task || { error: "not_found" });
    }),
  );
  app.put("/api/tasks/:id", sameOrigin, (request, response) =>
    taskRequest(request, response, async (accountId) => {
      const id = taskId(request, response);
      if (!id) return;
      const draft = validateTaskDraft(request.body);
      const task = await updateTask(pool, id, accountId, draft);
      response.status(task ? 200 : 404).json(task || { error: "not_found" });
    }),
  );
  app.patch("/api/tasks/:id/status", sameOrigin, (request, response) =>
    taskRequest(request, response, async (accountId) => {
      const id = taskId(request, response);
      if (!id) return;
      const status = validateTaskStatus(request.body);
      const task = await setTaskStatus(pool, id, accountId, status);
      response.status(task ? 200 : 404).json(task || { error: "not_found" });
    }),
  );
  app.delete("/api/tasks/:id", sameOrigin, (request, response) =>
    taskRequest(request, response, async (accountId) => {
      const id = taskId(request, response);
      if (!id) return;
      if (!(await deleteTask(pool, id, accountId))) {
        response.status(404).json({ error: "not_found" });
        return;
      }
      response.status(204).end();
    }),
  );

  app.delete("/api/sessions/current", sameOrigin, async (request, response) => {
    const profile = await profileForRequest(request, response);
    if (!profile) return;
    try {
      const token = readSessionCookie(request.get("cookie"));
      if (!(await revokeSession(pool, tokenHash(token)))) {
        return response.status(401).json({ error: "session_required" });
      }
      clearSessionCookie(response, cookieSecure);
      return response.status(204).end();
    } catch {
      return response.status(503).json({ error: "service_unavailable" });
    }
  });
  app.get(documentRoute, (request, response, next) => {
    if (request.path.startsWith("/api/") || request.path === "/health")
      return next();
    return response.sendFile(
      fileURLToPath(new URL("./ui/index.html", import.meta.url)),
    );
  });
  app.use((_request, response) =>
    response.status(404).json({ error: "not_found" }),
  );
  app.use((error, _request, response, _next) => {
    void _next;
    response.status(400).json({
      error:
        error.type === "entity.too.large" ? "validation_error" : "invalid_json",
    });
  });
  return app;
}
