import {
  AccountValidationError,
  validateProfileChange,
  validateThemeChange,
} from "./contract.js";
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
  revokeSession,
} from "./repository.js";

export function registerAccountRoutes(
  app,
  pool,
  sameOrigin,
  profileForRequest,
  cookieSecure,
) {
  const failedLogins = new Map();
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
}

export function registerLogoutRoute(
  app,
  pool,
  sameOrigin,
  profileForRequest,
  cookieSecure,
) {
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
}
