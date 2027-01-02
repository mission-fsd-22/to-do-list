/* global window, document */
import { test, expect } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  base,
  root,
  evidence,
  capture,
  removeDiscoveryFixtures,
  register,
  login,
  installLiveHarness,
} from "./support/live-harness.js";

installLiveHarness(test);

test("M6-04 single browser entry, owned assets and retired URLs", async ({
  page,
  request,
}) => {
  const loaded = new Map();
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.origin === base) loaded.set(url.pathname, response.status());
  });
  await page.goto(base);
  await expect(page.locator("#welcome")).toBeVisible();
  await expect(page.locator("#app .auth-screen")).toHaveCount(1);
  expect(await page.locator('script[type="module"]').count()).toBe(1);
  expect(await page.locator('script[type="module"]').getAttribute("src")).toBe(
    "/main.js",
  );

  const active = [
    "/main.js",
    "/auth/client.js",
    "/auth/view.js",
    "/auth/styles.css",
    "/settings/client.js",
    "/settings/view.js",
    "/settings/result.js",
    "/settings/styles.css",
    "/shell/view.js",
    "/shell/styles.css",
    "/styles/tokens.css",
    "/shared/json-transport.js",
    "/tasks/workspace.js",
    "/tasks/routing.js",
    "/tasks/actions/client.js",
    "/tasks/actions/api.js",
    "/tasks/list/view.js",
    "/tasks/list/styles.css",
    "/tasks/discovery/view.js",
    "/tasks/discovery/styles.css",
    "/tasks/editor/view.js",
    "/tasks/editor/styles.css",
    "/tasks/confirmation/view.js",
    "/tasks/confirmation/styles.css",
    "/tasks/shared/local-calendar.js",
    "/tasks/shared/rich-content.js",
    "/vendor/quill/quill.js",
    "/vendor/quill/quill.snow.css",
  ];
  const retired = [
    "/account-client.js",
    "/daily.js",
    "/daily.css",
    "/task-client.js",
    "/task-list.js",
    "/task-list.css",
    "/task-discovery-ui.js",
    "/task-discovery-ui.css",
    "/task-editor.js",
    "/task-editor.css",
    "/task-confirmation.js",
    "/task-confirmation.css",
    "/local-calendar.js",
    "/task-rich-content.js",
    "/json-transport.js",
    "/settings-result.js",
  ];
  const table = [];
  const unknownId = randomUUID();
  for (const path of [
    "/",
    "/new",
    `/${unknownId}`,
    `/${unknownId}/edit`,
    ...active,
    ...retired,
  ]) {
    const response = await request.get(`${base}${path}`);
    const expected = retired.includes(path) ? 404 : 200;
    const status = response.status();
    table.push({ path, status, loaded: loaded.get(path) ?? null });
    expect(status, path).toBe(expected);
  }
  for (const path of active.filter((path) => !path.startsWith("/vendor/")))
    expect(loaded.get(path), `loaded ${path}`).toBe(200);
  if (evidence)
    await writeFile(
      resolve(evidence, "m6-04-url-status.json"),
      JSON.stringify(table, null, 2),
    );
});

test("M5-03C selected actions and detail deletion use one confirmed account-scoped request", async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  const otherContext = await browser.newContext();
  const otherPage = await otherContext.newPage();
  const email = `action-${randomBytes(5).toString("hex")}@example.test`;
  const otherEmail = `other-${randomBytes(5).toString("hex")}@example.test`;
  const content = JSON.stringify({
    format: "quill-delta",
    version: 1,
    data: { ops: [{ insert: "Action details\n" }] },
  });
  try {
    await register(page, "Action Owner", email, "Planner");
    await login(page, email);
    await register(otherPage, "Other Owner", otherEmail, "Planner");
    await login(otherPage, otherEmail);
    const [accounts] = await root.query(
      "SELECT id, email_normalized FROM daily_test.accounts WHERE email_normalized IN (?, ?)",
      [email, otherEmail],
    );
    const owner = accounts.find(
      (account) => account.email_normalized === email,
    ).id;
    const other = accounts.find(
      (account) => account.email_normalized === otherEmail,
    ).id;
    await root.query(
      "INSERT INTO daily_test.tasks (id, account_id, modified_by_account_id, title, priority, status, content) VALUES ?",
      [
        [
          [randomUUID(), owner, owner, "Action todo", "HIGH", "TODO", content],
          [randomUUID(), owner, owner, "Action done", "LOW", "DONE", content],
          [
            randomUUID(),
            owner,
            owner,
            "Action stale",
            "MEDIUM",
            "TODO",
            content,
          ],
        ],
      ],
    );
    await page.reload();
    await expect(page.locator(".task-card")).toHaveCount(3);
    await expect(page.locator("#selectedActions")).toBeHidden();
    await page.getByLabel("Select Action todo").check();
    await page.getByLabel("Select Action done").check();
    await expect(page.locator("#selectedCount")).toHaveText("2 selected");
    await expect(page.locator("#selectedDone")).toBeEnabled();
    await page.locator("#selectedDone").click();
    await expect(page.locator("#taskError")).toHaveText(
      "1 task marked Done. 1 skipped.",
    );
    await expect(page.locator("#selectedActions")).toBeHidden();
    const [statuses] = await root.query(
      "SELECT title, status FROM daily_test.tasks WHERE account_id = ? ORDER BY title",
      [owner],
    );
    expect(statuses.find((task) => task.title === "Action todo").status).toBe(
      "DONE",
    );
    await page.getByLabel("Select Action done").check();
    await expect(page.locator("#selectedDone")).toBeDisabled();
    await page.getByLabel("Select Action done").uncheck();
    await expect(page.locator("#selectedActions")).toBeHidden();
    await page.getByLabel("Select Action stale").check();
    let deleteRequests = 0;
    const payloads = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/delete")) {
        deleteRequests++;
        payloads.push(request.postDataJSON());
      }
    });
    await page.locator("#selectedDelete").click();
    const dialog = page.getByRole("dialog", { name: "Delete tasks" });
    await expect(dialog).toContainText("Yakin untuk menghapus 1 Tasks?");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page.locator("#selectedDelete")).toBeFocused();
    expect(deleteRequests).toBe(0);
    await page.locator("#selectedDelete").click();
    await page.mouse.click(2, 2);
    await expect(dialog).toBeHidden();
    expect(deleteRequests).toBe(0);
    const [staleRows] = await root.query(
      "SELECT id FROM daily_test.tasks WHERE account_id = ? AND title = 'Action stale'",
      [owner],
    );
    const staleId = String(staleRows[0].id);
    await root.query(
      "UPDATE daily_test.tasks SET account_id = ? WHERE id = ?",
      [other, staleId],
    );
    await page.locator("#selectedDelete").click();
    await dialog.getByRole("button", { name: "Delete" }).click();
    await expect(page.locator("#taskError")).toHaveText(
      "0 tasks deleted. 1 skipped.",
    );
    expect(deleteRequests).toBe(1);
    expect(payloads).toEqual([{ ids: [staleId] }]);
    const [foreignRows] = await root.query(
      "SELECT id FROM daily_test.tasks WHERE account_id = ? AND id = ?",
      [other, staleId],
    );
    expect(foreignRows).toHaveLength(1);
    await expect(page.locator(".task-card")).toHaveCount(2);
    const todoId = await page
      .locator(".task-card", { hasText: "Action todo" })
      .getAttribute("data-task-id");
    await page.goto(`${base}/${todoId}`);
    const detailDelete = page.locator("#task-editor-delete");
    await expect(detailDelete).toBeVisible();
    await detailDelete.click();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(detailDelete).toBeFocused();
    expect(deleteRequests).toBe(1);
    let releaseDelete;
    await page.route(
      "**/delete",
      async (route) => {
        await new Promise((resolve) => {
          releaseDelete = resolve;
        });
        await route.fulfill({ status: 503, json: { error: "unavailable" } });
      },
      { times: 1 },
    );
    await detailDelete.click();
    await dialog.getByRole("button", { name: "Delete" }).click();
    await expect.poll(() => Boolean(releaseDelete)).toBe(true);
    await expect(detailDelete).toBeDisabled();
    await expect(dialog).toBeHidden();
    expect(deleteRequests).toBe(2);
    releaseDelete();
    await expect(page.locator("#task-editor-error")).toContainText(
      "Layanan tugas",
    );
    await expect(page).toHaveURL(new RegExp(`/${todoId}$`));
    await detailDelete.click();
    await dialog.getByRole("button", { name: "Delete" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator("#taskError")).toContainText("1 task deleted.");
    expect(deleteRequests).toBe(3);
  } finally {
    await removeDiscoveryFixtures([email, otherEmail]);
    await context.close();
    await otherContext.close();
  }
});

test("M5-03C fifty visible IDs and session loss keep server authority", async ({
  page,
}) => {
  const email = `fifty-${randomBytes(5).toString("hex")}@example.test`;
  try {
    await register(page, "Fifty Owner", email, "Planner");
    await login(page, email);
    const [accounts] = await root.query(
      "SELECT id FROM daily_test.accounts WHERE email_normalized = ?",
      [email],
    );
    const owner = accounts[0].id;
    const content = JSON.stringify({
      format: "quill-delta",
      version: 1,
      data: { ops: [{ insert: "Fixture\n" }] },
    });
    const rows = Array.from({ length: 50 }, (_, index) => [
      randomUUID(),
      owner,
      owner,
      `Fifty ${String(index).padStart(2, "0")}`,
      "MEDIUM",
      index === 0 ? "DONE" : "TODO",
      content,
    ]);
    await root.query(
      "INSERT INTO daily_test.tasks (id, account_id, modified_by_account_id, title, priority, status, content) VALUES ?",
      [rows],
    );
    await page.reload();
    await page.getByLabel("Tasks per page").selectOption("50");
    await expect(page.locator(".task-card")).toHaveCount(50);
    await page.locator("#selectPage").click();
    await expect(page.locator("#selectedCount")).toHaveText("50 selected");
    const requests = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/api/tasks/selected/done"))
        requests.push(request.postDataJSON());
    });
    await page.locator("#selectedDone").click();
    await expect(page.locator("#taskError")).toHaveText(
      "49 tasks marked Done. 1 skipped.",
    );
    expect(requests).toHaveLength(1);
    expect(new Set(requests[0].ids).size).toBe(50);
    const [doneRows] = await root.query(
      "SELECT COUNT(*) AS count FROM daily_test.tasks WHERE account_id = ? AND status = 'DONE'",
      [owner],
    );
    expect(doneRows[0].count).toBe(50);
    await root.query(
      "UPDATE daily_test.tasks SET status = 'TODO' WHERE account_id = ? AND title = 'Fifty 00'",
      [owner],
    );
    await page.reload();
    await page.getByLabel("Select Fifty 00").check();
    await page.route("**/api/tasks/selected/done", (route) =>
      route.fulfill({ status: 401, json: { error: "Unauthorized" } }),
    );
    await page.locator("#selectedDone").click();
    await expect(page.locator("#welcome")).toBeVisible();
    await expect(page.locator(".task-select:checked")).toHaveCount(0);
    await expect(page.locator("#selectedActions")).toBeHidden();
  } finally {
    await removeDiscoveryFixtures([email]);
  }
});
test("M5-03B live routes create edit detail and dirty history", async ({
  page,
}) => {
  const email = `route-${randomBytes(5).toString("hex")}@example.test`;
  await register(page, "Route Owner", email, "Planner");
  await login(page, email);
  await expect(page.locator(".task-card")).toHaveCount(0);
  await page.locator("#new").click();
  await expect(page).toHaveURL(/\/new$/);
  await expect(page.locator("#task-editor-title")).toBeFocused();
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
  await page.locator("#task-editor-title").fill("Route task");
  await page.locator("#task-editor-priority").selectOption("HIGH");
  await page.locator("#task-editor-content .ql-editor").fill("Rich detail");
  await page.goBack();
  await expect(page.locator(".task-confirmation")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Tetap di sini" }),
  ).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(
    page.getByRole("button", { name: "Keluar tanpa menyimpan" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Tetap di sini" }),
  ).toBeFocused();
  await page.getByRole("button", { name: "Tetap di sini" }).click();
  await expect(page).toHaveURL(/\/new$/);
  await expect(page.locator("#task-editor-content .ql-editor")).toContainText(
    "Rich detail",
  );
  await page.goBack();
  await page.getByRole("button", { name: "Keluar tanpa menyimpan" }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/new$/);
  await page.locator("#task-editor-title").fill("Route task");
  await page.locator("#task-editor-priority").selectOption("HIGH");
  await page.locator("#task-editor-content .ql-editor").fill("Rich detail");
  await page.locator("#task-editor-save").click();
  await expect(page).toHaveURL(/\/[0-9a-f]{8}-[0-9a-f-]{27}$/);
  await expect(page.locator("#task-editor-detail-title")).toHaveText(
    "Route task",
  );
  await expect(page.locator(".task-detail .ql-editor")).toContainText(
    "Rich detail",
  );
  const id = page.url().split("/").at(-1);
  await page.reload();
  await expect(page.locator("#task-editor-detail-title")).toHaveText(
    "Route task",
  );
  await page.locator("#task-editor-status").click();
  await expect(page.locator("#task-editor-status")).toHaveText("Move to To Do");
  await page.locator("#task-editor-edit").click();
  await expect(page).toHaveURL(new RegExp(`/${id}/edit$`));
  await expect(page.locator("#task-editor-title")).toHaveValue("Route task");
  await page.reload();
  await expect(page.locator("#task-editor-title")).toHaveValue("Route task");
  await page.locator("#task-editor-title").fill("Edited route task");
  await page.locator("#task-editor-cancel").click();
  await expect(page.locator(".task-confirmation")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#task-editor-title")).toHaveValue(
    "Edited route task",
  );
  await page.goBack();
  await expect(page.locator(".task-confirmation")).toBeVisible();
  await page.getByRole("button", { name: "Tetap di sini" }).click();
  await expect(page).toHaveURL(new RegExp(`/${id}/edit$`));
  await expect(page.locator("#task-editor-title")).toHaveValue(
    "Edited route task",
  );
  await page.goBack();
  await page.getByRole("button", { name: "Keluar tanpa menyimpan" }).click();
  await expect(page).toHaveURL(new RegExp(`/${id}$`));
  await page.goForward();
  await expect(page.locator("#task-editor-title")).toHaveValue("Route task");
  await page.locator("#task-editor-title").fill("Edited route task");
  await page.locator("#task-editor-save").click();
  await expect(page).toHaveURL(new RegExp(`/${id}$`));
  await expect(page.locator("#task-editor-detail-title")).toHaveText(
    "Edited route task",
  );
  await page.locator("#task-editor-back").click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator(".task-card")).toHaveCount(1);
  await page.locator(".task-card").click();
  await expect(page).toHaveURL(new RegExp(`/${id}$`));
  const [stored] = await root.query(
    "SELECT title, priority, status, content FROM daily_test.tasks WHERE id = ?",
    [id],
  );
  expect(stored[0].title).toBe("Edited route task");
  expect(stored[0].priority).toBe("HIGH");
  expect(stored[0].status).toBe("DONE");
  expect(JSON.stringify(stored[0].content)).toContain("Rich detail");
  await page.goto(`${base}/${randomUUID()}`);
  await expect(page.locator(".task-unavailable")).toBeVisible();
  await removeDiscoveryFixtures([email]);
});

test("M5-03B live validation failure isolation and safe detail", async ({
  browser,
}) => {
  const owner = await browser.newPage();
  const outsider = await browser.newPage();
  const emailA = `route-a-${randomBytes(5).toString("hex")}@example.test`;
  const emailB = `route-b-${randomBytes(5).toString("hex")}@example.test`;
  try {
    await register(owner, "Owner", emailA, "Planner");
    await login(owner, emailA);
    await owner.locator("#new").click();
    await owner.locator("#task-editor-save").click();
    await expect(owner.locator("#task-editor-error")).toContainText("Title");
    await owner
      .locator("#task-editor-title")
      .fill("<img src=x onerror=alert(1)>");
    await owner.locator("#task-editor-save").click();
    await expect(owner.locator("#task-editor-error")).toContainText("priority");
    await owner.locator("#task-editor-priority").selectOption("LOW");
    await owner.locator("#task-editor-due").fill("2020-01-01");
    await owner.locator("#task-editor-save").click();
    await expect(owner.locator("#task-editor-error")).toContainText("Due date");
    await owner.locator("#task-editor-due").fill("");
    await owner
      .locator("#task-editor-content .ql-editor")
      .fill("D".repeat(30001));
    await owner.locator("#task-editor-save").click();
    await expect(owner.locator("#task-editor-error")).toContainText(
      "unsupported content",
    );
    await owner.locator("#task-editor-content .ql-editor").fill("Safe detail");
    await owner.route("**/api/tasks", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({ status: 503, json: { error: "service_unavailable" } })
        : route.continue(),
    );
    await owner.locator("#task-editor-save").click();
    await expect(owner.locator("#task-editor-error")).toContainText(
      "tidak tersedia",
    );
    await expect(owner.locator("#task-editor-title")).toHaveValue(
      "<img src=x onerror=alert(1)>",
    );
    await owner.unroute("**/api/tasks");
    let createCalls = 0;
    await owner.route("**/api/tasks", async (route) => {
      if (route.request().method() === "POST") {
        createCalls++;
        await new Promise((done) => setTimeout(done, 200));
      }
      await route.continue();
    });
    await owner.locator("#task-editor-form").evaluate((form) => {
      form.requestSubmit();
      form.requestSubmit();
    });
    await expect(owner).toHaveURL(/\/[0-9a-f]{8}-[0-9a-f-]{27}$/);
    expect(createCalls).toBe(1);
    await owner.unroute("**/api/tasks");
    const id = owner.url().split("/").at(-1);
    await expect(owner.locator("#task-editor-detail-title")).toHaveText(
      "<img src=x onerror=alert(1)>",
    );
    await expect(owner.locator(".task-detail img")).toHaveCount(0);
    await owner.locator("#task-editor-status").click();
    await expect(owner.locator("#task-editor-status")).toHaveText(
      "Move to To Do",
    );
    await owner.locator("#task-editor-status").click();
    await expect(owner.locator("#task-editor-status")).toHaveText("Done");
    await owner.locator("#task-editor-edit").click();
    await owner
      .locator("#task-editor-title")
      .fill("Edit failure retains value");
    await owner.route(`**/api/tasks/${id}`, (route) =>
      route.request().method() === "PUT"
        ? route.fulfill({ status: 503, json: { error: "service_unavailable" } })
        : route.continue(),
    );
    await owner.locator("#task-editor-save").click();
    await expect(owner.locator("#task-editor-error")).toContainText(
      "tidak tersedia",
    );
    await expect(owner.locator("#task-editor-title")).toHaveValue(
      "Edit failure retains value",
    );
    await owner.unroute(`**/api/tasks/${id}`);
    await owner.locator("#task-editor-cancel").click();
    await owner.getByRole("button", { name: "Keluar tanpa menyimpan" }).click();
    const richTask = await owner.evaluate(async () => {
      const response = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Checklist detail",
          priority: "MEDIUM",
          status: "TODO",
          startDate: null,
          dueDate: null,
          content: {
            format: "quill-delta",
            version: 1,
            data: {
              ops: [
                {
                  insert: "Safe <img src=x>\n",
                  attributes: { list: "unchecked" },
                },
              ],
            },
          },
        }),
      });
      if (!response.ok) throw new Error("rich fixture failed");
      return response.json();
    });
    await owner.goto(`${base}/${richTask.id}`);
    await expect(owner.locator(".task-detail .ql-editor")).toContainText(
      "Safe <img src=x>",
    );
    await expect(owner.locator(".task-detail img")).toHaveCount(0);
    await expect(owner.locator(".task-detail .ql-editor")).toHaveAttribute(
      "contenteditable",
      "false",
    );
    await expect(owner.locator(".task-detail .ql-ui")).toHaveCSS(
      "pointer-events",
      "none",
    );
    expect(
      await owner.evaluate(async (taskId) => {
        const response = await fetch(`/api/tasks/${taskId}`);
        return (await response.json()).content.data.ops;
      }, richTask.id),
    ).toEqual(richTask.content.data.ops);
    await register(outsider, "Other", emailB, "Planner");
    await login(outsider, emailB);
    await outsider.goto(`${base}/${id}`);
    await expect(outsider.locator(".task-unavailable")).toBeVisible();
    await outsider.goto(`${base}/${id}/edit`);
    await expect(outsider.locator(".task-unavailable")).toBeVisible();
    await expect(outsider.locator("#task-editor-title")).toHaveCount(0);
    const invalidDocument = await outsider.goto(`${base}/not-an-id`);
    expect(invalidDocument.status()).toBe(404);
    await expect(
      outsider.getByRole("heading", { name: "Halaman tidak ditemukan" }),
    ).toBeVisible();
  } finally {
    await owner.close();
    await outsider.close();
    await removeDiscoveryFixtures([emailA, emailB]);
  }
});

test("M5-03B live route visuals and modal at responsive widths", async ({
  page,
}) => {
  async function expectPinnedFooter(height) {
    const footer = await page.locator(".task-route-footer").boundingBox();
    expect(footer).not.toBeNull();
    expect(Math.abs(footer.y + footer.height - height)).toBeLessThanOrEqual(2);
  }
  const email = `route-visual-${randomBytes(5).toString("hex")}@example.test`;
  await register(page, "Aditya", email, "Personal workspace");
  await login(page, email);
  const sample = await page.evaluate(async () => {
    const response = await fetch("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Prepare presentation",
        priority: "MEDIUM",
        status: "TODO",
        startDate: "2026-12-28",
        dueDate: "2026-12-29",
        content: {
          format: "quill-delta",
          version: 1,
          data: {
            ops: [
              { insert: "Presentation plan" },
              { insert: "\n", attributes: { header: 2 } },
              {
                insert:
                  "Finish the opening slides, check the figures, and send the deck to the team for review.\n",
              },
              { insert: "Outline the story" },
              { insert: "\n", attributes: { list: "checked" } },
              { insert: "Review the figures" },
              { insert: "\n", attributes: { list: "unchecked" } },
              { insert: "Share the draft" },
              { insert: "\n", attributes: { list: "unchecked" } },
            ],
          },
        },
      }),
    });
    if (!response.ok) throw new Error("visual fixture failed");
    return response.json();
  });
  const id = String(sample.id);
  await page.reload();
  for (const width of [320, 390, 520, 902, 1280, 1920]) {
    const height = width === 520 || width === 902 ? 782 : 900;
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"]) {
      if (
        (await page.locator("body").getAttribute("class")).includes("dark") !==
        (theme === "dark")
      ) {
        if (width <= 700) await page.locator("#mobileMenu").click();
        await page.locator('#nav button[data-page="Settings"]').click();
        await page.locator("#theme").click();
        await expect(page.locator("body")).toHaveClass(
          theme === "dark" ? /dark/ : /^(?!.*dark)/,
        );
        if (width <= 700) await page.locator("#mobileMenu").click();
        await page.locator('#nav button[data-page="My Tasks"]').click();
      }
      await expect(page.locator("#new")).toBeVisible();
      await page.locator("#new").click();
      await expect(page.locator("#task-editor-save")).toBeEnabled();
      await expect(page.locator("#new")).toBeHidden();
      await expectPinnedFooter(height);
      if (width === 902) {
        const hint = await page
          .locator("#task-editor-content + small")
          .boundingBox();
        const footer = await page.locator(".task-route-footer").boundingBox();
        expect(hint.y + hint.height).toBeLessThanOrEqual(footer.y);
      }
      if (width >= 1280) {
        const workspace = await page.locator("#workspace").boundingBox();
        const route = await page.locator(".task-route").boundingBox();
        expect(Math.abs(route.width - workspace.width)).toBeLessThanOrEqual(2);
        expect(
          Math.abs(workspace.x + workspace.width - width * 0.95),
        ).toBeLessThanOrEqual(2);
      }
      if (width === 520)
        expect(
          await page.evaluate(() => document.documentElement.scrollHeight),
        ).toBeLessThanOrEqual(height + 2);
      await capture(page, `m5-03b-new-${width}-${theme}`);
      await page.locator("#task-editor-title").fill("Visual task");
      await page.locator("#task-editor-cancel").click();
      await expect(page.locator(".task-confirmation")).toBeVisible();
      await capture(page, `m5-03b-dirty-${width}-${theme}`);
      await page
        .getByRole("button", { name: "Keluar tanpa menyimpan" })
        .click();
      await page.goto(`${base}/${id}`);
      await expect(page.locator("#task-editor-detail-title")).toHaveText(
        "Prepare presentation",
      );
      await expect(page.locator("#new")).toBeHidden();
      await expectPinnedFooter(height);
      if (width <= 700) {
        const content = await page
          .locator("#task-editor-content")
          .boundingBox();
        const metadata = await page
          .locator(".task-detail .task-mobile-meta")
          .boundingBox();
        const created = await page
          .locator("#task-editor-mobile-created")
          .boundingBox();
        const modified = await page
          .locator("#task-editor-mobile-modified")
          .boundingBox();
        const author = await page
          .locator("#task-editor-mobile-author")
          .boundingBox();
        expect(metadata.y).toBeGreaterThanOrEqual(content.y + content.height);
        expect(Math.abs(created.y - modified.y)).toBeLessThanOrEqual(2);
        expect(author.y).toBeGreaterThan(created.y);
        if (width >= 390) {
          const footer = await page.locator(".task-route-footer").boundingBox();
          expect(author.y + author.height).toBeLessThanOrEqual(footer.y);
        }
      } else {
        await expect(
          page.locator(".task-detail .task-mobile-meta"),
        ).toBeHidden();
      }
      await capture(page, `m5-03b-view-${width}-${theme}`);
      await page.locator("#task-editor-delete").click();
      await expect(
        page.getByRole("dialog", { name: "Delete tasks" }),
      ).toContainText("Yakin untuk menghapus 1 Tasks?");
      await capture(page, `m5-03c-detail-delete-${width}-${theme}`);
      await page
        .getByRole("button", { name: "Cancel", exact: true })
        .last()
        .click();
      await expect(page.locator("#task-editor-delete")).toBeFocused();
      await page.locator("#task-editor-edit").click();
      await expect(page.locator("#task-editor-title")).toHaveValue(
        "Prepare presentation",
      );
      await expect(page.locator("#task-editor-save")).toBeEnabled();
      await expect(page.locator("#new")).toBeHidden();
      await expectPinnedFooter(height);
      if (width === 902) {
        const hint = await page
          .locator("#task-editor-content + small")
          .boundingBox();
        const footer = await page.locator(".task-route-footer").boundingBox();
        expect(hint.y + hint.height).toBeLessThanOrEqual(footer.y);
      }
      await capture(page, `m5-03b-edit-${width}-${theme}`);
      if (width === 520) {
        await page.evaluate(() =>
          window.scrollTo(0, document.documentElement.scrollHeight),
        );
        await expectPinnedFooter(height);
        const meta = await page.locator(".task-mobile-meta").boundingBox();
        const footer = await page.locator(".task-route-footer").boundingBox();
        expect(meta.y + meta.height).toBeLessThanOrEqual(footer.y + 2);
      }
      await page.locator("#task-editor-cancel").click();
      await page.locator("#task-editor-back").click();
      await page.locator(".task-select").first().check();
      await expect(page.locator("#selectedActions")).toBeVisible();
      await capture(page, `m5-03c-selected-${width}-${theme}`);
      await page.locator("#selectedDelete").click();
      await capture(page, `m5-03c-list-delete-${width}-${theme}`);
      await page.keyboard.press("Escape");
      await expect(page.locator("#selectedDelete")).toBeFocused();
      await page.locator(".task-select").first().uncheck();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
    }
  }
  await removeDiscoveryFixtures([email]);
});

test("M5-03B live Quill failure blocks route save and session expiry clears draft", async ({
  page,
}) => {
  const email = `route-assets-${randomBytes(5).toString("hex")}@example.test`;
  await register(page, "Asset Owner", email, "Planner");
  await login(page, email);
  await page.route("**/vendor/quill/quill.js", (route) => route.abort());
  await page.goto(`${base}/new`);
  await expect(page.locator("#task-editor-error")).toContainText("unavailable");
  await expect(page.locator("#task-editor-save")).toBeDisabled();
  await page.unroute("**/vendor/quill/quill.js");
  await page.reload();
  await expect(page.locator("#task-editor-save")).toBeEnabled();
  await page.locator("#task-editor-title").fill("Protected draft");
  await page.route("**/api/tasks?*", (route) =>
    route.fulfill({ status: 401, json: { error: "session_required" } }),
  );
  await page.locator("#task-editor-cancel").click();
  await expect(page.locator(".task-confirmation")).toBeVisible();
  await page.getByRole("button", { name: "Keluar tanpa menyimpan" }).click();
  await expect(page.locator("#welcome")).toBeVisible();
  await expect(page.locator("#task-editor-title")).toHaveCount(0);
  await removeDiscoveryFixtures([email]);
});

test("M5-03B live list context returns after detail", async ({ page }) => {
  const email = `route-list-${randomBytes(5).toString("hex")}@example.test`;
  await register(page, "List Owner", email, "Planner");
  await login(page, email);
  await page.evaluate(async () => {
    for (let index = 0; index < 12; index++) {
      const response = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: `Context ${index}`,
          priority: "LOW",
          status: "TODO",
          startDate: null,
          dueDate: null,
          content: {
            format: "quill-delta",
            version: 1,
            data: { ops: [{ insert: "Note\n" }] },
          },
        }),
      });
      if (!response.ok) throw new Error("fixture task failed");
    }
  });
  await page.reload();
  await page.locator("#sortToggle").click();
  await page.locator("#sort").selectOption("title");
  await page.locator("#sortOrder").selectOption("asc");
  await page.locator("#filterToggle").click();
  await page.locator("#priorityFilter").selectOption("LOW");
  await page.locator("#applyFilters").click();
  const searchResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname === "/api/tasks" &&
      url.searchParams.get("search") === "Context"
    );
  });
  await page.locator("#search").fill("Context");
  await searchResponse;
  await expect(page.locator(".task-card")).toHaveCount(10);
  await page.locator(".task-card").last().scrollIntoViewIfNeeded();
  const scrollBefore = await page.evaluate(() => window.scrollY);
  expect(scrollBefore).toBeGreaterThan(0);
  await page.locator(".task-card").last().click();
  await expect(page.locator("#task-editor-detail-title")).toContainText(
    "Context",
  );
  await page.locator("#task-editor-back").click();
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(0);
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.locator(".task-card")).toHaveCount(2);
  const before = await page
    .locator(".task-card")
    .first()
    .getAttribute("data-task-id");
  await page.locator(".task-card").first().click();
  await expect(page).toHaveURL(new RegExp(`/${before}$`));
  await page.locator("#task-editor-back").click();
  await expect(page.locator("#search")).toHaveValue("Context");
  await expect(page.locator("#priorityFilter")).toHaveValue("LOW");
  await expect(page.locator("#sort")).toHaveValue("title");
  await expect(page.locator("#sortOrder")).toHaveValue("asc");
  await expect(page.locator("#pager")).toContainText("11–12 of 12 tasks");
  await expect(page.locator(".task-card")).toHaveCount(2);
  await removeDiscoveryFixtures([email]);
});

test("M5-03B live long title and Delta fit detail and edit", async ({
  page,
}) => {
  const email = `route-long-${randomBytes(5).toString("hex")}@example.test`;
  await register(page, "Long Owner", email, "Planner");
  await login(page, email);
  const task = await page.evaluate(async () => {
    const response = await fetch("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "T".repeat(255),
        priority: "HIGH",
        status: "TODO",
        startDate: null,
        dueDate: null,
        content: {
          format: "quill-delta",
          version: 1,
          data: { ops: [{ insert: `${"W".repeat(29999)}\n` }] },
        },
      }),
    });
    if (!response.ok) throw new Error("long fixture failed");
    return response.json();
  });
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${base}/${task.id}`);
    await expect(page.locator("#task-editor-detail-title")).toHaveText(
      "T".repeat(255),
    );
    await expect(page.locator(".task-detail .ql-editor")).toContainText(
      "W".repeat(200),
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    if (evidence)
      await page.screenshot({
        path: resolve(evidence, `m5-03b-long-view-${width}.png`),
      });
    await page.locator("#task-editor-edit").click();
    await expect(page.locator("#task-editor-save")).toBeEnabled();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    if (evidence)
      await page.screenshot({
        path: resolve(evidence, `m5-03b-long-edit-${width}.png`),
      });
  }
  await removeDiscoveryFixtures([email]);
});

test("M5-03B live dirty Forward preserves and follows original destination", async ({
  page,
}) => {
  const email = `route-forward-${randomBytes(5).toString("hex")}@example.test`;
  await register(page, "Forward Owner", email, "Planner");
  await login(page, email);
  await page.locator("#new").click();
  await page.locator("#task-editor-title").fill("Forward task");
  await page.locator("#task-editor-priority").selectOption("LOW");
  await page.locator("#task-editor-save").click();
  await expect(page).toHaveURL(/\/[0-9a-f]{8}-[0-9a-f-]{27}$/);
  const id = page.url().split("/").at(-1);
  await page.locator("#task-editor-edit").click();
  await page.locator('#nav button[data-page="My Tasks"]').click();
  await expect(page).toHaveURL(/\/$/);
  await page.locator("#new").click();
  await expect(page).toHaveURL(/\/new$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/${id}/edit$`));
  await page.locator("#task-editor-title").fill("Dirty edit");
  await page.goForward();
  await expect(page.locator(".task-confirmation")).toBeVisible();
  await page.getByRole("button", { name: "Tetap di sini" }).click();
  await expect(page).toHaveURL(new RegExp(`/${id}/edit$`));
  await expect(page.locator("#task-editor-title")).toHaveValue("Dirty edit");
  await page.goForward();
  await page.getByRole("button", { name: "Keluar tanpa menyimpan" }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/new$/);
  await page.locator('#nav button[data-page="My Tasks"]').click();
  await page.goBack();
  await expect(page).toHaveURL(/\/new$/);
  await page.locator("#task-editor-title").fill("Dirty again");
  await page.goForward();
  await expect(page.locator(".task-confirmation")).toBeVisible();
  await page.getByRole("button", { name: "Tetap di sini" }).click();
  await expect(page.locator("#task-editor-title")).toHaveValue("Dirty again");
  await page.goForward();
  await page.getByRole("button", { name: "Keluar tanpa menyimpan" }).click();
  await expect(page).toHaveURL(/\/$/);
  await removeDiscoveryFixtures([email]);
});

test("M5-03B live dirty reload requests native warning", async ({ page }) => {
  const email = `route-reload-${randomBytes(5).toString("hex")}@example.test`;
  await register(page, "Reload Owner", email, "Planner");
  await login(page, email);
  await page.locator("#new").click();
  await page.locator("#task-editor-title").fill("Unsaved reload");
  let beforeUnloadSeen = false;
  page.on("dialog", async (dialog) => {
    if (dialog.type() === "beforeunload") {
      beforeUnloadSeen = true;
      await dialog.dismiss();
    }
  });
  await page.evaluate(() => window.location.reload());
  await expect.poll(() => beforeUnloadSeen).toBe(true);
  await expect(page.locator("#task-editor-title")).toHaveValue(
    "Unsaved reload",
  );
  await page.locator("#task-editor-cancel").click();
  await page.getByRole("button", { name: "Keluar tanpa menyimpan" }).click();
  await removeDiscoveryFixtures([email]);
});
test("task failures preserve draft and server-backed detail", async ({
  browser,
}) => {
  const page = await browser.newPage();
  try {
    await register(page, "Fault Owner", "fault-owner@example.test", "Designer");
    await login(page, "fault-owner@example.test");
    await page.locator("#new").click();
    await page.locator("#task-editor-title").fill("Keep draft");
    await page.locator("#task-editor-priority").selectOption("LOW");
    await root.query(
      "CREATE TRIGGER daily_test.fail_task_insert BEFORE INSERT ON daily_test.tasks FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'test failure'",
    );
    await page.locator("#task-editor-save").click();
    await expect(page.locator(".task-route")).toBeVisible();
    await expect(page.locator("#task-editor-title")).toHaveValue("Keep draft");
    await expect(page.locator("#task-editor-error")).toContainText(
      "Layanan tugas sedang tidak tersedia",
    );
    await expect(page.locator("#tasks")).toHaveText(
      "No tasks match the current filters.",
    );
    const [failed] = await root.query(
      "SELECT id FROM daily_test.tasks WHERE title = 'Keep draft'",
    );
    expect(failed).toHaveLength(0);
    await root.query("DROP TRIGGER daily_test.fail_task_insert");
    await page.locator("#task-editor-save").click();
    await expect(page.locator("#task-editor-detail-title")).toHaveText(
      "Keep draft",
    );
    await root.query(
      "CREATE TRIGGER daily_test.fail_task_update BEFORE UPDATE ON daily_test.tasks FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'test failure'",
    );
    await page.locator("#task-editor-status").click();
    await expect(page.locator("#task-editor-status")).toHaveText("Done");
    await expect(page.locator("#task-editor-error")).toContainText(
      "Layanan tugas sedang tidak tersedia",
    );
    await root.query("DROP TRIGGER daily_test.fail_task_update");
    const [unchanged] = await root.query(
      "SELECT status FROM daily_test.tasks WHERE title = 'Keep draft'",
    );
    expect(unchanged[0].status).toBe("TODO");
    await root.query("DELETE FROM daily_test.tasks WHERE title = 'Keep draft'");
    await page.locator("#task-editor-edit").click();
    await expect(page.locator(".task-unavailable")).toBeVisible();
  } finally {
    await page.close();
  }
});

test("hostile task text remains text and session expiry hides task data", async ({
  browser,
}) => {
  const page = await browser.newPage();
  const hostile = '<img src=x onerror="window.__injected=1">';
  try {
    await register(page, "Safe Owner", "safe-owner@example.test", "Designer");
    await login(page, "safe-owner@example.test");
    await page.evaluate(() => {
      window.__injected = 0;
    });
    await page.locator("#new").click();
    await page.locator("#task-editor-title").fill(hostile);
    await page.locator("#task-editor-priority").selectOption("MEDIUM");
    await page.locator("#task-editor-content .ql-editor").fill(hostile);
    await page.locator("#task-editor-save").click();
    await expect(page.locator("#task-editor-detail-title")).toHaveText(hostile);
    await expect(page.locator(".task-detail .ql-editor")).toContainText(
      hostile,
    );
    await expect(page.locator(".task-detail img")).toHaveCount(0);
    await page.locator("#task-editor-back").click();
    await expect(page.locator(".task-title")).toHaveText(hostile);
    await expect(page.locator(".task-excerpt")).toContainText(hostile);
    await expect(page.locator("#tasks img")).toHaveCount(0);
    expect(await page.evaluate(() => window.__injected)).toBe(0);
    const [stored] = await root.query(
      "SELECT content FROM daily_test.tasks WHERE title = ?",
      [hostile],
    );
    expect(stored).toHaveLength(1);
    expect(stored[0].content.data.ops[0].insert).toContain(hostile);
    await root.query(
      "UPDATE daily_test.sessions SET expires_at = DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 1 SECOND) WHERE account_id = (SELECT id FROM daily_test.accounts WHERE email_normalized = 'safe-owner@example.test')",
    );
    await page.locator(".task-card").click();
    await expect(page.locator("#welcome")).toBeVisible();
    await expect(page.locator("#workspace")).toBeHidden();
    const [after] = await root.query(
      "SELECT status FROM daily_test.tasks WHERE title = ?",
      [hostile],
    );
    expect(after[0].status).toBe("TODO");
  } finally {
    await page.close();
  }
});
