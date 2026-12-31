/* global window, document, getComputedStyle */
import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import {
  root,
  source,
  capture,
  removeDiscoveryFixtures,
  register,
  login,
  installLiveHarness,
} from "./support/live-harness.js";

installLiveHarness(test);

// Legacy row completion/delete controls activate in M5-03C; card selection and route context have current live coverage.
test.skip("discovery cards, criteria, paging and account reset use the live API", async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  const email = "discovery@example.test";
  try {
    await register(page, "Discovery Owner", email, "Designer");
    await login(page, email);
    await expect(page.locator("#stats .filter-card")).toHaveCount(5);
    await expect(page.locator("#stats .filter-card strong")).toHaveText([
      "0",
      "0",
      "0",
      "0",
      "0",
    ]);
    await expect(page.locator("#pager")).toContainText("0 tasks");
    await expect(page.locator("#pager")).toContainText("1 / 1");
    await expect(
      page.getByRole("button", { name: "Previous page" }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Next page" }),
    ).toBeDisabled();
    await capture(page, "discovery-desktop-empty");
    const desktopReference = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    });
    try {
      await desktopReference.goto(`file:///${source.replaceAll("\\", "/")}`, {
        waitUntil: "domcontentloaded",
      });
      await desktopReference.evaluate(() =>
        window.eval("enterAccount(db.users[0])"),
      );
      await capture(desktopReference, "discovery-source-desktop-empty");
      await desktopReference.evaluate(() =>
        window.eval(
          "db.tasks.push({id:'source-one',userId:db.users[0].id,title:'Plan first',priority:'HIGH',status:'TODO',startDate:today(),dueDate:null,createdAt:now(),modifiedAt:now(),modifiedBy:db.users[0].id,content:{format:'quill-delta',version:1,data:{ops:[{insert:'\\n'}]}}});render()",
        ),
      );
      await capture(desktopReference, "discovery-source-desktop-one");
    } finally {
      await desktopReference.close();
    }
    await page.locator("#new").click();
    await page.locator("#task-editor-title").fill("Plan first");
    await page.locator("#task-editor-priority").selectOption("HIGH");
    await page.locator(".task-editor-dialog button[type=submit]").click();
    await expect(page.locator(".tasktitle")).toHaveText("Plan first");
    await expect(
      page.locator("#stats .filter-card").nth(0).locator("strong"),
    ).toHaveText("1");
    await capture(page, "discovery-desktop-one");
    const [accounts] = await root.query(
      "SELECT id FROM daily_test.accounts WHERE email_normalized = ?",
      [email],
    );
    const accountId = accounts[0].id;
    const content = JSON.stringify({
      format: "quill-delta",
      version: 1,
      data: { ops: [{ insert: "Fixture detail\n" }] },
    });
    const rows = Array.from({ length: 53 }, (_, index) => [
      randomUUID(),
      accountId,
      accountId,
      `Bulk ${String(index + 1).padStart(2, "0")}`,
      index % 2 ? "LOW" : "HIGH",
      "TODO",
      content,
    ]);
    await root.query(
      "INSERT INTO daily_test.tasks (id, account_id, modified_by_account_id, title, priority, status, content) VALUES ?",
      [rows],
    );
    await page.reload();
    await expect(page.locator(".tasktitle")).toHaveCount(10);
    await expect(page.locator("#pager")).toContainText(
      "Showing 1–10 of 54 tasks",
    );
    await expect(
      page.getByRole("button", { name: "Previous page" }),
    ).toBeDisabled();
    await expect(
      page.locator("#stats .filter-card").nth(2).locator("strong"),
    ).toHaveText("54");
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(page.locator("#pager")).toContainText("2 / 6");
    await page.getByRole("button", { name: "Previous page" }).click();
    await expect(page.locator("#pager")).toContainText("1 / 6");
    await page.getByLabel("Tasks per page").selectOption("25");
    await expect(page.locator(".tasktitle")).toHaveCount(25);
    await page.getByLabel("Tasks per page").selectOption("50");
    await expect(page.locator(".tasktitle")).toHaveCount(50);
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(page.locator(".tasktitle")).toHaveCount(4);
    await expect(
      page.getByRole("button", { name: "Next page" }),
    ).toBeDisabled();
    await page.locator("#search").fill("Plan first");
    await expect(page.locator("#pager")).toContainText("1 / 1");
    await expect(page.locator(".tasktitle")).toHaveText("Plan first");
    await capture(page, "discovery-desktop-one-filtered");
    await page.locator("#search").fill("");
    await page.locator("#filterToggle").click();
    await expect(page.locator("#filterToggle")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await page.locator("#priorityFilter").selectOption("HIGH");
    await page.locator("#fromDate").fill("2026-12-30");
    await page.locator("#toDate").fill("2026-12-29");
    await page.locator("#applyFilters").click();
    await expect(page.locator("#rangeError")).toHaveText(
      "From date must not exceed To date.",
    );
    await expect(page.locator("#pager")).toContainText("54 tasks");
    await page.locator("#fromDate").fill("");
    await page.locator("#toDate").fill("");
    await page.locator("#applyFilters").click();
    await expect(page.locator("#activeFilters")).toContainText(
      "Priority: High",
    );
    await expect(page.locator("#pager")).toContainText("28 tasks");
    await page.locator("#filterToggle").click();
    await page.locator("#resetFilters").click();
    await expect(page.locator("#pager")).toContainText("54 tasks");
    const localDay = await page.evaluate(() => {
      const day = new Date();
      return [
        day.getFullYear(),
        String(day.getMonth() + 1).padStart(2, "0"),
        String(day.getDate()).padStart(2, "0"),
      ].join("-");
    });
    for (const [field, total] of [
      ["startDate", 1],
      ["dueDate", 0],
      ["createdAt", 54],
      ["modifiedAt", 54],
      ["completedAt", 0],
    ]) {
      await page.locator("#dateField").selectOption(field);
      await page.locator("#fromDate").fill(localDay);
      await page.locator("#toDate").fill(localDay);
      await page.locator("#applyFilters").click();
      await expect(page.locator("#pager")).toContainText(`${total} tasks`);
      await page.locator("#filterToggle").click();
      await page.locator("#resetFilters").click();
      await expect(page.locator("#pager")).toContainText("54 tasks");
    }
    await page.locator("#priorityFilter").selectOption("LOW");
    await page.locator("#heading").click();
    await expect(page.locator("#filterPopup")).toBeHidden();
    await page.locator("#filterToggle").click();
    await expect(page.locator("#priorityFilter")).toHaveValue("");
    await page.locator("#closeFilters").click();
    await expect(page.locator("#filterToggle")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator("#filterToggle")).toBeFocused();
    await page.locator("#sortToggle").click();
    for (const field of [
      "createdAt",
      "startDate",
      "dueDate",
      "completedAt",
      "title",
      "priority",
      "modifiedAt",
    ]) {
      await page.locator("#sort").selectOption(field);
      await expect(page.locator("#pager")).toContainText("54 tasks");
    }
    await page.locator("#sortOrder").selectOption("asc");
    await expect(page.locator("#pager")).toContainText("54 tasks");
    await page.keyboard.press("Escape");
    await page.locator("#stats .filter-card").nth(2).click();
    await expect(page.locator("#stats .filter-card").nth(2)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.locator("#stats .filter-card").nth(2).click();
    await expect(page.locator("#activeFilters")).toContainText("All tasks");
    await capture(page, "discovery-desktop-filled");
    await page.locator("#search").fill("Plan first");
    await page.locator("#stats .filter-card").nth(2).click();
    await expect(page.locator(".tasktitle")).toHaveText("Plan first");
    await page.getByRole("checkbox", { name: "Complete Plan first" }).click();
    await expect(page.locator(".tasktitle")).toHaveCount(0);
    await page.locator("#stats .filter-card").nth(3).click();
    await expect(page.locator(".tasktitle")).toHaveText("Plan first");
    await page.locator(".table-actions button", { hasText: "Edit" }).click();
    await expect(page.locator("#task-editor-title")).toHaveValue("Plan first");
    await page
      .locator("#task-editor-content .ql-editor")
      .fill("Filtered detail");
    await page.getByRole("button", { name: "Checklist", exact: true }).click();
    await page.locator(".task-editor-dialog button[type=submit]").click();
    await expect(page.locator(".preview-wrap .ql-editor")).toContainText(
      "Filtered detail",
    );
    await expect(page.locator(".detail small")).toContainText(
      "0/1 checklist items",
    );
    await page.locator(".preview-wrap .ql-ui").first().click();
    await expect(page.locator(".detail small")).toContainText(
      "1/1 checklist items",
    );
    await page.getByRole("button", { name: "Delete Plan first" }).click();
    await page.locator("#confirmDelete").click();
    await expect(page.locator(".tasktitle")).toHaveCount(0);
    await page.locator("#search").fill("");
    await page.locator("#stats .filter-card").nth(3).click();
    await expect(page.locator("#pager")).toContainText("53 tasks");
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(page.locator("#pager")).toContainText("2 / 2");
    for (const remaining of [2, 1, 50]) {
      await page
        .locator(".table-actions button[aria-label^='Delete']")
        .first()
        .click();
      await page.locator("#confirmDelete").click();
      await expect(page.locator(".tasktitle")).toHaveCount(remaining);
    }
    await expect(page.locator("#pager")).toContainText("1 / 1");
    await expect(page.locator("#pager")).toContainText("50 tasks");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator("#overviewToggle")).toBeVisible();
    await capture(page, "discovery-mobile-filled");
    await page.locator("#overviewToggle").click();
    await expect(page.locator("#stats")).toBeHidden();
    await page.locator("#overviewToggle").click();
    await expect(page.locator("#stats")).toBeVisible();
    await page.locator("#filterToggle").click();
    await capture(page, "discovery-mobile-popup");
    await page.keyboard.press("Escape");
    expect(
      await page
        .locator(".table-scroll")
        .evaluate((node) => node.scrollWidth > node.clientWidth),
    ).toBe(true);
    await page.locator("#mobileMenu").click();
    await page.locator("#logout").click();
    await page.locator("#goRegister").click();
    await register(
      page,
      "Second Discovery",
      "discovery-second@example.test",
      "Engineer",
    );
    await login(page, "discovery-second@example.test");
    await expect(page.locator("#pager")).toContainText("0 tasks");
    await expect(page.locator("#activeFilters")).toContainText("All tasks");
    await capture(page, "discovery-mobile-empty");
    await page.locator("#filterToggle").click();
    await capture(page, "discovery-mobile-empty-popup");
    await page.keyboard.press("Escape");
    const reference = await browser.newPage({
      viewport: { width: 390, height: 844 },
    });
    try {
      await reference.goto(`file:///${source.replaceAll("\\", "/")}`, {
        waitUntil: "domcontentloaded",
      });
      await reference.evaluate(() => window.eval("enterAccount(db.users[0])"));
      await capture(reference, "discovery-source-mobile-empty");
      await reference.locator("#filterToggle").click();
      await capture(reference, "discovery-source-mobile-empty-popup");
    } finally {
      await reference.close();
    }
  } finally {
    await context.close();
    await removeDiscoveryFixtures([email, "discovery-second@example.test"]);
  }
});

test("invalid date range keeps the current task results", async ({
  browser,
}) => {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  const email = "discovery-invalid-range@example.test";
  try {
    await register(page, "Range Owner", email, "Designer");
    await login(page, email);
    await page.locator("#new").click();
    await page.locator("#task-editor-title").fill("Retained task");
    await page.locator("#task-editor-priority").selectOption("LOW");
    await page.locator("#task-editor-save").click();
    await page.locator("#task-editor-back").click();
    await expect(page.locator(".task-title")).toHaveText("Retained task");
    await expect(page.locator("#pager")).toContainText("1 task");

    await page.locator("#filterToggle").click();
    await page.locator("#fromDate").fill("2026-12-30");
    await page.locator("#toDate").fill("2026-12-29");
    await page.locator("#applyFilters").click();

    await expect(page.locator("#rangeError")).toHaveText(
      "From date must not exceed To date.",
    );
    await expect(page.locator(".task-title")).toHaveText("Retained task");
    await expect(page.locator("#pager")).toContainText("1 task");
  } finally {
    await page.close();
  }
});

test("discovery rejects failed and stale responses without replacing current results", async ({
  browser,
}) => {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  const matcher = /\/api\/tasks\?/;
  try {
    await register(
      page,
      "Discovery Fault",
      "discovery-fault@example.test",
      "Designer",
    );
    await login(page, "discovery-fault@example.test");
    await page.locator("#new").click();
    await page.locator("#task-editor-title").fill("Stable task");
    await page.locator("#task-editor-priority").selectOption("LOW");
    await page.locator("#task-editor-save").click();
    await page.locator("#task-editor-back").click();
    await expect(page.locator(".task-title")).toHaveText("Stable task");
    await page.route(matcher, (route) =>
      route.fulfill({
        status: 400,
        json: { error: "validation_error", field: "search" },
      }),
    );
    await page.locator("#search").fill("bad");
    await expect(page.locator("#taskError")).toHaveText(
      "Periksa kembali data yang diisi.",
    );
    await expect(page.locator(".task-title")).toHaveText("Stable task");
    await capture(page, "discovery-400-preserved");
    await page.unroute(matcher);
    await page.route(matcher, (route) =>
      route.fulfill({ status: 503, json: { error: "service_unavailable" } }),
    );
    await page.locator("#search").fill("unavailable");
    await expect(page.locator("#taskError")).toHaveText(
      "Layanan tugas sedang tidak tersedia. Coba lagi nanti.",
    );
    await expect(page.locator(".task-title")).toHaveText("Stable task");
    await page.unroute(matcher);
    await page.route(matcher, async (route) => {
      if (new URL(route.request().url()).searchParams.get("search") === "slow")
        await new Promise((done) => setTimeout(done, 500));
      await route.continue();
    });
    await page.locator("#search").fill("slow");
    await page.locator("#search").fill("Stable");
    await expect(page.locator("#taskError")).toBeEmpty();
    await expect(page.locator(".task-title")).toHaveText("Stable task");
    await page.waitForTimeout(600);
    await expect(page.locator(".task-title")).toHaveText("Stable task");
    await page.unroute(matcher);
    await page.route(matcher, (route) =>
      route.fulfill({ status: 401, json: { error: "session_required" } }),
    );
    await page.locator("#search").fill("expire");
    await expect(page.locator("#welcome")).toBeVisible();
    await expect(page.locator("#activeFilters")).toContainText("All tasks");
    await expect(page.locator("#search")).toHaveValue("");
  } finally {
    await page.close();
    await removeDiscoveryFixtures(["discovery-fault@example.test"]);
  }
});
// Legacy dialog and row deletion path; M5-03B route tests replace its active form/detail assertions.
test.skip("task list, editor, persistence and account isolation in Chromium", async ({
  browser,
}) => {
  for (const viewport of [
    { name: "desktop", width: 1280, height: 900 },
    { name: "mobile", width: 390, height: 844 },
  ]) {
    const owner = await browser.newContext({ viewport });
    const other = await browser.newContext({ viewport });
    const page = await owner.newPage();
    const second = await other.newPage();
    const email = `task-${viewport.name}@example.test`;
    try {
      await register(page, "Task Owner", email, "Designer");
      await login(page, email);
      await expect(page.locator("#tasks")).toHaveText(
        "No tasks match the current filters.",
      );
      await capture(page, `task-${viewport.name}-empty`);
      await page.locator("#new").click();
      await expect(page.locator("#task-editor-dialog")).toHaveCount(0);
      await expect(page.locator(".task-editor-dialog")).toBeVisible();
      await page.locator("#task-editor-title").fill(`Plan ${viewport.name}`);
      await page.locator("#task-editor-priority").selectOption("HIGH");
      await page.locator("#task-editor-start").fill("2026-12-29");
      await page.locator("#task-editor-due").fill("2027-01-02");
      await page
        .locator("#task-editor-content .ql-editor")
        .fill("Review notes");
      await page
        .getByRole("button", { name: "Checklist", exact: true })
        .click();
      await page.getByRole("button", { name: "Divider" }).click();
      await page.locator(".task-editor-dialog button[type=submit]").click();
      await expect(page.locator(".task-editor-dialog")).toBeHidden();
      await expect(page.locator(".tasktitle")).toHaveText(
        `Plan ${viewport.name}`,
      );
      await expect(page.locator(".tag.HIGH")).toBeVisible();
      await expect(page.locator(".preview-wrap .ql-editor")).toContainText(
        "Review notes",
      );
      await expect(page.locator(".detail small")).toContainText(
        "0/2 checklist items",
      );
      await page.getByRole("button", { name: "Show full details" }).click();
      await expect(page.locator(".preview-wrap")).not.toHaveClass(/clipped/);
      await page.locator(".preview-wrap .ql-ui").first().click();
      await expect(page.locator(".detail small")).toContainText(
        "1/2 checklist items",
      );
      await page.getByRole("button", { name: "Show less" }).click();
      if (viewport.name === "mobile") {
        const scroll = page.locator(".table-scroll");
        expect(
          await scroll.evaluate(
            (element) => element.scrollWidth > element.clientWidth,
          ),
        ).toBe(true);
      }
      await capture(page, `task-${viewport.name}-filled`);
      const [rows] = await root.query(
        "SELECT t.id, t.status, t.content, a.email_normalized FROM daily_test.tasks t JOIN daily_test.accounts a ON a.id = t.account_id WHERE a.email_normalized = ?",
        [email],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe("TODO");
      expect(
        rows[0].content.data.ops.map((op) => op.insert).join(""),
      ).toContain("Review notes");
      expect(
        rows[0].content.data.ops.some(
          (op) => op.attributes?.list === "checked",
        ),
      ).toBe(true);
      await page.reload();
      await expect(page.locator(".tasktitle")).toHaveText(
        `Plan ${viewport.name}`,
      );
      if (viewport.name === "mobile") await page.locator("#mobileMenu").click();
      await page.locator("#logout").click();
      await expect(page.locator("#welcome")).toBeVisible();
      await page.locator("#goLogin").click();
      await login(page, email);
      await expect(page.locator(".tasktitle")).toHaveText(
        `Plan ${viewport.name}`,
      );
      await page.locator(".table-actions button", { hasText: "Edit" }).click();
      await expect(page.locator("#task-editor-title")).toHaveValue(
        `Plan ${viewport.name}`,
      );
      await page.locator("#task-editor-title").fill(`Revised ${viewport.name}`);
      await page.locator(".task-editor-dialog button[type=submit]").click();
      await expect(page.locator(".tasktitle")).toHaveText(
        `Revised ${viewport.name}`,
      );
      await page.locator(".task-row-name input[type=checkbox]").click();
      await expect(page.locator(".done-title")).toBeVisible();
      await capture(page, `task-${viewport.name}-done`);
      await page.reload();
      await expect(
        page.locator(".task-row-name input[type=checkbox]"),
      ).toBeChecked();
      await page.locator(".task-row-name input[type=checkbox]").click();
      await expect(page.locator(".done-title")).toHaveCount(0);
      await capture(page, `task-${viewport.name}-reopened`);
      const [reopenedRows] = await root.query(
        "SELECT status, completed_at FROM daily_test.tasks WHERE id = ?",
        [rows[0].id],
      );
      expect(reopenedRows[0].status).toBe("TODO");
      expect(reopenedRows[0].completed_at).toBeNull();
      await register(
        second,
        "Other Owner",
        `other-${viewport.name}@example.test`,
        "Engineer",
      );
      await login(second, `other-${viewport.name}@example.test`);
      await expect(second.locator("#tasks")).toHaveText(
        "No tasks match the current filters.",
      );
      await page
        .getByRole("button", { name: `Delete Revised ${viewport.name}` })
        .click();
      await expect(page.locator(".task-delete-dialog")).toBeVisible();
      await page.locator(".task-delete-dialog button[value=cancel]").click();
      await expect(page.locator(".tasktitle")).toBeVisible();
      await expect(
        page.getByRole("button", { name: `Delete Revised ${viewport.name}` }),
      ).toBeFocused();
      await page
        .getByRole("button", { name: `Delete Revised ${viewport.name}` })
        .click();
      await page.locator("#confirmDelete").click();
      await expect(page.locator("#tasks")).toHaveText(
        "No tasks match the current filters.",
      );
      await expect(page.locator("#new")).toBeFocused();
      const [after] = await root.query(
        "SELECT id FROM daily_test.tasks WHERE id = ?",
        [rows[0].id],
      );
      expect(after).toHaveLength(0);
      if (viewport.name === "mobile") {
        await page.locator("#mobileMenu").click();
        await expect(page.locator("#sidebar")).toHaveCSS("transform", "none");
        await capture(page, "task-mobile-drawer");
      }
    } finally {
      await owner.close();
      await other.close();
    }
  }
});
test("M5-02 live cards, visible selection and responsive source regions", async ({
  browser,
}) => {
  async function expectSelection(page) {
    const cards = await page.locator(".task-card").evaluateAll((elements) =>
      elements.map((card) => ({
        id: card.dataset.taskId,
        checked: card.querySelector(".task-select").checked,
      })),
    );
    const selection = await page.evaluate(() => ({
      visibleTaskIds: [...document.querySelectorAll(".task-card")].map(
        (card) => card.dataset.taskId,
      ),
      selectedTaskIds: [...document.querySelectorAll(".task-card")]
        .filter((card) => card.querySelector(".task-select").checked)
        .map((card) => card.dataset.taskId),
      page: Number(
        document
          .querySelector("#pager .pager-controls span")
          .textContent.split(" / ")[0],
      ),
      queryIdentity: `${document.querySelector("#search").value}|${document.querySelector("#activeFilters").textContent}`,
    }));
    expect(selection.visibleTaskIds).toEqual(cards.map((card) => card.id));
    expect(selection.selectedTaskIds).toEqual(
      cards.filter((card) => card.checked).map((card) => card.id),
    );
    if (selection.selectedTaskIds.length)
      await expect(page.locator("#selectedCount")).toHaveText(
        `${selection.selectedTaskIds.length} selected`,
      );
    return selection;
  }
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  const email = "m5-cards@example.test";
  try {
    await register(page, "Card Owner", email, "Designer");
    await login(page, email);
    await expect(page.locator("#tasks")).toHaveText(
      "No tasks match the current filters.",
    );
    await expect(page.locator("#selectPage")).toBeDisabled();
    await expect(page.locator("#pager")).toContainText("0 tasks");
    expect(await expectSelection(page)).toMatchObject({
      visibleTaskIds: [],
      selectedTaskIds: [],
      page: 1,
    });
    await capture(page, "m5-02-empty-390-light");
    const [accounts] = await root.query(
      "SELECT id FROM daily_test.accounts WHERE email_normalized = ?",
      [email],
    );
    const owner = accounts[0].id;
    const today = new Date();
    const local = [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, "0"),
      String(today.getDate()).padStart(2, "0"),
    ].join("-");
    const yesterday = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() - 1,
    );
    const past = [
      yesterday.getFullYear(),
      String(yesterday.getMonth() + 1).padStart(2, "0"),
      String(yesterday.getDate()).padStart(2, "0"),
    ].join("-");
    const longContent = {
      format: "quill-delta",
      version: 1,
      data: {
        ops: [
          { insert: `<img src=x onerror=alert(1)>\n${"x".repeat(29965)}\n` },
        ],
      },
    };
    const ordinary = {
      format: "quill-delta",
      version: 1,
      data: { ops: [{ insert: "Review notes\n" }] },
    };
    const rows = Array.from({ length: 12 }, (_, index) => [
      randomUUID(),
      owner,
      owner,
      index === 0 ? "T".repeat(255) : `Card ${String(index).padStart(2, "0")}`,
      ["HIGH", "MEDIUM", "LOW"][index % 3],
      index === 2 ? "DONE" : "TODO",
      index === 1 ? null : local,
      index === 0 ? past : index === 1 ? local : null,
      JSON.stringify(index === 0 ? longContent : ordinary),
    ]);
    await root.query(
      "INSERT INTO daily_test.tasks (id, account_id, modified_by_account_id, title, priority, status, start_date, due_date, content) VALUES ?",
      [rows],
    );
    await page.reload();
    await expect(page.locator(".task-card")).toHaveCount(10);
    await expect(
      page.locator(".task-card").first().locator(".task-select"),
    ).toBeVisible();
    await page.getByLabel("Tasks per page").selectOption("25");
    await expect(page.locator(".task-card")).toHaveCount(12);
    await expect(page.locator(".task-card .task-badge.overdue")).toHaveCount(1);
    await expect(page.locator(".task-card .done-title")).toHaveCount(1);
    await expect(page.locator(".task-card .task-excerpt img")).toHaveCount(0);
    await expect(page.locator(".task-card .ql-ui")).toHaveCount(0);
    const longCard = page.locator(".task-card", { hasText: "T".repeat(50) });
    await expect(longCard.locator(".task-title")).toHaveText("T".repeat(255));
    await expect(longCard.locator(".task-excerpt")).toContainText(
      "<img src=x onerror=alert(1)>",
    );
    await capture(page, "m5-02-long-390-light");
    await page.getByLabel("Tasks per page").selectOption("10");
    const before = await root.query(
      "SELECT COUNT(*) AS count FROM daily_test.tasks WHERE account_id = ? AND status = 'DONE'",
      [owner],
    );
    expect(before[0][0].count).toBe(1);
    await page.locator("#selectPage").click();
    await expect(page.locator(".task-select:checked")).toHaveCount(10);
    const firstPage = await expectSelection(page);
    expect(firstPage.visibleTaskIds).toHaveLength(10);
    expect(firstPage.selectedTaskIds).toEqual(firstPage.visibleTaskIds);
    await expect(page.locator("#selectPage")).toHaveText("Uncheck all");
    await expect(page.locator("#selectPage")).toBeFocused();
    await capture(page, "m5-02-selected-390-light");
    await page.locator("#selectPage").click();
    await expect(page.locator(".task-select:checked")).toHaveCount(0);
    expect((await expectSelection(page)).selectedTaskIds).toEqual([]);
    await page.locator(".task-select").first().check();
    expect((await expectSelection(page)).selectedTaskIds).toEqual([
      firstPage.visibleTaskIds[0],
    ]);
    await expect(page.locator(".task-select").first()).toBeFocused();
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(page.locator(".task-card")).toHaveCount(2);
    await expect(page.locator(".task-select:checked")).toHaveCount(0);
    const secondPage = await expectSelection(page);
    expect(secondPage.page).toBe(2);
    expect(secondPage.visibleTaskIds).toHaveLength(2);
    expect(secondPage.visibleTaskIds).not.toEqual(firstPage.visibleTaskIds);
    expect(secondPage.selectedTaskIds).toEqual([]);
    await page.getByRole("button", { name: "Previous page" }).click();
    await expect(page.locator(".task-card")).toHaveCount(10);
    expect((await expectSelection(page)).selectedTaskIds).toEqual([]);
    await page.locator(".task-select").first().check();
    expect((await expectSelection(page)).selectedTaskIds).toEqual([
      firstPage.visibleTaskIds[0],
    ]);
    await page.locator("#search").fill("No matching card");
    await expect(page.locator("#tasks")).toHaveText(
      "No tasks match the current filters.",
    );
    await expect(page.locator("#selectPage")).toBeDisabled();
    await expect(page.locator(".task-select:checked")).toHaveCount(0);
    const filteredEmpty = await expectSelection(page);
    expect(filteredEmpty.visibleTaskIds).toEqual([]);
    expect(filteredEmpty.selectedTaskIds).toEqual([]);
    expect(filteredEmpty.queryIdentity).not.toBe(firstPage.queryIdentity);
    await capture(page, "m5-02-filtered-empty-390-light");
    await page.locator("#search").fill("");
    await expect(page.locator(".task-card")).toHaveCount(10);
    await page.locator("#stats .filter-card", { hasText: "Completed" }).click();
    await expect(page.locator(".task-card")).toHaveCount(1);
    const completed = await expectSelection(page);
    expect(completed.visibleTaskIds).toHaveLength(1);
    expect(completed.selectedTaskIds).toEqual([]);
    await expect(page.locator(".task-card .task-badge")).toContainText("Done");
    await page.locator("#stats .filter-card", { hasText: "Completed" }).click();
    await expect(page.locator(".task-card")).toHaveCount(10);
    await page.locator("#filterToggle").click();
    await expect(page.locator("#filterPopup")).toBeVisible();
    await page.locator("#priorityFilter").selectOption("HIGH");
    await page.locator("#applyFilters").click();
    await expect(page.locator(".task-card")).toHaveCount(4);
    await expect(page.locator("#activeFilters")).toContainText(
      "Priority: High",
    );
    await page.locator("#filterToggle").click();
    await page.locator("#resetFilters").click();
    await expect(page.locator(".task-card")).toHaveCount(10);
    await page.locator("#closeFilters").click();
    await page.locator("#sortToggle").click();
    await expect(page.locator("#sortPopup")).toBeVisible();
    await page.locator("#sort").selectOption("title");
    await expect(page.locator(".task-card")).toHaveCount(10);
    await page.keyboard.press("Escape");
    await page.locator("#overviewToggle").click();
    await expect(page.locator("#stats")).toBeHidden();
    await page.locator("#overviewToggle").click();
    await expect(page.locator("#stats .filter-card")).toHaveCount(5);
    await page.locator("#mobileMenu").click();
    await expect(page.locator("#sidebar")).toBeVisible();
    await page.locator("#mobileClose").click();
    const after = await root.query(
      "SELECT COUNT(*) AS count FROM daily_test.tasks WHERE account_id = ? AND status = 'DONE'",
      [owner],
    );
    expect(after[0][0].count).toBe(1);
    await page.getByLabel("Tasks per page").selectOption("25");
    await expect(page.locator(".task-card")).toHaveCount(12);
    for (const theme of ["light", "dark"]) {
      if (theme === "dark") {
        await page.setViewportSize({ width: 390, height: 900 });
        await page.locator("#mobileMenu").click();
        await page.locator('#nav button[data-page="Settings"]').click();
        await page.locator("#theme").click();
        await expect(page.locator("body")).toHaveClass(/dark/);
        await page.locator("#mobileMenu").click();
        await page.locator('#nav button[data-page="My Tasks"]').click();
      }
      for (const width of [320, 390, 700, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await expect(page.locator(".task-card")).toHaveCount(12);
        const metrics = await page.evaluate(() => {
          const luminance = (color) => {
            const parts = color
              .match(/[\d.]+/g)
              .slice(0, 3)
              .map(Number);
            const values = parts.map((value) => {
              const channel = value / 255;
              return channel <= 0.04045
                ? channel / 12.92
                : ((channel + 0.055) / 1.055) ** 2.4;
            });
            return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
          };
          const contrast = (foreground, background) => {
            const a = luminance(foreground);
            const b = luminance(background);
            return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          };
          const card = getComputedStyle(document.querySelector(".task-card"));
          const action = getComputedStyle(document.querySelector("#new"));
          return {
            overflow:
              document.documentElement.scrollWidth -
              document.documentElement.clientWidth,
            columns: getComputedStyle(
              document.querySelector(".task-grid"),
            ).gridTemplateColumns.split(" ").length,
            cardHeight: document
              .querySelector(".task-card")
              .getBoundingClientRect().height,
            badgeSize: getComputedStyle(document.querySelector(".task-badge"))
              .fontSize,
            checkboxWidth: document
              .querySelector(".task-select")
              .getBoundingClientRect().width,
            cardContrast: contrast(card.color, card.backgroundColor),
            actionContrast: contrast(action.color, action.backgroundColor),
          };
        });
        expect(metrics.overflow).toBeLessThanOrEqual(0);
        expect(metrics.cardHeight).toBe(252);
        expect(metrics.badgeSize).toBe("10px");
        expect(metrics.checkboxWidth).toBe(16);
        expect(metrics.cardContrast).toBeGreaterThanOrEqual(4.5);
        expect(metrics.actionContrast).toBeGreaterThanOrEqual(4.5);
        if (width === 320) expect(metrics.columns).toBe(1);
        if (width === 390) expect(metrics.columns).toBe(2);
        if (width <= 700)
          await expect(page.locator("#overviewToggle")).toBeVisible();
        else await expect(page.locator("#overviewToggle")).toBeHidden();
        await capture(page, `m5-02-filled-${width}-${theme}`);
      }
      if (theme === "dark") {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.locator("#selectPage").click();
        await expect(page.locator(".task-select:checked")).toHaveCount(12);
        await capture(page, "m5-02-selected-390-dark");
        await page.locator("#selectPage").click();
        await page.locator("#search").fill("No matching card");
        await expect(page.locator("#selectPage")).toBeDisabled();
        await capture(page, "m5-02-filtered-empty-390-dark");
        await page.locator("#search").fill("");
        await expect(page.locator(".task-card")).toHaveCount(12);
      }
    }
    await page.clock.install();
    let stampMode = "invalid";
    await page.route("**/api/tasks?**", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      if (body.tasks?.length) {
        body.tasks[0].updatedAt =
          stampMode === "invalid"
            ? "invalid"
            : stampMode === "future"
              ? new Date(Date.now() + 60000).toISOString()
              : new Date(Date.now() - 59 * 60000).toISOString();
      }
      await route.fulfill({ response, json: body });
    });
    await page.reload();
    await expect(page.locator(".task-modified time").first()).toHaveText(
      "Modified date unavailable",
    );
    stampMode = "future";
    await page.reload();
    await expect(page.locator(".task-modified time").first()).toHaveText(
      "Modified date unavailable",
    );
    stampMode = "relative";
    await page.reload();
    await expect(page.locator(".task-modified time").first()).toHaveText(
      "Modified 59m ago",
    );
    await page.clock.fastForward(61000);
    await expect(page.locator(".task-modified time").first()).toHaveText(
      "Modified 1h ago",
    );
    await page.unrouteAll();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(".task-select").first().check();
    await root.query(
      "UPDATE daily_test.sessions SET expires_at = DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 1 SECOND) WHERE account_id = ?",
      [owner],
    );
    await page.locator("#search").fill("Card");
    await expect(page.locator("#welcome")).toBeVisible();
    await expect(page.locator("#tasks")).toHaveText(
      "No tasks match the current filters.",
    );
    expect(await expectSelection(page)).toMatchObject({
      visibleTaskIds: [],
      selectedTaskIds: [],
    });
  } finally {
    await context.close();
  }
});

test("M5-02-01 live compact dates match the card study", async ({
  browser,
}) => {
  test.setTimeout(120000);
  const context = await browser.newContext({
    viewport: { width: 390, height: 900 },
    timezoneId: "America/Los_Angeles",
  });
  const page = await context.newPage();
  const preview = await browser.newPage({
    viewport: { width: 390, height: 900 },
  });
  const email = "m5-card-dates@example.test";
  const content = (text) =>
    JSON.stringify({
      format: "quill-delta",
      version: 1,
      data: { ops: [{ insert: `${text}\n` }] },
    });
  try {
    await register(page, "Date Owner", email, "Designer");
    await login(page, email);
    await expect(page.locator("#tasks")).toHaveText(
      "No tasks match the current filters.",
    );
    const [accounts] = await root.query(
      "SELECT id FROM daily_test.accounts WHERE email_normalized = ?",
      [email],
    );
    const owner = accounts[0].id;
    const rows = [
      [
        "Prepare presentation",
        "2026-12-28",
        "2026-12-29",
        "Finish the opening slides.",
      ],
      [
        "Grocery list for the weekend",
        "2026-12-30",
        "2027-01-02",
        "Bread and fresh vegetables.",
      ],
      ["Plan spring trip", null, null, "Compare travel dates."],
      ["Organize files", "2027-01-02", null, "Sort the shared folder."],
      ["Due only", null, "2026-12-29", "Review the deadline."],
    ].map(([title, start, due, description]) => [
      randomUUID(),
      owner,
      owner,
      title,
      "MEDIUM",
      "TODO",
      start,
      due,
      content(description),
    ]);
    await root.query(
      "INSERT INTO daily_test.tasks (id, account_id, modified_by_account_id, title, priority, status, start_date, due_date, content) VALUES ?",
      [rows],
    );
    await page.clock.setFixedTime(new Date("2026-12-31T12:00:00Z"));
    await page.reload();
    await expect(page.locator(".task-card")).toHaveCount(5);
    const card = (title) =>
      page.locator(".task-card", {
        has: page.locator(".task-title", { hasText: title }),
      });
    const dateRow = (title) => card(title).locator(".task-dates");
    await expect(dateRow("Prepare presentation")).toHaveText("28 Dec→29 Dec");
    await expect(dateRow("Grocery list for the weekend")).toHaveText(
      "30 Dec 2026→02 Jan 2027",
    );
    await expect(dateRow("Plan spring trip")).toHaveText("—→—");
    await expect(dateRow("Organize files")).toHaveText("02 Jan 2027→—");
    await expect(dateRow("Due only")).toHaveText("—→29 Dec");
    await expect(
      dateRow("Prepare presentation").locator("time").first(),
    ).toHaveAttribute("aria-label", "Start date 28 December 2026");
    await expect(
      dateRow("Prepare presentation").locator("time").last(),
    ).toHaveAttribute("aria-label", "Due date 29 December 2026");
    await expect(
      dateRow("Grocery list for the weekend").locator("time").last(),
    ).toHaveAttribute("datetime", "2027-01-02");
    await expect(
      dateRow("Plan spring trip").locator("span").first(),
    ).toHaveAttribute("aria-label", "No start date");
    await expect(
      dateRow("Plan spring trip").locator("span").last(),
    ).toHaveAttribute("aria-label", "No due date");
    await page.locator(".task-select").first().check();
    await expect(page.locator(".task-select:checked")).toHaveCount(1);
    await expect(dateRow("Prepare presentation")).toHaveText("28 Dec→29 Dec");
    await preview.goto(
      `file:///${resolve(".atlas/card-preview/m5-list-route-preview.html").replaceAll("\\", "/")}`,
    );
    for (const theme of ["light", "dark"]) {
      if (theme === "dark") {
        await page.setViewportSize({ width: 390, height: 900 });
        await page.locator("#mobileMenu").click();
        await page.locator('#nav button[data-page="Settings"]').click();
        await page.locator("#theme").click();
        await page.locator("#mobileMenu").click();
        await page.locator('#nav button[data-page="My Tasks"]').click();
        await preview
          .locator("body")
          .evaluate((body) => body.classList.add("dark"));
      }
      for (const width of [320, 390, 700, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await preview.setViewportSize({ width, height: 900 });
        const layout = await page.locator(".task-card").evaluateAll((cards) =>
          cards.map((element) => {
            const box = (selector) =>
              element.querySelector(selector).getBoundingClientRect();
            const cardBox = element.getBoundingClientRect();
            const dates = box(".task-dates");
            const start = element
              .querySelector(".task-dates > :first-child")
              .getBoundingClientRect();
            const arrow = box(".task-date-arrow");
            const due = element
              .querySelector(".task-dates > :last-child")
              .getBoundingClientRect();
            const badges = [
              ...element.querySelectorAll(".task-badges > *"),
            ].map((badge) => badge.getBoundingClientRect());
            const checkbox = box(".task-select");
            return {
              cardHeight: cardBox.height,
              within:
                dates.left >= cardBox.left && dates.right <= cardBox.right,
              vertical:
                dates.top >= box(".task-card-top").bottom &&
                dates.bottom <= box(".task-title").top,
              horizontal: start.right <= arrow.left && arrow.right <= due.left,
              centered:
                Math.abs(
                  (arrow.left + arrow.right) / 2 -
                    (dates.left + dates.right) / 2,
                ) < 1,
              textFits: [
                ...element.querySelectorAll(
                  ".task-dates > :not(.task-date-arrow)",
                ),
              ].every((part) => part.scrollWidth <= part.clientWidth),
              badgeGaps: badges
                .slice(1)
                .map((badge, index) => badge.left - badges[index].right),
              badgesFit:
                badges[0].left >= checkbox.right + 4 &&
                badges.at(-1).right <= cardBox.right - 12,
            };
          }),
        );
        for (const item of layout) {
          expect(item.cardHeight).toBe(252);
          expect(item.within).toBe(true);
          expect(item.vertical).toBe(true);
          expect(item.horizontal).toBe(true);
          expect(item.centered).toBe(true);
          expect(item.textFits).toBe(true);
          expect(
            item.badgeGaps.every((gap) => gap >= (width > 700 ? 6 : 4) - 0.1),
          ).toBe(true);
          expect(item.badgesFit).toBe(true);
        }
        await capture(page, `m5-02-01-live-${width}-${theme}`);
        await capture(preview, `m5-02-01-study-${width}-${theme}`);
      }
    }
    await page.locator("#search").fill("No matching task");
    await expect(page.locator("#tasks")).toHaveText(
      "No tasks match the current filters.",
    );
    await page.locator("#search").fill("");
    await expect(page.locator(".task-card")).toHaveCount(5);
    await page.route("**/api/tasks?**", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.tasks.find(
        (task) => task.title === "Prepare presentation",
      ).startDate = "2026-02-30";
      await route.fulfill({ response, json: body });
    });
    await page.reload();
    await expect(
      dateRow("Prepare presentation").locator("span").first(),
    ).toHaveAttribute("aria-label", "No start date");
  } finally {
    await context.close();
    await preview.close();
  }
});
