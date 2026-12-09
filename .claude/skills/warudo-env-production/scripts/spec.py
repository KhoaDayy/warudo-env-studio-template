"""Print only the spec a work order needs (keeps each agent's reading under ~5 KB).

  python -I spec.py <stage> [--for build|review|holistic]

section:  the stage section of stages.md only
close:    closer contract
build:    builder contract + the stage section of stages.md
review:   reviewer contract + rubric (without the JSON example and must table) + this stage's must row + its section
holistic: holistic contract + rubric + Warudo compatibility notes
Large reference files are cut by hooks such as context-mode when read whole; agents read this output instead.
"""
import argparse, os, re, sys

REF = os.path.join(os.path.dirname(os.path.abspath(__file__)), os.pardir, "references")
ALIAS = {"warudo_validation": "export"}
TICK = chr(96)
FENCE = TICK * 3
LIMIT = 3900   # bytes; larger tool output is replaced by a pointer in some setups (context-mode)


def read(name):
    with open(os.path.join(REF, name), encoding="utf-8") as f:
        return f.read()


def sections(text):
    """Split markdown on '## ' headers -> {header line: body}."""
    out, cur, buf = {}, None, []
    for line in text.splitlines():
        if line.startswith("## "):
            if cur is not None:
                out[cur] = "\n".join(buf).strip()
            cur, buf = line[3:].strip(), []
        elif cur is not None:
            buf.append(line)
    if cur is not None:
        out[cur] = "\n".join(buf).strip()
    return out


def stage_section(stage):
    for head, body in sections(read("stages.md")).items():
        ids = re.findall(r"[a-z_]+", re.sub(r"\(.*?\)", "", head.split(".", 1)[-1]))
        if stage in ids:
            return "## " + head + "\n" + body
    sys.exit("unknown stage " + stage)


def rubric(stage=None):
    text = read("review-rubric.md")
    text = re.sub(re.escape(FENCE) + r"json.*?" + re.escape(FENCE) + r"\n?", "", text, flags=re.S)
    head, _, table = text.partition("## Stage must criteria")
    head = head.replace("# Reviewer rubric", "").strip()
    must = ""
    if stage:
        want = "warudo_validation" if stage == "export" else stage
        for line in table.splitlines():
            if line.startswith("| " + TICK + want + TICK):
                must = "Must (" + want + "): " + line.split("|")[2].strip()
    return head, must


def build(stage, role):
    c = sections(read("contracts.md"))
    if role == "section":
        return stage_section(stage)
    if role == "close":
        return "# " + stage + " - closer spec\n\n" + c["closer"]
    if role == "build":
        return "\n\n".join(["# " + stage + " - builder spec", c["builder"], stage_section(stage)])
    head, must = rubric(stage)
    if role == "review":
        parts = ["# " + stage + " - reviewer spec", c["reviewer"], "## Rubric\n" + head, must]
        extra = [stage_section(stage)]
    else:
        parts = ["# final holistic spec", c["holistic"], "## Rubric\n" + head]
        extra = ["## Warudo compatibility\n" + read("warudo-compat.md").split("\n", 1)[1].strip()]
    for e in extra:   # optional context, only while the output stays under the hook limit
        if len("\n\n".join(parts + [e]).encode("utf-8")) <= LIMIT:
            parts.append(e)
        else:
            parts.append("(more: " + ("stages.md" if role == "review" else "warudo-compat.md") + ")")
    return "\n\n".join(p for p in parts if p)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("stage")
    ap.add_argument("--for", dest="role", choices=["build", "review", "holistic", "close", "section"], default="build")
    a = ap.parse_args()
    sys.stdout.write(build(ALIAS.get(a.stage, a.stage), a.role) + "\n")


if __name__ == "__main__":
    main()
