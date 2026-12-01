// Shared helpers for the Panora build / figure scripts (Playwright, Chromium).
import { chromium } from "playwright";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const r = (...p) => path.join(ROOT, ...p);
export const fileUrl = p => pathToFileURL(p).href;
export const TOOL = fileUrl(r("index.html"));

// GPU flags: use the real GPU through ANGLE when available (macOS: Metal); SwiftShader otherwise.
export async function launch(opts = {}) {
  return chromium.launch({
    headless: process.env.HEADED ? false : true,
    args: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=" + (process.platform === "darwin" ? "metal" : "swiftshader"), "--enable-unsafe-swiftshader"],
    ...opts,
  });
}
export async function newPage(browser, ctxOpts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, reducedMotion: "reduce", colorScheme: "dark", acceptDownloads: true, ...ctxOpts });
  const page = await ctx.newPage();
  page.on("pageerror", e => console.error("[pageerror]", e.message));
  page.on("console", m => { if (m.type() === "error") console.error("[console]", m.text()); });
  return { ctx, page };
}
export async function waitReady(page) {
  await page.waitForFunction(() => typeof window.panoraReadyAt === "number", null, { timeout: 120000 });
}
export async function waitIdle(page) {
  await page.waitForFunction(() => document.getElementById("busy").hidden, null, { timeout: 300000 });
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
}
export async function renderer(page) {
  return page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl2"); if (!gl) return "no WebGL2";
    const e = gl.getExtension("WEBGL_debug_renderer_info"); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  });
}
// Click "Download" in Panora's size dialog and save the file; returns {bytes, label}.
export async function confirmAndDownload(page, target) {
  await page.locator("#dlg.open").waitFor();
  const label = (await page.locator("#dlgTitle").textContent()).trim();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.locator("#dlg .acts button.primary").click()]);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  await dl.saveAs(target);
  return { bytes: fs.statSync(target).size, label };
}
export const MB = b => (b / 1048576).toFixed(2) + " MB";
