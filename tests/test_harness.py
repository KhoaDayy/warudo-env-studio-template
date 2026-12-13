"""Offline tests for the harness scripts. No Unity, Warudo or Blender needed.

    python -I tests/test_harness.py
"""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS = ROOT / ".claude" / "skills" / "warudo-env-production" / "scripts"


def py(script, *args, cwd=None):
    p = subprocess.run([sys.executable, "-I", str(SCRIPTS / script), *args], cwd=cwd, capture_output=True, text=True, encoding="utf-8")
    return p.returncode, p.stdout, p.stderr


def fake_project(tmp: Path, version="2021.3.45f2", packages=("app.warudo.modtool", "com.coplaydev.unity-mcp"), local=None):
    (tmp / "ProjectSettings").mkdir(parents=True)
    (tmp / "Packages").mkdir()
    (tmp / "ProjectSettings" / "ProjectVersion.txt").write_text("m_EditorVersion: %s\n" % version, encoding="utf-8")
    (tmp / "Packages" / "manifest.json").write_text(json.dumps({"dependencies": {p: "x" for p in packages}}), encoding="utf-8")
    if local is not None:
        (tmp / "harness.local.json").write_text(json.dumps(local), encoding="utf-8")
    return tmp


class HarnessEnvTests(unittest.TestCase):
    def test_this_repository_is_a_valid_project(self):
        code, out, err = py("harness_env.py", "--json", cwd=ROOT)
        data = json.loads(out)
        self.assertEqual(data["unityVersion"], "2021.3.45f2")
        self.assertEqual(Path(data["projectRoot"]).resolve(), ROOT)
        self.assertIn(data["backend"], ("claude", "codex"))
        self.assertTrue(data["pythonCmd"].endswith("python -I"), data["pythonCmd"])
        self.assertFalse(any("manifest.json is missing" in p for p in data["problems"]), data["problems"])

    def test_overrides_and_forced_backend(self):
        with tempfile.TemporaryDirectory() as d:
            warudo = Path(d) / "Warudo"
            blender = Path(d) / "blender.exe"
            blender.write_text("", encoding="utf-8")
            root = fake_project(Path(d) / "proj", local={"backend": "claude", "warudoDir": str(warudo), "blenderExe": str(blender), "author": "Tester"})
            code, out, _ = py("harness_env.py", "--json", cwd=root / "ProjectSettings")
            data = json.loads(out)
            self.assertEqual(code, 0, data["problems"])
            self.assertEqual(data["backend"], "claude")
            self.assertTrue(data["warudoEnvDir"].endswith("Warudo_Data/StreamingAssets/Environments"))
            self.assertEqual(data["author"], "Tester")
            self.assertEqual(Path(data["projectRoot"]).resolve(), root.resolve())

    def test_wrong_unity_version_and_missing_packages_fail(self):
        with tempfile.TemporaryDirectory() as d:
            root = fake_project(Path(d), version="2022.3.0f1", packages=("com.unity.ugui",), local={"backend": "claude"})
            code, out, _ = py("harness_env.py", "--json", cwd=root)
            data = json.loads(out)
            self.assertEqual(code, 1)
            self.assertFalse(data["ok"])
            self.assertEqual(len([p for p in data["problems"] if "manifest.json is missing" in p]), 2)
            self.assertTrue(any("ProjectVersion" in p for p in data["problems"]))

    def test_forced_codex_without_accounts_is_a_problem(self):
        with tempfile.TemporaryDirectory() as d:
            root = fake_project(Path(d), local={"backend": "codex", "aoExe": str(Path(d) / "missing-ao.exe")})
            code, out, _ = py("harness_env.py", "--json", cwd=root)
            data = json.loads(out)
            self.assertEqual(code, 1)
            self.assertTrue(any("backend=codex" in p for p in data["problems"]))

    def test_invalid_local_config_is_reported(self):
        with tempfile.TemporaryDirectory() as d:
            root = fake_project(Path(d))
            (root / "harness.local.json").write_text("{not json", encoding="utf-8")
            code, out, _ = py("harness_env.py", "--json", cwd=root)
            self.assertTrue(any("harness.local.json" in p for p in json.loads(out)["problems"]))


class StateTests(unittest.TestCase):
    def test_roundtrip_and_completed(self):
        with tempfile.TemporaryDirectory() as job:
            self.assertEqual(py("state.py", job, "completed")[1].strip(), "[]")
            py("state.py", job, "merge", json.dumps({"envName": "Test", "profile": "draft", "stages": {"x": 1}}))
            py("state.py", job, "set-stage", "art_direction", json.dumps({"status": "passed", "finalScore": 8}))
            py("state.py", job, "set-stage", "assembly", json.dumps({"status": "failed"}))
            py("state.py", job, "set-stage", "assembly_exterior", json.dumps({"status": "passed_with_waiver"}))
            self.assertEqual(json.loads(py("state.py", job, "completed")[1]), ["art_direction", "assembly_exterior"])
            self.assertEqual(json.loads(py("state.py", job, "get-stage", "art_direction")[1])["finalScore"], 8)
            summary = json.loads(py("state.py", job, "get")[1])
            self.assertEqual(summary["envName"], "Test")
            self.assertEqual(summary["stages"]["assembly"], "failed")
            self.assertNotIn("x", summary["stages"])
            self.assertTrue(os.path.exists(os.path.join(job, "state.json.bak")))


class WorkflowStaticTests(unittest.TestCase):
    WF = ROOT / ".claude" / "workflows" / "warudo-env-production.js"

    def test_no_machine_specific_paths(self):
        for base in (ROOT / ".claude", ROOT / "Assets" / "EnvHarness"):
            for f in base.rglob("*"):
                if f.is_file() and f.suffix in (".js", ".md", ".py", ".cs", ".json", ".ps1"):
                    text = f.read_text(encoding="utf-8", errors="replace")
                    for needle in ("C:/Users/", "C:\\Users\\", "Program Files (x86)/Steam", "Blender 5.2/"):
                        self.assertNotIn(needle, text, "%s contains %s" % (f, needle))

    def test_workflow_shape(self):
        s = self.WF.read_text(encoding="utf-8")
        self.assertTrue(s.lstrip().startswith("export const meta = {"), "meta must be the first statement")
        for forbidden in ("Date.now", "Math.random", "import("):
            self.assertNotIn(forbidden, s)
        self.assertIn("harness_env.py --json", s)
        self.assertIn("claudeWork(", s)

    def test_workflow_parses(self):
        node = __import__("shutil").which("node")
        if not node:
            self.skipTest("node not installed")
        with tempfile.TemporaryDirectory() as d:
            m = Path(d) / "wf.mjs"
            m.write_text(self.WF.read_text(encoding="utf-8"), encoding="utf-8")
            p = subprocess.run([node, "--check", str(m)], capture_output=True, text=True)
            self.assertEqual(p.returncode, 0, p.stderr)


def job_tree(tmp: Path, env="TestEnv"):
    """<tmp>/proj/EnvJobs/<env> + <tmp>/proj/Assets/<env> with a few files."""
    proj = tmp / "proj"
    job = proj / "EnvJobs" / env
    mod = proj / "Assets" / env
    (mod / "Materials").mkdir(parents=True)
    job.mkdir(parents=True)
    (mod / "Materials" / "a.mat").write_text("A1", encoding="utf-8")
    (mod / "Materials" / "a.mat.meta").write_text("guid: a", encoding="utf-8")
    (mod / "Environment.unity").write_text("SCENE1", encoding="utf-8")
    (proj / "Assets" / (env + ".meta")).write_text("guid: mod", encoding="utf-8")
    return proj, job, mod


class SnapshotTests(unittest.TestCase):
    def test_save_restore_prunes_additions_and_keeps_scene(self):
        with tempfile.TemporaryDirectory() as d:
            proj, job, mod = job_tree(Path(d))
            code, out, err = py("snapshot.py", str(job), "save", "blockout-r00")
            self.assertEqual(code, 0, err)
            first = json.loads(out)
            self.assertEqual(first["files"], 3)   # a.mat, a.mat.meta, Assets/TestEnv.meta (scene skipped)
            (mod / "Materials" / "a.mat").write_text("A2", encoding="utf-8")
            (mod / "Materials" / "b.mat").write_text("B", encoding="utf-8")
            (mod / "Environment.unity").write_text("SCENE2", encoding="utf-8")
            second = json.loads(py("snapshot.py", str(job), "save", "blockout-r01")[1])
            self.assertEqual(second["newBlobs"], 2)   # only the changed and the new file are stored again
            diff = json.loads(py("snapshot.py", str(job), "diff", "blockout-r00")[1])
            self.assertEqual((diff["changed"], diff["added"]), (1, 1))
            res = json.loads(py("snapshot.py", str(job), "restore", "blockout-r00")[1])
            self.assertEqual((res["rewritten"], res["deleted"]), (1, 1))
            self.assertEqual((mod / "Materials" / "a.mat").read_text(encoding="utf-8"), "A1")
            self.assertFalse((mod / "Materials" / "b.mat").exists())
            self.assertEqual((mod / "Environment.unity").read_text(encoding="utf-8"), "SCENE2")   # scene is env_harness's job
            undo = json.loads(py("snapshot.py", str(job), "restore", res["undo"])[1])
            self.assertTrue(undo["ok"])
            self.assertEqual((mod / "Materials" / "b.mat").read_text(encoding="utf-8"), "B")

    def test_rejects_path_labels(self):
        with tempfile.TemporaryDirectory() as d:
            _, job, _ = job_tree(Path(d))
            code, _, _ = py("snapshot.py", str(job), "save", "../evil")
            self.assertNotEqual(code, 0)


def write_capture(job: Path, stage, rnd, stats=None, missing=False):
    cdir = job / "captures" / stage / ("r%02d" % rnd)
    cdir.mkdir(parents=True)
    shots = []
    for v in ("warudo_front", "wide"):
        f = cdir / (v + ".png")
        if not (missing and v == "wide"):
            f.write_bytes(b"png")
        shots.append({"view": v, "file": str(f), "stats": (stats or {}).get(v, {"blackFrac": 0.01, "clippedFrac": 0.0, "magentaFrac": 0.0})})
    (cdir / "sheet.png").write_bytes(b"png")
    (cdir / "manifest.json").write_text(json.dumps({"stage": stage, "round": rnd, "shots": shots, "sheet": str(cdir / "sheet.png")}), encoding="utf-8")


class GateTests(unittest.TestCase):
    def test_precheck_flags(self):
        with tempfile.TemporaryDirectory() as d:
            job = Path(d) / "job"
            write_capture(job, "lighting", 0, stats={"wide": {"blackFrac": 0.4, "clippedFrac": 0.0, "magentaFrac": 0.0}})
            out = json.loads(py("gate.py", "precheck", str(job), "lighting", "0")[1])
            self.assertTrue(out["ok"])            # dark frame is a hint, not a blocker
            self.assertEqual(out["majors"], 1)
            write_capture(job, "shaders", 0, stats={"wide": {"magentaFrac": 0.01}}, missing=True)
            (job / "audit").mkdir()
            (job / "audit" / "shaders.json").write_text(json.dumps({"ok": False, "errors": ["non-BiRP shader X", "triangles 2 > budget 1"]}), encoding="utf-8")
            out = json.loads(py("gate.py", "precheck", str(job), "shaders", "0", "--audit-block", "shaders")[1])
            self.assertFalse(out["ok"])
            self.assertEqual(out["blockers"], 3)  # missing view, magenta, shader audit error (budget error not blocking here)

    def test_request_is_small_and_relative(self):
        with tempfile.TemporaryDirectory() as d:
            job = Path(d) / "job"
            write_capture(job, "assembly", 1)
            py("gate.py", "precheck", str(job), "assembly", "1")
            out = json.loads(py("gate.py", "request", str(job), "assembly", "1", "--snapshot", "assembly-r01", "--note", "x" * 900)[1])
            req = json.loads(Path(out["request"]).read_text(encoding="utf-8"))
            self.assertLess(out["bytes"], 3000)
            self.assertEqual(req["evidence"]["sheet"], "captures/assembly/r01/sheet.png")
            self.assertEqual(len(req["note"]), 400)
            self.assertTrue(req["summary"]["precheck"]["ok"])

    def test_close_ledger_and_require_clear(self):
        with tempfile.TemporaryDirectory() as d:
            job = Path(d) / "job"
            (job / "reviews").mkdir(parents=True)
            issue = {"severity": "major", "area": "grounding", "view": "wide", "evidence": "chair floats", "root_cause": "pivot",
                     "owner_stage": "assembly", "blocking": True, "fix": "snap"}
            later = dict(issue, owner_stage="lighting", area="leak", evidence="light leak", root_cause="gap", blocking=False)
            v0 = job / "reviews" / "assembly-art.json"
            v0.write_text(json.dumps({"issues": [issue, later, dict(issue, severity="minor", area="x")], "issue_checks": []}), encoding="utf-8")
            ck = json.dumps({"status": "accepted_with_issues", "bestRound": 1})
            out = json.loads(py("gate.py", "close", str(job), "assembly", "--checkpoint", ck, "--verdicts", str(v0))[1])
            self.assertEqual(out["ledger"]["added"], 2)          # minor issues are not tracked
            self.assertEqual(out["openBlocking"], ["L001"])
            items = json.loads(py("gate.py", "open-items", str(job), "--owner", "lighting")[1])
            self.assertEqual([i["status"] for i in items], ["deferred"])
            v1 = job / "reviews" / "final.json"
            v1.write_text(json.dumps({"issues": [], "issue_checks": [{"issue": "L001 chair", "status": "resolved", "evidence": "grounded"}]}), encoding="utf-8")
            out = json.loads(py("gate.py", "close", str(job), "export", "--checkpoint", json.dumps({"status": "passed"}), "--verdicts", str(v1), "--require-clear")[1])
            self.assertEqual(out["openBlocking"], [])
            self.assertEqual(out["status"], "passed")
            v2 = job / "reviews" / "final2.json"
            v2.write_text(json.dumps({"issues": [dict(issue, owner_stage="export", area="pink", evidence="pink sofa", severity="blocker")], "issue_checks": []}), encoding="utf-8")
            out = json.loads(py("gate.py", "close", str(job), "export", "--checkpoint", json.dumps({"status": "passed"}), "--verdicts", str(v2), "--require-clear")[1])
            self.assertEqual(out["status"], "failed")
            state = json.loads((job / "state.json").read_text(encoding="utf-8"))
            self.assertEqual(state["stages"]["export"]["status"], "failed")
            status = json.loads(py("gate.py", "status", str(job))[1])
            self.assertEqual(status["stages"]["assembly"]["status"], "accepted_with_issues")


class SpecTests(unittest.TestCase):
    STAGES = ["preflight", "art_direction", "asset_research", "normalization", "blockout", "assembly", "materials",
              "shaders", "lighting", "vfx", "optimization", "export", "warudo_validation"]

    def test_every_spec_fits_under_hook_limit(self):
        # Output hooks (context-mode) replace tool output over ~4 KB with a pointer, so every spec must stay below it.
        for stage in self.STAGES:
            for role in ("build", "review", "close", "section"):
                if stage == "preflight" and role != "section":
                    continue
                code, out, err = py("spec.py", stage, "--for", role)
                self.assertEqual(code, 0, (stage, role, err))
                self.assertLess(len(out.encode("utf-8")), 4000, (stage, role))
                self.assertGreater(len(out), 200, (stage, role))
        code, out, _ = py("spec.py", "export", "--for", "holistic")
        self.assertLess(len(out.encode("utf-8")), 4000)
        self.assertIn("Must (warudo_validation)", py("spec.py", "warudo_validation", "--for", "review")[1])


    def test_reference_files_fit_under_read_limit(self):
        # A Read of a file over ~5 KB is cut by the context-mode hook; stages.md is read through spec.py instead.
        refs = SCRIPTS.parent / "references"
        for f in refs.glob("*.md"):
            if f.name != "stages.md":
                self.assertLess(f.stat().st_size, 4700, f.name)


class WorkflowSimulationTests(unittest.TestCase):
    """Runs the real workflow script with fake agents (tests/workflow_sim.mjs)."""

    def sim(self, scenario, args):
        node = __import__("shutil").which("node")
        if not node:
            self.skipTest("node not installed")
        p = subprocess.run([node, str(ROOT / "tests" / "workflow_sim.mjs"), scenario, json.dumps(args)], capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(p.returncode, 0, p.stderr)
        return json.loads(p.stdout.strip().splitlines()[-1])

    def test_standard_run_agent_budget(self):
        out = self.sim("pass", {"brief": "cozy study", "profile": "standard"})
        self.assertIn("done", out["logs"][-1])
        self.assertLessEqual(len(out["calls"]), 50, out["calls"])
        self.assertEqual(sum("xhigh" in c for c in out["calls"]), 1)        # only the final holistic review
        self.assertFalse(any("ledger" in c or "entry snapshot" in c or "categories" in c for c in out["calls"]))

    def test_draft_skips_model_review_on_minor_gates(self):
        out = self.sim("pass", {"brief": "cozy study", "profile": "draft"})
        self.assertFalse(any(c.startswith(("blockout review", "vfx review", "optimization review")) for c in out["calls"]))
        self.assertLessEqual(len(out["calls"]), 36)

    def test_small_gain_stops_refining(self):
        out = self.sim("slow", {"brief": "x", "profile": "standard", "stopAfter": "assembly"})
        self.assertEqual(sum(c.startswith("assembly build") for c in out["calls"]), 2)
        self.assertTrue(any("stop refining" in m for m in out["logs"]))

    def test_precheck_failure_skips_reviewers_and_next_round_is_full(self):
        out = self.sim("precheck", {"envName": "X", "only": ["lighting"]})
        calls = [c.split(" [")[0] for c in out["calls"]]
        self.assertNotIn("lighting review art r0", calls)
        self.assertIn("lighting review art r1", calls)    # round after a precheck failure gets the round-0 panel

    def test_builder_out_of_continuations_is_capped(self):
        out = self.sim("capped", {"envName": "X", "only": ["lighting"]})
        builds = [c.split(" [")[0] for c in out["calls"] if c.startswith("lighting build r0")]
        self.assertEqual(len(builds), 3)                     # first session + MAX_CONTINUES
        self.assertNotIn("last session", out["prompts"]["lighting build r0 part 1"])
        self.assertIn("last session", out["prompts"]["lighting build r0 part 2"])
        self.assertIn("lighting=capped", out["logs"][-1])
        self.assertFalse(any(c.startswith("lighting review") for c in out["calls"]))


    def test_blender_is_default_and_sculta_is_optional(self):
        out = self.sim("pass", {"brief": "x", "stopAfter": "normalization"})
        self.assertNotIn("sculta_build.py build", out["normalizePrompt"])       # default: Blender
        self.assertIn("blender.exe", out["normalizePrompt"])
        out = self.sim("pass", {"brief": "x", "stopAfter": "normalization", "modeler": "sculta"})
        p = out["normalizePrompt"]
        self.assertIn("sculta_build.py build", p)
        self.assertLess(p.index("Model it with sculta"), p.index("Fallback when sculta"))   # Blender stays the fallback
        self.assertIn("-b --factory-startup --python build.py", p[p.index("Fallback when sculta"):])
        out = self.sim("noSculta", {"brief": "x", "stopAfter": "normalization", "modeler": "sculta"})
        self.assertNotIn("sculta_build.py build", out["normalizePrompt"])     # sculta unavailable -> Blender


def write_glb(path: Path):
    """One textured-UV triangle with a linear red material, as sculta exports it (Y-up glTF)."""
    import struct
    pos = struct.pack("<9f", 0, 0, 0, 1, 0, 0, 0, 2, -1)
    nrm = struct.pack("<9f", 0, 0, 1, 0, 0, 1, 0, 0, 1)
    uv = struct.pack("<6f", 0, 0, 1, 0, 0, 1)
    idx = struct.pack("<3H", 0, 1, 2) + b"\0\0"
    binc = pos + nrm + uv + idx
    gltf = {"asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}],
            "nodes": [{"name": "body", "mesh": 0, "translation": [0, 0.5, 0]}],
            "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "NORMAL": 1, "TEXCOORD_0": 2}, "indices": 3, "material": 0}]}],
            "materials": [{"name": "mat_red", "pbrMetallicRoughness": {"baseColorFactor": [0.6038, 0.0331, 0.0331, 1], "metallicFactor": 0, "roughnessFactor": 0.6}}],
            "buffers": [{"byteLength": len(binc)}],
            "bufferViews": [{"buffer": 0, "byteOffset": 0, "byteLength": 36}, {"buffer": 0, "byteOffset": 36, "byteLength": 36},
                            {"buffer": 0, "byteOffset": 72, "byteLength": 24}, {"buffer": 0, "byteOffset": 96, "byteLength": 6}],
            "accessors": [{"bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3"},
                          {"bufferView": 1, "componentType": 5126, "count": 3, "type": "VEC3"},
                          {"bufferView": 2, "componentType": 5126, "count": 3, "type": "VEC2"},
                          {"bufferView": 3, "componentType": 5123, "count": 3, "type": "SCALAR"}]}
    js = json.dumps(gltf).encode("utf-8")
    js += b" " * (-len(js) % 4)
    body = struct.pack("<I4s", len(js), b"JSON") + js + struct.pack("<I4s", len(binc), b"BIN\0") + binc
    path.write_bytes(struct.pack("<4sII", b"glTF", 2, 12 + len(body)) + body)


class ScultaBuildTests(unittest.TestCase):
    def test_glb_to_obj_keeps_axes_uvs_normals_and_srgb_colour(self):
        with tempfile.TemporaryDirectory() as d:
            glb = Path(d) / "t.glb"
            write_glb(glb)
            code, out, err = py("sculta_build.py", "glb2obj", str(glb), "--out", str(Path(d) / "out"), "--id", "chair")
            self.assertEqual(code, 0, err)
            res = json.loads(out)
            self.assertEqual(res["model"], "chair.obj")
            self.assertEqual(res["tris"], 1)
            self.assertEqual(res["size_m"], [1.0, 1.0, 2.0])              # x, depth, height (Y-up source)
            self.assertEqual(res["bounds_min"][1], 0.5)                     # node translation applied
            self.assertAlmostEqual(res["materials"][0]["baseColorFactor"][0], 0.8, places=2)   # linear -> sRGB
            obj = (Path(d) / "out" / "chair.obj").read_text(encoding="utf-8").splitlines()
            self.assertIn("mtllib chair.mtl", obj)
            self.assertIn("usemtl mat_red", obj)
            self.assertIn("vt 0.000000 1.000000", obj)                      # glTF v flipped for OBJ
            self.assertIn("f 1/1/1 2/2/2 3/3/3", obj)
            self.assertTrue((Path(d) / "out" / "chair.mtl").exists())

    @unittest.skipUnless(os.environ.get("SCULTA_LIVE"), "set SCULTA_LIVE=1 to run the real sculta CLI (npx)")
    def test_live_build(self):
        with tempfile.TemporaryDirectory() as d:
            src = Path(d) / "box.sculta"
            src.write_text('units("m")\nbody = box(1, 1, 2) | align_z0(0) | mat("mat_oak", color=(0.5, 0.35, 0.2)) | unwrap(angle=45, margin=0.01)\n', encoding="utf-8")
            code, out, err = py("sculta_build.py", "build", "--src", str(src), "--out", str(Path(d) / "out"), "--id", "box", "--max-tris", "100")
            self.assertEqual(code, 0, out + err)
            self.assertEqual(json.loads(out)["size_m"], [1.0, 1.0, 2.0])


if __name__ == "__main__":
    unittest.main(verbosity=2)
