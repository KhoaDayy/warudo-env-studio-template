"""Deterministic job-state helper (use this instead of hand-editing state.json).

  python -I state.py <jobDir> get                      -> {"stages": {id: status}, ...summary}   (small)
  python -I state.py <jobDir> get-stage <id>           -> full stage object
  python -I state.py <jobDir> set-stage <id> <json|@file>   (replaces stages[id]; keeps everything else)
  python -I state.py <jobDir> merge <json|@file>       (shallow-merge top-level keys)
  python -I state.py <jobDir> completed                -> ["art_direction", ...]  (passed / accepted_with_issues)

Writes are atomic (tmp + replace) and keep state.json.bak. Output is compact JSON.
"""
import json, os, sys, shutil

def load(p):
    if not os.path.exists(p): return {"stages": {}}
    with open(p, encoding="utf-8") as f: return json.load(f)

def save(p, d):
    if os.path.exists(p): shutil.copyfile(p, p + ".bak")
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f: json.dump(d, f, indent=1, ensure_ascii=False)
    os.replace(tmp, p)

def arg_json(s):
    if s.startswith("@"):
        with open(s[1:], encoding="utf-8") as f: return json.load(f)
    return json.loads(s)

job, cmd = sys.argv[1], sys.argv[2]
p = os.path.join(job, "state.json"); d = load(p); d.setdefault("stages", {})
if cmd == "get":
    print(json.dumps({k: v for k, v in d.items() if k != "stages"} | {"stages": {k: (v or {}).get("status") for k, v in d["stages"].items()}}, ensure_ascii=False))
elif cmd == "get-stage":
    print(json.dumps(d["stages"].get(sys.argv[3]), ensure_ascii=False))
elif cmd == "set-stage":
    d["stages"][sys.argv[3]] = arg_json(sys.argv[4]); save(p, d); print(json.dumps({"ok": True, "stage": sys.argv[3]}))
elif cmd == "merge":
    m = arg_json(sys.argv[3]); m.pop("stages", None); d.update(m); save(p, d); print(json.dumps({"ok": True}))
elif cmd == "completed":
    print(json.dumps([k for k, v in d["stages"].items() if (v or {}).get("status") in ("passed", "accepted_with_issues", "passed_with_waiver")]))
else:
    sys.exit("unknown command " + cmd)
