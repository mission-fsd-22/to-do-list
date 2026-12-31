import { readConfig } from "./platform/config.js";
import { createDb } from "./platform/db.js";
import { createApp } from "./app.js";

try {
  const config = readConfig();
  const pool = createDb(config);
  let bindFailed = false;
  const server = createApp(pool, config).listen(config.port, config.bindHost);
  server.on("listening", () => {
    setTimeout(() => {
      if (bindFailed || !server.listening) return;
      console.log(`Daily listening on ${config.bindHost}:${config.port}`);
    }, 100);
  });
  server.on("error", (error) => {
    bindFailed = true;
    console.error(`Server failed: ${error.code || "unknown error"}`);
    process.exitCode = 1;
    void pool.end();
  });
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => server.close(() => pool.end()));
  }
} catch (error) {
  console.error(`Configuration failed: ${error.message}`);
  process.exitCode = 1;
}
