/* global localStorage, window */
import { test, expect } from "@playwright/test";
import { randomBytes } from "node:crypto";
import {
  base,
  root,
  source,
  capture,
  removeDiscoveryFixtures,
  register,
  login,
  interruptDatabase,
  resumeDatabase,
  installLiveHarness,
} from "./support/live-harness.js";

installLiveHarness(test);

for (const viewport of [
  { name: "desktop", width: 1440, height: 900 },
  { name: "mobile", width: 390, height: 844 },
]) {
  test(`Settings profile, theme, source comparison and delete all ${viewport.name}`, async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
    });
    const page = await context.newPage();
    const email = `settings-${viewport.name}@example.test`;
    const reference = await browser.newPage({
      viewport: { width: viewport.width, height: viewport.height },
    });
    try {
      await register(page, "Settings Owner", email, "Designer");
      await login(page, email);
      await reference.goto(`file:///${source.replaceAll("\\", "/")}`, {
        waitUntil: "domcontentloaded",
      });
      await reference.evaluate((accountEmail) => {
        window.eval(
          `db.users[0].name='Settings Owner';db.users[0].jobTitle='Designer';db.users[0].email=${JSON.stringify(accountEmail)};enterAccount(db.users[0]);page='Settings';render()`,
        );
      }, email);
      if (viewport.name === "mobile") {
        await page.locator("#mobileMenu").click();
        await expect(page.locator("#mobileClose")).toBeFocused();
      }
      await page.locator('#nav button[data-page="Settings"]').click();
      await expect(page.locator("#heading")).toHaveText("Settings");
      await expect(page.locator("#new")).toBeHidden();
      await expect(page.locator("#workspace")).toBeHidden();
      await expect(page.locator("#settings")).toBeVisible();
      await expect(page.locator("#accountEmail")).toHaveText(email);
      await expect(page.locator("#username")).toHaveValue("Settings Owner");
      await expect(page.locator("#job")).toHaveValue("Designer");
      await expect(page.locator("#clear")).toHaveCSS(
        "color",
        "rgb(179, 77, 77)",
      );
      await capture(page, `settings-${viewport.name}-light`);
      await capture(reference, `settings-source-${viewport.name}-light`);
      page.once("dialog", (dialog) => dialog.accept());
      await page.locator("#clear").click();
      await expect(page.locator("#settingsMessage")).toHaveText(
        "All tasks deleted.",
      );
      await expect(page.locator("#clear")).toBeFocused();
      if (viewport.name === "mobile") await page.locator("#mobileMenu").click();
      await page.locator('#nav button[data-page="My Tasks"]').click();
      await capture(page, `settings-${viewport.name}-light-empty-list`);
      await page.locator("#new").click();
      await capture(page, `settings-${viewport.name}-light-editor`);
      await page.locator("#task-editor-title").fill("Light task");
      await page.locator("#task-editor-priority").selectOption("LOW");
      await page.locator("#task-editor-save").click();
      await page.locator("#task-editor-back").click();
      await expect(page.locator(".task-card.low")).toBeVisible();
      await capture(page, `settings-${viewport.name}-light-filled-list`);
      if (viewport.name === "mobile") await page.locator("#mobileMenu").click();
      await page.locator('#nav button[data-page="Settings"]').click();
      await page.locator("#username").fill("  ");
      await page.locator("#saveProfile").click();
      await expect(page.locator("#settingsMessage")).toContainText("required");
      await expect(page.locator("#settingsMessage")).toHaveCSS(
        "color",
        "rgb(179, 77, 77)",
      );
      await capture(page, `settings-${viewport.name}-light-validation`);
      await page.locator("#username").fill("Renamed Owner");
      await page.locator("#job").fill("Engineer");
      await page.locator("#saveProfile").click();
      await expect(page.locator("#settingsMessage")).toHaveText(
        "Profile saved.",
      );
      await expect(page.locator("#profile")).toContainText("Renamed Owner");
      await page.locator("#theme").click();
      await expect(page.locator("body")).toHaveClass(/dark/);
      await expect(page.locator("#clear")).toHaveCSS(
        "color",
        "rgb(239, 153, 153)",
      );
      await capture(page, `settings-${viewport.name}-dark`);
      await reference.evaluate(() =>
        window.eval(
          "db.users[0].name='Renamed Owner';db.users[0].jobTitle='Engineer';db.preferences.theme='dark';render()",
        ),
      );
      await capture(reference, `settings-source-${viewport.name}-dark`);
      await page.locator("#job").fill("  ");
      await page.locator("#saveProfile").click();
      await expect(page.locator("#settingsMessage")).toHaveCSS(
        "color",
        "rgb(239, 153, 153)",
      );
      await capture(page, `settings-${viewport.name}-dark-validation`);
      if (viewport.name === "mobile") await page.locator("#mobileMenu").click();
      await page.locator('#nav button[data-page="My Tasks"]').click();
      await capture(page, `settings-${viewport.name}-dark-empty-list`);
      await page.locator("#new").click();
      await capture(page, `settings-${viewport.name}-dark-editor`);
      await page.locator("#task-editor-title").fill("Theme task");
      await page.locator("#task-editor-priority").selectOption("HIGH");
      await page.locator("#task-editor-save").click();
      await page.locator("#task-editor-back").click();
      await expect(page.locator(".task-card.high")).toBeVisible();
      await capture(page, `settings-${viewport.name}-dark-filled-list`);
      await expect(
        page.locator(".task-title", { hasText: "Theme task" }),
      ).toBeVisible();
      await page.reload();
      await expect(page.locator("body")).toHaveClass(/dark/);
      await expect(page.locator("#profile")).toContainText("Renamed Owner");
      if (viewport.name === "mobile") await page.locator("#mobileMenu").click();
      await page.locator('#nav button[data-page="Settings"]').click();
      await expect(page.locator("#username")).toHaveValue("Renamed Owner");
      await expect(page.locator("#job")).toHaveValue("Engineer");
      const [saved] = await root.query(
        "SELECT name, job_title, theme FROM daily_test.accounts WHERE email_normalized = ?",
        [email],
      );
      expect(saved[0]).toMatchObject({
        name: "Renamed Owner",
        job_title: "Engineer",
        theme: "dark",
      });
      page.once("dialog", async (dialog) => {
        expect(dialog.message()).toBe("Permanently delete all tasks?");
        await dialog.accept();
      });
      await page.locator("#clear").click();
      await expect(page.locator("#settingsMessage")).toHaveText(
        "All tasks deleted.",
      );
      if (viewport.name === "mobile") await page.locator("#mobileMenu").click();
      await page.locator('#nav button[data-page="My Tasks"]').click();
      await expect(page.locator("#pager")).toContainText("0 tasks");
      await expect(page.locator("#tasks")).toContainText("No tasks match");
    } finally {
      await reference.close();
      await context.close();
      await removeDiscoveryFixtures([email]);
    }
  });
}

test("Settings result kinds preserve UI policy when success copy changes", async ({
  browser,
}) => {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  const email = "settings-copy@example.test";
  await page.route("**/settings/client.js", async (route) => {
    const response = await route.fetch();
    const body = (await response.text())
      .replace('"Profile saved."', '"Account details updated."')
      .replace('"All tasks deleted."', '"Task list cleared."');
    await route.fulfill({ response, body });
  });
  try {
    await register(page, "Copy Owner", email, "Designer");
    await login(page, email);
    await page.locator('#nav button[data-page="Settings"]').click();
    await page.locator("#username").fill("Updated Owner");
    await page.locator("#saveProfile").click();
    await expect(page.locator("#settingsMessage")).toHaveText(
      "Account details updated.",
    );
    await expect(page.locator("#settingsMessage")).not.toHaveClass(/danger/);
    await expect(page.locator("#username")).toHaveValue("Updated Owner");
    await page.locator("#theme").click();
    await expect(page.locator("body")).toHaveClass(/dark/);
    await expect(page.locator("#settingsMessage")).toBeEmpty();
    page.once("dialog", (dialog) => dialog.accept());
    await page.locator("#clear").click();
    await expect(page.locator("#settingsMessage")).toHaveText(
      "Task list cleared.",
    );
    await expect(page.locator("#settingsMessage")).not.toHaveClass(/danger/);
  } finally {
    await page.close();
    await removeDiscoveryFixtures([email]);
  }
});

test("Settings distinguishes server validation and a failed list refresh after Delete All", async ({
  browser,
}) => {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  const email = "settings-refresh@example.test";
  try {
    await register(page, "Refresh Owner", email, "Designer");
    await login(page, email);
    await page.locator("#new").click();
    await page.locator("#task-editor-title").fill("Refresh task");
    await page.locator("#task-editor-priority").selectOption("LOW");
    await page.locator("#task-editor-save").click();
    await page.locator("#task-editor-back").click();
    await expect(page.locator(".task-title")).toHaveText("Refresh task");
    await page.locator('#nav button[data-page="Settings"]').click();

    const validationResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/profile") &&
        response.request().method() === "PATCH",
    );
    await page.locator("#username").fill("X".repeat(161));
    await page.locator("#saveProfile").click();
    expect((await validationResponse).status()).toBe(400);
    await expect(page.locator("#settingsMessage")).toHaveText(
      "Periksa kembali data yang diisi.",
    );
    await expect(page.locator("#settingsMessage")).toHaveClass(/danger/);
    await expect(page.locator("#profile")).toContainText("Refresh Owner");

    await page.route("**/api/tasks?**", (route) =>
      route.fulfill({ status: 503, json: { error: "service_unavailable" } }),
    );
    const deleteResponse = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/tasks" &&
        response.request().method() === "DELETE",
    );
    page.once("dialog", (dialog) => dialog.accept());
    await page.locator("#clear").click();
    expect((await deleteResponse).status()).toBe(204);
    await expect(page.locator("#settingsMessage")).toHaveText(
      "Tasks were deleted, but the list could not be refreshed.",
    );
    await expect(page.locator("#settingsMessage")).toHaveClass(/danger/);
    const [rows] = await root.query(
      "SELECT COUNT(*) AS count FROM daily_test.tasks t JOIN daily_test.accounts a ON a.id=t.account_id WHERE a.email_normalized=?",
      [email],
    );
    expect(rows[0].count).toBe(0);
  } finally {
    await page.close();
    await removeDiscoveryFixtures([email]);
  }
});

test("Settings cancel, database failures, account isolation and logout use live sessions", async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  const alice = "settings-alice@example.test";
  const bob = "settings-bob@example.test";
  async function addTask(title, done = false) {
    await page.locator("#new").click();
    await page.locator("#task-editor-title").fill(title);
    await page.locator("#task-editor-priority").selectOption("LOW");
    await page.locator("#task-editor-save").click();
    await expect(page.locator("#task-editor-detail-title")).toHaveText(title);
    if (done) {
      await page.locator("#task-editor-status").click();
      await expect(page.locator("#task-editor-status")).toHaveText(
        "Move to To Do",
      );
    }
    await page.locator("#task-editor-back").click();
    await expect(page.locator(".task-title", { hasText: title })).toBeVisible();
  }
  try {
    await register(page, "Alice", alice, "Designer");
    await login(page, alice);
    await addTask("Alice todo");
    await addTask("Alice done", true);
    await expect(page.locator("#pager")).toContainText("2 tasks");
    await page.locator('#nav button[data-page="Settings"]').click();
    await page.locator("#theme").click();
    await expect(page.locator("body")).toHaveClass(/dark/);
    const cancelRequest = page
      .waitForRequest(
        (request) =>
          request.method() === "DELETE" &&
          new URL(request.url()).pathname === "/api/tasks",
        { timeout: 1000 },
      )
      .then(() => true)
      .catch(() => false);
    page.once("dialog", (dialog) => dialog.dismiss());
    await page.locator("#clear").click();
    await expect(page.locator("#clear")).toBeFocused();
    expect(await cancelRequest).toBe(false);
    await page.locator('#nav button[data-page="My Tasks"]').click();
    await expect(page.locator("#pager")).toContainText("2 tasks");
    await page.locator('#nav button[data-page="Settings"]').click();
    await root.query(
      "CREATE TRIGGER daily_test.fail_settings_profile BEFORE UPDATE ON daily_test.accounts FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'test failure'",
    );
    await page.locator("#username").fill("Failed name");
    await page.locator("#saveProfile").click();
    await expect(page.locator("#settingsMessage")).toContainText(
      "tidak tersedia",
    );
    await expect(page.locator("#profile")).toContainText("Alice");
    await root.query("DROP TRIGGER daily_test.fail_settings_profile");
    await root.query(
      "CREATE TRIGGER daily_test.fail_settings_clear BEFORE DELETE ON daily_test.tasks FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'test failure'",
    );
    page.once("dialog", (dialog) => dialog.accept());
    await page.locator("#clear").click();
    await expect(page.locator("#settingsMessage")).toContainText(
      "tidak tersedia",
    );
    await root.query("DROP TRIGGER daily_test.fail_settings_clear");
    const [before] = await root.query(
      "SELECT COUNT(*) AS count FROM daily_test.tasks t JOIN daily_test.accounts a ON a.id=t.account_id WHERE a.email_normalized=?",
      [alice],
    );
    expect(before[0].count).toBe(2);
    await page.locator("#settingsLogout").click();
    await expect(page.locator("#welcome")).toBeVisible();
    await expect(page.locator("body")).not.toHaveClass(/dark/);
    await expect(page.locator("#profile")).toBeEmpty();
    await register(page, "Bob", bob, "Writer");
    await login(page, bob);
    await expect(page.locator("body")).not.toHaveClass(/dark/);
    await addTask("Bob task");
    await page.locator('#nav button[data-page="Settings"]').click();
    page.once("dialog", (dialog) => dialog.accept());
    await page.locator("#clear").click();
    await expect(page.locator("#settingsMessage")).toHaveText(
      "All tasks deleted.",
    );
    const [rows] = await root.query(
      "SELECT a.email_normalized, COUNT(t.id) AS count FROM daily_test.accounts a LEFT JOIN daily_test.tasks t ON t.account_id=a.id WHERE a.email_normalized IN (?,?) GROUP BY a.email_normalized ORDER BY a.email_normalized",
      [alice, bob],
    );
    expect(rows.map((row) => [row.email_normalized, row.count])).toEqual([
      [alice, 2],
      [bob, 0],
    ]);
    await page.locator("#settingsLogout").click();
    await page.locator("#goLogin").click();
    await login(page, alice);
    await expect(page.locator("#pager")).toContainText("2 tasks");
    await expect(page.locator("#profile")).toContainText("Alice");
    await expect(page.locator("body")).toHaveClass(/dark/);
    await root.query(
      "UPDATE daily_test.sessions s JOIN daily_test.accounts a ON a.id=s.account_id SET s.revoked_at=CURRENT_TIMESTAMP(3) WHERE a.email_normalized=?",
      [alice],
    );
    await page.locator('#nav button[data-page="Settings"]').click();
    await page.locator("#theme").click();
    await expect(page.locator("#welcome")).toBeVisible();
    await expect(page.locator("body")).not.toHaveClass(/dark/);
    await expect(page.locator("#profile")).toBeEmpty();
  } finally {
    await root.query("DROP TRIGGER IF EXISTS daily_test.fail_settings_profile");
    await root.query("DROP TRIGGER IF EXISTS daily_test.fail_settings_clear");
    await context.close();
    await removeDiscoveryFixtures([alice, bob]);
  }
});
test("registration, login, reload, two accounts and sign-out use MySQL", async ({
  browser,
}) => {
  const alice = await browser.newContext();
  const bob = await browser.newContext();
  const a = await alice.newPage();
  const b = await bob.newPage();
  try {
    await a.goto(base);
    await expect(a.locator("#welcome")).toBeVisible();
    await expect(a.locator("#workspace")).toBeHidden();
    await register(a, "Alice", "alice@example.test", "Designer");
    const [stored] = await root.query(
      "SELECT name, email_normalized FROM daily_test.accounts",
    );
    expect(stored).toMatchObject([
      { name: "Alice", email_normalized: "alice@example.test" },
    ]);
    await a.locator("#loginEmail").fill("alice@example.test");
    await a.locator("#loginPassword").fill("wrong");
    await a.locator("#loginForm button.primary").click();
    await expect(a.locator("#authError")).toHaveText(
      "Email atau password tidak cocok.",
    );
    await expect(a.locator("#workspace")).toBeHidden();
    await login(a, "alice@example.test");
    await a.reload();
    await expect(a.locator("#profile")).toContainText("Alice");
    await register(b, "Bob", "bob@example.test", "Engineer");
    await login(b, "bob@example.test");
    await expect(b.locator("#profile")).toContainText("Bob");
    await expect(b.locator("#profile")).not.toContainText("Alice");
    await expect(a.locator("#profile")).not.toContainText("Bob");
    await a.locator("#logout").click();
    await expect(a.locator("#welcome")).toBeVisible();
    await a.goBack();
    await a.goto(base);
    await a.reload();
    await expect(a.locator("#workspace")).toBeHidden();
    await expect(b.locator("#profile")).toContainText("Bob");
    expect(await a.evaluate(() => localStorage.length)).toBe(0);
    const fresh = await browser.newPage();
    await fresh.goto(base);
    await expect(fresh.locator("#welcome")).toBeVisible();
    await expect(fresh.locator("#workspace")).toBeHidden();
    await fresh.close();
    const [accounts] = await root.query(
      "SELECT COUNT(*) AS count FROM daily_test.accounts",
    );
    expect(accounts[0].count).toBe(2);
  } finally {
    await alice.close();
    await bob.close();
  }
});

for (const viewport of [
  { name: "desktop", width: 1280, height: 800 },
  { name: "mobile", width: 390, height: 844 },
]) {
  test(`${viewport.name} live auth and empty shell`, async ({ browser }) => {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    try {
      await page.goto(base);
      await capture(page, `live-${viewport.name}-welcome`);
      await page.locator("#goLogin").click();
      await capture(page, `live-${viewport.name}-login`);
      await page.locator("#loginRegister").click();
      await capture(page, `live-${viewport.name}-register`);
      await page.locator("#regName").fill("Aditya");
      await page.locator("#regEmail").fill(`${viewport.name}@example.test`);
      await page.locator("#regJob").fill("Personal workspace");
      await page.locator("#regPassword").fill("A long test password 123");
      await page.locator("#regConfirm").fill("A different password 123");
      await page.locator("#registerForm button.primary").click();
      await expect(page.locator("#authError")).toHaveText(
        "Konfirmasi password tidak cocok.",
      );
      await capture(page, `live-${viewport.name}-error`);
      await page.locator("#regConfirm").fill("A long test password 123");
      await page.locator("#registerForm button.primary").click();
      await expect(page.locator("#loginForm")).toBeVisible();
      await login(page, `${viewport.name}@example.test`);
      await expect(page.locator("#heading")).toHaveText("My Tasks");
      await expect(page.locator("#tasks")).toHaveText(
        "No tasks match the current filters.",
      );
      await expect(
        page.locator('#nav button[data-page="Settings"]'),
      ).toHaveCount(1);
      await expect(page.locator("#settings")).toBeHidden();
      await expect(page.locator("#new")).toBeVisible();
      await expect(page.locator("#date")).toHaveText(
        await page.evaluate(() =>
          new Date().toLocaleDateString(undefined, {
            weekday: "long",
            month: "long",
            day: "numeric",
            year: "numeric",
          }),
        ),
      );
      await capture(page, `live-${viewport.name}-workspace`);
      if (viewport.name === "mobile") {
        await page.locator("#mobileMenu").click();
        await expect(page.locator("#mobileClose")).toBeFocused();
        await page.keyboard.press("Shift+Tab");
        await expect(page.locator("#logout")).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(page.locator("#mobileClose")).toBeFocused();
        await expect(page.locator("#sidebar")).toHaveCSS("transform", "none");
        await capture(page, "live-mobile-drawer");
        await page.keyboard.press("Escape");
        await expect(page.locator("#mobileMenu")).toBeFocused();
      }
    } finally {
      await context.close();
    }
  });
}

test("shared transport keeps account and task failure policy in Chromium", async ({
  browser,
}) => {
  const page = await browser.newPage();
  try {
    await register(
      page,
      "Transport Owner",
      "transport@example.test",
      "Designer",
    );
    await page.route("**/api/sessions", (route) =>
      route.fulfill({ status: 503, json: { error: "service_unavailable" } }),
    );
    await page.locator("#loginEmail").fill("transport@example.test");
    await page.locator("#loginPassword").fill("A long test password 123");
    await page.locator("#loginForm button.primary").click();
    await expect(page.locator("#authError")).toHaveText(
      "Layanan sedang tidak tersedia. Coba lagi nanti.",
    );
    await capture(page, "transport-account-http-error");
    await page.unroute("**/api/sessions");
    await page.route("**/api/sessions", (route) => route.abort());
    await page.locator("#loginForm button.primary").click();
    await expect(page.locator("#workspace")).toBeHidden();
    await expect(page.locator("#authError")).toHaveText(
      "Layanan sedang tidak tersedia. Coba lagi nanti.",
    );
    await page.unroute("**/api/sessions");
    await page.route(/\/api\/tasks\?/, (route) =>
      route.fulfill({ status: 200, body: "not json" }),
    );
    await login(page, "transport@example.test");
    await expect(page.locator("#taskError")).toHaveText(
      "Layanan tugas sedang tidak tersedia. Coba lagi nanti.",
    );
    await expect(page.locator(".task-title")).toHaveCount(0);
    await capture(page, "transport-task-invalid-body");
    await page.unroute(/\/api\/tasks\?/);
    await page.reload();
    await expect(page.locator("#tasks")).toHaveText(
      "No tasks match the current filters.",
    );
    await page.locator("#new").click();
    await page.locator("#task-editor-title").fill("Transport task");
    await page.locator("#task-editor-priority").selectOption("LOW");
    await page.route("**/api/tasks", (route) => route.abort());
    await page.locator("#task-editor-save").click();
    await expect(page.locator("#task-editor-error")).toContainText(
      "Layanan tugas sedang tidak tersedia",
    );
    await expect(page.locator("#task-editor-title")).toHaveValue(
      "Transport task",
    );
    await capture(page, "transport-task-network-error");
    await page.unroute("**/api/tasks");
    await page.locator("#task-editor-save").click();
    await expect(page.locator("#task-editor-detail-title")).toHaveText(
      "Transport task",
    );
    await page.route("**/api/profile", (route) =>
      route.fulfill({ status: 200, body: "" }),
    );
    await page.reload();
    await expect(page.locator("#welcome")).toBeVisible();
    await expect(page.locator("#authError")).toHaveText(
      "Layanan sedang tidak tersedia. Coba lagi nanti.",
    );
    await capture(page, "transport-profile-invalid-body");
  } finally {
    await page.close();
  }
});
test("duplicate, invalid and expired sessions, and database outage stay signed out", async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const aliceEmail = `session-alice-${randomBytes(5).toString("hex")}@example.test`;
  const bobEmail = `session-bob-${randomBytes(5).toString("hex")}@example.test`;
  let interrupted = false;
  try {
    await register(page, "Alice", aliceEmail, "Designer");
    await register(page, "Bob", bobEmail, "Designer");
    await page.goto(base);
    await page.locator("#goRegister").click();
    await page.locator("#regName").fill("Duplicate");
    await page.locator("#regEmail").fill(aliceEmail);
    await page.locator("#regJob").fill("Designer");
    await page.locator("#regPassword").fill("A long test password 123");
    await page.locator("#regConfirm").fill("A long test password 123");
    await page.locator("#registerForm button.primary").click();
    await expect(page.locator("#authError")).toHaveText(
      "Email sudah terdaftar. Silakan masuk.",
    );
    await expect(page.locator("#workspace")).toBeHidden();
    await context.addCookies([
      {
        name: "daily_session",
        value: "x".repeat(43),
        url: base,
      },
    ]);
    await page.reload();
    await expect(page.locator("#welcome")).toBeVisible();
    await expect(page.locator("#profile")).toBeEmpty();
    await page.locator("#goLogin").click();
    await login(page, bobEmail);
    await root.query(
      "UPDATE daily_test.sessions SET expires_at = DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 1 SECOND) WHERE account_id = (SELECT id FROM daily_test.accounts WHERE email_normalized = ?)",
      [bobEmail],
    );
    await page.reload();
    await expect(page.locator("#welcome")).toBeVisible();
    await expect(page.locator("#workspace")).toBeHidden();
    await interruptDatabase();
    interrupted = true;
    await page.locator("#goRegister").click();
    await page.locator("#regName").fill("Unavailable");
    await page.locator("#regEmail").fill("unavailable@example.test");
    await page.locator("#regJob").fill("Designer");
    await page.locator("#regPassword").fill("A long test password 123");
    await page.locator("#regConfirm").fill("A long test password 123");
    await page.locator("#registerForm button.primary").click();
    await expect(page.locator("#authError")).toHaveText(
      "Layanan sedang tidak tersedia. Coba lagi nanti.",
    );
    await expect(page.locator("#workspace")).toBeHidden();
  } finally {
    await context.close();
    if (interrupted) await resumeDatabase();
  }
});
