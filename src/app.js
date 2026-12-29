import express from "express";
import { fileURLToPath } from "node:url";
import { probeDb } from "./db.js";

export function createApp(pool) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.static(fileURLToPath(new URL("./ui/", import.meta.url))));
  app.get("/health", async (_request, response) => {
    try {
      if (!(await probeDb(pool))) throw new Error("Database probe failed");
      response.status(200).json({ status: "ready" });
    } catch {
      response.status(503).json({ status: "unavailable" });
    }
  });
  app.use((_request, response) =>
    response.status(404).json({ error: "not_found" }),
  );
  app.use((_error, _request, response, _next) => {
    void _next;
    response.status(500).json({ error: "internal_error" });
  });
  return app;
}
