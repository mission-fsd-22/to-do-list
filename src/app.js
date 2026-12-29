import express from "express";
import { fileURLToPath } from "node:url";
import { probeDb } from "./db.js";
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
  findCredentials,
  createSession,
  findSessionProfile,
  revokeSession,
} from "./account-repository.js";

export function createApp(pool, { cookieSecure = false } = {}) {
  const app = express();
  const failedLogins = new Map();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "16kb" }));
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
  app.use((_request, response) =>
    response.status(404).json({ error: "not_found" }),
  );
  app.use((_error, _request, response, _next) => {
    void _next;
    response.status(400).json({ error: "invalid_json" });
  });
  return app;
}
