// End-to-end run for the paper: opens Panora, loads the demo, plays it to completion, exports it,
// reopens the export and plays it again, checks mobile pinch/gyro UI, opens the 3DVista migration,
// runs accessibility checks, measures sizes and load times. Screenshots -> ./figures, numbers -> figures/measurements.json
// Run after `npm run demo` (and `npm run migrate` for the migration figures): npm run figures
import fs from "node:fs";
import { createRequire } from "node:module";
import { launch, newPage, TOOL, r, fileUrl, waitReady, waitIdle, confirmAndDownload, renderer, MB } from "./lib.mjs";

const require = createRequire(import.meta.url);
const AXE = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const FIG = r("figures"), OUT = r("test-output");
fs.mkdirSync(FIG, { recursive: true }); fs.mkdirSync(OUT, { recursive: true });
const DEMO_JSON = r("demo", "trinity-mission.panora.json");
const MIG_JSON = r("migrated", "ranch-3dvista.panora.json");
const M = { date: new Date().toISOString(), checks: [] };
let failures = 0;
const check = (name, ok, detail = "") => { M.checks.push({ name, ok: !!ok, detail }); if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`); };
const shot = async (page, name, opts = {}) => { if (!name) return; await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))); await page.screenshot({ path: `${FIG}/${name}.png`, ...opts }); console.log("      figure", name); };
const proj = page => page.evaluate(() => { const p = window.Panora.project; return { cur: window.Panora.current, scenes: p.scenes.map(s => ({ id: s.id, name: s.name, hotspots: s.hotspots.map(h => ({ id: h.id, type: h.type, title: h.title, yaw: h.yaw, pitch: h.pitch, target: h.target, correct: h.correct })) })) }; });
const curScene = async page => { const p = await proj(page); return p.scenes.find(s => s.id === p.cur); };
async function axe(page, label) {
  await page.addScriptTag({ content: AXE });
  const res = await page.evaluate(async () => { const r = await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
    return { violations: r.violations.map(v => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length, targets: v.nodes.slice(0, 3).map(n => n.target.join(" ")) })), passes: r.passes.length, incomplete: r.incomplete.map(v => v.id) }; });
  (M.axe ||= {})[label] = res;
  check(`axe WCAG 2.2 AA: ${label}`, res.violations.length === 0, res.violations.map(v => `${v.id} (${v.nodes})`).join(", ") || `${res.passes} rules passed`);
}
async function openJson(page, file) {
  await page.setInputFiles("#fOpen", file); await page.waitForFunction(() => window.Panora.project.scenes.length > 0 && document.getElementById("busy").hidden, null, { timeout: 300000 }); await waitIdle(page);
}
async function clickInView(page, title, typeName = "Go to") {
  const h = (await curScene(page)).hotspots.find(h => h.title === title);
  await page.evaluate(({ yaw, pitch }) => window.Panora.lookAt(yaw, Math.max(-20, Math.min(20, pitch))), h);
  const btn = page.locator(`#overlay .hs[aria-label^="${typeName}: ${title}"]`);
  await btn.waitFor({ state: "visible" }); await btn.click();
}
async function closeDialog(page) { await page.locator("#dlg .x").click(); await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))); }

// Plays a loaded project to completion as a visitor would: content hotspots via the in-view buttons or the
// points-of-interest list, scene changes by clicking the link hotspots in the view. Returns number of goals completed.
async function playThrough(page, figs) {
  const plan = await proj(page);
  const byId = Object.fromEntries(plan.scenes.map(s => [s.id, s]));
  const visited = new Set(); let goalsDone = 0, quizWrongShown = false;
  await page.evaluate(() => window.Panora.journal(true));     // the journal (points of interest) starts closed
  for (let guard = 0; guard < 40; guard++) {
    const s = byId[(await proj(page)).cur]; visited.add(s.id);
    if (figs && guard === 0) await shot(page, figs.first);
    for (const h of s.hotspots.filter(h => h.type !== "scene")) {
      if (h.type === "info" || guard % 2 === 0) await page.locator(`#poiList button[data-id="${h.id}"]`).click();   // list (keyboard-friendly path)
      else await clickInView(page, h.title, h.type === "clue" ? "Clue" : "Question");                               // direct click in the 360° view
      await page.locator("#dlg.open").waitFor();
      if (h.type === "quiz") {
        if (!quizWrongShown) { await page.locator(`#dlg .opts button[data-i="${(h.correct + 1) % 3}"]`).click(); quizWrongShown = true; if (figs) await shot(page, figs.quizWrong); }
        await page.locator(`#dlg .opts button[data-i="${h.correct}"]`).click();
        if (figs) await shot(page, figs.quizRight);
      }
      if (figs && h.type === "info" && !figs._info) { figs._info = 1; await shot(page, figs.info); }
      if (figs && h.type === "clue" && !figs._clue) { figs._clue = 1; await shot(page, figs.clue); }
      if (h.type === "clue" || h.type === "quiz") goalsDone++;
      await closeDialog(page);
      if (await page.locator("#dlg.open").count()) {               // completion dialog
        if (figs) await shot(page, figs.complete);
        return { goalsDone, completed: true, visited: visited.size };
      }
    }
    // go to the first linked scene not yet visited (or any link)
    const links = s.hotspots.filter(h => h.type === "scene" && h.target);
    const next = links.find(l => !visited.has(l.target)) || links[0];
    if (!next) break;
    await clickInView(page, next.title, "Go to");
    await page.waitForFunction(t => window.Panora.current === t, next.target); await waitIdle(page);
    if (figs && !figs._scene2) { figs._scene2 = 1; await shot(page, figs.scene2); }
  }
  return { goalsDone, completed: false, visited: visited.size };
}

const browser = await launch();
M.renderer = await (async () => { const { page, ctx } = await newPage(browser); await page.goto(TOOL); await waitReady(page); const x = await renderer(page); await ctx.close(); return x; })();
console.log("renderer:", M.renderer);

/* ---------- 1. editor with the demo project ---------- */
{
  const { ctx, page } = await newPage(browser);
  await page.goto(TOOL); await waitReady(page);
  await axe(page, "editor (built-in sample)");
  await openJson(page, DEMO_JSON);
  const p = await proj(page);
  check("demo opens in the editor", p.scenes.length === 5, `${p.scenes.length} scenes, ${p.scenes.reduce((a, s) => a + s.hotspots.length, 0)} hotspots`);
  const entrance = p.scenes.find(s => s.name === "Church entrance");
  await page.click(`#scenes .scene[data-id="${entrance.id}"]`); await waitIdle(page);
  await page.click(`#hsList button[data-id="${entrance.hotspots.find(h => h.title === "Donor plaque").id}"]`); await waitIdle(page);
  await shot(page, "fig01_editor_overview");
  const nave = p.scenes.find(s => s.name === "Nave");
  await page.click(`#scenes .scene[data-id="${nave.id}"]`); await waitIdle(page);
  await page.click(`#hsList button[data-id="${nave.hotspots.find(h => h.type === "quiz").id}"]`); await waitIdle(page);
  await shot(page, "fig02_editor_quiz_hotspot");
  await axe(page, "editor (demo, quiz hotspot selected)");

  // import progress indicator with a full-size original photograph
  await page.click("#bNew"); await page.click("#dlg .acts button.primary"); await page.waitForTimeout(3100);
  const orig = r("Ranch Game", "Ranch 3DVista copy", "20.JPG");
  if (fs.existsSync(orig)) {
    await page.click("#tabProject"); await page.selectOption("#pRes", "8192"); await page.click("#tabScenes");
    const t = Date.now();
    await page.setInputFiles("#fScenes", orig);
    await page.locator("#busy:not([hidden])").waitFor({ timeout: 10000 });
    await shot(page, "fig03_import_progress");
    await page.waitForFunction(() => window.Panora.project.scenes.length === 1); await waitIdle(page);
    M.importOriginal = { file: "20.JPG", inputBytes: fs.statSync(orig).size, ms: Date.now() - t, ...(await page.evaluate(() => { const s = window.Panora.project.scenes[0]; return { source: s.source, vfov: s.vfov, outputBytes: Math.round(s.image.length * 3 / 4) }; })) };
    check("import of a 20 MB, 8336 px partial panorama", M.importOriginal.vfov < 90, `${M.importOriginal.ms} ms, vertical coverage ${M.importOriginal.vfov}°`);
    await shot(page, "fig04_partial_panorama_imported");
  }
  await ctx.close();
}

/* ---------- 1b. robustness fixes from the review ---------- */
{
  const { ctx, page } = await newPage(browser);
  await page.goto(TOOL); await waitReady(page);
  // a hostile project file must not run script (ids and types are whitelisted on load)
  const evil = { title: "x", scenes: [{ id: '"><img src=x onerror="window.__pwned=1">', name: "<b>a</b>", image: await page.evaluate(() => window.Panora.project.scenes[0].image),
    hotspots: [{ type: '<img src=x onerror="window.__pwned=2">', title: "t", yaw: 0, pitch: 0 }, { type: "scene", target: '"><svg onload="window.__pwned=3">', title: "go", yaw: 10, pitch: 0 }] }] };
  const f = `${OUT}/evil.panora.json`; fs.writeFileSync(f, JSON.stringify(evil));
  await openJson(page, f); await page.click("#bPlay"); await page.click("#dlg .acts button.primary"); await waitIdle(page);
  check("hostile project file cannot run script (XSS)", await page.evaluate(() => !window.__pwned && window.Panora.project.scenes[0].hotspots[0].type === "info"));
  await page.click("#bEdit");
  // rapid scene switching: the last request wins
  await openJson(page, DEMO_JSON);
  const ids = await page.evaluate(() => window.Panora.project.scenes.map(s => s.id));
  await page.evaluate(([a, b]) => { window.Panora.goScene(a); window.Panora.goScene(b); }, [ids[3], ids[1]]);
  await page.waitForFunction(id => window.Panora.current === id, ids[1]); await waitIdle(page); await page.waitForTimeout(300);
  check("rapid scene switching: the last request wins", await page.evaluate(id => window.Panora.current === id, ids[1]));
  // keyboard: activating a scene link keeps focus on the page (on the view), not lost to <body>
  await page.click("#bPlay"); await page.click("#dlg .acts button.primary"); await waitIdle(page);
  const link = (await curScene(page)).hotspots.find(h => h.type === "scene");
  await page.evaluate(({ yaw, pitch }) => window.Panora.lookAt(yaw, Math.max(-20, Math.min(20, pitch))), link);
  await page.locator(`#overlay .hs[aria-label^="Go to: ${link.title}"]`).focus(); await page.keyboard.press("Enter");
  await page.waitForFunction(t => window.Panora.current === t, link.target); await waitIdle(page);
  check("focus after a scene change goes to the view (not lost)", await page.evaluate(() => document.activeElement.id === "gl"));
  // quiz: focus stays on the chosen answer so the feedback is heard
  const nave = (await proj(page)).scenes.find(s => s.name === "Nave");
  await page.evaluate(id => window.Panora.goScene(id), nave.id); await waitIdle(page);
  const q = nave.hotspots.find(h => h.type === "quiz");
  await page.evaluate(() => window.Panora.journal(true));
  await page.click(`#poiList button[data-id="${q.id}"]`); await page.locator("#dlg.open").waitFor();
  await page.locator(`#dlg .opts button[data-i="${q.correct}"]`).focus(); await page.keyboard.press("Enter");
  check("quiz: focus stays on the chosen answer, marked correct", await page.evaluate(() => { const a = document.activeElement; return a.closest(".opts") && a.classList.contains("right") && /correct/.test(a.textContent); }));
  await ctx.close();
}

/* ---------- 2. play the demo in the editor, end to end ---------- */
{
  const { ctx, page } = await newPage(browser);
  await page.goto(TOOL); await waitReady(page); await openJson(page, DEMO_JSON);
  await page.click("#bPlay"); await page.locator("#dlg.open").waitFor(); await waitIdle(page);
  await shot(page, "fig05_play_intro");
  await axe(page, "play mode, intro dialog");
  // focus trap: Tab and Shift+Tab never leave the dialog
  let inside = true; for (let i = 0; i < 6; i++) { await page.keyboard.press(i % 3 === 2 ? "Shift+Tab" : "Tab"); inside &&= await page.evaluate(() => !!document.activeElement.closest("#dlg")); }
  check("dialog focus trap (Tab / Shift+Tab stay in dialog)", inside);
  await page.keyboard.press("Escape");
  check("Escape closes dialog and focus returns to the page", await page.evaluate(() => !document.getElementById("dlg").classList.contains("open") && !document.activeElement.closest("#dlg") && document.activeElement !== document.body), await page.evaluate(() => document.activeElement.id || document.activeElement.tagName));
  // keyboard order in play mode
  await page.evaluate(() => window.Panora.journal(true));
  await page.focus(".skip");
  const order = [await page.evaluate(() => document.activeElement.textContent.trim())]; for (let i = 0; i < 14; i++) { await page.keyboard.press("Tab"); order.push(await page.evaluate(() => { const a = document.activeElement; return a.closest("#poiList") ? "POI: " + a.textContent.trim() : (a.id || a.getAttribute("aria-label") || a.textContent.trim().slice(0, 40)); })); }
  M.tabOrderPlay = order;
  check("keyboard order: skip link → viewer → hotspots → journal → points of interest", /Skip/.test(order[0]) && order.indexOf("gl") > 0 && order.findIndex(o => /^(Information|Clue|Go to)/.test(o)) > order.indexOf("gl") && order.findLastIndex(o => /^POI: /.test(o)) > order.findIndex(o => /^(Information|Clue|Go to)/.test(o)), order.join(" | "));
  const anim = async () => page.evaluate(() => getComputedStyle(document.querySelector("#overlay .hs"), "::before").animationName);
  check("reduced motion: hotspot pulse disabled", (await anim()) === "none");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  check("no reduced-motion preference: transitions run", await page.evaluate(() => getComputedStyle(document.getElementById("veil")).transitionDuration !== "0s"));
  await page.emulateMedia({ reducedMotion: "reduce" });
  // display and accessibility settings: every option changes the page, Reset restores defaults
  await page.click("#bA11y"); await page.locator("#pref_theme").waitFor();
  check("settings dialog opens with focus on its first control", await page.evaluate(() => document.activeElement.id === "pref_theme"));
  await axe(page, "display and accessibility settings dialog");
  await page.selectOption("#pref_text", "200"); await page.selectOption("#pref_theme", "light");
  for (const k of ["motion", "contrast", "bighs", "readable", "spacing"]) await page.check(`[data-pref="${k}"]`);
  await page.uncheck('[data-pref="labels"]');
  const st = await page.evaluate(() => { const r = document.documentElement, c = r.classList; return { fs: parseFloat(getComputedStyle(r).fontSize), theme: r.dataset.theme, hc: r.dataset.contrast, rm: c.contains("rm"), big: c.contains("bighs"), rd: c.contains("readable"), sp: c.contains("spacing"), nl: c.contains("nolabels"), saved: JSON.parse(localStorage.getItem("panora-ui")) }; });
  M.settings = st;
  check("settings: text size 200% doubles the root font size", st.fs === 30, `${st.fs}px`);
  check("settings: appearance, contrast, motion, hotspot size, labels, font and spacing all apply and persist", st.theme === "light" && st.hc === "high" && st.rm && st.big && st.rd && st.sp && st.nl && st.saved.text === 200 && st.saved.motion === true);
  await shot(page, "fig05b_settings_dialog");
  await page.click("#dlg .acts button:not(.primary)");   // Reset preferences
  check("settings: Reset restores the defaults", await page.evaluate(() => { const r = document.documentElement; return parseFloat(getComputedStyle(r).fontSize) === 15 && !r.dataset.contrast && !r.classList.contains("rm"); }));
  await page.click("#dlg .acts button.primary");
  // guided tour from the welcome dialog: steps through with the keyboard, then focus comes back
  await page.click("#bPlay"); await page.locator("#dlg.open").waitFor(); await page.click("#dlg .acts button:not(.primary)"); await page.locator("#tour .tcard").waitFor();
  const nSteps = await page.locator("#tour .tdots i").count();
  await shot(page, "fig05c_guided_tour");
  for (let k = 0; k < nSteps; k++) await page.keyboard.press("Enter");
  check("guided tour: all steps by keyboard, then it closes", nSteps >= 5 && await page.locator("#tour").count() === 0, `${nSteps} steps`);
  await axe(page, "play mode after the guided tour");
  await page.click("#bPlay"); await page.locator("#dlg.open").waitFor(); await page.click("#dlg .acts button.primary"); await waitIdle(page);   // restart cleanly
  const res = await playThrough(page, { first: "fig06_play_first_scene", info: "fig07_play_info_panel", clue: "fig08_play_clue", scene2: "fig09_play_scene_link", quizWrong: "fig10_play_quiz_wrong", quizRight: "fig11_play_quiz_correct", complete: "fig12_play_complete" });
  check("demo played to completion in the editor", res.completed, `${res.goalsDone} goals, ${res.visited} scenes visited`);
  const snd = await page.evaluate(() => window.Panora.sounds);
  check("sound effects play at the key moments", ["clue", "wrong", "right", "complete"].every(n => snd.includes(n)), [...new Set(snd)].join(", "));
  await axe(page, "play mode, completion dialog");
  await closeDialog(page);
  await page.click("#bSound");
  check("speaker button mutes sound effects", await page.evaluate(() => document.getElementById("bSound").getAttribute("aria-pressed") === "false" && JSON.parse(localStorage.getItem("panora-ui")).sound === false));
  await page.click("#bSound");

  /* ---------- 3. export ---------- */
  await page.click("#bEdit"); await page.click("#bExport");
  await page.locator("#dlg.open").waitFor();
  const shown = +(await page.locator("#exportSize").getAttribute("data-bytes"));
  await shot(page, "fig13_export_size_readout");
  const exp = await confirmAndDownload(page, `${OUT}/trinity-mission-export.html`);
  check("export size readout equals downloaded file size", shown === exp.bytes, `${MB(shown)} shown, ${MB(exp.bytes)} on disk`);
  M.demoExport = { bytes: exp.bytes };
  // the export is its own editable source: reopen the .html in the editor and compare with the original project
  const before = await page.evaluate(() => JSON.stringify(window.Panora.project));
  await openJson(page, `${OUT}/trinity-mission-export.html`);
  const after = await page.evaluate(() => JSON.stringify(window.Panora.project));
  check("exported HTML reopens in the editor with an identical project", before === after, `${(after.length / 1048576).toFixed(2)} MB of project data`);
  await ctx.close();
}

/* ---------- 4. reopen the export and play it ---------- */
{
  const { ctx, page } = await newPage(browser);
  await page.goto(fileUrl(`${OUT}/trinity-mission-export.html`)); await waitReady(page); await waitIdle(page);
  check("export opens in play-only mode (no editor controls)", await page.evaluate(() => !document.querySelector("#bExport, #bEdit, #bAddScenes")));
  await shot(page, "fig14_export_intro");
  await axe(page, "exported file, intro dialog");
  await page.click("#dlg .acts button.primary"); await waitIdle(page);
  const res = await playThrough(page, { first: "fig15_export_play", complete: "fig16_export_complete" });
  check("exported file played to completion", res.completed, `${res.goalsDone} goals, ${res.visited} scenes visited`);
  const net = await page.evaluate(() => performance.getEntriesByType("resource").filter(e => !e.name.startsWith("data:") && !e.name.startsWith("blob:")).map(e => e.name));
  check("export makes no external requests", net.length === 0, net.join(", ") || "0 requests");
  await ctx.close();
}

/* ---------- 4b. the view never shows beyond the top or bottom of a partial panorama ---------- */
{
  const { ctx, page } = await newPage(browser);
  await page.goto(fileUrl(`${OUT}/trinity-mission-export.html`)); await waitReady(page); await page.click("#dlg .acts button.primary"); await waitIdle(page);
  const r = await page.evaluate(async () => { const out = [];
    for (const s of window.Panora.project.scenes) { await window.Panora.goScene(s.id);
      for (const [p, f] of [[89, 100], [-89, 100], [89, 30], [-89, 30]]) { window.Panora.lookAt(0, p); const k = new KeyboardEvent("keydown", { key: f > 50 ? "-" : "+" }); for (let i = 0; i < 20; i++) document.getElementById("gl").dispatchEvent(k);
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); const v = window.Panora.view; out.push(Math.abs(v.pitch) + v.fov / 2 <= s.vfov / 2 + 0.01); } }
    return out; });
  check("tilt and zoom stay inside every photo (no smeared edges)", r.every(Boolean), `${r.filter(Boolean).length}/${r.length} extreme views inside`);
  await ctx.close();
}

/* ---------- 5. mobile: touch layout, pinch zoom, motion button ---------- */
{
  const { ctx, page } = await newPage(browser, { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, permissions: ["accelerometer", "gyroscope", "magnetometer"] });
  await page.goto(fileUrl(`${OUT}/trinity-mission-export.html`)); await waitReady(page);
  await page.click("#dlg .acts button.primary"); await waitIdle(page);
  check("motion (gyroscope) button offered on touch devices", await page.locator("#bGyro").isVisible());
  await page.click("#jToggle"); await page.waitForTimeout(450); await page.evaluate(() => document.activeElement.blur());
  check("journal with points of interest opens on phones", await page.locator("#poiList button").first().isVisible());
  await shot(page, "fig17_mobile_play");
  await page.click("#jToggle");   // close the journal again so the pinch lands on the 360° view
  const cdp = await ctx.newCDPSession(page);
  const box = await page.locator("#gl").boundingBox(), cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const fov0 = (await page.evaluate(() => window.Panora.view)).fov;
  const tp = d => [{ x: cx - d, y: cy, id: 1 }, { x: cx + d, y: cy, id: 2 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: tp(40) });
  for (let d = 40; d <= 150; d += 10) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: tp(d) });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  const fov1 = (await page.evaluate(() => window.Panora.view)).fov;
  M.pinch = { fovBefore: fov0, fovAfter: fov1 };
  check("pinch-out zooms in (field of view decreases)", fov1 < fov0 - 5, `fov ${fov0.toFixed(1)}° → ${fov1.toFixed(1)}°`);
  await shot(page, "fig18_mobile_after_pinch");
  // simulated device orientation: turn the phone 90° to the left
  await page.click("#bGyro");
  await page.waitForFunction(() => document.getElementById("bGyro").getAttribute("aria-pressed") === "true");   // permission prompt resolves asynchronously
  const yawAfterTurn = await page.evaluate(async () => {
    const fire = (a, b, g) => dispatchEvent(Object.assign(new Event("deviceorientation"), { alpha: a, beta: b, gamma: g }));
    fire(0, 90, 0); await new Promise(r => setTimeout(r, 50)); const y0 = window.Panora.view.yaw;
    fire(90, 90, 0); await new Promise(r => setTimeout(r, 50)); return ((window.Panora.view.yaw - y0 + 540) % 360) - 180;
  });
  check("device-orientation look-around: turning the phone left turns the view left", Math.abs(yawAfterTurn + 90) < 1, `Δyaw ${yawAfterTurn.toFixed(1)}°`);
  await ctx.close();
}

/* ---------- 6. 3DVista migration ---------- */
if (fs.existsSync(MIG_JSON)) {
  const { ctx, page } = await newPage(browser);
  await page.goto(TOOL); await waitReady(page);
  const t = Date.now(); await openJson(page, MIG_JSON); M.migratedOpenMs = Date.now() - t;
  const p = await proj(page);
  check("migrated 3DVista project opens in the editor", p.scenes.length === 28, `${p.scenes.length} scenes, ${p.scenes.reduce((a, s) => a + s.hotspots.length, 0)} hotspots, ${M.migratedOpenMs} ms`);
  const broken = p.scenes.flatMap(s => s.hotspots.filter(h => h.type === "scene" && !p.scenes.some(x => x.id === h.target)));
  check("all migrated scene links resolve", broken.length === 0, `${broken.length} broken`);
  const s21 = p.scenes.find(s => s.name === "Scene 21");
  await page.click(`#scenes .scene[data-id="${s21.id}"]`); await waitIdle(page);
  await page.click(`#hsList button[data-id="${s21.hotspots.find(h => h.type === "clue").id}"]`); await waitIdle(page);
  await shot(page, "fig19_migrated_editor");
  await page.click("#bExport");
  const exp = await confirmAndDownload(page, `${OUT}/ranch-3dvista-export.html`);
  M.migratedExport = { bytes: exp.bytes };
  await ctx.close();
  const b = await newPage(browser);
  await b.page.goto(fileUrl(`${OUT}/ranch-3dvista-export.html`)); await waitReady(b.page);
  await b.page.click("#dlg .acts button.primary"); await waitIdle(b.page);
  await b.page.evaluate(id => window.Panora.goScene(id), s21.id); await waitIdle(b.page);
  await shot(b.page, "fig20_migrated_export_play");
  await b.ctx.close();
}

/* ---------- 7. load-time measurements (5 cold loads each, fresh browser context) ---------- */
async function timeLoads(url, n = 5) {
  const ms = [];
  for (let i = 0; i < n; i++) {
    const { ctx, page } = await newPage(browser);
    await page.goto(url); await waitReady(page); await waitIdle(page);
    ms.push(await page.evaluate(() => Math.round(window.panoraReadyAt)));
    await ctx.close();
  }
  ms.sort((a, b) => a - b);
  return { runs: ms, median: ms[Math.floor(n / 2)], min: ms[0], max: ms[n - 1] };
}
M.sizes = {
  "index.html (editor)": fs.statSync(r("index.html")).size,
  "demo project JSON": fs.statSync(DEMO_JSON).size,
  "demo export (HTML)": M.demoExport.bytes,
  ...(M.migratedExport ? { "3DVista migration JSON": fs.statSync(MIG_JSON).size, "3DVista migration export (HTML)": M.migratedExport.bytes } : {}),
};
M.loads = {
  "index.html (editor, built-in sample)": await timeLoads(TOOL),
  "demo export (5 scenes)": await timeLoads(fileUrl(`${OUT}/trinity-mission-export.html`)),
  ...(M.migratedExport ? { "3DVista migration export (28 scenes)": await timeLoads(fileUrl(`${OUT}/ranch-3dvista-export.html`)) } : {}),
};
for (const [k, v] of Object.entries(M.sizes)) console.log(`size  ${k}: ${MB(v)}`);
for (const [k, v] of Object.entries(M.loads)) console.log(`load  ${k}: median ${v.median} ms (min ${v.min}, max ${v.max})`);
M.failures = failures;
fs.writeFileSync(`${FIG}/measurements.json`, JSON.stringify(M, null, 2));
await browser.close();
console.log(failures ? `\n${failures} check(s) FAILED` : "\nall checks passed");
process.exit(failures ? 1 : 0);
