"""Content-addressed backup of the job's mod folder (asset half of a stage snapshot).

  python -I snapshot.py <jobDir> save <label> [--mod Assets/<env>] [--extra <project-relative path> ...]
  python -I snapshot.py <jobDir> restore <label> [--dry-run]
  python -I snapshot.py <jobDir> diff <label>
  python -I snapshot.py <jobDir> list

The scene itself is saved and reloaded by env_harness snapshot/restore; this script skips *.unity files and their
.meta so a restore never rewrites the scene Unity has open. Files are stored once by SHA-256 under
<jobDir>/snapshots/store, so per-round snapshots only cost the files that changed. restore rewrites changed files,
recreates missing ones and deletes files under the mod folder that did not exist at save time (job-created additions).
It first saves the current state as _before_restore_<label>, so every restore can be undone. After a restore, run
refresh_unity and then env_harness restore {label} to reload the scene. Output is one line of compact JSON.
"""
import argparse, hashlib, json, os, shutil, sys

SKIP_SUFFIX = (".unity", ".unity.meta")


def project_root(job, override=None):
    if override:
        return os.path.abspath(override)
    return os.path.abspath(os.path.join(job, os.pardir, os.pardir))


def mod_root(job, override=None):
    return (override or "Assets/" + os.path.basename(os.path.abspath(job))).replace("\\", "/").rstrip("/")


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def walk(project, rel):
    """Yield project-relative file paths for a file or folder (plus the folder's .meta)."""
    full = os.path.join(project, rel)
    if os.path.isfile(full):
        yield rel
    elif os.path.isdir(full):
        for d, _, files in os.walk(full):
            for name in files:
                yield os.path.relpath(os.path.join(d, name), project).replace("\\", "/")
    if os.path.isfile(full + ".meta") and not rel.endswith(".meta"):
        yield rel + ".meta"


def manifest_path(job, label):
    return os.path.join(job, "snapshots", label + ".files.json")


def safe_label(label):
    if not label or any(c in label for c in "/\\:") or label.startswith("."):
        sys.exit("invalid label: %r" % label)
    return label


def latest_manifest(job):
    d = os.path.join(job, "snapshots")
    if not os.path.isdir(d):
        return None
    ms = [os.path.join(d, f) for f in os.listdir(d) if f.endswith(".files.json")]
    if not ms:
        return None
    with open(max(ms, key=os.path.getmtime), encoding="utf-8") as f:
        return json.load(f)


def save(job, label, mod=None, extra=(), project=None):
    project = project_root(job, project)
    store = os.path.join(job, "snapshots", "store")
    roots = [mod_root(job, mod)] + [e.replace("\\", "/").rstrip("/") for e in extra]
    prev = (latest_manifest(job) or {}).get("files", {})
    files, stored, bytes_new = {}, 0, 0
    for root in roots:
        for rel in walk(project, root):
            if rel.endswith(SKIP_SUFFIX):
                continue
            full = os.path.join(project, rel)
            st = os.stat(full)
            old = prev.get(rel)
            if old and old[1] == st.st_size and old[2] == st.st_mtime_ns:
                digest = old[0]
            else:
                digest = sha256(full)
            blob = os.path.join(store, digest[:2], digest)
            if not os.path.exists(blob):
                os.makedirs(os.path.dirname(blob), exist_ok=True)
                shutil.copyfile(full, blob + ".tmp")
                os.replace(blob + ".tmp", blob)
                stored += 1
                bytes_new += st.st_size
            files[rel] = [digest, st.st_size, st.st_mtime_ns]
    m = {"label": label, "project": project.replace("\\", "/"), "roots": roots, "prune": [roots[0]], "files": files}
    out = manifest_path(job, label)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out + ".tmp", "w", encoding="utf-8") as f:
        json.dump(m, f, indent=0)
    os.replace(out + ".tmp", out)
    return {"ok": True, "label": label, "files": len(files), "newBlobs": stored, "newMB": round(bytes_new / 1048576, 2), "manifest": out.replace("\\", "/")}


def load(job, label):
    p = manifest_path(job, label)
    if not os.path.exists(p):
        sys.exit("no asset snapshot " + label)
    with open(p, encoding="utf-8") as f:
        return json.load(f)


def plan(job, m, project):
    changed, added, removed = [], [], []
    for rel, (digest, size, _) in m["files"].items():
        full = os.path.join(project, rel)
        if not os.path.exists(full):
            removed.append(rel)
        elif os.path.getsize(full) != size or sha256(full) != digest:
            changed.append(rel)
    for root in m.get("prune", []):
        if not root.startswith("Assets/") or root.count("/") < 1 or ".." in root:
            continue
        for rel in walk(project, root):
            if rel not in m["files"] and not rel.endswith(SKIP_SUFFIX):
                added.append(rel)
    return changed, added, removed


def diff(job, label, project=None):
    project = project_root(job, project)
    changed, added, removed = plan(job, load(job, label), project)
    return {"label": label, "changed": len(changed), "added": len(added), "removed": len(removed),
            "sample": (changed + added + removed)[:20]}


def restore(job, label, dry=False, project=None):
    m = load(job, label)
    project = project_root(job, project)
    changed, added, removed = plan(job, m, project)
    res = {"ok": True, "label": label, "rewritten": len(changed), "recreated": len(removed), "deleted": len(added), "dryRun": dry}
    if dry:
        res["sample"] = (changed + removed + added)[:20]
        return res
    if changed or added or removed:
        res["undo"] = save(job, "_before_restore_" + label, mod=m["prune"][0], extra=m["roots"][1:], project=project)["label"]
    store = os.path.join(job, "snapshots", "store")
    for rel in changed + removed:
        digest = m["files"][rel][0]
        full = os.path.join(project, rel)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        shutil.copyfile(os.path.join(store, digest[:2], digest), full + ".tmp")
        os.replace(full + ".tmp", full)
    for rel in added:
        os.remove(os.path.join(project, rel))
    for root in m.get("prune", []):   # drop folders emptied by the prune (and their .meta)
        top = os.path.join(project, root)
        for d, dirs, files in os.walk(top, topdown=False):
            if d != top and not os.listdir(d):
                os.rmdir(d)
                if os.path.exists(d + ".meta") and (os.path.relpath(d, project).replace("\\", "/") + ".meta") not in m["files"]:
                    os.remove(d + ".meta")
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("job")
    ap.add_argument("cmd", choices=["save", "restore", "diff", "list"])
    ap.add_argument("label", nargs="?")
    ap.add_argument("--mod")
    ap.add_argument("--extra", nargs="*", default=[])
    ap.add_argument("--project")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    job = os.path.abspath(a.job)
    if a.cmd == "list":
        d = os.path.join(job, "snapshots")
        out = sorted(f[:-11] for f in os.listdir(d) if f.endswith(".files.json")) if os.path.isdir(d) else []
    elif a.cmd == "save":
        out = save(job, safe_label(a.label), a.mod, a.extra, a.project)
    elif a.cmd == "diff":
        out = diff(job, safe_label(a.label), a.project)
    else:
        out = restore(job, safe_label(a.label), a.dry_run, a.project)
    print(json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    main()
