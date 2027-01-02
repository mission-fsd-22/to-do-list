import { readSessionCookie, tokenHash } from "../account/auth.js";
import { findSessionProfile } from "../account/repository.js";

export function sameOrigin(request, response, next) {
  const origin = request.get("origin");
  if (!origin || origin !== `${request.protocol}://${request.get("host")}`) {
    return response.status(403).json({ error: "origin_forbidden" });
  }
  if (request.method !== "DELETE" && !request.is("application/json")) {
    return response.status(415).json({ error: "unsupported_media_type" });
  }
  next();
}

export function createProfileForRequest(pool) {
  return async function profileForRequest(request, response) {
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
  };
}
