import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import net from "node:net";
import mysql from "mysql2/promise";

const defaultMysqld =
  "C:\\Program Files\\MySQL\\MySQL Server 8.4\\bin\\mysqld.exe";

export async function freePort() {
  return new Promise((resolve, reject) => {
    const socket = net.createServer();
    socket.once("error", reject);
    socket.listen(0, "127.0.0.1", () => {
      const port = socket.address().port;
      socket.close(() => resolve(port));
    });
  });
}

export function runNode(file, env) {
  const result = spawnSync(process.execPath, [file], {
    cwd: process.cwd(),
    env: { ...process.env, ...env },
    encoding: "utf8",
  });
  if (result.status !== 0) throw new Error(`${file}: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

export async function stopChild(child) {
  if (!child) return;
  if (process.platform === "win32") {
    spawnSync("taskkill.exe", ["/PID", String(child.pid), "/F", "/T"], {
      stdio: "ignore",
    });
  } else {
    child.kill();
  }
  await new Promise((resolve) => setTimeout(resolve, 500));
}

export async function createDisposableFixture({
  prefix,
  mysqld = process.env.DAILY_MYSQLD_PATH || defaultMysqld,
}) {
  const dataDir = await mkdtemp(join(tmpdir(), prefix));
  let daemon;
  let root;
  let server;
  let port;
  let closed = false;
  const fixture = {
    get dataDir() {
      return dataDir;
    },
    get port() {
      return port;
    },
    get root() {
      return root;
    },
    get daemon() {
      return daemon;
    },
    get server() {
      return server;
    },
    env(database, user, password, extra = {}) {
      return {
        ...process.env,
        DAILY_DB_HOST: "127.0.0.1",
        DAILY_DB_PORT: String(port),
        DAILY_DB_NAME: database,
        DAILY_DB_USER: user,
        DAILY_DB_PASSWORD: password,
        DAILY_DB_SSL_CA_PATH: join(dataDir, "ca.pem"),
        ...extra,
      };
    },
    migrate(env) {
      return runNode("src/migrate.js", env);
    },
    async startServer(env, { file = "src/server.js", health = true } = {}) {
      await fixture.stopServer();
      server = spawn(process.execPath, [file], {
        cwd: process.cwd(),
        env: { ...process.env, ...env },
        stdio: "ignore",
      });
      if (health) {
        let ready = false;
        for (let attempt = 0; attempt < 100; attempt++) {
          if (server.exitCode !== null) break;
          try {
            const response = await fetch(
              `http://127.0.0.1:${env.DAILY_PORT}/health`,
            );
            if (response.ok) {
              ready = true;
              break;
            }
          } catch {
            /* Wait for startup. */
          }
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        if (!ready) throw new Error("Daily server did not start");
      }
      return server;
    },
    async listen(app, listenPort) {
      await fixture.stopServer();
      server = app.listen(listenPort, "127.0.0.1");
      return server;
    },
    async stopServer() {
      if (!server) return;
      const current = server;
      server = null;
      if (typeof current.kill === "function") await stopChild(current);
      else await new Promise((resolve) => current.close(resolve));
    },
    async stopDatabase() {
      if (root) {
        const current = root;
        root = null;
        await current.end();
      }
      if (daemon) {
        const current = daemon;
        daemon = null;
        await stopChild(current);
      }
    },
    async restartDatabase() {
      await fixture.stopDatabase();
      await openDatabase();
      return root;
    },
    async close() {
      if (closed) return;
      closed = true;
      try {
        await fixture.stopServer();
      } finally {
        try {
          await fixture.stopDatabase();
        } finally {
          await rm(dataDir, {
            recursive: true,
            force: true,
            maxRetries: 10,
            retryDelay: 300,
          });
        }
      }
    },
  };
  async function openDatabase() {
    daemon = spawn(
      mysqld,
      [
        "--no-defaults",
        `--datadir=${dataDir}`,
        "--bind-address=127.0.0.1",
        `--port=${port}`,
        "--console",
      ],
      { stdio: "ignore" },
    );
    let lastDbError;
    for (let attempt = 0; attempt < 150; attempt++) {
      try {
        root = await mysql.createConnection({
          host: "127.0.0.1",
          port,
          user: "root",
          connectTimeout: 1000,
        });
        break;
      } catch (error) {
        lastDbError = error.code;
        if (daemon.exitCode !== null) break;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
    if (!root)
      throw new Error(`Disposable MySQL did not start: ${lastDbError}`);
  }
  try {
    const initialized = spawnSync(
      mysqld,
      ["--no-defaults", "--initialize-insecure", `--datadir=${dataDir}`],
      { encoding: "utf8" },
    );
    if (initialized.status !== 0)
      throw new Error(
        `MySQL initialize: ${initialized.stderr || initialized.error}`,
      );
    port = await freePort();
    await openDatabase();
    return fixture;
  } catch (error) {
    await fixture.close();
    throw error;
  }
}
