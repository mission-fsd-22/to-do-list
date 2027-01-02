/* global document, window */
import { test, expect } from "@playwright/test";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createApp } from "../src/app.js";

test("document error remains readable on desktop and mobile", async ({
  page,
}, testInfo) => {
  const server = createApp({ query: async () => [[{ alive: 1 }]] }).listen(
    0,
    "127.0.0.1",
  );
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  const evidence = process.env.DAILY_M7_04_EVIDENCE || testInfo.outputPath();
  await mkdir(evidence, { recursive: true });
  const observations = [];
  const violations = [];
  await page.exposeFunction("recordDocumentCspViolation", (directive) =>
    violations.push(directive),
  );
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) =>
      window.recordDocumentCspViolation(event.effectiveDirective),
    );
  });

  try {
    for (const viewport of [
      { name: "desktop", width: 1280, height: 800 },
      { name: "mobile", width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);
      const response = await page.goto(`${base}/unknown-document`);
      expect(response.status()).toBe(404);
      expect(response.headers()["content-security-policy"]).toContain(
        "style-src-attr 'none'",
      );
      await expect(
        page.getByRole("heading", { name: "Halaman tidak ditemukan" }),
      ).toBeVisible();
      await expect(
        page.getByText("Maaf, halaman yang kamu cari tidak tersedia."),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: "Kembali ke Daily" }),
      ).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow).toBe(false);
      const screenshot = `document-404-${viewport.name}.png`;
      await page.screenshot({
        path: join(evidence, screenshot),
        fullPage: true,
      });
      observations.push({
        viewport,
        status: response.status(),
        csp: response.headers()["content-security-policy"],
        overflow,
        screenshot,
      });
    }
    expect(violations).toEqual([]);
    await writeFile(
      join(evidence, "browser-observations.json"),
      JSON.stringify({ observations, violations }, null, 2),
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
