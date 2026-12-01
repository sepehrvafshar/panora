# Panora — technical notes

Panora is a single HTML file (`index.html`, 53,632 bytes, no dependencies, no build step) that is both an
**authoring tool** and a **player** for 360° heritage stories. This document describes the architecture, the
project data schema, the export mechanism, the 3DVista project format and migration, and the sizes and load
times measured on the Trinity Mission demo. Every number here comes from `figures/measurements.json`,
`demo/build-log.json` or `migrated/migration_report.md`, produced by the scripts listed under *Reproducing*.

---

## 1. Architecture

```
index.html
├─ <style>                      UI (dark theme, WCAG 2.2 AA contrast; reduced-motion rule)
├─ markup                       header · left panel (project, scenes) · stage · right panel (scene, hotspots)
│   └─ #stage                   <canvas id="gl"> + #overlay (hotspot buttons) + HUD + points-of-interest list
│                               + motion button + progress indicator + modal dialog
├─ <script id="project-data" type="application/json">null</script>   ← export slot
└─ <script>                     ~600 lines of plain JavaScript
    ├─ SOURCE                   the page's own HTML, captured at start-up (used by export)
    ├─ renderer                 WebGL 2, one full-screen quad; fragment shader ray-casts each pixel
    │                           into an equirectangular texture (full sphere or partial panorama)
    ├─ geometry                 screenToYP / ypToScreen: screen pixel ⇄ (yaw, pitch) on the sphere
    ├─ input                    pointer drag, two-finger pinch, wheel, arrow keys / + −,
    │                           optional device orientation (opt-in, iOS permission prompt)
    ├─ editor                   scene list, scene form, hotspot list and form (DOM rendered from state)
    ├─ player                   dialogs (info / clue / quiz), progress HUD, points-of-interest list
    ├─ persistence              IndexedDB autosave · Save/Open JSON · Export standalone HTML
    └─ boot                     embedded project → play-only; else autosave → else built-in sample
```

**State.** One plain object `P` (the project, §2) plus view state `{yaw, pitch, fov}`. The UI is re-rendered
from `P` after each edit; there is no framework.

**Rendering.** The fragment shader builds a ray for each pixel from the vertical field of view and aspect
ratio, rotates it by pitch and yaw, converts it to longitude/latitude and samples the texture at
`u = 0.5 + lon/2π`, `v = 0.5 − lat/vcov`. `vcov` is the scene's vertical coverage: 180° for a 2:1
equirectangular image, less for a partial panorama. Above and below a partial panorama the shader smears the
edge row and fades it to dark grey, so the image is never stretched. Horizontal wrapping uses `REPEAT`, so
there is no seam at ±180°. The texture is limited to `min(8192, MAX_TEXTURE_SIZE)` pixels wide.

**Partial panoramas.** The 2023 Ranch photographs were taken in a phone's panorama mode: 8,084–10,034 ×
1,526–1,775 px, i.e. 360° wide but only 55–76° tall. On import Panora detects width/height > 2.02 and stores
`vfov = 360 × h / w`. Pitch is limited to ±(vfov/2 − 8°) and zoom to vfov + 20°, so the view stays mostly on
the photograph.

**Hotspots** are absolutely positioned `<button>`s over the canvas, re-projected on every frame with
`ypToScreen`; hotspots behind the viewer or off-screen get `display:none`, which also removes them from the
tab order. Each button's accessible name is "<type>: <title>"; the icon glyph is drawn by CSS with empty alt
text.

**Import pipeline** (`fileToScene`): decode → resize on a 2D canvas to the project's import width (4096 /
6144 / 8192 px, and never above the GPU limit) → JPEG at quality 0.85 → data URL; plus a 128-px thumbnail.
The progress indicator (`role="status"`, `<progress>`) names the file, its size and the stage
(decoding / resizing / encoding), with `await` points between stages so the browser can repaint.

**Accessibility features** (checked by `scripts/figures.mjs`, §6): skip link to the viewer; the canvas is
focusable with keyboard look and zoom; hotspots are real buttons in reading order; a points-of-interest list
gives a non-spatial way to reach every hotspot (collapsible on phones); scene captions are announced via a
polite live region; modal dialogs make the rest of the page `inert`, trap Tab/Shift+Tab, close on Escape and
return focus to the control that opened them; quiz feedback uses an assertive live region; completed items
get a ✓ badge rather than reduced opacity (opacity lowered contrast); the hotspot pulse animation and the
"look at" camera animation are disabled under `prefers-reduced-motion`; the motion-controlled view is
opt-in, never automatic.

## 2. Project data schema (JSON, version 2)

A project file (`*.panora.json`) is exactly the object embedded in an export. Images are JPEG data URLs, so
one file holds everything.

```jsonc
{
  "version": 2,
  "title": "string", "intro": "string", "objective": "string",
  "completion": "string", "credits": "string",
  "importWidth": 6144,                 // 4096 | 6144 | 8192: resize width for new images
  "start": "sceneId",                  // first scene in play mode
  "scenes": [{
    "id": "string",
    "name": "string",
    "caption": "string",               // announced to screen readers on entering the scene
    "image": "data:image/jpeg;base64,…",
    "thumb": "data:image/jpeg;base64,…",
    "vfov": 180,                       // vertical coverage in degrees (180 = full sphere)
    "view": { "yaw": 0, "pitch": 0, "fov": 75 },   // starting view, degrees; fov is vertical
    "source": { "file": "20.JPG", "width": 8336, "height": 1750 },  // provenance (optional, kept as-is)
    "hotspots": [{
      "id": "string",
      "type": "info" | "clue" | "quiz" | "scene",
      "title": "string",
      "yaw": 0, "pitch": 0,            // degrees; yaw 0 = image centre, + = right; pitch + = up
      "body": "string",                // info, clue
      "image": "data:…" | "", "alt": "string",       // optional image + its text alternative
      "target": "sceneId",             // scene
      "question": "string", "options": ["…", "…"], "correct": 0, "feedback": "string"   // quiz
    }]
  }],
  "source": { … }                      // optional provenance, e.g. from migrate_3dvista.py
}
```

`clue` and `quiz` hotspots count toward the objective; play mode shows "Progress: n / N" and a completion
dialog once all are done. Unknown fields are preserved (`normalize()` fills defaults and keeps the rest),
so tools can attach provenance without breaking the editor. Version-1 files from the earlier prototype open
unchanged: missing `vfov` defaults to 180.

## 3. Export mechanism

At start-up the page stores its own markup: `SOURCE = "<!DOCTYPE html>\n" + document.documentElement.outerHTML`.
The page contains `<script id="project-data" type="application/json">null</script>`. **Export standalone
HTML** copies `SOURCE`, replaces that script's contents with `JSON.stringify({...P, playOnly: true})` (with
every `<` escaped as `<`, so the data cannot close the script element), sets `<title>`, and offers the
result as a Blob download. Before downloading, a dialog shows the exact byte size of the file plus a
per-scene breakdown; the test checks that the shown size equals the size of the file on disk.

When the exported file starts and finds JSON in `#project-data`, it removes the editor controls and starts in
play mode. The exported file is therefore the same program as the editor, with its data inside. It needs no
server and makes no network requests (checked: 0 requests), and it can be archived as a single file. It
can be opened from `file://`, e-mail, a USB stick or any static host, and still runs if the web host
disappears. **Save project** writes the same object as `.panora.json` for further editing; **Open project**
reads it back. **Open project** also accepts an exported `.html`: it takes the JSON out of `#project-data`, so every
exported game is also its own editable source. The test reopens an export and gets a byte-identical project. Autosave keeps a copy in the browser's IndexedDB; earlier versions used `localStorage`,
which is limited to about 5 MB, too small for one panorama.

## 4. Demo: Trinity Mission (National Ranching Heritage Center)

`scripts/build_demo.mjs` builds the demo **through the editor's own UI** with Playwright: it imports the five
photographs in `./photos` with the file input, fills in the scene and hotspot forms, attaches images with the
hotspot image input, then uses **Save project** and **Export standalone HTML**. Only the hotspot coordinates
are set by script, so that they match the authoring plan exactly.

| Scene (source photo) | Coverage | Hotspots |
|---|---:|---|
| Ranch grounds (20.JPG, start) | 75.5° | info: museum panel (photo) · clue: wagon · link |
| Path to the church (19.JPG) | 73.9° | clue: wooden shingles (photo) · 2 links |
| Church entrance (21.JPG) | 72.2° | info: donor plaque (photo) · 2 links |
| Church doorway (22.JPG) | 63.4° | clue: original walls (photo) · 2 links |
| Nave (24.JPG) | 64.6° | quiz: the "Little Brown Church" nickname · link |

The demo has 14 hotspots and 4 objective items (3 clues and 1 quiz). Historical statements in the demo come
from verified sources (National Ranching Heritage Center, ranchingheritage.org; KFYO news, 2020–2021) and are
cited in the hotspot text:
- the congregation was organized in 1910;
- the church was built in the 1920s on land donated by the owners of the Spur Ranch;
- it was moved to Hereford in 1949 and to Brownfield in 1955;
- its last Brownfield service was on Christmas Eve 2018;
- it was dedicated at the NRHC on 17 September 2021 as the park's 54th structure.

The nickname quiz relies on the museum's panel. Items without a verified source (the wagon, the shingle
condition, the original walls) are still marked `[PLACEHOLDER — …]`. The author's 2023 field notes are quoted
verbatim and labelled as such.

> **Source note (for the paper).** The 2023 3DVista text about the church gave construction and relocation
> dates that the sources above, and the museum's own panel, contradict. The demo does not use that text. A
> migration should not edit content, so `migrated/` keeps it verbatim; it is not part of the public repository.

## 5. 3DVista project format (observed) and migration

**Two `.vtp` files were found.**
`Ranch Game/Ranch 3DVista copy/Game_Demo.zip → Game_Demo/Game_Demo.vtp` is the Ranch Game: 28 panoramas,
with NRHC text. `…/Game/Thesis_Game.vtp` uses the same 28 ranch photographs but carries the skin and texts of
an earlier game, *ApocalyptiCity* (Atatürk Urban Forest, Istanbul; credits to another thesis author). It is
the template the Ranch Game started from. Both are extracted in `vtp_extracted/`. The Ranch project is the
one migrated. `Ranch Game/Ranch Game.zip` (212 MB) is the **published** web export of the tour: tiled cube
faces, `tdvplayer.js` and a SCORM manifest. It was used only to recover two screenshots that the project
refers to but that are missing from the project folder.

**Container.** A `.vtp` is a ZIP archive, stored without compression. Contents (3DVista 2023.0.9, `Game_Demo.vtp`):

| Entry | Bytes | Content |
|---|---:|---|
| `script.js` | 1,667,788 | the whole project as **one JSON document** (despite the `.js` name) |
| `version` | 8 | `2023.0.9` |
| `info` | 78 | skin metadata (`{"title":"Empty","class":"SkinInfo",…}`) |
| `thumbnail.jpg` | 21,235 | project thumbnail |
| `skin/` (19 files) | 22,371 | UI button bitmaps |
| `hotspots/` (5 files) | 155,954 | hotspot icon bitmaps |
| `fonts/` (4 files) | 638,804 | embedded fonts |

**The panoramas are not in the `.vtp`.** `script.js` stores absolute paths to the author's original files
(e.g. `/Users/…/Downloads/Game/Ranch Photos/1.JPG`) plus their pixel size. A `.vtp` on its own is not a
complete record of the work. To recover it you need the original photo folder, or the published export
(which holds only re-tiled cube faces).

**`script.js` structure.** About 60 top-level settings (publishing flags, `player`, `quiz`, `medias`,
`locales`, …). Objects are nested dictionaries with `"id"` and `"class"` and refer to each other with
`"this.<id>"` strings. The fields the migration uses:

| What | Where |
|---|---|
| Scene order | `medias[]` → `this.panorama_…` (`PanoramaEditable`) |
| Scene image | `PanoramaEditable.frames[…]` → original file path; `width`, `height`; `hfov` (360), `vfov` (55–76° here), `pitch` |
| Scene label | `locales[0].data["<panoramaId>.label"]` |
| Start view | `PanoramaEditable.camera` → `PanoramaCamera.initialPosition {yaw, pitch}` |
| Hotspots | `PanoramaEditable.overlays[]` → `HotspotPanoramaOverlayEditable`; position in `items[0].yaw/pitch` (degrees, same convention as Panora; checked against the photos); icon in `items[0].libraryData` |
| Hotspot actions | `overlay.areas[]` → `HotspotPanoramaOverlayArea.behaviours[]`: `PanoramaBehaviour/openPanorama` (`media` = target scene), `WindowBehaviour/openWindow` (`components` = `HTMLText`, `PhotoEditable`), `PopupPanoramaOverlayBehaviour/openPopupPanoramaOverlay` (`overlay` = `PopupPanoramaOverlayEditable` → image), `QuizCountToScoreBehaviour/quizCountToScore` (`item` → `QuizItem` → `objective`) |
| All visible text | `locales[0].data["<objectId>.<field>"].value`, e.g. `htmlText_….html` (HTML), `photo_….path`, `score1.label`, `tour.name` |
| Quiz / scoring | `quiz.objectives[]` (`QuizObjective`, label in locale), `quiz.items[]` (`QuizItem {objective, panorama, score}`), `quiz.questions[]` |
| Skin / HUD | `player` and `Container`, `Button`, `IconButton`, `Image`, `HTMLText` (mission panels, hints, menus) |

**Migration** (`migrate_3dvista.py`, Python standard library; resizing uses Pillow if installed, else macOS
`sips`). It finds each panorama's photo by file name and falls back to matching pixel size. It re-encodes
the photo at 4,096 px, keeps `vfov`, the start view, hotspot positions, scene links, window text (HTML →
plain text), the first image of each popup/window (resized to 1,200 px) and objective-scored hotspots
(→ `clue`). It writes visible placeholders where data cannot be recovered and keeps provenance in `source`
fields.

**Migration table** (Ranch Game, `Game_Demo.vtp`):

| Element type | Count in 3DVista | Migrated | Lost / manual |
|---|---:|---:|---:|
| Panorama (scene) | 28 | 28 | 0 |
| Initial camera view | 28 | 28 (yaw/pitch) | 0 |
| Hotspot: link to scene | 56 | 56 | 0 |
| Hotspot: counts toward a quiz objective → clue | 15 | 15 | 0 |
| Hotspot: information / photo | 5 | 5 | 0 (5 need text) |
| Hotspot text (window HTML) | 8 | 8 | 0 (formatting lost) |
| Popup image overlay | 7 | 7 (merged into hotspot) | 0 |
| Hotspot image (popup or window photo) | 12 | 8 | 4 (files not found: IMG_2966, IMG_2949, IMG_2969, IMG_2941) |
| Image alt text | 0 stored | — | 8 to write |
| Hotspot titles | 76 overlays, labels like "Info 02" | 64 usable | 12 `[TITLE NEEDED]` |
| Hotspot icon artwork / size | 76 | 0 | 76 (Panora uses icons per type) |
| Quiz objectives (Plants, Animals, Info Spots, Hidden Objects) | 4 | 0 | 4 (one objective in Panora; names kept) |
| Quiz questions (skin "Are you sure you want to quit?") | 2 | 0 | 2 |
| Skin text (missions, hints, menus) | 99 | 0 | 99 (listed in report appendix) |
| Skin containers / buttons / icon buttons / images | 227 / 54 / 74 / 24 | 0 | all |
| Audio clips | 20 | 0 | 20 |
| Camera auto-rotation sequences | 28 | 0 | 28 |

Full report: `migrated/migration_report.md`. **In short: the navigable structure (scenes, positions,
links, start views) and the authored content attached to hotspots migrate automatically. The 3DVista skin,
which held the game's mission logic, hints and sound, does not.** The migrated project
(28 scenes, 76 hotspots, 49.2 MB) opens in the editor in 111 ms, all 56 links resolve, and it exports to a
49.3 MB standalone file (`figures/fig19`, `fig20`).

## 6. Measurements

Machine: Apple M5, macOS, Chromium (Playwright 1.65) with WebGL 2 through ANGLE/Metal, headless, files
loaded from local disk (`file://`), `prefers-reduced-motion: reduce`. **Load time** = `performance.now()`
when the start scene's texture is uploaded and drawn (`panora:ready` event). It is measured from navigation
start in a fresh browser context, 5 runs. The disk cache of the operating system is warm, so these are
best-case local numbers. Network transfer time (file size ÷ bandwidth) comes on top when served online.

| File | Size | Load to first frame (median, min–max) |
|---|---:|---:|
| `index.html` — editor with built-in sample | 53,632 B (0.05 MB) | 54 ms (50–56) |
| Demo project JSON (5 scenes, 6,144-px import setting, 8,192-px sources) | 11,401,942 B (10.9 MB) | — |
| Demo export, standalone HTML | 11,455,595 B (10.9 MB) | 110 ms (107–113) |
| 3DVista migration JSON (28 scenes, 4,096 px) | 51,613,832 B (49.2 MB) | open in editor: 111 ms |
| 3DVista migration export, standalone HTML | 51,663,669 B (49.3 MB) | 225 ms (221–233) |

Export overhead: the HTML export is the JSON plus the 53 KB program (11,455,595 − 11,401,942 = 53,653 B).
Images are stored as base64, which is 4/3 of the JPEG size. Per scene in the demo: 1.3–2.4 MB of base64
JPEG (`demo/build-log.json`).

Import: five pre-reduced 8,192-px photographs (22.7 MB of JPEG) were imported in 786 ms. One original
**20.JPG (19.5 MB, 8,336 × 1,750 px)** imported at the 8,192-px setting in 525 ms, with vertical coverage
detected as 75.6°.

For comparison, the published 3DVista export of the same tour (`Ranch Game.zip`) is 212 MB zipped. It
contains tiled cube faces at several resolutions, a 2.9 MB player library and audio, so the two are not
like-for-like (3DVista streams tiles on demand; Panora loads one file).

**Automated checks** (`scripts/figures.mjs`, all 24 passed):

- axe-core 4.14.1 with WCAG 2.0/2.1/2.2 A and AA rules, 0 violations, on five screens: the editor with the
  sample, the editor with the demo and a quiz selected, play mode with the intro dialog, play mode with the
  completion dialog, and the exported file. axe cannot check text over the WebGL image; hotspot labels and
  panels sit on solid backgrounds (#000 at 80–87 % opacity) to keep contrast high regardless of the photo.
- Dialog focus trap (Tab and Shift+Tab stay inside); Escape closes and returns focus to the opener.
- Keyboard order in play mode: skip link → Edit/Play → 360° view → visible hotspots → points-of-interest list.
- Reduced motion: hotspot pulse is `none` under `reduce` and runs without it.
- The demo plays to completion in the editor and again from the exported file (4/4 goals, 5 scenes,
  hotspots reached by clicking in the 360° view and through the list).
- The export size shown before download equals the downloaded file size, and the export makes 0 network requests.
- The exported HTML reopens in the editor with an identical project.
- Phone (390 × 844, touch): the motion button and the collapsible points-of-interest list are present; a
  two-finger pinch-out changes the field of view from 70° to 30°; a simulated 90° turn to the left with
  device orientation turns the view −90.0°.
- The 3DVista migration opens (28 scenes, 76 hotspots) and all scene links resolve.

## 7. Reproducing

```sh
npm install                      # Playwright + axe-core (test tooling only; index.html needs neither)
npm run photos                   # copy 5 panoramas + 4 photos from "Ranch Game/" into ./photos (macOS sips)
npm run demo                     # build demo/trinity-mission.panora.json and .html through the editor UI
python3 migrate_3dvista.py "Ranch Game/Ranch 3DVista copy/Game_Demo.zip" \
  --photos "Ranch Game/Ranch 3DVista copy" --photos migrated/recovered_images \
  --extract-to vtp_extracted/Game_Demo -o migrated/ranch-3dvista.panora.json --report migrated/migration_report.md
npm run figures                  # play, export, reopen, mobile, a11y, timings → figures/*.png, figures/measurements.json
```

## 8. Limitations

- Scenes are still images only: no audio, video or 3D models. 3DVista's sound design does not migrate.
- One objective counter. 3DVista's separate objectives (Plants / Animals / …) become one count.
- Images are embedded as base64. Very large tours (e.g. the 49 MB migration) load as one file; there is no
  tiling or streaming, so a smaller import width is advised for mobile data.
- Partial panoramas are assumed to be centred on the horizon. 3DVista's per-panorama pitch offset (≤ 0.02°
  here) is reported but ignored.
- The device-orientation look-around was tested with simulated events, not on a physical phone.
- Timings are from one fast machine with a local disk; run `npm run figures` on the target hardware for the
  paper's final numbers.
