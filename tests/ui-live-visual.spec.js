/* global window, document, getComputedStyle */
import { test, expect } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  base,
  evidence,
  capture,
  removeDiscoveryFixtures,
  register,
  login,
  installLiveHarness,
} from "./support/live-harness.js";

installLiveHarness(test);

test("M6-06 enforced CSP and auth shell styles on live routes", async ({
  page,
}) => {
  test.setTimeout(120000);
  const violations = [];
  const responses = [];
  const styles = [];
  const assets = [];
  const assetFailures = [];
  const blockedProbes = [];
  const email = `csp-${randomBytes(5).toString("hex")}@example.test`;
  page.on("response", (response) => {
    if (response.url().includes("/vendor/quill/"))
      assets.push({ url: response.url(), status: response.status() });
  });
  await page.exposeFunction("recordCspViolation", (event) =>
    violations.push(event),
  );
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      window.recordCspViolation({
        directive: event.effectiveDirective,
        blockedURI: event.blockedURI,
        route: window.location.pathname,
        disposition: event.disposition,
      });
    });
  });
  const visit = async (route) => {
    const response = await page.goto(`${base}${route}`);
    responses.push({
      route,
      status: response.status(),
      reportOnly: response.headers()["content-security-policy-report-only"],
      enforced: response.headers()["content-security-policy"],
    });
    expect(responses.at(-1).status).toBe(200);
    expect(responses.at(-1).enforced).toContain("style-src-attr 'none'");
    expect(responses.at(-1).enforced).not.toMatch(/unsafe-inline|unsafe-eval/);
    expect(responses.at(-1).reportOnly).toBeUndefined();
  };
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await visit("/");
    await expect(page.locator("#welcome")).toBeVisible();
    styles.push(
      await page.evaluate(() => ({
        route: window.location.pathname,
        width: window.innerWidth,
        login: getComputedStyle(document.querySelector(".welcome-login"))
          .marginTop,
        register: getComputedStyle(document.querySelector(".welcome-register"))
          .marginTop,
        nav: getComputedStyle(document.querySelector(".workspace-nav")).display,
        inlineStyles: document.querySelectorAll("#app [style]").length,
      })),
    );
    expect(styles.at(-1)).toMatchObject({
      login: "24px",
      register: "10px",
      nav: "contents",
      inlineStyles: 0,
    });
    await capture(page, "m6-02-welcome-390-light");
    await page.locator("#goRegister").click();
    await capture(page, "m6-02-register-390-light");
    await page.locator("#registerBack").click();
    await page.setViewportSize({ width: 1440, height: 900 });
    await capture(page, "m6-02-welcome-1440-light");
    await page.locator("#goLogin").click();
    await page.locator("#loginEmail").fill("missing@example.test");
    await page.locator("#loginPassword").fill("invalid password");
    await page.locator("#loginForm button.primary").click();
    await expect(page.locator("#authError")).not.toBeEmpty();
    await capture(page, "m6-02-login-error-1440-light");
    await register(page, "CSP Owner", email, "Planner");
    await login(page, email);
    await expect(page.locator(".task-card")).toHaveCount(0);
    styles.push(
      await page.evaluate(() => ({
        route: window.location.pathname,
        width: window.innerWidth,
        nav: getComputedStyle(document.querySelector(".workspace-nav")).display,
        inlineStyles: document.querySelectorAll("#app [style]").length,
      })),
    );
    expect(styles.at(-1)).toMatchObject({
      nav: "contents",
      inlineStyles: 0,
    });
    await capture(page, "m6-02-shell-1440-light");
    await page.locator('#nav [data-page="Settings"]').click();
    await expect(page.locator("#settings")).toBeVisible();
    await page.locator("#theme").click();
    await capture(page, "m6-02-settings-1440-dark");
    await page.setViewportSize({ width: 701, height: 900 });
    await capture(page, "m6-02-shell-701-dark");
    await page.setViewportSize({ width: 700, height: 900 });
    await page.locator("#mobileMenu").click();
    await capture(page, "m6-02-drawer-700-dark");
    await page.locator('#nav [data-page="My Tasks"]').click();
    await page.locator("#new").click();
    await expect(page).toHaveURL(/\/new$/);
    await visit("/new");
    await page.locator("#task-editor-save").click();
    await expect(page.locator("#task-editor-error")).not.toBeEmpty();
    await page
      .locator("#task-editor-title")
      .fill("<img src=x onerror=alert(1)>");
    await page.locator("#task-editor-priority").selectOption("LOW");
    const pastDay = await page.evaluate(() => {
      const day = new Date();
      day.setDate(day.getDate() - 1);
      return [
        day.getFullYear(),
        String(day.getMonth() + 1).padStart(2, "0"),
        String(day.getDate()).padStart(2, "0"),
      ].join("-");
    });
    await page.locator("#task-editor-start").fill(pastDay);
    await page.locator("#task-editor-due").fill(pastDay);
    await page.locator("#task-editor-content .ql-editor").fill("Safe detail");
    await page.locator("#task-editor-content .ql-editor").click();
    await page.keyboard.press("ControlOrMeta+A");
    await page.locator("#task-editor-ribbon .ql-bold").click();
    await expect(
      page.locator("#task-editor-content .ql-editor strong"),
    ).toContainText("Safe detail");
    await page.locator('#task-editor-ribbon .ql-list[value="check"]').click();
    await page.locator('#task-editor-ribbon [data-action="divider"]').click();
    await page.locator("#task-editor-save").click();
    await expect(page).toHaveURL(
      /\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    const id = page.url().split("/").at(-1);
    await expect(page.locator("#task-editor-detail-title")).toHaveText(
      "<img src=x onerror=alert(1)>",
    );
    await expect(page.locator(".task-detail img")).toHaveCount(0);
    await expect(page.locator(".task-detail-badges .overdue")).toHaveText(
      "Overdue",
    );
    await capture(page, "m6-06-detail-700-dark");
    const badgeColors = [
      await page
        .locator(".task-detail-badges .overdue")
        .evaluate((element) => ({
          theme: "dark",
          consumer: "detail",
          background: getComputedStyle(element).backgroundColor,
          color: getComputedStyle(element).color,
        })),
    ];
    await expect(page.locator(".task-detail .ql-editor")).toHaveAttribute(
      "contenteditable",
      "false",
    );
    await page.locator("#task-editor-back").click();
    await expect(page.locator(".task-card")).toHaveCount(1);
    await expect(page.locator(".task-card .overdue")).toHaveText("Overdue");
    await capture(page, "m6-06-list-700-dark");
    badgeColors.push(
      await page.locator(".task-card .overdue").evaluate((element) => ({
        theme: "dark",
        consumer: "card",
        background: getComputedStyle(element).backgroundColor,
        color: getComputedStyle(element).color,
      })),
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('#nav [data-page="Settings"]').click();
    await page.locator("#theme").click();
    await page.locator('#nav [data-page="My Tasks"]').click();
    await expect(page.locator(".task-card .overdue")).toHaveText("Overdue");
    await capture(page, "m6-06-list-1440-light");
    badgeColors.push(
      await page.locator(".task-card .overdue").evaluate((element) => ({
        theme: "light",
        consumer: "card",
        background: getComputedStyle(element).backgroundColor,
        color: getComputedStyle(element).color,
      })),
    );
    await visit(`/${id}`);
    badgeColors.push(
      await page
        .locator(".task-detail-badges .overdue")
        .evaluate((element) => ({
          theme: "light",
          consumer: "detail",
          background: getComputedStyle(element).backgroundColor,
          color: getComputedStyle(element).color,
        })),
    );
    await capture(page, "m6-06-detail-1440-light");
    for (const theme of ["dark", "light"]) {
      const [detail, card] = badgeColors.filter((item) => item.theme === theme);
      expect(detail.background).toBe(card.background);
      expect(detail.color).toBe(card.color);
    }
    await page.locator("#task-editor-edit").click();
    await visit(`/${id}/edit`);
    await page.locator("#task-editor-title").fill("Dirty title");
    await page.locator("#task-editor-cancel").click();
    await expect(page.locator(".task-confirmation")).toBeVisible();
    await page.getByRole("button", { name: "Tetap di sini" }).click();
    await page.locator("#task-editor-cancel").click();
    await page.getByRole("button", { name: "Keluar tanpa menyimpan" }).click();
    await page.locator("#task-editor-delete").click();
    await expect(page.locator(".task-confirmation")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    const brokenAssetPage = await page.context().newPage();
    await brokenAssetPage.exposeFunction("recordCspViolation", (event) =>
      violations.push(event),
    );
    await brokenAssetPage.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", (event) => {
        window.recordCspViolation({
          directive: event.effectiveDirective,
          blockedURI: event.blockedURI,
          route: window.location.pathname,
          disposition: event.disposition,
        });
      });
    });
    brokenAssetPage.on("requestfailed", (request) => {
      if (request.url().includes("/vendor/quill/"))
        assetFailures.push({ url: request.url(), failure: request.failure() });
    });
    await brokenAssetPage.route("**/vendor/quill/quill.js", (route) =>
      route.abort(),
    );
    await brokenAssetPage.goto(`${base}/${id}/edit`);
    await expect(brokenAssetPage.locator("#task-editor-error")).not.toBeEmpty();
    await brokenAssetPage.close();
    expect(
      assets.some(
        (asset) =>
          asset.url.endsWith("quill.js") && [200, 304].includes(asset.status),
      ),
    ).toBe(true);
    expect(
      assets.some(
        (asset) =>
          asset.url.endsWith("quill.snow.css") &&
          [200, 304].includes(asset.status),
      ),
    ).toBe(true);
    expect(assetFailures.some((asset) => asset.url.endsWith("quill.js"))).toBe(
      true,
    );
    const unknown = await page.request.get(`${base}/missing.js`);
    expect(unknown.status()).toBe(404);
    expect(unknown.headers()["content-security-policy"]).toBeUndefined();
    expect(violations).toEqual([]);
    await page.evaluate(() => {
      const inline = document.createElement("script");
      inline.textContent = "window.__cspInlineRan = true";
      document.head.append(inline);
      const external = document.createElement("script");
      external.src = "https://example.invalid/forbidden.js";
      document.head.append(external);
    });
    await expect
      .poll(
        () =>
          violations.filter((event) => event.disposition === "enforce").length,
      )
      .toBeGreaterThanOrEqual(2);
    blockedProbes.push(...violations);
    expect(await page.evaluate(() => window.__cspInlineRan)).toBeUndefined();
    expect(blockedProbes.some((event) => event.blockedURI === "inline")).toBe(
      true,
    );
    expect(
      blockedProbes.some((event) =>
        event.blockedURI.startsWith("https://example.invalid"),
      ),
    ).toBe(true);
    if (evidence)
      await writeFile(
        resolve(evidence, "m6-02-csp-observation.json"),
        JSON.stringify(
          {
            responses,
            styles,
            assets,
            assetFailures,
            badgeColors,
            legitimateViolations: [],
            blockedProbes,
          },
          null,
          2,
        ),
      );
  } finally {
    await removeDiscoveryFixtures([email]);
  }
});
