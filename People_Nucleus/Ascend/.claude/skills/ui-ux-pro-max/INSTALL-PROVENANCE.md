# Provenance

Installed at **project scope** into `.claude/skills/ui-ux-pro-max/`.

- Source: https://github.com/nextlevelbuilder/ui-ux-pro-max-skill
- Path in repo: `.claude/skills/ui-ux-pro-max/`
- Commit: `97eb2a20032f0833e3d317162208a60385b0f96e` (main, 2026-08-12)
- Licence: MIT (third-party, not Anthropic-authored)
- Installed: 2026-08-12

Copied verbatim except for this file. The bundled `scripts/*.py` are Python 3
stdlib only — no network calls, no subprocess, no eval/exec. The only filesystem
writes happen on the opt-in `--persist` flag, which creates
`design-system/<slug>/MASTER.md` and `design-system/<slug>/pages/*.md`.

## Local deviation from upstream

Upstream SKILL.md invokes the search tool via `${CLAUDE_PLUGIN_ROOT}`, which is
only set for *plugin*-scoped skills. At project scope that variable is unset, so
those commands would resolve to `/.claude/skills/...` and fail. The `## Running
the search tool` section has been rewritten to use a project-relative path.
Re-apply that change if you ever update this skill from upstream.
