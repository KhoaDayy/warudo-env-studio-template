"""Headless Blender normalizer (Blender 4.2+/5.x). Never touches the user's open Blender session.

blender -b --factory-startup --python normalize_asset.py -- --input <file> --out <dir> --id <assetId>
        [--target-height M | --target-longest M] [--max-tris N] [--max-tex 2048] [--no-join] [--yaw DEG]

Does: import (gltf/glb/fbx/obj/blend) -> drop cameras/lights -> clear parents (keep transforms) -> apply transforms
-> join -> optional rescale -> pivot at bottom-centre -> optional decimate -> extract PBR maps per material
(roughness/metallic split out of packed glTF maps, resized to max-tex) -> FBX (Unity axes) -> 3/4 preview render
-> manifest.json consumed by EnvHarness.Api 'import_model'.
"""
import bpy, sys, os, json, math, argparse
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
ap = argparse.ArgumentParser()
ap.add_argument("--input", required=True); ap.add_argument("--out", required=True); ap.add_argument("--id", required=True)
ap.add_argument("--target-height", type=float); ap.add_argument("--target-longest", type=float)
ap.add_argument("--max-tris", type=int, default=0); ap.add_argument("--max-tex", type=int, default=2048)
ap.add_argument("--no-join", action="store_true"); ap.add_argument("--yaw", type=float, default=0.0)
ap.add_argument("--no-preview", action="store_true")
A = ap.parse_args(argv)
os.makedirs(os.path.join(A.out, "textures"), exist_ok=True)
report = {"id": A.id, "input": A.input, "warnings": []}

for o in list(bpy.data.objects): bpy.data.objects.remove(o, do_unlink=True)
ext = os.path.splitext(A.input)[1].lower()
if ext in (".gltf", ".glb"): bpy.ops.import_scene.gltf(filepath=A.input)
elif ext == ".fbx": bpy.ops.import_scene.fbx(filepath=A.input)
elif ext == ".obj": bpy.ops.wm.obj_import(filepath=A.input)
elif ext == ".blend":
    with bpy.data.libraries.load(A.input, link=False) as (src, dst): dst.objects = src.objects
    for o in dst.objects:
        if o is not None: bpy.context.scene.collection.objects.link(o)
else: raise SystemExit("unsupported input " + ext)

for o in list(bpy.data.objects):
    if o.type not in ("MESH", "EMPTY"): bpy.data.objects.remove(o, do_unlink=True)
meshes = [o for o in bpy.data.objects if o.type == "MESH"]
if not meshes: raise SystemExit("no meshes imported")
for o in bpy.data.objects:
    if o.parent is not None:
        mw = o.matrix_world.copy(); o.parent = None; o.matrix_world = mw
for o in list(bpy.data.objects):
    if o.type == "EMPTY": bpy.data.objects.remove(o, do_unlink=True)
bpy.ops.object.select_all(action="DESELECT")
for o in meshes:
    if o.data.users > 1: o.data = o.data.copy()  # make single-user before applying transforms
    o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
if not A.no_join and len(meshes) > 1:
    bpy.ops.object.join(); meshes = [bpy.context.view_layer.objects.active]
obj_list = meshes

def world_bbox(objs):
    pts = [o.matrix_world @ Vector(c) for o in objs for c in o.bound_box]
    mn = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    mx = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    return mn, mx

mn, mx = world_bbox(obj_list); size = mx - mn
report["source_size_m"] = [round(size.x, 4), round(size.y, 4), round(size.z, 4)]
s = 1.0
if A.target_height: s = A.target_height / max(size.z, 1e-6)
elif A.target_longest: s = A.target_longest / max(size.x, size.y, size.z, 1e-6)
if max(size) * s > 60 or max(size) * s < 0.01: report["warnings"].append("suspicious real-world size %.3f m - check scale" % (max(size) * s))
for o in obj_list:
    o.data.transform(Matrix.Scale(s, 4))
    if A.yaw: o.data.transform(Matrix.Rotation(math.radians(A.yaw), 4, "Z"))
mn, mx = world_bbox(obj_list); c = (mn + mx) / 2
for o in obj_list:
    o.data.transform(Matrix.Translation(Vector((-c.x, -c.y, -mn.z)))); o.location = (0, 0, 0)
    o.data.update()

def tri_count(objs):
    t = 0
    for o in objs:
        for p in o.data.polygons: t += len(p.vertices) - 2
    return t
tris = tri_count(obj_list); report["tris_before"] = tris
if A.max_tris and tris > A.max_tris:
    for o in obj_list:
        m = o.modifiers.new("dec", "DECIMATE"); m.ratio = max(0.05, A.max_tris / tris)
        bpy.context.view_layer.objects.active = o; bpy.ops.object.modifier_apply(modifier=m.name)
report["tris"] = tri_count(obj_list)
mn, mx = world_bbox(obj_list); size = mx - mn
report["size_m"] = [round(size.x, 4), round(size.y, 4), round(size.z, 4)]  # Blender X,Y,Z (Z up)

# ---- materials -> PBR maps ----
def upstream_image(sock, depth=0):
    """returns (image, channel or None, inverted) feeding a socket"""
    if depth > 5 or not sock.is_linked: return None
    l = sock.links[0]; n = l.from_node
    if n.type == "TEX_IMAGE": return (n.image, None, False)
    ch = None
    if n.type in ("SEPARATE_COLOR", "SEPRGB", "SEPARATE_RGB"): ch = {"Red": 0, "R": 0, "Green": 1, "G": 1, "Blue": 2, "B": 2}.get(l.from_socket.name)
    for inp in n.inputs:
        r = upstream_image(inp, depth + 1)
        if r: return (r[0], ch if ch is not None else r[1], r[2] or n.type == "INVERT")
    return None

def save_img(img, name, channel=None, invert=False):
    if img is None: return None
    path = os.path.join(A.out, "textures", name + ".png")
    w, h = img.size
    if w == 0: return None
    im = img.copy()
    if max(w, h) > A.max_tex:
        k = A.max_tex / max(w, h); im.scale(max(1, int(w * k)), max(1, int(h * k)))
    if channel is not None or invert:
        px = list(im.pixels)
        for i in range(0, len(px), 4):
            v = px[i + channel] if channel is not None else px[i]
            if invert: v = 1 - v
            px[i] = px[i + 1] = px[i + 2] = v; px[i + 3] = 1.0
        im.pixels = px
    im.filepath_raw = path; im.file_format = "PNG"; im.save()
    bpy.data.images.remove(im)
    return os.path.relpath(path, A.out).replace("\\", "/")

mats = []
for o in obj_list:
    for slot in o.material_slots:
        m = slot.material
        if m is None or any(x["name"] == m.name for x in mats): continue
        d = {"name": m.name, "alphaMode": "OPAQUE"}
        bsdf = next((n for n in (m.node_tree.nodes if m.use_nodes and m.node_tree else []) if n.type == "BSDF_PRINCIPLED"), None)
        if bsdf is None:
            d["baseColorFactor"] = list(m.diffuse_color); mats.append(d); continue
        def inp(*names):
            for nm in names:
                if nm in bsdf.inputs: return bsdf.inputs[nm]
        safe = "".join(ch if ch.isalnum() else "_" for ch in m.name)
        bc = inp("Base Color"); r = upstream_image(bc)
        if r: d["baseColorTex"] = save_img(r[0], safe + "_BaseColor")
        else: d["baseColorFactor"] = list(bc.default_value)
        for key, names in (("roughness", ("Roughness",)), ("metallic", ("Metallic",))):
            s_ = inp(*names); r = upstream_image(s_)
            if r: d[key + "Tex"] = save_img(r[0], safe + "_" + key.capitalize(), r[1], r[2])
            else: d[key + "Factor"] = float(s_.default_value)
        nrm = inp("Normal"); r = upstream_image(nrm)
        if r: d["normalTex"] = save_img(r[0], safe + "_Normal")
        em = inp("Emission Color", "Emission"); r = upstream_image(em) if em else None
        es = inp("Emission Strength")
        if r: d["emissionTex"] = save_img(r[0], safe + "_Emission"); d["emissionStrength"] = float(es.default_value) if es else 1.0
        elif em and es and es.default_value > 0 and sum(em.default_value[:3]) > 0: d["emissionColor"] = list(em.default_value[:3]); d["emissionStrength"] = float(es.default_value)
        al = inp("Alpha"); r = upstream_image(al)
        if r or (al and al.default_value < 0.999):
            bm = getattr(m, "surface_render_method", None) or getattr(m, "blend_method", "OPAQUE")
            d["alphaMode"] = "BLEND" if bm in ("BLEND", "BLENDED") else "MASK"
        # AO is not wired into Principled by glTF import: look for a sibling *_ao* file next to the base colour
        if d.get("baseColorTex") and r is None:
            pass
        bcimg = upstream_image(bc)
        if bcimg and bcimg[0].filepath:
            src_dir = os.path.dirname(bpy.path.abspath(bcimg[0].filepath))
            if os.path.isdir(src_dir):
                for f in os.listdir(src_dir):
                    if "_ao" in f.lower() and f.lower().endswith((".png", ".jpg")):
                        aimg = bpy.data.images.load(os.path.join(src_dir, f)); d["aoTex"] = save_img(aimg, safe + "_AO"); break
        mats.append(d)
report["materials"] = mats

# ---- export ----
bpy.ops.object.select_all(action="DESELECT")
for o in obj_list: o.select_set(True); o.name = A.id
fbx = os.path.join(A.out, A.id + ".fbx")
bpy.ops.export_scene.fbx(filepath=fbx, use_selection=True, apply_scale_options="FBX_SCALE_ALL", axis_forward="-Z", axis_up="Y",
                         apply_unit_scale=True, bake_space_transform=True, mesh_smooth_type="FACE", use_mesh_modifiers=True,
                         add_leaf_bones=False, bake_anim=False, path_mode="STRIP", embed_textures=False)
report["fbx"] = os.path.basename(fbx)

# ---- preview (3/4 view, neutral light) for the normalization review ----
if not A.no_preview:
    try:
        scn = bpy.context.scene
        engines = [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items]
        scn.render.engine = next((e for e in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE") if e in engines), "BLENDER_WORKBENCH")
        scn.render.resolution_x = scn.render.resolution_y = 512
        world = bpy.data.worlds.new("w"); scn.world = world; world.use_nodes = True
        bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND"); bg.inputs[0].default_value = (0.55, 0.57, 0.6, 1); bg.inputs[1].default_value = 0.8
        sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN")); sun.data.energy = 3.0; sun.rotation_euler = (math.radians(50), 0, math.radians(35)); scn.collection.objects.link(sun)
        cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam")); scn.collection.objects.link(cam); scn.camera = cam
        mn, mx = world_bbox(obj_list); ctr = (mn + mx) / 2; rad = (mx - mn).length * 0.5 + 1e-3
        cam.data.lens = 50; dist = rad / math.tan(cam.data.angle / 2) * 1.1
        d = Vector((math.sin(math.radians(35)), -math.cos(math.radians(35)), 0.45)).normalized()
        cam.location = ctr + d * dist
        cam.rotation_euler = (ctr - cam.location).to_track_quat("-Z", "Y").to_euler()
        scn.render.filepath = os.path.join(A.out, "preview.png"); bpy.ops.render.render(write_still=True)
        report["preview"] = "preview.png"
    except Exception as e:
        report["warnings"].append("preview failed: " + str(e))

with open(os.path.join(A.out, "manifest.json"), "w") as f: json.dump(report, f, indent=1)
print("NORMALIZE_OK " + json.dumps({k: report[k] for k in ("id", "size_m", "tris", "warnings")}))
