import express from "express";
import { fileURLToPath } from "node:url";
import { probeDb } from "./platform/db.js";
import { sameOrigin, createProfileForRequest } from "./http/request-guards.js";
import {
  isDocumentRequest,
  responseText,
  sendDocumentError,
} from "./http/document-view.js";
import {
  registerAccountRoutes,
  registerLogoutRoute,
} from "./account/routes.js";
import { registerTaskRoutes } from "./task/routes.js";

const contentSecurityPolicy =
  "default-src 'none'; script-src 'self'; style-src-elem 'self'; style-src-attr 'none'; connect-src 'self'; img-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const documentRoute =
  /^\/(?:login|register|new|[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}(?:\/edit)?)$/i;

export function createApp(pool, { cookieSecure = false, documentPath } = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "128kb" }));
  app.use((request, response, next) => {
    if (
      (request.method === "GET" || request.method === "HEAD") &&
      (isDocumentRequest(request) ||
        request.path === "/" ||
        request.path === "/index.html" ||
        (documentRoute.test(request.path) &&
          !request.path.startsWith("/api/") &&
          request.path !== "/health"))
    ) {
      response.set("Content-Security-Policy", contentSecurityPolicy);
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
  const profileForRequest = createProfileForRequest(pool);
  registerAccountRoutes(app, pool, sameOrigin, profileForRequest, cookieSecure);
  registerTaskRoutes(app, pool, sameOrigin, profileForRequest);
  registerLogoutRoute(app, pool, sameOrigin, profileForRequest, cookieSecure);
  app.get(documentRoute, (request, response, next) => {
    if (request.path.startsWith("/api/") || request.path === "/health")
      return next();
    response.locals.documentRequest = true;
    return response.sendFile(
      documentPath ||
        fileURLToPath(new URL("./ui/index.html", import.meta.url)),
      (error) => {
        if (error) {
          response.locals.documentFailure = true;
          next(error);
        }
      },
    );
  });
  app.use((request, response) => {
    if (isDocumentRequest(request)) {
      response.set("Content-Security-Policy", contentSecurityPolicy);
      return sendDocumentError(response, 404);
    }
    return response.status(404).json({ error: "not_found" });
  });
  app.use((error, request, response, next) => {
    if (response.headersSent) return next(error);
    if (response.locals.documentRequest || isDocumentRequest(request)) {
      response.set("Content-Security-Policy", contentSecurityPolicy);
      const status =
        !response.locals.documentFailure && responseText.has(error.status)
          ? error.status
          : 500;
      return sendDocumentError(response, status);
    }
    response.status(400).json({
      error:
        error.type === "entity.too.large" ? "validation_error" : "invalid_json",
    });
  });
  return app;
}
