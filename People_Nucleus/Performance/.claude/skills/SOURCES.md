# Where these skills come from

Installed 5 Oct 2026. Project skills: Claude Code loads them for anyone working in this repository.

## Written for this project

`perf-ui-design` (start here), `animejs`, `liquid-glass`, `liquid-orb`, `circle-loaders`, `threeui`.

| Skill | Based on | Version checked | Licence |
|---|---|---|---|
| animejs | https://animejs.com, npm `animejs` | 4.5.0 | MIT |
| liquid-glass | https://glass.samasante.com, npm `@samasante/liquid-glass` | 0.1.1 | MIT |
| liquid-orb | https://lersent001.github.io/orb, github.com/LerSent001/orb | main, 5 Oct 2026 | MIT |
| circle-loaders | https://circleloaders.dominikakissi.com (24 SVGs copied into `circle-loaders/loaders/`) | 5 Oct 2026 | CC0 |
| threeui | https://threeui.com, npm `@designcodeio/threeui` | 1.2.0 | MIT (fonts OFL 1.1) |

Approved by the owner and installed in `web/` on 5 Oct 2026 (exact versions; `three` 0.186.1 as ThreeUI's peer).

## Copied unchanged from third-party repositories

Folders are named after each skill's `name:`; each keeps its `LICENSE`.

- https://github.com/Leonxlnx/taste-skill, commit `ce26fc2` (MIT): `design-taste-frontend`, `design-taste-frontend-v1`, `gpt-taste`, `high-end-visual-design`, `minimalist-ui`, `industrial-brutalist-ui`, `redesign-existing-projects`, `full-output-enforcement`, `stitch-design-taste`, `image-to-code`, `imagegen-frontend-web`, `imagegen-frontend-mobile`, `brandkit`.
- https://github.com/emilkowalski/skills, commit `e8a175d` (MIT): `emil-design-eng`, `animate`, `animate-expo`, `animation-vocabulary`, `apple-design`, `ask-sonner`, `break-ui`, `find-animation-opportunities`, `improve-animations`, `mobile-native`, `pick-ui-library`, `prototype`, `review-animations`, `write-swift`.

- https://github.com/iart-ai/web-animation-skills, commit `b6dba3e` (MIT), added 16 Oct 2026 for the voice assistant: `60fps-animation`, `accessible-animation`, `micro-interaction`, `page-transition-animation`, `svg-animation`.
- https://github.com/iart-ai/motion-design-skills, commit `3c129f7` (MIT), added 16 Oct 2026 for the voice assistant: `animation-principles`, `motion-art-direction`, `shot-composition`, `motion-background`, `logo-animation`.

Both iart-ai packs are listed at https://github.com/iart-ai/motion-skills. The rest of their skills (GSAP, Lottie, ASCII, glassmorphism, After Effects, Remotion, beat-sync, colour grading) were left out: they target tools this app doesn't use, or `liquid-glass` already covers them.

Local changes (5 Oct 2026, so the skills load automatically for frontend work): `disable-model-invocation: true` removed from `pick-ui-library`, `prototype` and `review-animations`, and the "only runs when explicitly invoked" sentence in their descriptions replaced with when to use them. When to invoke each skill is in `.claude/rules/frontend.md`.

To update: re-clone the repository and copy the skill folders over these, keeping the folder names, then reapply the local changes above.
