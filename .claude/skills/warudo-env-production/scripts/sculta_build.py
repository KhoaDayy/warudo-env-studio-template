"""Build a procedural asset with sculta (first choice; headless Blender is the fallback) into the layout
env_harness import_model reads: <out>/<id>.obj + .mtl + manifest.json + preview.png + provenance.json.

  python -I sculta_build.py build --src <file.sculta> --out <dir> --id <assetId> [--max-tris N] [--cmd "npx -y sculta-3d"]
  python -I sculta_build.py glb2obj <file.glb> --out <dir> --id <assetId>      (conversion only, no sculta call)

Why OBJ: sculta exports glTF (Y-up, metres, UVs, normals, PBR factors) but no FBX, its own OBJ export is Z-up without
UVs or normals, and Unity 2021.3 has no built-in glTF importer (glTFast would pull shaders outside the mod folder).
This script converts the GLB to a Y-up OBJ that Unity's ModelImporter reads natively; materials go to the manifest and
become Standard materials in import_model. Sculta gives factors only (no texture maps): put Poly Haven texture sets
on surfaces in Unity (env_harness pbr_material) when a material needs them.

The script runs "lint" and "eval --scene --strict --critique" (exit 3 = not watertight), renders a quad preview and
records the exact commands, exit codes and mesh checks in provenance.json for reviewers. Prints one line of JSON.
"""
import argparse, hashlib, json, math, os, shlex, shutil, struct, subprocess, sys

COMP = {5120: ("b", 1), 5121: ("B", 1), 5122: ("h", 2), 5123: ("H", 2), 5125: ("I", 4), 5126: ("f", 4)}
NCOMP = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def read_glb(path):
    with open(path, "rb") as f:
        data = f.read()
    magic, version, length = struct.unpack_from("<4sII", data, 0)
    if magic != b"glTF" or version != 2:
        raise ValueError("not a glTF 2 binary: " + path)
    off, gltf, binc = 12, None, b""
    while off < length:
        clen, ctype = struct.unpack_from("<I4s", data, off)
        chunk = data[off + 8: off + 8 + clen]
        if ctype == b"JSON":
            gltf = json.loads(chunk.decode("utf-8"))
        elif ctype == b"BIN\x00":
            binc = chunk
        off += 8 + clen
    return gltf, binc


def accessor(gltf, binc, idx):
    a = gltf["accessors"][idx]
    if "sparse" in a:
        raise ValueError("sparse accessors are not supported")
    fmt, size = COMP[a["componentType"]]
    n = NCOMP[a["type"]]
    if "bufferView" not in a:
        return [tuple([0] * n)] * a["count"]
    bv = gltf["bufferViews"][a["bufferView"]]
    base = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
    stride = bv.get("byteStride") or size * n
    out = []
    for i in range(a["count"]):
        vals = struct.unpack_from("<" + fmt * n, binc, base + i * stride)
        if a.get("normalized") and fmt != "f":
            scale = float((1 << (size * 8 - (0 if fmt.isupper() else 1))) - 1)
            vals = tuple(max(v / scale, -1.0) for v in vals)
        out.append(vals)
    return out


def mat_mul(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(4)) for j in range(4)] for i in range(4)]


def node_matrix(node):
    if "matrix" in node:
        m = node["matrix"]   # column-major
        return [[m[c * 4 + r] for c in range(4)] for r in range(4)]
    tx, ty, tz = node.get("translation", (0, 0, 0))
    qx, qy, qz, qw = node.get("rotation", (0, 0, 0, 1))
    sx, sy, sz = node.get("scale", (1, 1, 1))
    r = [[1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qz * qw), 2 * (qx * qz + qy * qw)],
         [2 * (qx * qy + qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qx * qw)],
         [2 * (qx * qz - qy * qw), 2 * (qy * qz + qx * qw), 1 - 2 * (qx * qx + qy * qy)]]
    return [[r[0][0] * sx, r[0][1] * sy, r[0][2] * sz, tx], [r[1][0] * sx, r[1][1] * sy, r[1][2] * sz, ty],
            [r[2][0] * sx, r[2][1] * sy, r[2][2] * sz, tz], [0, 0, 0, 1]]


def xform(m, p, w=1.0):
    return tuple(m[i][0] * p[0] + m[i][1] * p[1] + m[i][2] * p[2] + m[i][3] * w for i in range(3))


def to_srgb(c):
    """glTF factors are linear; Unity material colours (linear project) are given in sRGB."""
    c = min(max(float(c), 0.0), 1.0)
    return round(12.92 * c if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055, 4)


def safe_name(s):
    return "".join(c if c.isalnum() or c in "_-" else "_" for c in str(s)) or "mat"


def glb_to_obj(glb, out, asset_id):
    gltf, binc = read_glb(glb)
    os.makedirs(out, exist_ok=True)
    mats = []
    for i, m in enumerate(gltf.get("materials", [])):
        pbr = m.get("pbrMetallicRoughness", {})
        bc = list(pbr.get("baseColorFactor", [1, 1, 1, 1]))
        d = {"name": safe_name(m.get("name") or "mat_%d" % i), "baseColorFactor": [to_srgb(v) for v in bc[:3]] + bc[3:4], "colorSpace": "sRGB",
             "metallicFactor": pbr.get("metallicFactor", 1.0), "roughnessFactor": pbr.get("roughnessFactor", 1.0),
             "alphaMode": m.get("alphaMode", "OPAQUE")}
        em = m.get("emissiveFactor")
        if em and sum(em) > 0:
            d["emissionColor"], d["emissionStrength"] = [to_srgb(v) for v in em], float(m.get("extensions", {}).get("KHR_materials_emissive_strength", {}).get("emissiveStrength", 1.0))
        if pbr.get("baseColorTexture") or m.get("normalTexture"):
            d["note"] = "glTF texture maps are not carried over; assign texture sets in Unity"
        mats.append(d)
    lines = ["# %s from %s (sculta_build.py, glTF Y-up metres)" % (asset_id, os.path.basename(glb)), "mtllib %s.mtl" % asset_id]
    vcount = tcount = ncount = tris = 0
    lo, hi = [math.inf] * 3, [-math.inf] * 3
    uv_missing = []
    scene = gltf.get("scenes", [{}])[gltf.get("scene", 0)] if gltf.get("scenes") else {"nodes": list(range(len(gltf.get("nodes", []))))}

    def visit(ni, parent):
        nonlocal vcount, tcount, ncount, tris
        node = gltf["nodes"][ni]
        m = mat_mul(parent, node_matrix(node))
        if "mesh" in node:
            mesh = gltf["meshes"][node["mesh"]]
            lines.append("o " + safe_name(node.get("name") or mesh.get("name") or "part_%d" % ni))
            for prim in mesh["primitives"]:
                if prim.get("mode", 4) != 4:
                    continue
                att = prim["attributes"]
                pos = [xform(m, p) for p in accessor(gltf, binc, att["POSITION"])]
                nrm = [xform(m, n, 0.0) for n in accessor(gltf, binc, att["NORMAL"])] if "NORMAL" in att else None
                uv = accessor(gltf, binc, att["TEXCOORD_0"]) if "TEXCOORD_0" in att else None
                idx = [i[0] for i in accessor(gltf, binc, prim["indices"])] if "indices" in prim else list(range(len(pos)))
                if uv is None:
                    uv_missing.append(lines[-1][2:] if lines[-1].startswith("o ") else "?")
                for p in pos:
                    lines.append("v %.6f %.6f %.6f" % p)
                    for k in range(3):
                        lo[k], hi[k] = min(lo[k], p[k]), max(hi[k], p[k])
                for t in uv or []:
                    lines.append("vt %.6f %.6f" % (t[0], 1.0 - t[1]))   # glTF v runs down, OBJ v runs up
                for n in nrm or []:
                    ln = math.sqrt(sum(c * c for c in n)) or 1.0
                    lines.append("vn %.6f %.6f %.6f" % tuple(c / ln for c in n))
                mi = prim.get("material")
                lines.append("usemtl " + (mats[mi]["name"] if mi is not None and mi < len(mats) else "default"))
                for f in range(0, len(idx) - 2, 3):
                    tri = []
                    for i in idx[f:f + 3]:
                        v = str(vcount + i + 1)
                        t = str(tcount + i + 1) if uv else ""
                        n = str(ncount + i + 1) if nrm else ""
                        tri.append(v + ("/" + t if t or n else "") + ("/" + n if n else ""))
                    lines.append("f " + " ".join(tri))
                    tris += 1
                vcount += len(pos)
                tcount += len(uv or [])
                ncount += len(nrm or [])
        for c in node.get("children", []):
            visit(c, m)

    ident = [[1 if i == j else 0 for j in range(4)] for i in range(4)]
    for ni in scene.get("nodes", []):
        visit(ni, ident)
    with open(os.path.join(out, asset_id + ".obj"), "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines) + "\n")
    mtl = []
    for d in mats or [{"name": "default", "baseColorFactor": [0.7, 0.7, 0.7, 1]}]:
        c = d["baseColorFactor"]
        mtl += ["newmtl " + d["name"], "Kd %.4f %.4f %.4f" % tuple(c[:3]), "d %.4f" % (c[3] if len(c) > 3 else 1.0), ""]
    with open(os.path.join(out, asset_id + ".mtl"), "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(mtl))
    if not math.isfinite(lo[0]):
        lo = hi = [0.0, 0.0, 0.0]
    # size_m follows normalize_asset.py (X, depth, height in metres); OBJ/glTF is Y-up so height is Y
    size = [round(hi[0] - lo[0], 4), round(hi[2] - lo[2], 4), round(hi[1] - lo[1], 4)]
    return {"model": asset_id + ".obj", "materials": mats, "tris": tris, "size_m": size, "bounds_min": [round(v, 4) for v in lo],
            "bounds_max": [round(v, 4) for v in hi], "uvMissing": uv_missing}


def run(cmd, cwd):
    p = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace", shell=(os.name == "nt"))
    return p.returncode, p.stdout, p.stderr


def build(src, out, asset_id, max_tris, cmd):
    src, out = os.path.abspath(src), os.path.abspath(out)
    os.makedirs(out, exist_ok=True)
    base = shlex.split(cmd, posix=(os.name != "nt"))
    glb = os.path.join(out, asset_id + ".glb")
    lint_cmd = base + ["lint", "--strict", "--critique", "--json", src]
    eval_cmd = base + ["eval", "--scene", "--strict", "--critique", "--json", "--out", glb, "--render", os.path.join(out, "preview.png"), "--view", "quad", src]
    lc, lout, lerr = run(lint_cmd, out)
    ec, eout, eerr = run(eval_cmd, out)
    with open(os.path.join(out, "eval.json"), "w", encoding="utf-8") as f:
        f.write(eout)
    problems, warnings = [], []
    try:
        ev = json.loads(eout)
    except ValueError:
        ev = {}
        problems.append("sculta eval gave no JSON (exit %d): %s" % (ec, (eerr or eout).strip()[-300:]))
    try:
        lint = json.loads(lout)
    except ValueError:
        lint = {}
    if ec == 3:
        problems.append("strict check failed: a part is not watertight/manifold (exit 3)")
    elif ec != 0 and not problems:
        problems.append("sculta eval exit %d: %s" % (ec, (eerr or "").strip()[-300:]))
    parts = ev.get("parts") or {}
    conv = {}
    if os.path.exists(glb) and not problems:
        conv = glb_to_obj(glb, out, asset_id)
        if conv["uvMissing"]:
            warnings.append("no UVs on %s: chain unwrap(angle=45, margin=0.01) on every part" % ", ".join(conv["uvMissing"]))
        if max_tris and conv["tris"] > max_tris:
            problems.append("tris %d > budget %d: simplify or decimate(faces=...)" % (conv["tris"], max_tris))
    findings = lint.get("findings") or lint.get("critique") or []
    if findings:
        warnings.append("%d lint/critique findings (see provenance.json)" % len(findings))
    with open(src, "rb") as f:
        digest = hashlib.sha256(f.read()).hexdigest()
    prov = {"tool": "sculta", "version_cmd": cmd + " --version", "source": src.replace("\\", "/"), "sourceSha256": digest,
            "commands": [" ".join(lint_cmd), " ".join(eval_cmd)], "exit": {"lint": lc, "eval": ec},
            "parts": len(parts), "allWatertight": all(p.get("watertight") for p in parts.values()) if parts else False,
            "maxNonManifoldEdges": max([p.get("non_manifold_edges", 0) for p in parts.values()] or [0]),
            "lintFindings": findings[:20], "warnings": ev.get("warnings", [])}
    with open(os.path.join(out, "provenance.json"), "w", encoding="utf-8") as f:
        json.dump(prov, f, indent=1)
    man = {"id": asset_id, "source": "sculta", "ok": not problems, **conv, "fbx": None, "preview": "preview.png",
           "provenance": "provenance.json", "problems": problems, "warnings": warnings}
    with open(os.path.join(out, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(man, f, indent=1)
    return {"id": asset_id, "ok": not problems, "manifest": os.path.join(out, "manifest.json").replace("\\", "/"),
            "tris": conv.get("tris"), "size_m": conv.get("size_m"), "problems": problems, "warnings": warnings}


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="action", required=True)
    b = sub.add_parser("build"); b.add_argument("--src", required=True); b.add_argument("--out", required=True); b.add_argument("--id", required=True)
    b.add_argument("--max-tris", type=int, default=0); b.add_argument("--cmd", default=os.environ.get("SCULTA_CMD", "npx -y sculta-3d"))
    g = sub.add_parser("glb2obj"); g.add_argument("glb"); g.add_argument("--out", required=True); g.add_argument("--id", required=True)
    a = ap.parse_args()
    if a.action == "build":
        res = build(a.src, a.out, a.id, a.max_tris, a.cmd)
    else:
        res = glb_to_obj(a.glb, a.out, a.id)
    print(json.dumps(res, ensure_ascii=False))
    sys.exit(0 if res.get("ok", True) else 1)


if __name__ == "__main__":
    main()
