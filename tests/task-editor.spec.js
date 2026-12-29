/* global window, document */
import { test, expect } from "@playwright/test";
import { createApp } from "../src/app.js";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";

let server;
let base;
const evidence = process.env.DAILY_UI_EVIDENCE_DIR;
const source = resolve("requirements/UI/daily-workspace-quill-v12.html");
const profile = { id: "1", name: "Aditya", jobTitle: "Personal workspace" };
const sampleTask = {
  id: "8",
  title: "Plan launch",
  priority: "HIGH",
  status: "TODO",
  startDate: "2026-12-29",
  dueDate: "2027-01-02",
  createdAt: "2026-12-29T08:00:00.000Z",
  updatedAt: "2026-12-29T09:00:00.000Z",
  modifiedBy: "Aditya",
  content: {
    format: "quill-delta",
    version: 1,
    data: { ops: [{ insert: "Review notes\n" }] },
  },
};

test.beforeAll(async () => {
  server = createApp({ query: async () => [[{ alive: 1 }]] }).listen(
    0,
    "127.0.0.1",
  );
  await new Promise((done) => server.once("listening", done));
  base = `http://127.0.0.1:${server.address().port}`;
  if (evidence) await mkdir(evidence, { recursive: true });
});
test.afterAll(async () => {
  await new Promise((done) => server.close(done));
});

async function fixture(page, options = {}) {
  await page.goto(base);
  await page.evaluate(
    async ({ profile, sampleTask, options }) => {
      const { createDailyUI } = await import("/daily.js");
      const { createTaskEditor } = await import("/task-editor.js");
      document.querySelector("#app").replaceChildren();
      const shell = createDailyUI(document.querySelector("#app"));
      shell.setState({ view: "workspace", profile });
      const button = document.createElement("button");
      button.id = "new";
      button.className = "primary";
      button.textContent = "＋ New task";
      document.querySelector("main header").append(button);
      window.editorEvents = { saved: [], cancelled: 0 };
      const editor = createTaskEditor(document.querySelector("#app"), {
        onSave: async (draft) => {
          window.editorEvents.saved.push(draft);
          if (options.failSave) return { error: "Service unavailable." };
        },
        onCancel: () => {
          window.editorEvents.cancelled++;
        },
      });
      button.onclick = () =>
        editor.open({ mode: "create", profile, trigger: button });
      window.openEditFixture = () =>
        editor.open({
          mode: "edit",
          task: sampleTask,
          profile,
          trigger: button,
        });
      window.openBadEditFixture = () =>
        editor.open({ mode: "edit", task: {}, profile, trigger: button });
    },
    { profile, sampleTask, options },
  );
}

async function capture(page, name) {
  if (evidence)
    await page.screenshot({
      path: resolve(evidence, `${name}.png`),
      fullPage: true,
    });
}

for (const viewport of [
  { name: "desktop", width: 1280, height: 900 },
  { name: "mobile", width: 390, height: 844 },
]) {
  test(`create and edit dialog ${viewport.name}`, async ({ page, browser }) => {
    await page.setViewportSize({
      width: viewport.width,
      height: viewport.height,
    });
    await fixture(page);
    const button = page.locator("#new");
    await button.click();
    const dialog = page.getByRole("dialog", {
      name: "WORKSPACE / TASK DETAILS",
    });
    await expect(dialog).toBeVisible();
    await expect(page.locator("#task-editor-title")).toBeFocused();
    await expect(page.locator("#task-editor-status")).toHaveValue("TODO");
    await expect(page.locator("#task-editor-start")).toHaveValue(
      await page.evaluate(() => {
        const date = new Date();
        return [
          date.getFullYear(),
          String(date.getMonth() + 1).padStart(2, "0"),
          String(date.getDate()).padStart(2, "0"),
        ].join("-");
      }),
    );
    await expect(page.getByRole("button", { name: "Save task" })).toBeEnabled();
    await capture(page, `current-${viewport.name}-editor-create`);
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(button).toBeFocused();
    await expect
      .poll(() => page.evaluate(() => window.editorEvents.cancelled))
      .toBe(1);
    await button.click();
    await page.locator("#task-editor-title").fill("  New task  ");
    await page.locator("#task-editor-priority").selectOption("MEDIUM");
    await page.locator("#task-editor-due").fill("2020-01-01");
    await page.getByRole("button", { name: "Save task" }).click();
    await expect(page.locator("#task-editor-error")).toContainText("Due date");
    await capture(page, `current-${viewport.name}-editor-validation`);
    await page.locator("#task-editor-due").fill("");
    await page.locator("#task-editor-title").press("Enter");
    await expect(dialog).toBeHidden();
    await expect
      .poll(() => page.evaluate(() => window.editorEvents.saved[0]?.title))
      .toBe("New task");
    await page.evaluate(() => window.openEditFixture());
    await expect(page.locator("#task-editor-title")).toHaveValue("Plan launch");
    await expect(page.locator("#task-editor-priority")).toHaveValue("HIGH");
    await expect(page.locator("#task-editor-author")).toHaveText("Aditya");
    await expect(page.locator("#task-editor-content .ql-editor")).toContainText(
      "Review notes",
    );
    await capture(page, `current-${viewport.name}-editor-edit`);
    await page.keyboard.press("Escape");
    await expect(button).toBeFocused();
    await expect(
      page.evaluate(() =>
        window.openBadEditFixture().then(
          () => "opened",
          () => "rejected",
        ),
      ),
    ).resolves.toBe("rejected");
    const sourcePage = await browser.newPage({
      viewport: { width: viewport.width, height: viewport.height },
    });
    try {
      await sourcePage.goto(`file:///${source.replaceAll("\\", "/")}`);
      await sourcePage.evaluate(() =>
        window.eval("enterAccount(db.users[0]);open()"),
      );
      await capture(sourcePage, `source-${viewport.name}-editor-create`);
      await sourcePage.evaluate((task) => {
        window.__sourceTask = {
          ...task,
          modifiedAt: task.updatedAt,
          modifiedBy: "demo",
        };
        window.eval("open(window.__sourceTask)");
      }, sampleTask);
      await capture(sourcePage, `source-${viewport.name}-editor-edit`);
    } finally {
      await sourcePage.close();
    }
  });
}

test("Delta formats and malicious content stay bounded", async ({ page }) => {
  await fixture(page);
  await page.locator("#new").click();
  await page.locator("#task-editor-title").fill("Format check");
  await page.locator("#task-editor-priority").selectOption("LOW");
  await page.locator("#task-editor-content .ql-editor").fill("Bold line");
  await page
    .locator("#task-editor-content .ql-editor")
    .press("ControlOrMeta+A");
  await page.getByRole("button", { name: "Bold", exact: true }).click();
  await page.getByRole("button", { name: "Save task" }).click();
  const draft = await page.evaluate(() => window.editorEvents.saved[0]);
  expect(
    draft.content.data.ops.some((op) => op.attributes?.bold === true),
  ).toBe(true);
  expect(Object.keys(draft).sort()).toEqual([
    "content",
    "dueDate",
    "priority",
    "startDate",
    "status",
    "title",
  ]);
  expect(
    await page.evaluate(async () => {
      const { validEditorContent } = await import("/task-editor.js");
      window.__injected = false;
      return validEditorContent({
        format: "quill-delta",
        version: 1,
        data: {
          ops: [{ insert: { image: "javascript:alert(1)" } }, { insert: "\n" }],
        },
      });
    }),
  ).toBe(false);
  expect(
    await page.evaluate(async () => {
      const { validEditorContent } = await import("/task-editor.js");
      return validEditorContent({
        format: "quill-delta",
        version: 1,
        data: { ops: [{ insert: "Text\n", attributes: null }] },
      });
    }),
  ).toBe(false);
  expect(await page.evaluate(() => window.__injected)).toBe(false);
});

test("checklist and divider produce accepted Delta", async ({ page }) => {
  await fixture(page);
  await page.locator("#new").click();
  await page.locator("#task-editor-title").fill("Checklist");
  await page.locator("#task-editor-priority").selectOption("MEDIUM");
  await page.locator("#task-editor-content .ql-editor").fill("First item");
  await page.getByRole("button", { name: "Checklist", exact: true }).click();
  await page.getByRole("button", { name: "Divider" }).click();
  await page.getByRole("button", { name: "Save task" }).click();
  await expect(page.locator("#task-editor-error")).toBeEmpty();
  const draft = await page.evaluate(() => window.editorEvents.saved[0]);
  expect(
    draft.content.data.ops.some((op) => op.attributes?.list === "unchecked"),
  ).toBe(true);
  expect(draft.content.data.ops.some((op) => op.insert?.divider === true)).toBe(
    true,
  );
});

test("save failure preserves draft and blocked asset disables save", async ({
  page,
}) => {
  await fixture(page, { failSave: true });
  await page.locator("#new").click();
  await page.locator("#task-editor-title").fill("Keep draft");
  await page.locator("#task-editor-priority").selectOption("HIGH");
  await page.getByRole("button", { name: "Save task" }).click();
  await expect(page.locator("#task-editor-error")).toHaveText(
    "Service unavailable.",
  );
  await expect(page.locator("#task-editor-title")).toHaveValue("Keep draft");
  await expect(page.locator(".task-editor-dialog")).toBeVisible();
  await page.reload();
  await page.route("**/vendor/quill/quill.js", (route) => route.abort());
  await fixture(page);
  await page.locator("#new").click();
  await expect(page.locator("#task-editor-error")).toContainText("unavailable");
  await expect(page.getByRole("button", { name: "Save task" })).toBeDisabled();
  await capture(page, "current-editor-asset-failure");
});
