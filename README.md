# Panora

Open, single-file 360° heritage storytelling. **Live demo: https://panora.sepafshar.com** `index.html` is both the editor and the player. It has no
dependencies and no build step: open it in a browser, import 360° or partial panoramas, add hotspots
(information, clues, questions, scene links), then **Export standalone HTML** to get one file that plays
offline, anywhere.

- `index.html`: the tool. Open it locally; nothing to install.
- `demo/trinity-mission.html`: example story (Trinity Mission, National Ranching Heritage Center, Lubbock, TX),
  5 scenes, made with the tool. `demo/trinity-mission.panora.json` is the same project for editing
  (**Open project**). This copy omits the photos of the museum's interpretive panel and the donor plaque
  (third-party text and names), which TECHNICAL.md §4 mentions; their facts remain as cited text.
- `migrate_3dvista.py`: converts a 3DVista Virtual Tour PRO project (`.vtp`) into a Panora project.
- `TECHNICAL.md`: architecture, JSON schema, export mechanism, 3DVista format notes, measurements.
- `scripts/`: Playwright scripts that build the demo through the editor UI and run the end-to-end and
  accessibility checks (`npm install`, then `npm run demo` / `npm run figures`; they need the source
  photographs, which are not in this repository).

Code: MIT license (see `LICENSE`). Demo photographs © the author; historical facts sourced from the National
Ranching Heritage Center (ranchingheritage.org) and KFYO (2020–2021).

## Interface (v1.1)

- Floating glass panels over a full-window 360° view, in light and night themes, with a soft fade between them.
- Guided tours for the editor and for visitors (Help, or "Quick tour" on the welcome screen), and a loading screen.
- **Display and accessibility settings**: appearance, text size (100 to 200%), higher contrast, solid panels,
  reduce motion, hotspot animation, look speed, larger hotspots, hotspot labels, look and zoom buttons,
  spoken view direction, a read-aloud button, a readable font and more text spacing. Settings also apply in
  exported games.
- Keyboard and screen-reader support throughout; checked with axe-core (WCAG 2.2 AA rules) and an end-to-end
  Playwright suite (`npm run figures`, 35 checks).
- Layout: brand and scene name on top, utilities (full screen, theme, accessibility, help) top right, a
  journal under them that slides open (objective, what you have found, points of interest in this scene) and one navigation bar at the bottom
  (turn, starting view, tilt, zoom, motion look) as an alternative to dragging.
- Scene links show a forward arrow and preview their destination on hover or focus; drag and drop images or
  a project file onto the editor.

`TECHNICAL.md` and the paper describe **v1.0.0**, the version measured for the paper.

## Third-party fonts

`index.html` embeds subsets of **Space Grotesk** and **Source Sans 3**, both under the SIL Open Font License 1.1.

## License

Panora's code is MIT-licensed (LICENSE). The two embedded typefaces, Space Grotesk and Source Sans 3, remain under the SIL Open Font License 1.1 (OFL.txt).

## Cite / paper

If you use Panora, please cite the paper:

> Vaez Afshar, S. (forthcoming). *Panora: An Open, Single-File Authoring Tool for Preservable 360° Heritage
> Games*. Design and Artificial Intelligence, special issue "Immersive and Intelligent Interaction in XR".
> DOI: under review

Software: Panora v1.0.0, https://github.com/sepehrvafshar/panora (MIT license).

![Architecture](docs/architecture.svg)
