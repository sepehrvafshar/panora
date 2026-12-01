// Builds the Trinity Mission demo project by driving Panora's own editor UI with Playwright:
// imports ./photos, authors hotspots through the forms, saves the project JSON and exports the standalone HTML.
// Output: demo/trinity-mission.panora.json, demo/trinity-mission.html, demo/build-log.json
// Run: npm run photos && npm run demo
import fs from "node:fs";
import { launch, newPage, TOOL, r, waitReady, waitIdle, confirmAndDownload, renderer, MB } from "./lib.mjs";

const P = "[PLACEHOLDER";
// --public: variant for the public repository, without the NRHC panel photo and the donor plaque photo
// (third-party text, private names). Their facts remain as cited text. Output goes to demo/public/.
const PUBLIC = process.argv.includes("--public");
const OUTDIR = PUBLIC ? ["demo", "public"] : ["demo"];
const DEMO = {
  title: "Trinity Mission: a short 360° walk",
  intro: "A short walk from the ranch grounds into Trinity Mission, a 1920s church from Spur, Texas, that now stands at the National Ranching Heritage Center in Lubbock. Built from 360° photographs taken in 2023.",
  objective: "Find the three clues and answer the question inside the church.",
  completion: "You found all the clues. Trinity Mission was dedicated at the National Ranching Heritage Center on 17 September 2021, the park's 54th historic structure.\n\nTo learn more, visit ranchingheritage.org.",
  credits: PUBLIC
    ? "360° photographs and field notes: Sepehr Vaez Afshar, 2023, at the National Ranching Heritage Center, Lubbock, Texas. Historical facts: National Ranching Heritage Center (ranchingheritage.org); KFYO, 2020–2021. Built with Panora (MIT license)."
    : "360° photographs and field notes: Sepehr Vaez Afshar, 2023. Interpretive panel and donor plaque photographed on site at the National Ranching Heritage Center; panel text © NRHC. Built with Panora (MIT license).",
  importWidth: "6144",
  // file, scene name, caption, initial view, hotspots (positions in degrees; links refer to scene names)
  scenes: [
    { file: "20.jpg", name: "Ranch grounds", view: { yaw: -120, pitch: 0, fov: 70 },
      caption: "Open ground between historic buildings. The small shingled church is on the left; a wagon stands on the lawn.",
      hotspots: [
        { type: "info", title: "Trinity Mission: museum panel", yaw: -166, pitch: 14, image: "extra/trinity-mission-panel.jpg",
          alt: "Photograph of the museum's interpretive panel titled 'Trinity Mission, c. 1920s', with a photo of the church, English and Spanish text, and a map of Texas marking Spur.",
          body: `Trinity Mission's congregation was organized in 1910. The church was built in the 1920s on land donated by the owners of the Spur Ranch. It was moved to Hereford in 1949 and to Brownfield in 1955, where its last service was held on Christmas Eve 2018. On 17 September 2021 it was dedicated at the National Ranching Heritage Center as the park's 54th structure.\n\nThe photo shows the museum's interpretive panel, taken on site in 2023 (panel text © National Ranching Heritage Center).\n\nSources: National Ranching Heritage Center (ranchingheritage.org); KFYO, 2020–2021.` },
        { type: "clue", title: "Wagon", yaw: 92, pitch: -7, body: `${P} — identify this wagon from the NRHC collection record.]\n\nClues like this one count toward the objective.` },
        { type: "scene", title: "Walk to the church", yaw: -165.6, pitch: -14.8, target: "Path to the church" },
      ] },
    { file: "19.jpg", name: "Path to the church", view: { yaw: -150, pitch: 5, fov: 70 },
      caption: "Brick paving and benches in front of the church entrance.",
      hotspots: [
        { type: "clue", title: "Wooden shingles", yaw: -157.5, pitch: 22, image: "extra/shingles.jpg",
          alt: "Close-up of weathered, overlapping wooden shingles on the church wall.",
          body: `Author's field note (2023): "The wooden facade of the building is getting damaged during the time and needs some treatment."\n\n${P} — confirm the cladding material and its condition with the NRHC conservation record.]` },
        { type: "scene", title: "Back to the grounds", yaw: 57.3, pitch: -20.4, target: "Ranch grounds" },
        { type: "scene", title: "Up to the entrance", yaw: -166.4, pitch: -10.3, target: "Church entrance" },
      ] },
    { file: "21.jpg", name: "Church entrance", view: { yaw: -130, pitch: 0, fov: 70 },
      caption: "The top of the entrance steps. The open church door is on the left, a bronze plaque beside it.",
      hotspots: [
        { type: "info", title: "Donor plaque", yaw: -109, pitch: -2, image: "extra/donor-plaque.jpg",
          alt: "Plaque headed 'Donation of the Trinity Mission' and 'Restoration of the Trinity Mission', listing donors, dated September 17, 2021.",
          body: `The plaque beside the door records the donation and restoration of the Trinity Mission. It is dated September 17, 2021, the day the church was dedicated at the National Ranching Heritage Center as the park's 54th structure.\n\nSources: National Ranching Heritage Center (ranchingheritage.org); KFYO, 2020–2021.` },
        { type: "scene", title: "Enter the church", yaw: -164.4, pitch: -22, target: "Church doorway" },
        { type: "scene", title: "Back down the path", yaw: 18.4, pitch: -20.7, target: "Path to the church" },
      ] },
    { file: "22.jpg", name: "Church doorway", view: { yaw: -170, pitch: 0, fov: 64 },
      caption: "Standing in the doorway: the nave on one side, the steps and grounds on the other.",
      hotspots: [
        { type: "clue", title: "Original walls", yaw: -141.1, pitch: -4.9, image: "extra/original-walls.jpg",
          alt: "Interior wall with a red rectangle marking the exposed original wall surface, labelled 'Original Walls'.",
          body: `Author's field note (2023): "Before moving here: The original walls were covered with sheetrock for protection. Now, they have been removed, these are the original walls!"\n\n${P} — verify against the restoration record.]` },
        { type: "scene", title: "Into the nave", yaw: -167.2, pitch: -19.8, target: "Nave" },
        { type: "scene", title: "Back outside", yaw: 21.2, pitch: -28.2, target: "Church entrance" },
      ] },
    { file: "24.jpg", name: "Nave", view: { yaw: -160, pitch: 0, fov: 64 },
      caption: "Inside the church: wooden pews, tall windows and the altar at the far end.",
      hotspots: [
        { type: "quiz", title: "A nickname", yaw: -166.5, pitch: 9.8,
          question: "The church is nicknamed the \"Little Brown Church\". What gave it that name?",
          options: ["The wood shingles on the outside walls", "The colour of the pews", "The brick path to the door"], correct: 0,
          feedback: "According to the National Ranching Heritage Center's interpretive panel, the wood shingles on the outside walls gave it the nickname \"Little Brown Church\"." },
        { type: "scene", title: "Back to the doorway", yaw: 16.3, pitch: -29.6, target: "Church doorway" },
      ] },
  ],
};

if (PUBLIC) for (const S of DEMO.scenes) for (const h of S.hotspots) {
  if (/trinity-mission-panel|donor-plaque/.test(h.image || "")) {
    delete h.image; delete h.alt;
    h.body = h.body.replace(/\n\nThe photo shows the museum's interpretive panel[^\n]*/, "");
    if (h.title === "Trinity Mission: museum panel") h.title = "Trinity Mission: history";
  }
}
const log = { started: new Date().toISOString(), steps: [] };
const t0 = Date.now(); const step = (name, extra = {}) => { log.steps.push({ name, ms: Date.now() - t0, ...extra }); console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s  ${name}`, Object.keys(extra).length ? JSON.stringify(extra) : ""); };

const browser = await launch();
const { page } = await newPage(browser);
await page.goto(TOOL); await waitReady(page);
log.renderer = await renderer(page); step("tool loaded", { renderer: log.renderer });

// new, empty project
await page.click("#bNew"); await page.click("#dlg .acts button.primary");
await page.click("#tabProject");   // project fields live on the Project tab of the left panel
await page.selectOption("#pRes", DEMO.importWidth);
for (const [sel, v] of [["#pTitle", DEMO.title], ["#pIntro", DEMO.intro], ["#pObj", DEMO.objective], ["#pEnd", DEMO.completion], ["#pCredits", DEMO.credits]]) await page.fill(sel, v);

await page.click("#tabScenes");
// import the panoramas through the file input (same path as "Add 360° images")
const files = DEMO.scenes.map(s => r("photos", s.file));
const ti = Date.now();
await page.setInputFiles("#fScenes", files);
await page.waitForFunction(n => window.Panora.project.scenes.length === n, files.length, { timeout: 600000 });
await waitIdle(page);
log.importMs = Date.now() - ti;
step("imported panoramas", { files: files.length, ms: log.importMs, inputMB: +(files.reduce((a, f) => a + fs.statSync(f).size, 0) / 1048576).toFixed(1) });

const ids = await page.evaluate(() => window.Panora.project.scenes.map(s => s.id));
for (let i = 0; i < DEMO.scenes.length; i++) {
  const S = DEMO.scenes[i];
  await page.click(`#scenes .scene[data-id="${ids[i]}"]`); await waitIdle(page);
  await page.fill("#sName", S.name); await page.fill("#sCap", S.caption);
}
for (let i = 0; i < DEMO.scenes.length; i++) {
  const S = DEMO.scenes[i];
  await page.click(`#scenes .scene[data-id="${ids[i]}"]`); await waitIdle(page);
  for (const h of S.hotspots) {
    await page.click("#bAddCenter");
    await page.selectOption("#hType", h.type);
    await page.fill("#hTitle", h.title);
    if (h.body) await page.fill("#hBody", h.body);
    if (h.type === "scene") await page.selectOption("#hTarget", { label: h.target });
    if (h.type === "quiz") {
      await page.fill("#hQ", h.question);
      while ((await page.locator("[data-o]").count()) < h.options.length) await page.click("#hOptAdd");
      for (let k = 0; k < h.options.length; k++) await page.fill(`[data-o="${k}"]`, h.options[k]);
      await page.check(`input[name="hC"][value="${h.correct}"]`);
      await page.fill("#hFb", h.feedback);
    }
    if (h.image) {
      await page.setInputFiles("#hImg", r("photos", h.image));
      await page.locator("#hImgBtn", { hasText: "Replace image" }).waitFor();
      await page.fill("#hAlt", h.alt);
    }
    // exact position from the authoring plan (the editor's "Move to view center" is limited by the view's pitch range)
    await page.evaluate(({ yaw, pitch }) => { const s = window.Panora.project.scenes.find(s => s.id === window.Panora.current); const hs = s.hotspots[s.hotspots.length - 1]; hs.yaw = yaw; hs.pitch = pitch; window.Panora.render(); window.Panora.save(); }, h);
  }
  await page.evaluate(v => { const s = window.Panora.project.scenes.find(s => s.id === window.Panora.current); s.view = v; window.Panora.save(); }, S.view);
  step(`authored scene ${S.name}`, { hotspots: S.hotspots.length });
}
await page.click(`#scenes .scene[data-id="${ids[0]}"]`); await waitIdle(page);
await page.click("#sStart");

const summary = await page.evaluate(() => { const p = window.Panora.project; return { scenes: p.scenes.map(s => ({ name: s.name, vfov: s.vfov, w: s.source?.width, h: s.source?.height, hotspots: s.hotspots.length, imageMB: +(s.image.length / 1048576).toFixed(2) })) }; });
log.summary = summary;

fs.mkdirSync(r(...OUTDIR), { recursive: true });
await page.click("#bSave");
log.projectJson = await confirmAndDownload(page, r(...OUTDIR, "trinity-mission.panora.json"));
step("saved project JSON", log.projectJson);
await page.click("#bExport");
log.exportHtml = await confirmAndDownload(page, r(...OUTDIR, "trinity-mission.html"));
step("exported standalone HTML", log.exportHtml);

fs.writeFileSync(r(...OUTDIR, "build-log.json"), JSON.stringify(log, null, 2));
console.log(`\nproject: ${MB(log.projectJson.bytes)}  export: ${MB(log.exportHtml.bytes)}`);
await browser.close();
