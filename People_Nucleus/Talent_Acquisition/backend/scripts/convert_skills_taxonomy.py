"""
Convert the JazzWorld skills taxonomy workbook into the data file the app ships.

    pip install openpyxl
    python scripts/convert_skills_taxonomy.py ~/Downloads/JazzWorld_Skills_Taxonomy_TBS.xlsx

Writes app/data/skills_taxonomy.json, which app.tools.load_skills_taxonomy loads
into PostgreSQL. Run this on a laptop when HR sends a new version of the
workbook, then commit the JSON (the API image has no Excel reader).

Workbook shape: one sheet per division, all with the same 14 columns:
Division, Job Family, Role, Grade, Skill, Definition, L1..L7 level descriptions,
Assigned level ("Level 1".."Level 7").

The JSON is normalised the same way as the database:
- skills: one entry per distinct (skill name, L1-L7 descriptions). A skill
  whose descriptions differ between rows is kept as two versions, so nothing
  in the workbook is lost.
- roles: one entry per (division, job family, role, grade).
- role_skills: [role index, skill index, role-specific definition, assigned
  level 1-7, sheet name, Excel row number].
"""
import json
import pathlib
import re
import sys

import openpyxl

HEADER = ["Division", "Job Family", "Role", "Grade", "Skill", "Definition",
          "L1", "L2", "L3", "L4", "L5", "L6", "L7", "Assigned level"]
OUT = pathlib.Path(__file__).resolve().parent.parent / "app" / "data" / "skills_taxonomy.json"


def clean(v) -> str:
    return re.sub(r"[ \t]+", " ", str(v).strip()) if v is not None else ""


def level(v: str, where: str) -> int:
    m = re.fullmatch(r"(?:Level\s*)?([1-7])", v, re.I)
    if not m:
        raise SystemExit(f"{where}: assigned level {v!r} is not Level 1..7")
    return int(m.group(1))


def main(path: str) -> None:
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    skills, skill_ix = [], {}
    roles, role_ix = [], {}
    links, seen = [], set()
    for ws in wb.worksheets:
        rows = ws.iter_rows(values_only=True)
        head = [clean(h) for h in next(rows)][:14]
        if len(head) < 14 or head[:6] != HEADER[:6] or not head[13].lower().startswith("assigned"):
            raise SystemExit(f"sheet {ws.title!r}: unexpected columns {head}")
        for n, r in enumerate(rows, start=2):
            r = [clean(v) for v in r[:14]]
            if not any(r):
                continue
            where = f"{ws.title}!row {n}"
            if not all(r[:6]):
                raise SystemExit(f"{where}: Division/Job Family/Role/Grade/Skill/Definition must all be filled")
            skill_key = (r[4], tuple(r[6:13]))
            if skill_key not in skill_ix:
                skill_ix[skill_key] = len(skills)
                skills.append({"name": r[4], "levels": list(r[6:13])})
            role_key = tuple(r[0:4])
            if role_key not in role_ix:
                role_ix[role_key] = len(roles)
                roles.append(list(role_key))
            pair = (role_ix[role_key], skill_ix[skill_key])
            if pair in seen:
                raise SystemExit(f"{where}: this role already has this skill on an earlier row")
            seen.add(pair)
            links.append([pair[0], pair[1], r[5], level(r[13], where), ws.title, n])

    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("w", encoding="utf-8") as f:
        f.write('{\n"source": ' + json.dumps(pathlib.Path(path).name) + ",\n")
        for key, items in (("skills", skills), ("roles", roles), ("role_skills", links)):
            f.write(f'"{key}": [\n')
            f.write(",\n".join(json.dumps(x, ensure_ascii=False, separators=(",", ":")) for x in items))
            f.write("\n]" + ("\n" if key == "role_skills" else ",\n"))
        f.write("}\n")
    names = {s["name"] for s in skills}
    print(f"wrote {OUT}: {len(skills)} skill versions ({len(names)} skill names), "
          f"{len(roles)} roles, {len(links)} role-skill rows")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    main(sys.argv[1])
