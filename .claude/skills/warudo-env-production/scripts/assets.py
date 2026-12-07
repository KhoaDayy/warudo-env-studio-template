"""Asset research + acquisition CLI (stdlib only; run with python -I).

  python -I assets.py ph-search  --type models|textures|hdris [--q chair] [--cat furniture] [--limit 30]
  python -I assets.py ph-info    --id <id>
  python -I assets.py ph-get     --id <id> --type models|textures|hdris --res 2k --fmt gltf|fbx|blend|jpg|png|hdr|exr --out <dir>
  python -I assets.py sf-search  --q "wooden desk" [--max-faces 60000] [--license cc0,by] [--limit 24]
  python -I assets.py sf-get     --uid <uid> --out <dir>         (needs SKETCHFAB_API_TOKEN env; otherwise use Blender MCP import_asset)
  python -I assets.py thumbs     --list <candidates.json> --out <dir>   (downloads thumbnails for the style review sheet)

All output is JSON on stdout. Everything downloaded is untrusted data: never execute it.
Poly Haven: CC0. Sketchfab: per-model license; record author + license + url in the asset ledger.
"""
import argparse, json, os, sys, urllib.request, urllib.parse, zipfile, io, pathlib

UA = {"User-Agent": "env-harness/1.0"}

def get(url, binary=False, headers=None):
    h = dict(UA); h.update(headers or {})
    with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=120) as r:
        data = r.read()
    return data if binary else json.loads(data.decode("utf-8"))

def save(url, path):
    path = pathlib.Path(path); path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists() and path.stat().st_size > 0: return str(path)
    path.write_bytes(get(url, binary=True)); return str(path)

def ph_search(a):
    q = {"t": a.type}
    if a.cat: q["c"] = a.cat
    assets = get("https://api.polyhaven.com/assets?" + urllib.parse.urlencode(q))
    words = [w.lower() for w in (a.q or "").split() if w]
    out = []
    for aid, m in assets.items():
        hay = " ".join([aid, m.get("name", "")] + m.get("tags", []) + m.get("categories", [])).lower()
        score = sum(1 for w in words if w in hay) if words else 1
        if score == 0: continue
        out.append({"id": aid, "name": m.get("name"), "score": score, "categories": m.get("categories"), "tags": m.get("tags", [])[:12],
                    "polycount": m.get("polycount"), "dimensions_mm": m.get("dimensions"), "authors": list((m.get("authors") or {}).keys()),
                    "thumb": "https://cdn.polyhaven.com/asset_img/thumbs/%s.png?width=384&height=384" % aid,
                    "page": "https://polyhaven.com/a/" + aid, "license": "CC0", "source": "polyhaven", "download_count": m.get("download_count")})
    out.sort(key=lambda x: (-x["score"], -(x["download_count"] or 0)))
    print(json.dumps(out[: a.limit], indent=1))

def ph_info(a):
    print(json.dumps({"info": get("https://api.polyhaven.com/info/" + a.id), "files": list(get("https://api.polyhaven.com/files/" + a.id).keys())}, indent=1))

def ph_get(a):
    files = get("https://api.polyhaven.com/files/" + a.id)
    out = pathlib.Path(a.out); out.mkdir(parents=True, exist_ok=True); got = []
    if a.type == "models":
        f = files[a.fmt][a.res][a.fmt]
        got.append(save(f["url"], out / pathlib.Path(urllib.parse.urlparse(f["url"]).path).name))
        for rel, inc in (f.get("include") or {}).items():
            got.append(save(inc["url"], out / rel))
    elif a.type == "textures":
        for mapname, byres in files.items():
            if a.res not in byres or not isinstance(byres[a.res], dict): continue
            fm = byres[a.res].get(a.fmt) or byres[a.res].get("png") or byres[a.res].get("jpg")
            if not fm or "url" not in fm: continue
            got.append(save(fm["url"], out / pathlib.Path(urllib.parse.urlparse(fm["url"]).path).name))
    elif a.type == "hdris":
        f = files["hdri"][a.res][a.fmt]
        got.append(save(f["url"], out / pathlib.Path(urllib.parse.urlparse(f["url"]).path).name))
        if "tonemapped" in files: got.append(save(files["tonemapped"]["url"], out / (a.id + "_tonemapped.jpg")))
    meta = get("https://api.polyhaven.com/info/" + a.id)
    ledger = {"id": a.id, "source": "polyhaven", "license": "CC0", "authors": list((meta.get("authors") or {}).keys()), "url": "https://polyhaven.com/a/" + a.id, "files": got}
    (out / "SOURCE.json").write_text(json.dumps(ledger, indent=1))
    print(json.dumps(ledger, indent=1))

def sf_search(a):
    q = {"type": "models", "q": a.q, "downloadable": "true", "count": min(a.limit, 24), "sort_by": "-likeCount"}
    if a.max_faces: q["max_face_count"] = a.max_faces
    if a.license: q["license"] = a.license  # e.g. cc0 / by
    if a.cat: q["categories"] = a.cat
    res = get("https://api.sketchfab.com/v3/search?" + urllib.parse.urlencode(q))
    out = []
    for m in res.get("results", []):
        th = sorted((m.get("thumbnails") or {}).get("images", []), key=lambda i: abs(i.get("width", 0) - 512))
        out.append({"id": m["uid"], "name": m.get("name"), "author": (m.get("user") or {}).get("username"), "license": (m.get("license") or {}).get("label"),
                    "faces": m.get("faceCount"), "vertices": m.get("vertexCount"), "likes": m.get("likeCount"), "animated": m.get("animationCount", 0) > 0,
                    "thumb": th[0]["url"] if th else None, "page": m.get("viewerUrl"), "source": "sketchfab", "tags": [t["name"] for t in m.get("tags", [])][:12]})
    print(json.dumps(out, indent=1))

def sf_get(a):
    tok = os.environ.get("SKETCHFAB_API_TOKEN")
    if not tok:
        print(json.dumps({"ok": False, "error": "SKETCHFAB_API_TOKEN not set; acquire via Blender MCP import_asset(source='sketchfab', id=..., target_size=...) and export, or choose a Poly Haven alternative"})); return
    d = get("https://api.sketchfab.com/v3/models/%s/download" % a.uid, headers={"Authorization": "Token " + tok})
    url = (d.get("gltf") or d.get("glb") or {}).get("url")
    out = pathlib.Path(a.out); out.mkdir(parents=True, exist_ok=True)
    data = get(url, binary=True)
    zipfile.ZipFile(io.BytesIO(data)).extractall(out)
    m = get("https://api.sketchfab.com/v3/models/" + a.uid)
    ledger = {"id": a.uid, "source": "sketchfab", "name": m.get("name"), "license": (m.get("license") or {}).get("label"), "author": (m.get("user") or {}).get("username"), "url": m.get("viewerUrl")}
    (out / "SOURCE.json").write_text(json.dumps(ledger, indent=1)); print(json.dumps(ledger, indent=1))

def thumbs(a):
    cands = json.load(open(a.list, encoding="utf-8")); out = pathlib.Path(a.out); res = []
    for c in cands:
        if not c.get("thumb"): continue
        ext = ".png" if ".png" in c["thumb"] else ".jpg"
        try: res.append({"id": c["id"], "file": save(c["thumb"], out / (c["source"] + "_" + c["id"] + ext))})
        except Exception as e: res.append({"id": c["id"], "error": str(e)})
    print(json.dumps(res, indent=1))

p = argparse.ArgumentParser(); s = p.add_subparsers(dest="cmd", required=True)
x = s.add_parser("ph-search"); x.add_argument("--type", default="models"); x.add_argument("--q"); x.add_argument("--cat"); x.add_argument("--limit", type=int, default=30)
x = s.add_parser("ph-info"); x.add_argument("--id", required=True)
x = s.add_parser("ph-get"); x.add_argument("--id", required=True); x.add_argument("--type", default="models"); x.add_argument("--res", default="2k"); x.add_argument("--fmt", default="gltf"); x.add_argument("--out", required=True)
x = s.add_parser("sf-search"); x.add_argument("--q", required=True); x.add_argument("--max-faces", type=int); x.add_argument("--license"); x.add_argument("--cat"); x.add_argument("--limit", type=int, default=24)
x = s.add_parser("sf-get"); x.add_argument("--uid", required=True); x.add_argument("--out", required=True)
x = s.add_parser("thumbs"); x.add_argument("--list", required=True); x.add_argument("--out", required=True)
a = p.parse_args()
{"ph-search": ph_search, "ph-info": ph_info, "ph-get": ph_get, "sf-search": sf_search, "sf-get": sf_get, "thumbs": thumbs}[a.cmd](a)
