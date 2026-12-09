#!/usr/bin/env python3
"""Discover the local tool chain for the Warudo environment harness.

Usage (from anywhere inside the project):
    python -I .claude/skills/warudo-env-production/scripts/harness_env.py          # human report
    python -I .claude/skills/warudo-env-production/scripts/harness_env.py --json   # machine-readable (used by the workflow)

Every value can be overridden in <project>/harness.local.json (git-ignored). See harness.local.example.json.
Exit code: 0 when every required item is present, 1 otherwise.
"""
from __future__ import annotations

import glob
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

REQUIRED_UNITY = "2021.3.45f2"
SKILL_DIR = Path(__file__).resolve().parent.parent


def find_project_root(start: Path) -> Path | None:
    for p in [start, *start.parents]:
        if (p / "ProjectSettings" / "ProjectVersion.txt").is_file() and (p / "Packages" / "manifest.json").is_file():
            return p
    return None


def load_local(root: Path) -> dict:
    f = root / "harness.local.json"
    if f.is_file():
        try:
            return json.loads(f.read_text(encoding="utf-8"))
        except (OSError, ValueError) as e:
            return {"_error": "harness.local.json is not valid JSON: %s" % e}
    return {}


def posix(p) -> str:
    return str(p).replace("\\", "/") if p else ""


def project_unity_version(root: Path) -> str:
    m = re.search(r"m_EditorVersion:\s*(\S+)", (root / "ProjectSettings" / "ProjectVersion.txt").read_text(encoding="utf-8"))
    return m.group(1) if m else ""


def find_unity(local: dict) -> str:
    if local.get("unityExe"):
        return local["unityExe"]
    cands = [
        os.path.join(os.environ.get("ProgramFiles", r"C:\Program Files"), "Unity", "Hub", "Editor", REQUIRED_UNITY, "Editor", "Unity.exe"),
        os.path.join(os.environ.get("ProgramFiles", r"C:\Program Files"), "Unity " + REQUIRED_UNITY, "Editor", "Unity.exe"),
    ]
    hub_cfg = Path(os.environ.get("APPDATA", "")) / "UnityHub" / "secondaryInstallPath.json"
    if hub_cfg.is_file():
        try:
            sec = json.loads(hub_cfg.read_text(encoding="utf-8"))
            if isinstance(sec, str) and sec:
                cands.append(os.path.join(sec, REQUIRED_UNITY, "Editor", "Unity.exe"))
        except ValueError:
            pass
    return next((c for c in cands if os.path.isfile(c)), "")


def steam_libraries() -> list[str]:
    roots = []
    if os.name == "nt":
        try:
            import winreg
            for hive, key, val in [
                (winreg.HKEY_CURRENT_USER, r"Software\Valve\Steam", "SteamPath"),
                (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Valve\Steam", "InstallPath"),
                (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Valve\Steam", "InstallPath"),
            ]:
                try:
                    with winreg.OpenKey(hive, key) as k:
                        roots.append(winreg.QueryValueEx(k, val)[0])
                except OSError:
                    pass
        except ImportError:
            pass
    roots.append(os.path.join(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"), "Steam"))
    libs = []
    for r in roots:
        vdf = os.path.join(r, "steamapps", "libraryfolders.vdf")
        libs.append(r)
        if os.path.isfile(vdf):
            try:
                libs += [p.replace("\\\\", "\\") for p in re.findall(r'"path"\s+"([^"]+)"', open(vdf, encoding="utf-8", errors="replace").read())]
            except OSError:
                pass
    seen, out = set(), []
    for l in libs:
        n = os.path.normcase(os.path.normpath(l))
        if n not in seen:
            seen.add(n)
            out.append(l)
    return out


def find_warudo(local: dict) -> tuple[str, str]:
    """Return (warudo install dir, Environments dir)."""
    if local.get("warudoEnvDir"):
        env_dir = local["warudoEnvDir"]
        return posix(Path(env_dir).parents[2]) if len(Path(env_dir).parents) > 2 else "", posix(env_dir)
    if local.get("warudoDir"):
        d = local["warudoDir"]
        return posix(d), posix(os.path.join(d, "Warudo_Data", "StreamingAssets", "Environments"))
    for lib in steam_libraries():
        d = os.path.join(lib, "steamapps", "common", "Warudo")
        if os.path.isfile(os.path.join(d, "Warudo.exe")):
            return posix(d), posix(os.path.join(d, "Warudo_Data", "StreamingAssets", "Environments"))
    return "", ""


def version_key(path: str):
    m = re.search(r"Blender (\d+)\.(\d+)", path)
    return (int(m.group(1)), int(m.group(2))) if m else (0, 0)


def find_blender(local: dict) -> str:
    if local.get("blenderExe"):
        return local["blenderExe"]
    if os.environ.get("BLENDER_EXE"):
        return os.environ["BLENDER_EXE"]
    pf = os.environ.get("ProgramFiles", r"C:\Program Files")
    found = sorted(glob.glob(os.path.join(pf, "Blender Foundation", "Blender *", "blender.exe")), key=version_key)
    if found:
        return found[-1]
    return shutil.which("blender") or ""


def find_python_cmd(local: dict) -> str:
    """How agents run the harness scripts: uv (resolves a real interpreter, ~95 ms vs ~160 ms through the WindowsApps
    python alias on this kind of machine) with plain python -I as the fallback."""
    if local.get("pythonCmd"):
        return local["pythonCmd"]
    return "uv run --no-project python -I" if shutil.which("uv") else "python -I"


def find_sculta(local: dict) -> str:
    """Command prefix for the optional sculta CLI (procedural modeling when modeler=sculta). Not executed here to keep the check fast."""
    if local.get("scultaCmd"):
        return local["scultaCmd"]
    if os.environ.get("SCULTA_CMD"):
        return os.environ["SCULTA_CMD"]
    if shutil.which("sculta"):
        return "sculta"
    return "npx -y sculta-3d" if shutil.which("npx") else ""


def run(cmd: list[str], timeout: int = 20) -> tuple[int, str]:
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, encoding="utf-8", errors="replace")
        return p.returncode, (p.stdout or "") + (p.stderr or "")
    except (OSError, subprocess.TimeoutExpired) as e:
        return -1, str(e)


def detect_codex(local: dict) -> dict:
    """Orchestrator (ao) + Codex accounts. Healthy account routing is verified again by the workflow."""
    ao = local.get("aoExe") or shutil.which("ao") or ""
    info = {"available": False, "ao": posix(ao), "codex": posix(shutil.which("codex") or ""), "accounts": 0, "aoProject": local.get("aoProject", "")}
    if not ao:
        return info
    code, out = run([ao, "account", "ls", "--agent", "codex"])
    if code != 0:
        info["note"] = (out.strip().splitlines() or ["ao account ls failed"])[0][:200]
    else:
        lines = [l for l in out.splitlines() if l.strip() and not re.search(r"error|unavailable|signed out|not signed", l, re.I)]
        ids = [l for l in lines if re.search(r"codex", l, re.I) or re.match(r"^\s*[\w-]{4,}\s", l)]
        info["accounts"] = max(0, len(ids) - (1 if ids and re.search(r"\bid\b|account", ids[0], re.I) else 0))
    info["available"] = info["accounts"] >= 2
    return info


def git_lfs_ok() -> bool:
    return run(["git", "lfs", "version"])[0] == 0


def main() -> int:
    as_json = "--json" in sys.argv
    root = find_project_root(Path.cwd().resolve()) or find_project_root(SKILL_DIR)
    problems, warnings = [], []
    if not root:
        out = {"ok": False, "problems": ["Run this inside the Unity project (no ProjectSettings/ProjectVersion.txt found)."]}
        print(json.dumps(out, indent=2) if as_json else out["problems"][0])
        return 1
    local = load_local(root)
    if "_error" in local:
        problems.append(local["_error"])
        local = {}

    pver = project_unity_version(root)
    if pver != REQUIRED_UNITY:
        problems.append("ProjectVersion is %s, expected %s." % (pver, REQUIRED_UNITY))
    unity = find_unity(local)
    if not unity:
        warnings.append("Unity %s not found under Unity Hub. Install it, or set unityExe in harness.local.json." % REQUIRED_UNITY)

    manifest = json.loads((root / "Packages" / "manifest.json").read_text(encoding="utf-8")).get("dependencies", {})
    for pkg in ("app.warudo.modtool", "com.coplaydev.unity-mcp"):
        if pkg not in manifest:
            problems.append("Packages/manifest.json is missing %s." % pkg)

    warudo_dir, warudo_env = find_warudo(local)
    if not warudo_env:
        warnings.append("Warudo not found in any Steam library. Export will build the .warudo but cannot install/verify it. Set warudoDir in harness.local.json.")
    blender = find_blender(local)
    if not blender:
        warnings.append("Blender not found. Normalization needs headless Blender (set blenderExe in harness.local.json); procedural items can use sculta if it is available.")
    sculta = find_sculta(local)
    modeler = local.get("modeler", "blender")
    if modeler == "sculta" and not sculta:
        warnings.append("modeler=sculta but sculta is not available (needs Node.js/npx or scultaCmd); procedural modeling uses Blender.")
    codex = detect_codex(local)
    backend_pref = local.get("backend", "auto")
    backend = backend_pref if backend_pref in ("claude", "codex") else ("codex" if codex["available"] else "claude")
    if backend == "codex" and not codex["available"]:
        problems.append("backend=codex but Orchestrator (ao) with >= 2 healthy Codex accounts was not found.")
    if not git_lfs_ok():
        warnings.append("git-lfs is not installed; binary assets will not be versioned correctly.")
    if not shutil.which("node"):
        warnings.append("Node.js not found; the warudo MCP server in .mcp.json runs through npx.")

    out = {
        "ok": not problems,
        "projectRoot": posix(root),
        "skillDir": posix(SKILL_DIR),
        "unityVersion": pver,
        "unityExe": posix(unity),
        "warudoDir": warudo_dir,
        "warudoEnvDir": warudo_env,
        "blenderExe": posix(blender),
        "scultaCmd": sculta,
        "modeler": modeler if modeler in ("blender", "sculta") else "blender",
        "python": posix(sys.executable),
        "pythonCmd": find_python_cmd(local),
        "backend": backend,
        "codex": codex,
        "sketchfabToken": bool(os.environ.get("SKETCHFAB_API_TOKEN")),
        "author": local.get("author", ""),
        "problems": problems,
        "warnings": warnings,
    }
    if as_json:
        print(json.dumps(out, indent=2))
    else:
        mark = lambda v: "ok " if v else "-- "
        print("Warudo Env Studio - environment check")
        print("  project      ", out["projectRoot"], "(Unity %s)" % pver)
        print("  %sUnity       " % mark(unity), unity or "not found")
        print("  %sWarudo      " % mark(warudo_env), warudo_env or "not found")
        print("  %sBlender     " % mark(blender), blender or "not found")
        print("  %ssculta      " % mark(sculta), sculta or "not found", "(optional; modeler=%s)" % modeler)
        print("  scripts       ", out["pythonCmd"])
        print("  %sgit-lfs" % mark(git_lfs_ok()))
        print("  backend      ", backend, "(Codex accounts: %d, ao: %s)" % (codex["accounts"], codex["ao"] or "none"))
        print("  %sSketchfab token" % mark(out["sketchfabToken"]), "(optional)")
        for p in problems:
            print("  PROBLEM:", p)
        for w in warnings:
            print("  warning:", w)
        print("Ready." if not problems else "Not ready.")
    return 0 if not problems else 1


if __name__ == "__main__":
    sys.exit(main())
