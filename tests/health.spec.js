import { test, expect } from "@playwright/test";
import { spawn } from "node:child_process";

test("Chromium sees unavailable health when MySQL is unreachable", async ({
  page,
}) => {
  test.setTimeout(40000);
  const port = 32000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, ["src/server.js"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      DAILY_DB_NAME: "daily_test",
      DAILY_DB_USER: "test",
      DAILY_DB_PASSWORD: "test",
      DAILY_DB_PORT: "1",
      DAILY_PORT: String(port),
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let startupError = "";
  child.stderr.on("data", (chunk) => {
    startupError += chunk.toString();
  });
  try {
    try {
      await expect
        .poll(
          async () => {
            try {
              const response = await page.goto(
                `http://127.0.0.1:${port}/health`,
              );
              return response?.status();
            } catch {
              return null;
            }
          },
          { timeout: 20000 },
        )
        .toBe(503);
    } catch (error) {
      throw new Error(
        `Health server did not respond; exit=${child.exitCode}; ${startupError}; ${error.message}`,
      );
    }
    await expect(page.locator("body")).toContainText('"status":"unavailable"');
  } finally {
    child.kill();
  }
});
