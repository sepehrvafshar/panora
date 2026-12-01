// Paper figures (PNG, 2880 px wide) -> paper_figures/. Uses the public demo (no NRHC panel / donor plaque images)
// and views chosen so the physical plaque and panel are not in frame. Run after `npm run demo -- --public` and figures.mjs.
import fs from "node:fs";
import { launch, newPage, TOOL, r, fileUrl, waitReady, waitIdle } from "./lib.mjs";

const OUT = r("paper_figures"); fs.mkdirSync(OUT, { recursive: true });
const DEMO = r("demo", "public", "trinity-mission.panora.json");
const MIG_EXPORT = r("test-output", "ranch-3dvista-export.html");
const frame = p => p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
const shot = async (p, name) => { await frame(p); await p.screenshot({ path: `${OUT}/${name}.png` }); console.log("figure", name); };
const open = async (page, file) => { await page.setInputFiles("#fOpen", file); await page.waitForFunction(() => window.Panora.project.scenes.length > 0 && document.getElementById("busy").hidden); await waitIdle(page); };
const sceneByName = (page, n) => page.evaluate(n => window.Panora.project.scenes.find(s => s.name === n), n);
const blur = page => page.evaluate(() => document.activeElement?.blur());

const browser = await launch();

// Fig 1 — editor overview: Ranch grounds, "Wagon" clue selected
{
  const { page, ctx } = await newPage(browser); await page.goto(TOOL); await waitReady(page); await open(page, DEMO);
  const s = await sceneByName(page, "Ranch grounds");
  await page.click(`#scenes .scene[data-id="${s.id}"]`); await waitIdle(page);
  await page.click(`#hsList button[data-id="${s.hotspots.find(h => h.title === "Wagon").id}"]`); await waitIdle(page);
  await page.evaluate(() => window.Panora.lookAt(75, 0)); await blur(page);
  await shot(page, "Fig3_editor_overview");

  // Fig 4 — export size readout (Nave selected behind the dialog)
  const n = await sceneByName(page, "Nave");
  await page.click(`#scenes .scene[data-id="${n.id}"]`); await waitIdle(page);
  await page.click("#bExport"); await page.locator("#dlg.open").waitFor(); await blur(page);
  await shot(page, "Fig5_export_size_readout");
  await ctx.close();
}

// Fig 2 — play mode, correct quiz answer in the Nave
{
  const { page, ctx } = await newPage(browser); await page.goto(TOOL); await waitReady(page); await open(page, DEMO);
  await page.click("#bPlay"); await page.locator("#dlg.open").waitFor(); await page.click("#dlg .acts button.primary"); await waitIdle(page);
  const n = await sceneByName(page, "Nave");
  await page.evaluate(id => window.Panora.goScene(id), n.id); await waitIdle(page);
  const q = n.hotspots.find(h => h.type === "quiz");
  await page.evaluate(() => window.Panora.journal(true));
  await page.click(`#poiList button[data-id="${q.id}"]`); await page.locator("#dlg.open").waitFor();
  await page.click(`#dlg .opts button[data-i="${q.correct}"]`); await blur(page);
  await shot(page, "Fig4_play_quiz_correct");
  await ctx.close();
}

// Fig 3 — a partial panorama (original 20.JPG, 8336 x 1750) just imported
{
  const { page, ctx } = await newPage(browser); await page.goto(TOOL); await waitReady(page);
  await page.click("#bNew"); await page.click("#dlg .acts button.primary"); await page.waitForTimeout(3100);
  await page.click("#tabProject"); await page.selectOption("#pRes", "8192"); await page.click("#tabScenes");
  await page.setInputFiles("#fScenes", r("Ranch Game", "Ranch 3DVista copy", "20.JPG"));
  await page.waitForFunction(() => window.Panora.project.scenes.length === 1); await waitIdle(page);
  await page.evaluate(() => window.Panora.lookAt(60, 0)); await blur(page);
  await shot(page, "Fig2_partial_panorama_imported");
  await ctx.close();
}

// Fig 5 — migrated Ranch Game export playing (Scene 24, church interior)
{
  const { page, ctx } = await newPage(browser); await page.goto(fileUrl(MIG_EXPORT)); await waitReady(page);
  await page.click("#dlg .acts button.primary"); await waitIdle(page);
  const id = await page.evaluate(() => window.Panora.project.scenes.find(s => s.name === "Scene 24").id);
  await page.evaluate(id => window.Panora.goScene(id), id); await waitIdle(page);
  await page.evaluate(() => window.Panora.lookAt(40, -5)); await blur(page);
  await shot(page, "Fig6_migrated_export_play");
  await ctx.close();
}

// Fig 6 — architecture diagram, SVG rendered to PNG at 2.4x (2880 px wide)
{
  const { page, ctx } = await newPage(browser, { viewport: { width: 1200, height: 600 }, deviceScaleFactor: 2.4 });
  await page.goto(fileUrl(`${OUT}/Fig1_architecture.svg`));
  await page.screenshot({ path: `${OUT}/Fig1_architecture.png` }); console.log("figure Fig1_architecture");
  await ctx.close();
}
await browser.close();
