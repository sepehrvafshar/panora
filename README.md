# Panora

Open, single-file 360° heritage storytelling. `index.html` is both the editor and the player. It has no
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

## Cite / paper

If you use Panora, please cite the paper:

> Vaez Afshar, S. (forthcoming). *Panora: An Open, Single-File Authoring Tool for Preservable 360° Heritage
> Games*. Design and Artificial Intelligence, special issue "Immersive and Intelligent Interaction in XR".
> DOI: under review

Software: Panora v1.0.0, https://github.com/sepehrvafshar/panora (MIT license).

![Architecture](docs/architecture.svg)
