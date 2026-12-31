/* global window, document */
import { test, expect } from "@playwright/test";
import { createApp } from "../src/app.js";

let server;
let base;
test.beforeAll(async () => {
  server = createApp({ query: async () => [[{ alive: 1 }]] }).listen(
    0,
    "127.0.0.1",
  );
  await new Promise((done) => server.once("listening", done));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.afterAll(async () => {
  await new Promise((done) => server.close(done));
});

test("M5-03B shared delete modal keeps pending and failed intent inside dialog", async ({
  page,
}) => {
  await page.route("**/account-client.js", (route) => route.abort());
  await page.goto(base);
  await page.evaluate(async () => {
    const { createTaskConfirmation } = await import("/task-confirmation.js");
    const trigger = document.createElement("button");
    trigger.textContent = "Open confirmation";
    document.body.append(trigger);
    window.modal = createTaskConfirmation(document.body);
    window.calls = 0;
    window.outcome = null;
    trigger.focus();
    void window.modal
      .ask({
        kind: "delete",
        count: 2,
        trigger,
        intent: async () => {
          window.calls++;
          await new Promise((resolve) => {
            window.finishIntent = resolve;
          });
          return window.calls === 1
            ? { error: "Delete failed." }
            : { ok: true };
        },
      })
      .then((value) => {
        window.outcome = value;
      });
  });
  const dialog = page.getByRole("dialog", { name: "Delete tasks" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Yakin untuk menghapus 2 Tasks?");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await dialog.getByRole("button", { name: "Delete" }).click();
  await expect(dialog.getByRole("button", { name: "Delete" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await page.evaluate(() => window.finishIntent());
  await expect(dialog).toContainText("Delete failed.");
  await expect(dialog.getByRole("button", { name: "Delete" })).toBeEnabled();
  await dialog.getByRole("button", { name: "Delete" }).click();
  await page.evaluate(() => window.finishIntent());
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => window.calls)).toBe(2);
  expect(await page.evaluate(() => window.outcome)).toBe("confirmed");
  await expect(
    page.getByRole("button", { name: "Open confirmation" }),
  ).toBeFocused();
});
