#!/usr/bin/env python3
"""
migrate_3dvista.py — convert a 3DVista Virtual Tour PRO project (.vtp) into a Panora project (JSON).

A .vtp file is a ZIP archive. In the projects examined (3DVista 2023.0.9) it holds:
  script.js      the whole project as one JSON document (despite the .js name)
  info, version  skin metadata and the 3DVista version string
  thumbnail.jpg  project thumbnail
  skin/, hotspots/, fonts/   UI button bitmaps, hotspot icon bitmaps, embedded fonts
The 360° photographs themselves are NOT inside the .vtp: script.js stores absolute paths to the
author's original files, so this script needs the folder(s) that hold those photos (--photos).

What is migrated: scenes (panoramas, in playlist order), vertical coverage of partial panoramas,
hotspot positions (yaw/pitch), scene links, window texts (HTML -> plain text), popup / window photos,
and hotspots that count toward a 3DVista quiz objective (-> Panora "clue").
What is not: skin/HUD components, audio, video, effects, 3DVista quiz questions used by the skin,
per-hotspot icon artwork, hotspot sizes, multiple objectives (Panora has one). These are reported.

Usage:
  python3 migrate_3dvista.py PROJECT.vtp --photos DIR [--photos DIR ...] [-o out.panora.json]
         [--extract-to vtp_extracted] [--max-width 4096] [--scenes 19,20,21] [--report migration_report.md]
Needs Python 3.8+ and either Pillow (pip install pillow) or macOS `sips` for resizing.
"""
import argparse, base64, collections, datetime, html, io, json, os, re, shutil, subprocess, sys, tempfile, zipfile

IMG_EXT = (".jpg", ".jpeg", ".png", ".gif", ".webp", ".heic", ".tif", ".tiff", ".bmp")

# ----------------------------------------------------------------------------- image helpers
def image_size(path):
    """Return (w, h) for JPEG/PNG without third-party libraries."""
    with open(path, "rb") as f:
        head = f.read(26)
        if head[:8] == b"\x89PNG\r\n\x1a\n":
            return int.from_bytes(head[16:20], "big"), int.from_bytes(head[20:24], "big")
        if head[:2] != b"\xff\xd8":
            return None
        f.seek(2)
        while True:
            b = f.read(1)
            while b and b != b"\xff":
                b = f.read(1)
            while b == b"\xff":
                b = f.read(1)
            if not b:
                return None
            marker = b[0]
            if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7:
                continue
            seglen = int.from_bytes(f.read(2), "big")
            if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                f.read(1)
                h = int.from_bytes(f.read(2), "big"); w = int.from_bytes(f.read(2), "big")
                return w, h
            f.seek(seglen - 2, 1)

def resize_to_jpeg(path, max_w, max_h=None, quality=85):
    """Resize so width <= max_w (and height <= max_h); return JPEG bytes. Pillow, else macOS sips."""
    try:
        from PIL import Image, ImageOps  # type: ignore
        im = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
        k = min(1.0, max_w / im.width, (max_h or 1e9) / im.height)
        if k < 1:
            im = im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.LANCZOS)
        buf = io.BytesIO(); im.save(buf, "JPEG", quality=quality, optimize=True, progressive=True)
        return buf.getvalue()
    except ImportError:
        pass
    if not shutil.which("sips"):
        sys.exit("Need Pillow (pip install pillow) or macOS 'sips' to resize images.")
    with tempfile.TemporaryDirectory() as td:
        out = os.path.join(td, "out.jpg")
        w, h = image_size(path) or (None, None)
        if w is None:  # HEIC etc.: let sips read it
            info = subprocess.run(["sips", "-g", "pixelWidth", "-g", "pixelHeight", path], capture_output=True, text=True).stdout
            w = int(re.search(r"pixelWidth: (\d+)", info).group(1)); h = int(re.search(r"pixelHeight: (\d+)", info).group(1))
        k = min(1.0, max_w / w, (max_h or 1e9) / h)
        cmd = ["sips", "-s", "format", "jpeg", "-s", "formatOptions", str(quality)]
        if k < 1:
            cmd += ["--resampleWidth", str(max(1, round(w * k)))]
        subprocess.run(cmd + [path, "--out", out], check=True, capture_output=True)
        return open(out, "rb").read()

def data_url(jpeg_bytes):
    return "data:image/jpeg;base64," + base64.b64encode(jpeg_bytes).decode("ascii")

# ----------------------------------------------------------------------------- 3DVista model
class Tour:
    def __init__(self, script):
        self.d = script
        self.objs = {}
        self._walk(script)
        locs = script.get("locales") or []
        self.locale = locs[0].get("language") if locs else None
        self.L = {k: (v.get("value") if isinstance(v, dict) else v) for k, v in (locs[0].get("data", {}) if locs else {}).items()}

    def _walk(self, o):
        if isinstance(o, dict):
            if "id" in o and "class" in o:
                self.objs[o["id"]] = o
            for v in o.values():
                self._walk(v)
        elif isinstance(o, list):
            for v in o:
                self._walk(v)

    def get(self, ref):
        if isinstance(ref, dict):
            return ref
        if isinstance(ref, str):
            return self.objs.get(ref[5:] if ref.startswith("this.") else ref)
        return None

    def text(self, oid, field):
        v = self.L.get(f"{oid}.{field}")
        if v is None:
            v = (self.objs.get(oid) or {}).get(field)
        return v

    def paths_in(self, obj, depth=2, seen=None):
        """Original source file paths referenced by an object (and objects it references)."""
        seen = set() if seen is None else seen
        out = []
        if not obj or obj.get("id") in seen:
            return out
        seen.add(obj.get("id"))
        s = json.dumps(obj)
        for m in re.findall(r'"([^"]+)"', s):
            if m.lower().endswith(IMG_EXT) and not m.startswith(("media/", "skin/", "hotspots/")):
                out.append(m)
        oid = obj.get("id")
        for k in ("path", "url"):
            v = self.L.get(f"{oid}.{k}")
            if isinstance(v, str) and v.lower().endswith(IMG_EXT) and not v.startswith(("media/", "skin/")):
                out.append(v)
        if depth > 0:
            for r in re.findall(r"this\.([A-Za-z]+_[0-9A-Za-z_]+)", s):
                out += self.paths_in(self.objs.get(r), depth - 1, seen)
        return list(dict.fromkeys(out))

def strip_html(h):
    if not h:
        return ""
    h = re.sub(r"(?i)<br\s*/?>|</p>|</div>", "\n", h)
    t = html.unescape(re.sub(r"<[^>]+>", "", h))
    t = re.sub(r"[ \t ]+", " ", t)
    return re.sub(r"\n\s*\n+", "\n\n", "\n".join(l.strip() for l in t.split("\n"))).strip()

def uid(prefix, s):
    return prefix + re.sub(r"[^0-9A-Za-z]", "", s)[-10:]

# ----------------------------------------------------------------------------- migration
def find_file(name, dirs, index):
    base = os.path.basename(name.replace("\\", "/")).lower()
    return index.get(base)

def build_index(dirs):
    idx, dims = {}, collections.defaultdict(list)
    for d in dirs:
        for root, _, files in os.walk(d):
            for f in files:
                if f.lower().endswith(IMG_EXT):
                    p = os.path.join(root, f)
                    idx.setdefault(f.lower(), p)
    return idx

def migrate(vtp, photo_dirs, extract_to, max_w, only_scenes, img_max=1200):
    if extract_to:
        os.makedirs(extract_to, exist_ok=True)
    with zipfile.ZipFile(vtp) as z:
        names = z.namelist()
        if "script.js" not in names:
            inner = [n for n in names if n.lower().endswith(".vtp") and not n.startswith("__MACOSX")]
            if not inner:
                sys.exit(f"{vtp}: no script.js and no .vtp inside — not a 3DVista project?")
            data = z.read(inner[0])
            z2 = zipfile.ZipFile(io.BytesIO(data))
            names, z = z2.namelist(), z2
        if extract_to:
            z.extractall(extract_to)
        script = json.loads(z.read("script.js").decode("utf-8"))
        version = z.read("version").decode().strip() if "version" in names else "unknown"
        file_list = [(i.filename, i.file_size) for i in z.infolist()]
    T = Tour(script)
    index = build_index(photo_dirs)
    dim_index = {}
    for base, p in index.items():
        sz = image_size(p) if base.endswith((".jpg", ".jpeg", ".png")) else None
        if sz:
            dim_index.setdefault(sz, p)

    stats = collections.OrderedDict()
    def stat(kind, total=0, migrated=0, lost=0, note=None):
        s = stats.setdefault(kind, {"count": 0, "migrated": 0, "lost": 0, "notes": []})
        s["count"] += total; s["migrated"] += migrated; s["lost"] += lost
        if note and note not in s["notes"]:
            s["notes"].append(note)
    warnings = []

    medias = [T.get(m) for m in script.get("medias", [])]
    panos = [m for m in medias if m and m.get("class", "").startswith("Panorama")]
    others = [m for m in medias if m and not m.get("class", "").startswith("Panorama")]
    for m in others:
        stat(f"Media: {m['class']}", 1, 0, 1, "Panora scenes are still panoramas only")
    pano_ids = {p["id"]: i for i, p in enumerate(panos)}
    scene_id = {p["id"]: uid("s", p["id"]) for p in panos}

    sel = set(range(len(panos)))
    if only_scenes:
        labels = [str(T.text(p["id"], "label") or i + 1) for i, p in enumerate(panos)]
        sel = {i for i, lab in enumerate(labels) if lab in only_scenes}

    quiz_items = {o["id"]: o for o in T.objs.values() if o.get("class") == "QuizItem"}
    objectives = {o["id"]: T.text(o["id"], "label") or o["id"] for o in T.objs.values() if o.get("class") == "QuizObjective"}
    used_html, used_photos = set(), set()
    out_scenes = []

    for i, p in enumerate(panos):
        label = str(T.text(p["id"], "label") or i + 1)
        if i not in sel:
            continue
        srcs = T.paths_in({k: v for k, v in p.items() if k != "overlays"}, depth=1)
        src = next((find_file(s, photo_dirs, index) for s in srcs if find_file(s, photo_dirs, index)), None)
        how = "file name"
        if not src and (p.get("width"), p.get("height")) in dim_index:
            src, how = dim_index[(p["width"], p["height"])], "pixel dimensions"
        if not src:
            warnings.append(f"Scene {label}: original photo not found ({', '.join(srcs) or 'no path recorded'}); scene skipped.")
            stat("Panorama (scene)", 1, 0, 1)
            continue
        hfov, vfov = float(p.get("hfov") or 360), float(p.get("vfov") or 180)
        if abs(hfov - 360) > 0.5:
            warnings.append(f"Scene {label}: horizontal coverage {hfov:.1f}° < 360°; Panora assumes 360° (image will be stretched).")
        if abs(float(p.get("pitch") or 0)) > 0.5:
            warnings.append(f"Scene {label}: panorama is pitched {p.get('pitch')}°; Panora centres partial panoramas on the horizon.")
        jpg = resize_to_jpeg(src, max_w)
        thumb = resize_to_jpeg(src, 128, quality=70)
        cam = T.get(p.get("camera")) or {}
        ip = cam.get("initialPosition") or {}
        scene = {
            "id": scene_id[p["id"]], "name": f"Scene {label}", "caption": "",
            "image": data_url(jpg), "thumb": data_url(thumb), "vfov": round(min(180.0, vfov), 2),
            "view": {"yaw": round(float(ip.get("yaw", 0)), 2), "pitch": round(float(ip.get("pitch", 0)), 2), "fov": round(min(75.0, vfov), 0)},
            "hotspots": [],
            "source": {"tool": "3DVista", "id": p["id"], "file": os.path.basename(src), "matchedBy": how,
                       "width": p.get("width"), "height": p.get("height")},
        }
        stat("Panorama (scene)", 1, 1, 0, "image re-encoded from the original photo")
        stat("Initial camera view", 1, 1, 0, "3DVista initialPosition yaw/pitch; zoom not stored per scene")

        for ovref in p.get("overlays", []):
            ov = T.get(ovref) or {}
            cls = ov.get("class", "")
            if cls.startswith("PopupPanoramaOverlay"):
                continue  # counted with the hotspot that opens it
            if not cls.startswith("HotspotPanoramaOverlay"):
                stat(f"Overlay: {cls}", 1, 0, 1)
                continue
            item = T.get((ov.get("items") or [None])[0]) or {}
            yaw, pitch = item.get("yaw"), item.get("pitch")
            lib = item.get("libraryData") or {}
            raw_label = (ov.get("data") or {}).get("label") or item.get("label") or ""
            behaviours = []
            for a in ov.get("areas", []):
                behaviours += (T.get(a) or {}).get("behaviours", [])
            target, texts, images, objective, lost = None, [], [], None, []
            for b in behaviours:
                act = b.get("action") or b.get("class")
                if act == "openPanorama":
                    t = b.get("media", "")[5:]
                    if t in pano_ids:
                        target = t
                    else:
                        lost.append("link to non-panorama media")
                elif act == "openWindow":
                    win = T.get(b.get("window")) or {}
                    title = strip_html(T.text(win.get("id", ""), "title") or "")
                    for c in b.get("components", []):
                        comp = T.get(c.get("component")) or {}
                        cid, ccls = comp.get("id", ""), comp.get("class", "")
                        if ccls == "HTMLText":
                            t = strip_html(T.text(cid, "html"))
                            if t:
                                texts.append(t); used_html.add(cid)
                        elif ccls.startswith("Photo"):
                            images += T.paths_in(comp, 0); used_photos.add(cid)
                        else:
                            lost.append(f"window component {ccls}")
                    if title:
                        texts.insert(0, title)
                elif act == "openPopupPanoramaOverlay":
                    pop = T.get(b.get("overlay")) or {}
                    images += T.paths_in(pop, 2)
                    stat("Popup image overlay", 1, 1, 0, "merged into the hotspot that opens it")
                elif act == "quizCountToScore":
                    qi = T.get(b.get("item")) or {}
                    objective = objectives.get((qi.get("objective") or "")[5:], "objective")
                else:
                    lost.append(f"action '{act}'")
            for l in lost:
                stat(f"Hotspot behaviour: {l}", 1, 0, 1)
            if yaw is None:
                stat("Hotspot without position", 1, 0, 1)
                continue
            htype = "scene" if target else ("clue" if objective else "info")
            body = "\n\n".join(dict.fromkeys(texts))
            generic = not raw_label or re.fullmatch(r"(?i)(info|image|photo|hotspot|goto)\s*\d*", raw_label.replace("GoTo", "goto"))
            if htype == "scene":
                title = f"Go to scene {T.text(target, 'label')}" if T.text(target, 'label') else "Go to next scene"
            elif not generic:
                title = raw_label
            elif body:
                first = re.split(r"(?<=[.!?])\s|\n", body)[0]
                title = first if len(first) <= 60 else first[:57].rstrip() + "…"
            else:
                title = f"[TITLE NEEDED] {raw_label or lib.get('type') or 'hotspot'}"
            h = {"id": uid("h", ov.get("id", "")), "type": htype, "title": title, "body": body,
                 "yaw": round(float(yaw), 2), "pitch": round(float(pitch), 2), "image": "", "alt": "",
                 "target": scene_id.get(target, "") if target else "", "question": "", "options": ["", ""], "correct": 0, "feedback": "",
                 "source": {"tool": "3DVista", "id": ov.get("id"), "label": raw_label, "icon": f"{lib.get('family')}/{lib.get('type')}"}}
            if objective:
                h["source"]["objective"] = objective
            if target and pano_ids[target] not in sel:
                h["target"] = ""
                h["title"] += " [target scene not migrated]"
                warnings.append(f"Scene {label}: link to scene {T.text(target, 'label')} dropped because that scene was not selected.")
            # images: first found file is embedded; others listed in the body
            found_imgs, missing = [], []
            for im in dict.fromkeys(images):
                f = find_file(im, photo_dirs, index)
                (found_imgs if f else missing).append((im, f))
            if found_imgs:
                h["image"] = data_url(resize_to_jpeg(found_imgs[0][1], img_max, img_max))
                h["alt"] = f"[ALT TEXT NEEDED] {os.path.basename(found_imgs[0][0])}"
                stat("Hotspot image (popup or window photo)", 1, 1, 0, "alt text must be written by hand (3DVista stores none)")
            for im, _ in found_imgs[1:] + missing:
                h["body"] += ("\n\n" if h["body"] else "") + f"[IMAGE NOT MIGRATED: {os.path.basename(im)}{' — file not found' if not _ else ' — Panora holds one image per hotspot'}]"
                stat("Hotspot image (popup or window photo)", 1, 0, 1)
            if htype == "info" and not body and not found_imgs:
                h["body"] = "[TEXT NEEDED — the 3DVista hotspot had no text or image that could be recovered]"
            stat({"scene": "Hotspot: link to scene", "clue": "Hotspot: counts toward quiz objective", "info": "Hotspot: information / photo"}[htype], 1, 1, 0)
            if body:
                stat("Hotspot text (window HTML)", len(texts), len(texts), 0, "HTML formatting reduced to plain text")
            stat("Hotspot icon artwork / size", 1, 0, 1, "Panora draws its own icons per hotspot type")
            scene["hotspots"].append(h)
        out_scenes.append(scene)

    # things that are not attached to scenes
    html_all = [o for o in T.objs.values() if o.get("class") == "HTMLText"]
    skin_texts = []
    for o in html_all:
        if o["id"] in used_html:
            continue
        t = strip_html(T.text(o["id"], "html"))
        if t and "{{" not in t:
            skin_texts.append((o["id"], t))
    stat("Skin text (HUD, menus, mission panels)", len(html_all) - len(used_html), 0, len(html_all) - len(used_html), "listed in the report appendix for manual reuse")
    for cls, label in [("Container", "Skin container"), ("Button", "Skin button"), ("IconButton", "Skin icon button"), ("Image", "Skin image"),
                       ("MediaAudio", "Audio clip"), ("VideoEditable", "Video"), ("QuizQuestion", "Quiz question (skin dialog)"),
                       ("Window", "Popup window"), ("PanoramaCameraLoopSequence", "Camera auto-rotation sequence")]:
        n = sum(1 for o in T.objs.values() if o.get("class") == cls)
        if not n:
            continue
        if cls == "Window":
            continue
        stat(label, n, 0, n)
    nq = len(quiz_items)
    if nq:
        linked = sum(v["migrated"] for k, v in stats.items() if k == "Hotspot: counts toward quiz objective")
        stat("Quiz item (scored hotspot)", nq, linked, nq - linked)
    if objectives:
        stat("Quiz objective", len(objectives), 0, len(objectives), "Panora has one objective; names kept in project.source")
    photo_all = [o for o in T.objs.values() if o.get("class", "").startswith("Photo")]
    unused_ph = [o for o in photo_all if o["id"] not in used_photos]
    if unused_ph:
        stat("Photo not attached to a hotspot", len(unused_ph), 0, len(unused_ph))

    title = T.L.get("tour.name") or os.path.splitext(os.path.basename(vtp))[0]
    project = {
        "version": 2, "title": f"{title} (migrated from 3DVista)",
        "intro": "[INTRO NEEDED] This project was converted automatically from a 3DVista project. Review all texts before publishing.",
        "objective": "[OBJECTIVE NEEDED]" + (f" 3DVista objectives were: {', '.join(objectives.values())}." if objectives else ""),
        "completion": "[COMPLETION MESSAGE NEEDED]",
        "credits": f"Converted from {os.path.basename(vtp)} (3DVista {version}) with migrate_3dvista.py on {datetime.date.today().isoformat()}.",
        "importWidth": max_w,
        "start": out_scenes[0]["id"] if out_scenes else None, "scenes": out_scenes,
        "source": {"tool": "3DVista Virtual Tour PRO", "version": version, "file": os.path.basename(vtp),
                   "objectives": list(objectives.values()), "locale": T.locale},
    }
    meta = {"version": version, "files": file_list, "classes": collections.Counter(o.get("class") for o in T.objs.values()),
            "skin_texts": skin_texts, "warnings": warnings, "stats": stats, "n_panos": len(panos)}
    return project, meta

# ----------------------------------------------------------------------------- report
def report_md(vtp, out, project, meta):
    st = meta["stats"]
    lines = [f"# 3DVista → Panora migration report", "",
             f"- Source: `{vtp}` (3DVista {meta['version']}), {meta['n_panos']} panoramas in the project",
             f"- Output: `{out}` — {len(project['scenes'])} scenes, {sum(len(s['hotspots']) for s in project['scenes'])} hotspots, {os.path.getsize(out)/1048576:.1f} MB",
             f"- Date: {datetime.date.today().isoformat()}", "",
             "## Migration table", "", "| Element type | Count in 3DVista | Migrated | Lost / manual | Notes |", "|---|---:|---:|---:|---|"]
    for k, v in st.items():
        lines.append(f"| {k} | {v['count']} | {v['migrated']} | {v['lost']} | {'; '.join(v['notes'])} |")
    lines += ["", "Placeholders written into the project (search for them in the editor): `[TITLE NEEDED]`, `[TEXT NEEDED]`, `[ALT TEXT NEEDED]`, `[IMAGE NOT MIGRATED]`, `[INTRO NEEDED]`, `[OBJECTIVE NEEDED]`.", ""]
    if meta["warnings"]:
        lines += ["## Warnings", ""] + [f"- {w}" for w in meta["warnings"]] + [""]
    lines += ["## Archive contents", "", "| File | Bytes |", "|---|---:|"]
    by_dir = collections.Counter(); cnt = collections.Counter()
    for n, sz in meta["files"]:
        d = n.split("/")[0] + ("/" if "/" in n else "")
        by_dir[d] += sz; cnt[d] += 1
    for d in sorted(by_dir):
        lines.append(f"| `{d}`{f' ({cnt[d]} files)' if d.endswith('/') else ''} | {by_dir[d]:,} |")
    lines += ["", "## Object classes in script.js", "", "| Class | Count |", "|---|---:|"]
    for c, n in meta["classes"].most_common():
        lines.append(f"| {c} | {n} |")
    lines += ["", "## Appendix: skin texts not migrated (for manual reuse)", ""]
    seen = set()
    for oid, t in meta["skin_texts"]:
        if t in seen:
            continue
        seen.add(t)
        lines.append(f"- `{oid}`: {t.replace(chr(10), ' ')[:400]}")
    return "\n".join(lines) + "\n"

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("vtp", help="3DVista project (.vtp), or a .zip that contains one")
    ap.add_argument("--photos", action="append", required=True, help="folder with the original 360° photos and popup images (repeatable)")
    ap.add_argument("-o", "--out", default="migrated.panora.json")
    ap.add_argument("--extract-to", default=None, help="also unzip the .vtp here for inspection")
    ap.add_argument("--max-width", type=int, default=4096, help="panorama width in the output (default 4096)")
    ap.add_argument("--scenes", default=None, help="comma-separated 3DVista scene labels to migrate (default: all)")
    ap.add_argument("--report", default=None, help="write a Markdown migration report here")
    a = ap.parse_args()
    only = set(x.strip() for x in a.scenes.split(",")) if a.scenes else None
    project, meta = migrate(a.vtp, a.photos, a.extract_to, a.max_width, only)
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(project, f, ensure_ascii=False)
    rep = report_md(a.vtp, a.out, project, meta)
    if a.report:
        open(a.report, "w", encoding="utf-8").write(rep)
    print(rep.split("## Archive contents")[0])

if __name__ == "__main__":
    main()
