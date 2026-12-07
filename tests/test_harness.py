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


if __name__ == "__main__":
    unittest.main(verbosity=2)
