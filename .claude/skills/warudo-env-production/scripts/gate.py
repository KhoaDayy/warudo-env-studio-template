"""Deterministic gate helpers: capture/audit precheck, issue ledger and stage close. No Unity needed.

  python -I gate.py precheck <jobDir> <stage> <round> [--manifest <file>] [--audit-block none|shaders|all]
      Checks the capture manifest and image stats (and the stage audit) before any reviewer is spawned.
      Writes captures/<stage>/rNN/precheck.json; prints {ok, blockers, majors, issues[...], audit{...}}.
  python -I gate.py request <jobDir> <stage> <round> --snapshot <label> [--producer <session>] [--sheet f --manifest f --compare f]
          [--previous-request f] [--previous-verdicts f ...] [--note "<= 400 chars"]
      Writes a small reviews/<stage>-rNN-request.json (pointers + summaries, no tables). Prints {ok, request}.
  python -I gate.py status <jobDir>
      1-2 KB job summary: stages (status, score, rounds), open ledger items per owner, blocking IDs. Use it instead
      of reading state.json, the ledger or old handoff notes.
  python -I gate.py open-items <jobDir> [--owner <stage>]
      Compact list of open/deferred ledger items (id, owner, severity, blocking, summary, views).
  python -I gate.py close <jobDir> <stage> --checkpoint <json|@file> --verdicts <file> ... [--require-clear]
      Applies the kept round's reviewer verdicts to reviews/issue_ledger.json (stable IDs, history, atomic write)
      and records the checkpoint in state.json. With --require-clear an open blocking ledger item turns the
      recorded status into "failed". Prints {ok, status, ledger{...}, openBlocking[...]}.

Only reviewer verdicts change ledger status: an item becomes resolved only through a reviewer's issue_checks entry
naming its ledger ID with status "resolved".
"""
import argparse, json, os, re, shutil, sys

BLACK, CLIPPED = 0.25, 0.05
TRACKED = ("major", "blocker")
KEEP_HISTORY = 3   # ledger keeps the last N history entries per item (+ historyCount)


def jload(p, default=None):
    if not os.path.exists(p):
        return default
    with open(p, encoding="utf-8") as f:
        return json.load(f)


def jsave(p, d):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    if os.path.exists(p):
        shutil.copyfile(p, p + ".bak")
    with open(p + ".tmp", "w", encoding="utf-8") as f:
        json.dump(d, f, indent=1, ensure_ascii=False)
    os.replace(p + ".tmp", p)


def arg_json(s):
    if s.startswith("@"):
        return jload(s[1:])
    return json.loads(s)


def resolve(job, path):
    if not path:
        return None
    if os.path.isabs(path):
        return path
    for base in (job, os.path.join(job, os.pardir, os.pardir)):
        cand = os.path.join(base, path)
        if os.path.exists(cand):
            return cand
    return os.path.join(job, path)


def issue(stage, severity, area, view, evidence, fix):
    return {"severity": severity, "area": area, "view": view, "evidence": evidence, "root_cause": "precheck: " + evidence,
            "owner_stage": stage, "blocking": severity == "blocker", "fix": fix}


def precheck(job, stage, rnd, manifest=None, audit_block="none"):
    mdir = os.path.join(job, "captures", stage, "r%02d" % rnd)
    mpath = manifest or os.path.join(mdir, "manifest.json")
    issues = []
    m = jload(mpath)
    if m is None:
        issues.append(issue(stage, "blocker", "evidence", "-", "capture manifest missing: " + mpath, "run env_harness capture"))
        m = {}
    shots = m.get("shots") or []
    if m and not shots:
        issues.append(issue(stage, "blocker", "evidence", "-", "capture has no views", "check views.json / viewSet"))
    f = resolve(job, m.get("sheet"))
    if m and (not f or not os.path.isfile(f)):
            issues.append(issue(stage, "blocker", "evidence", "sheet", "contact sheet missing", "recapture"))
    for s in shots:
        v, st = s.get("view", "?"), s.get("stats") or {}
        f = resolve(job, s.get("file"))
        if not f or not os.path.isfile(f):
            issues.append(issue(stage, "blocker", "evidence", v, "view image missing: %s" % s.get("file"), "recapture"))
        if (st.get("magentaFrac") or 0) > 0:
            issues.append(issue(stage, "blocker", "shader", v, "magenta pixels %.4f (missing/unsupported shader or texture)" % st["magentaFrac"],
                                "fix the material/shader on the magenta objects"))
        if (st.get("blackFrac") or 0) > BLACK:
            issues.append(issue(stage, "major", "exposure", v, "blackFrac %.3f > %.2f" % (st["blackFrac"], BLACK),
                                "check camera placement, missing lights or black materials"))
        if (st.get("clippedFrac") or 0) > CLIPPED:
            issues.append(issue(stage, "major", "exposure", v, "clippedFrac %.3f > %.2f" % (st["clippedFrac"], CLIPPED),
                                "reduce exposure/light intensity or emissive"))
    for i in issues:   # image-stat flags are hints for reviewers, never blocking on their own
        if i["severity"] == "major":
            i["blocking"] = False
    a = jload(os.path.join(job, "audit", stage + ".json"))
    audit = None
    if a is not None:
        errs = a.get("errors") or []
        audit = {"ok": bool(a.get("ok")), "errors": len(errs), "warnings": len(a.get("warnings") or []),
                 "triangles": (a.get("stats") or {}).get("triangles"), "materials": (a.get("stats") or {}).get("materials"),
                 "textureMB": (a.get("stats") or {}).get("textureMB")}
        for e in errs:
            if audit_block == "all" or (audit_block == "shaders" and "shader" in e.lower()):
                issues.append(issue(stage, "blocker", "audit", "-", e, "fix the audit error"))
    elif audit_block != "none":
        issues.append(issue(stage, "blocker", "audit", "-", "audit/%s.json missing" % stage, "run env_harness audit"))
    blockers = sum(1 for i in issues if i["blocking"])
    out = {"ok": blockers == 0, "stage": stage, "round": rnd, "blockers": blockers,
           "majors": sum(1 for i in issues if i["severity"] == "major"), "issues": issues, "audit": audit,
           "views": [s.get("view") for s in shots]}
    p = os.path.join(mdir, "precheck.json")
    jsave(p, out)
    out = dict(out, file=p.replace("\\", "/"), issues=[{k: i[k] for k in ("severity", "view", "evidence")} for i in issues[:12]])
    return out


# ------------------------------------------------------------------ ledger
LID = re.compile(r"\bL\d{3,}\b")


def norm(s):
    return re.sub(r"[^a-z0-9]+", " ", str(s or "").lower()).strip()


def key(i):
    return (i.get("owner_stage"), norm(i.get("area")), norm(i.get("view")), norm(i.get("root_cause") or i.get("evidence"))[:48])


def open_items(ledger, owner=None):
    return [{"id": e["id"], "owner": e.get("owner_stage"), "severity": e.get("severity"), "blocking": e.get("blocking"),
             "status": e.get("status"), "summary": e.get("summary"), "views": e.get("views")}
            for e in ledger.get("issues", []) if e.get("status") in ("open", "deferred") and (not owner or e.get("owner_stage") == owner)]


def apply_verdicts(ledger, stage, rnd, verdicts):
    by_id = {e["id"]: e for e in ledger.setdefault("issues", [])}
    nxt = 1 + max([int(e["id"][1:]) for e in ledger["issues"] if re.fullmatch(r"L\d+", e["id"])] or [0])
    stats = {"added": 0, "updated": 0, "resolved": 0}
    for vpath, v in verdicts:
        for c in v.get("issue_checks") or []:
            m = LID.search(str(c.get("issue", "")))
            e = by_id.get(m.group(0)) if m else None
            if not e:
                continue
            status = c.get("status")
            new = "resolved" if status == "resolved" else ("open" if e.get("owner_stage") == stage else "deferred")
            if new == "resolved" and e["status"] != "resolved":
                stats["resolved"] += 1
            e["status"] = new
            e.setdefault("history", []).append({"stage": stage, "round": rnd, "status": status, "evidence": c.get("evidence", ""), "verdict": vpath})
            stats["updated"] += 1
        for i in v.get("issues") or []:
            if i.get("severity") not in TRACKED:
                continue
            m = LID.search(" ".join(str(i.get(k, "")) for k in ("evidence", "reason", "root_cause")))
            e = by_id.get(m.group(0)) if m else None
            if e is None:
                e = next((x for x in ledger["issues"] if x.get("status") != "resolved" and key(x) == key(i)), None)
            status = "open" if i.get("owner_stage") == stage else "deferred"
            hist = {"stage": stage, "round": rnd, "status": status, "evidence": i.get("evidence", ""), "verdict": vpath}
            if e is None:
                e = {"id": "L%03d" % nxt, "stage_found": stage, "round_found": rnd, "owner_stage": i.get("owner_stage"),
                     "severity": i.get("severity"), "blocking": bool(i.get("blocking")) or i.get("severity") == "blocker",
                     "area": i.get("area"), "root_cause": i.get("root_cause"), "summary": i.get("evidence"),
                     "fix": i.get("fix"), "views": [i.get("view")], "status": status, "history": [hist]}
                ledger["issues"].append(e)
                by_id[e["id"]] = e
                nxt += 1
                stats["added"] += 1
            else:
                if e["status"] == "resolved":
                    continue
                e["status"] = status
                if i.get("view") and i["view"] not in e.setdefault("views", []):
                    e["views"].append(i["view"])
                e["blocking"] = bool(e.get("blocking")) or bool(i.get("blocking"))
                e["history"].append(hist)
                stats["updated"] += 1
    return stats


def trim_history(ledger):
    for e in ledger.get("issues", []):
        h = e.get("history") or []
        if len(h) > KEEP_HISTORY:
            e["historyCount"] = e.get("historyCount", 0) + len(h) - KEEP_HISTORY
            e["history"] = h[-KEEP_HISTORY:]


def open_blocking(ledger):
    return [e["id"] for e in ledger.get("issues", [])
            if e.get("status") in ("open", "deferred") and (e.get("blocking") or e.get("severity") == "blocker")]


def close(job, stage, checkpoint, verdict_files, require_clear=False):
    lp = os.path.join(job, "reviews", "issue_ledger.json")
    ledger = jload(lp, {"issues": []})
    verdicts = []
    for f in verdict_files:
        v = jload(resolve(job, f))
        if v is None:
            sys.exit("verdict not found: " + f)
        verdicts.append((f.replace("\\", "/"), v))
    rnd = checkpoint.get("bestRound", 0)
    stats = apply_verdicts(ledger, stage, rnd, verdicts)
    trim_history(ledger)
    jsave(lp, ledger)
    blocking = open_blocking(ledger)
    mine = [e["id"] for e in open_items(ledger, stage)]
    checkpoint = dict(checkpoint, ledger="reviews/issue_ledger.json", openLedgerIds=mine)
    if require_clear:
        checkpoint["openBlockingLedgerIds"] = blocking
        if blocking:
            checkpoint["status"] = "failed"
    sp = os.path.join(job, "state.json")
    state = jload(sp, {"stages": {}})
    state.setdefault("stages", {})[stage] = checkpoint
    jsave(sp, state)
    return {"ok": True, "stage": stage, "status": checkpoint.get("status"), "ledger": dict(stats, open=len(open_items(ledger))),
            "openBlocking": blocking}


def request(job, stage, rnd, snapshot, producer=None, sheet=None, manifest=None, compare=None, prev_req=None, prev_verdicts=(), note=None):
    mdir = os.path.join(job, "captures", stage, "r%02d" % rnd)
    mpath = manifest or os.path.join(mdir, "manifest.json")
    m = (jload(mpath, {}) or {}) if os.path.basename(mpath) == "manifest.json" else {}
    pc = jload(os.path.join(mdir, "precheck.json"))
    a = jload(os.path.join(job, "audit", stage + ".json"))

    def rel(p):
        if not p:
            return p
        full = os.path.abspath(p)
        try:
            inside = os.path.commonpath([full, job]) == job
        except ValueError:
            inside = False
        return os.path.relpath(full, job).replace("\\", "/") if inside else p.replace("\\", "/")

    req = {
        "stage": stage, "round": rnd, "snapshot": snapshot, "producer": producer, "jobDir": job.replace("\\", "/"),
        "evidence": {"sheet": rel(sheet or m.get("sheet")), "sheetGray": rel(m.get("sheetGray")), "compare": rel(compare or m.get("compare")),
                     "manifest": rel(mpath), "views": {s.get("view"): rel(s.get("file")) for s in m.get("shots") or []},
                     "precheck": rel(os.path.join(mdir, "precheck.json")) if pc else None,
                     "audit": "audit/%s.json" % stage if a else None},
        "summary": {"precheck": {k: pc.get(k) for k in ("ok", "blockers", "majors")} if pc else None,
                    "audit": {"ok": a.get("ok"), "errors": (a.get("errors") or [])[:5], "warnings": len(a.get("warnings") or []),
                              "stats": {k: (a.get("stats") or {}).get(k) for k in ("triangles", "materials", "textureMB", "realtimeOrMixedLights", "lightmaps")}} if a else None},
        "references": {"artBible": "art/art_bible.md", "style": "art/style.json", "referenceBoard": "art/reference_board.png"},
        "previous": {"request": rel(prev_req), "verdicts": [rel(v) for v in prev_verdicts]} if prev_req or prev_verdicts else None,
        "note": (note or "")[:400] or None,
    }
    p = os.path.join(job, "reviews", "%s-r%02d-request.json" % (stage, rnd))
    jsave(p, req)
    return {"ok": True, "request": p.replace("\\", "/"), "bytes": os.path.getsize(p)}


def status(job):
    st = jload(os.path.join(job, "state.json"), {"stages": {}})
    ledger = jload(os.path.join(job, "reviews", "issue_ledger.json"), {"issues": []})
    stages = {k: {x: v.get(x) for x in ("status", "finalScore", "bestRound", "rounds") if v.get(x) is not None}
              for k, v in (st.get("stages") or {}).items() if isinstance(v, dict)}
    per_owner = {}
    for e in open_items(ledger):
        per_owner.setdefault(e["owner"], []).append(e["id"])
    return {"envName": st.get("envName"), "profile": st.get("profile"), "stages": stages, "openByOwner": per_owner,
            "openBlocking": open_blocking(ledger)}


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("precheck"); p.add_argument("job"); p.add_argument("stage"); p.add_argument("round", type=int)
    p.add_argument("--manifest"); p.add_argument("--audit-block", choices=["none", "shaders", "all"], default="none")
    o = sub.add_parser("open-items"); o.add_argument("job"); o.add_argument("--owner")
    s = sub.add_parser("status"); s.add_argument("job")
    r = sub.add_parser("request"); r.add_argument("job"); r.add_argument("stage"); r.add_argument("round", type=int)
    r.add_argument("--snapshot", required=True); r.add_argument("--producer"); r.add_argument("--sheet"); r.add_argument("--manifest")
    r.add_argument("--compare"); r.add_argument("--previous-request"); r.add_argument("--previous-verdicts", nargs="*", default=[]); r.add_argument("--note")
    c = sub.add_parser("close"); c.add_argument("job"); c.add_argument("stage"); c.add_argument("--checkpoint", required=True)
    c.add_argument("--verdicts", nargs="*", default=[]); c.add_argument("--require-clear", action="store_true")
    a = ap.parse_args()
    job = os.path.abspath(a.job)
    if a.cmd == "precheck":
        out = precheck(job, a.stage, a.round, a.manifest, a.audit_block)
    elif a.cmd == "status":
        out = status(job)
    elif a.cmd == "request":
        out = request(job, a.stage, a.round, a.snapshot, a.producer, a.sheet, a.manifest, a.compare, a.previous_request, a.previous_verdicts, a.note)
    elif a.cmd == "open-items":
        out = open_items(jload(os.path.join(job, "reviews", "issue_ledger.json"), {"issues": []}), a.owner)
    else:
        out = close(job, a.stage, arg_json(a.checkpoint), a.verdicts, a.require_clear)
    print(json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    main()
