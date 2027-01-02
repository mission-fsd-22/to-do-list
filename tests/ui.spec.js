/* global window, localStorage, document, db, enterAccount */
import { test, expect } from "@playwright/test";
import { createApp } from "../src/app.js";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";

let server;
let base;
const evidence = process.env.DAILY_UI_EVIDENCE_DIR;
const captureMode = process.env.DAILY_UI_CAPTURE_MODE || "all";
const source = resolve("requirements/UI/daily-workspace-quill-v12.html");
const profile = { name: "Aditya", jobTitle: "Personal workspace" };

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

async function capture(page, name) {
  const baseline = name.includes("source-") || name.includes("-study-");
  if (
    evidence &&
    (captureMode === "all" ||
      (captureMode === "current" && !baseline) ||
      (captureMode === "baseline" && baseline))
  )
    await page.screenshot({
      path: resolve(evidence, `${name}.png`),
      fullPage: true,
    });
}

async function openVisualWorkspace(page, visualProfile = profile) {
  // Only this browser page receives the visual profile; main remains
  // the sole owner of the shell state after its profile bootstrap completes.
  await page.route("**/api/profile", (route) =>
    route.fulfill({ json: visualProfile }),
  );
  await page.route(/\/api\/tasks\?/, (route) =>
    route.fulfill({
      json: {
        tasks: [],
        counts: { Today: 0, Upcoming: 0, "To Do": 0, Completed: 0, Overdue: 0 },
        total: 0,
        page: 1,
        pageSize: 10,
      },
    }),
  );
  await page.goto(base);
  await expect(page.locator("#profile")).toContainText(visualProfile.name);
  await expect(page.locator("#tasks")).toHaveText(
    "No tasks match the current filters.",
  );
}

test("shell changes at the 700px breakpoint", async ({ page }) => {
  await page.setViewportSize({ width: 701, height: 800 });
  await openVisualWorkspace(page);
  await expect(page.locator("#sidebar")).toBeVisible();
  await expect(page.locator("#mobileMenu")).toBeHidden();
  await expect(page.locator("#sidebar")).toHaveJSProperty("inert", false);
  await capture(page, "current-701-workspace");
  await page.setViewportSize({ width: 700, height: 800 });
  await expect(page.locator("#mobileMenu")).toBeVisible();
  await expect(page.locator("#sidebar")).toBeHidden();
  await expect(page.locator("#sidebar")).toHaveJSProperty("inert", true);
  await capture(page, "current-700-workspace");
  await page.locator("#mobileMenu").click();
  await expect(page.locator("#mobileMenu")).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await expect(page.locator("#mobileClose")).toBeFocused();
  await expect(page.locator("#sidebar")).toHaveJSProperty("inert", false);
  await expect(page.locator("#sidebar")).toHaveCSS("transform", "none");
  await capture(page, "current-700-drawer");
  await page.setViewportSize({ width: 701, height: 800 });
  await expect(page.locator("#sidebar")).toBeVisible();
  await expect(page.locator("#mobileMenu")).toBeHidden();
  await expect(page.locator("#mobileMenu")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await expect(page.locator("#sidebar")).toHaveJSProperty("inert", false);
});

for (const viewport of [
  { name: "desktop", width: 1280, height: 900 },
  { name: "mobile", width: 390, height: 844 },
]) {
  // Retired editor/row-delete overlay path; route/modal coverage is in the M5-03B live tests.
  test.skip(`shared overlay scrim ${viewport.name}`, async ({
    page,
    browser,
  }) => {
    await page.setViewportSize({
      width: viewport.width,
      height: viewport.height,
    });
    const task = {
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
    await page.route("**/api/profile", (route) =>
      route.fulfill({ json: profile }),
    );
    await page.route(/\/api\/tasks\?/, (route) =>
      route.fulfill({
        json: {
          tasks: [task],
          counts: {
            Today: 0,
            Upcoming: 0,
            "To Do": 1,
            Completed: 0,
            Overdue: 0,
          },
          total: 1,
          page: 1,
          pageSize: 10,
        },
      }),
    );
    await page.goto(base);
    await expect(page.locator(".tasktitle")).toHaveText(task.title);
    await capture(page, `scrim-current-${viewport.name}-filled`);
    expect(
      await page
        .locator("body")
        .evaluate((node) =>
          window.getComputedStyle(node).getPropertyValue("--scrim").trim(),
        ),
    ).toBe("#161b1766");
    if (viewport.name === "mobile") {
      await page.locator("#mobileMenu").click();
      await expect(page.locator("#mobileClose")).toBeFocused();
      await expect(page.locator("main")).toHaveJSProperty("inert", true);
      await expect(page.locator("#drawerBackdrop")).toHaveCSS(
        "background-color",
        "rgba(22, 27, 23, 0.4)",
      );
      await capture(page, "scrim-current-mobile-drawer");
      await page.keyboard.press("Escape");
      await expect(page.locator("#mobileMenu")).toBeFocused();
      await expect(page.locator("main")).toHaveJSProperty("inert", false);
    }
    await page.locator("#new").click();
    await expect(page.locator("#task-editor-title")).toBeFocused();
    expect(
      await page
        .locator(".task-editor-dialog")
        .evaluate(
          (node) => window.getComputedStyle(node, "::backdrop").backgroundColor,
        ),
    ).toBe("rgba(22, 27, 23, 0.4)");
    await capture(page, `scrim-current-${viewport.name}-editor`);
    await page.keyboard.press("Escape");
    await expect(page.locator("#new")).toBeFocused();
    await page.getByRole("button", { name: `Delete ${task.title}` }).click();
    await expect(page.locator(".task-delete-dialog")).toBeVisible();
    expect(
      await page
        .locator(".task-delete-dialog")
        .evaluate(
          (node) => window.getComputedStyle(node, "::backdrop").backgroundColor,
        ),
    ).toBe("rgba(22, 27, 23, 0.4)");
    await capture(page, `scrim-current-${viewport.name}-delete`);
    await page.locator(".task-delete-dialog button[value=cancel]").click();
    await expect(
      page.getByRole("button", { name: `Delete ${task.title}` }),
    ).toBeFocused();
    const sourcePage = await browser.newPage({
      viewport: { width: viewport.width, height: viewport.height },
    });
    try {
      await sourcePage.goto(`file:///${source.replaceAll("\\", "/")}`, {
        waitUntil: "domcontentloaded",
      });
      await sourcePage.evaluate((sample) => {
        window.__scrimTask = {
          ...sample,
          userId: window.eval("db.users[0].id"),
          modifiedAt: sample.updatedAt,
          modifiedBy: window.eval("db.users[0].id"),
        };
        window.eval(
          "db.tasks.push(window.__scrimTask);enterAccount(db.users[0])",
        );
      }, task);
      await expect(sourcePage.locator(".tasktitle")).toHaveText(task.title);
      await capture(sourcePage, `scrim-source-${viewport.name}-filled`);
      if (viewport.name === "mobile") {
        await sourcePage.locator("#mobileMenu").click();
        await capture(sourcePage, "scrim-source-mobile-drawer");
        await sourcePage.keyboard.press("Escape");
      }
      await sourcePage.evaluate(() => window.eval("open()"));
      expect(
        await sourcePage
          .locator("#modal")
          .evaluate(
            (node) =>
              window.getComputedStyle(node, "::backdrop").backgroundColor,
          ),
      ).toBe("rgba(22, 27, 23, 0.4)");
      await capture(sourcePage, `scrim-source-${viewport.name}-editor`);
      await sourcePage.locator("#cancel").click();
      sourcePage.once("dialog", (dialog) => dialog.dismiss());
      await sourcePage.locator(".table-actions button").last().click();
      await expect(sourcePage.locator(".tasktitle")).toHaveText(task.title);
    } finally {
      await sourcePage.close();
    }
  });
}

async function setVisualState(page, state) {
  await page.evaluate(async (next) => {
    const { createDailyUI } = await import("/shell/view.js");
    createDailyUI(document.querySelector("#app")).setState(next);
  }, state);
}

test("source list reference at desktop and mobile widths", async ({
  browser,
}) => {
  for (const viewport of [
    { name: "desktop", width: 1280, height: 900 },
    { name: "mobile", width: 390, height: 844 },
  ]) {
    const page = await browser.newPage({ viewport });
    try {
      await page.goto(`file:///${source.replaceAll("\\", "/")}`, {
        waitUntil: "domcontentloaded",
      });
      await page.evaluate(() => enterAccount(db.users[0]));
      await expect(page.locator("#tasks")).toContainText(
        "No tasks match the current filters.",
      );
      await capture(page, `source-task-${viewport.name}-empty`);
      await page.evaluate((name) => {
        db.tasks.push({
          id: "source-reference-task",
          userId: db.users[0].id,
          title: `Plan ${name}`,
          priority: "HIGH",
          status: "TODO",
          startDate: "2026-12-29",
          dueDate: "2027-01-02",
          createdAt: "2026-12-29T09:00:00.000Z",
          modifiedAt: "2026-12-29T09:00:00.000Z",
          modifiedBy: db.users[0].id,
          content: {
            format: "quill-delta",
            version: 1,
            data: {
              ops: [
                { insert: "Review notes" },
                { insert: "\n", attributes: { list: "checked" } },
                { insert: { divider: true } },
                { insert: "\n", attributes: { list: "unchecked" } },
              ],
            },
          },
        });
        enterAccount(db.users[0]);
      }, viewport.name);
      await expect(page.locator(".tasktitle")).toBeVisible();
      await capture(page, `source-task-${viewport.name}-filled`);
      await page.evaluate((name) => {
        db.tasks[0].title = `Revised ${name}`;
        db.tasks[0].status = "DONE";
        enterAccount(db.users[0]);
      }, viewport.name);
      await capture(page, `source-task-${viewport.name}-done`);
      await page.evaluate(() => {
        db.tasks[0].status = "TODO";
        enterAccount(db.users[0]);
      });
      await capture(page, `source-task-${viewport.name}-reopened`);
    } finally {
      await page.close();
    }
  }
});

// The old editor-dialog calendar assertion is superseded by the live /new default-day test.
test.skip("shared browser calendar drives discovery and task create", async ({
  browser,
}) => {
  for (const scenario of [
    {
      name: "spring-desktop",
      zone: "America/New_York",
      time: "2026-03-09T02:00:00.000Z",
      day: "2026-03-08",
      from: "2026-03-08T05:00:00.000Z",
      to: "2026-03-09T04:00:00.000Z",
      width: 1440,
      height: 900,
    },
    {
      name: "tokyo-mobile",
      zone: "Asia/Tokyo",
      time: "2026-03-09T02:00:00.000Z",
      day: "2026-03-09",
      from: "2026-03-08T15:00:00.000Z",
      to: "2026-03-09T15:00:00.000Z",
      width: 390,
      height: 844,
    },
    {
      name: "fall-desktop",
      zone: "America/New_York",
      time: "2026-11-01T12:00:00.000Z",
      day: "2026-11-01",
      from: "2026-11-01T04:00:00.000Z",
      to: "2026-11-02T05:00:00.000Z",
      width: 1440,
      height: 900,
    },
  ]) {
    const context = await browser.newContext({
      timezoneId: scenario.zone,
      viewport: { width: scenario.width, height: scenario.height },
    });
    const page = await context.newPage();
    const urls = [];
    try {
      await page.clock.install({ time: new Date(scenario.time) });
      await page.route("**/api/profile", (route) =>
        route.fulfill({ json: profile }),
      );
      await page.route(/\/api\/tasks\?/, (route) => {
        urls.push(new URL(route.request().url()));
        return route.fulfill({
          json: {
            tasks: [],
            counts: {
              Today: 0,
              Upcoming: 0,
              "To Do": 0,
              Completed: 0,
              Overdue: 0,
            },
            total: 0,
            page: 1,
            pageSize: 10,
          },
        });
      });
      await page.goto(base);
      await expect(page.locator("#pager")).toContainText("0 tasks");
      expect(urls.at(-1).searchParams.get("localDay")).toBe(scenario.day);
      await capture(page, `calendar-current-${scenario.name}-empty`);
      await page.locator("#stats .filter-card").first().click();
      await expect(page.locator("#activeFilters")).toContainText("Today");
      expect(urls.at(-1).searchParams.get("view")).toBe("Today");
      await page.locator("#filterToggle").click();
      await page.locator("#dateField").selectOption("createdAt");
      await page.locator("#fromDate").fill(scenario.day);
      await page.locator("#toDate").fill(scenario.day);
      await page.locator("#applyFilters").click();
      await expect(page.locator("#activeFilters")).toContainText(scenario.day);
      const range = urls.at(-1).searchParams;
      expect(range.get("localDay")).toBe(scenario.day);
      expect(range.get("fromInstant")).toBe(scenario.from);
      expect(range.get("toExclusive")).toBe(scenario.to);
      expect(
        await page.evaluate(async () => {
          const { localMidnight } =
            await import("/tasks/shared/local-calendar.js");
          return ["2026-02-30", "bad", "0999-12-31"].every((value) => {
            try {
              localMidnight(value);
              return false;
            } catch (error) {
              return error instanceof RangeError;
            }
          });
        }),
      ).toBe(true);
      await capture(page, `calendar-current-${scenario.name}-range`);
      await page.locator("#new").click();
      await expect(page.locator("#task-editor-start")).toHaveValue(
        scenario.day,
      );
      await capture(page, `calendar-current-${scenario.name}-create`);

      const sourcePage = await context.newPage();
      try {
        await sourcePage.clock.install({ time: new Date(scenario.time) });
        await sourcePage.goto(`file:///${source.replaceAll("\\", "/")}`, {
          waitUntil: "domcontentloaded",
        });
        await sourcePage.evaluate(() =>
          window.eval("enterAccount(db.users[0])"),
        );
        await capture(sourcePage, `calendar-source-${scenario.name}-empty`);
        await sourcePage.locator("#stats .filter-card").first().click();
        await sourcePage.locator("#filterToggle").click();
        await sourcePage.locator("#dateField").selectOption("createdAt");
        await sourcePage.locator("#fromDate").fill(scenario.day);
        await sourcePage.locator("#toDate").fill(scenario.day);
        await sourcePage.locator("#applyFilters").click();
        await capture(sourcePage, `calendar-source-${scenario.name}-range`);
        await sourcePage.locator("#new").click();
        await expect(sourcePage.locator("#start")).toHaveValue(scenario.day);
        await capture(sourcePage, `calendar-source-${scenario.name}-create`);
      } finally {
        await sourcePage.close();
      }
    } finally {
      await context.close();
    }
  }
});

test("profile and auth errors render as text", async ({ page }) => {
  const unsafe = "<img src=x onerror=alert(1)>";
  await openVisualWorkspace(page, { name: unsafe, jobTitle: unsafe });
  await expect(page.locator("#profile")).toContainText(unsafe);
  await expect(page.locator("#profile img")).toHaveCount(0);
  await setVisualState(page, { view: "login", profile: null, error: unsafe });
  await expect(page.locator("#authError")).toHaveText(unsafe);
  await expect(page.locator("#authError img")).toHaveCount(0);
  await expect(page.locator("#workspace")).toBeHidden();
});

for (const viewport of [
  { name: "desktop", width: 1280, height: 800 },
  { name: "mobile", width: 390, height: 844 },
]) {
  test.describe(viewport.name, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("source and implementation auth states", async ({ page, browser }) => {
      await page.goto(base);
      await expect(page.locator("#welcome")).toBeVisible();
      await expect(page.locator("aside")).toBeHidden();
      await capture(page, `current-${viewport.name}-welcome`);
      await page.getByRole("button", { name: "Masuk" }).click();
      await expect(page.locator("#loginForm")).toBeVisible();
      await expect(page.locator("#loginEmail")).toBeVisible();
      await capture(page, `current-${viewport.name}-login`);
      await page
        .getByRole("button", { name: "Belum punya akun? Daftar" })
        .click();
      await expect(page.locator("#registerForm")).toBeVisible();
      await expect(page.getByLabel("Konfirmasi password")).toBeVisible();
      expect(
        await page
          .locator("#registerForm")
          .evaluate((form) => form.checkValidity()),
      ).toBe(false);
      await capture(page, `current-${viewport.name}-register`);
      await page.getByLabel("Nama").fill("Aditya");
      await page.locator("#regEmail").fill("aditya@example.test");
      await page.getByLabel("Jabatan").fill("Personal workspace");
      await page.locator("#regPassword").fill("abcdefgh1234");
      await page.getByLabel("Konfirmasi password").fill("different1234");
      await page.locator("#registerForm button.primary").click();
      await expect(page.getByRole("alert")).toHaveText(
        "Konfirmasi password tidak cocok.",
      );
      await capture(page, `current-${viewport.name}-error`);
      await expect(page.locator("#workspace")).toBeHidden();
      await page.locator("#regConfirm").fill("abcdefgh1234");
      await page.locator("#registerForm button.primary").click();
      await expect(page.locator("#registerForm")).toBeVisible();
      expect(await page.evaluate(() => localStorage.length)).toBe(0);
      await page.reload();
      await expect(page.locator("#welcome")).toBeVisible();

      const sourcePage = await browser.newPage({
        viewport: { width: viewport.width, height: viewport.height },
      });
      try {
        await sourcePage.goto(`file:///${source.replaceAll("\\", "/")}`, {
          waitUntil: "domcontentloaded",
        });
        await capture(sourcePage, `source-${viewport.name}-welcome`);
        await sourcePage.locator("#goLogin").click();
        await capture(sourcePage, `source-${viewport.name}-login`);
        await sourcePage.locator("#loginRegister").click();
        await capture(sourcePage, `source-${viewport.name}-register`);
        await sourcePage.locator("#authError").evaluate((node) => {
          node.textContent = "Konfirmasi password tidak cocok.";
        });
        await sourcePage.locator("#regName").fill("Aditya");
        await sourcePage.locator("#regEmail").fill("aditya@example.test");
        await sourcePage.locator("#regJob").fill("Personal workspace");
        await sourcePage.locator("#regPassword").fill("abcdefgh1234");
        await sourcePage.locator("#regConfirm").fill("different1234");
        await capture(sourcePage, `source-${viewport.name}-error`);
      } finally {
        await sourcePage.close();
      }
    });

    test("empty shell and responsive navigation", async ({ page, browser }) => {
      await openVisualWorkspace(page);
      await expect(page.locator("#welcome")).toBeHidden();
      await expect(page.locator("#heading")).toHaveText("My Tasks");
      await expect(page.locator("#profile")).toContainText(profile.name);
      await expect(page.locator("#date")).not.toBeEmpty();
      const localDate = await page.evaluate(() =>
        new Date().toLocaleDateString(undefined, {
          weekday: "long",
          month: "long",
          day: "numeric",
          year: "numeric",
        }),
      );
      await expect(page.locator("#date")).toHaveText(localDate);
      await expect(page.locator("#tasks")).toHaveText(
        "No tasks match the current filters.",
      );
      await expect(page.locator("#new")).toBeVisible();
      await expect(
        page.locator('#nav button[data-page="Settings"]'),
      ).toHaveCount(1);
      await expect(page.locator("#settings")).toBeHidden();
      await capture(page, `current-${viewport.name}-workspace`);
      if (viewport.name === "mobile") {
        const menu = page.getByRole("button", { name: "Open menu" });
        await menu.click();
        await expect(menu).toHaveAttribute("aria-expanded", "true");
        await expect(page.locator("#mobileClose")).toBeFocused();
        await page.keyboard.press("Shift+Tab");
        await expect(
          page.getByRole("button", { name: "Keluar" }),
        ).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(page.locator("#mobileClose")).toBeFocused();
        await expect(page.locator("#sidebar")).toHaveCSS("transform", "none");
        await capture(page, `current-mobile-drawer`);
        await page.keyboard.press("Escape");
        await expect(menu).toBeFocused();
        await menu.click();
        await page
          .locator("#drawerBackdrop")
          .click({ position: { x: 380, y: 420 } });
        await expect(menu).toBeFocused();
        await page.emulateMedia({ reducedMotion: "reduce" });
        await menu.click();
        await expect(page.locator("#sidebar")).toHaveCSS(
          "transition-duration",
          "0s",
        );
      } else {
        await expect(page.locator("#sidebar")).toBeVisible();
        await page.getByRole("button", { name: "Collapse sidebar" }).click();
        await expect(
          page.getByRole("button", { name: "Expand sidebar" }),
        ).toHaveAttribute("aria-expanded", "false");
      }

      const sourcePage = await browser.newPage({
        viewport: { width: viewport.width, height: viewport.height },
      });
      try {
        await sourcePage.goto(`file:///${source.replaceAll("\\", "/")}`, {
          waitUntil: "domcontentloaded",
        });
        await sourcePage.evaluate(() =>
          window.eval("enterAccount(db.users[0])"),
        );
        await capture(sourcePage, `source-${viewport.name}-workspace`);
        if (viewport.name === "mobile") {
          await sourcePage.locator("#mobileMenu").click();
          await expect(sourcePage.locator("#sidebar")).toHaveCSS(
            "transform",
            "none",
          );
          await capture(sourcePage, "source-mobile-drawer");
        }
      } finally {
        await sourcePage.close();
      }
    });
  });
}
