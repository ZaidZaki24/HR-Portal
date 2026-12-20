# MOXIV Enterprise — Wireframe Plan (layout blueprints)

Reusable layout archetypes. Every screen is an instance of one of these — this guarantees
consistency and lets us build shared shells once.

### A. List / Index page
```
Breadcrumbs
Header:  Title · count      [ View switch: List|Kanban|Cal ] [Filter] [Search] [＋ Create]
Stat row: [KPI][KPI][KPI][KPI]           (compact metric cards)
Toolbar:  [saved views ▾] [bulk actions when selected] [columns ▾] [export]
Table / Board / Calendar (sticky header, row hover, row menu ⋯, pagination)
```
Used by: Jobs, Candidates, Interviews, Evaluations, Integrity events, Automations, Tickets, Users.

### B. Object Detail shell
```
Breadcrumbs
Object header: avatar/icon · name · status chips · key facts · [primary action] [⋯ menu]
Tab bar: Overview · <aspects> · Activity
Two-column body: main content (2/3) + context rail (1/3: quick facts, related, timeline)
```
Used by: Job detail, Candidate profile, Interview session, Evaluation report.

### C. Dashboard / Analytics grid
```
Header + date-range + segment filters
Bento grid of cards: KPI tiles, line/area trends, funnel, bar, radar, heatmap, activity feed,
AI insight callout. Responsive 12-col → stacks on mobile.
```
Used by: Executive Dashboard, all Analytics sub-pages, Workforce Intelligence.

### D. Builder / Canvas
```
Header + save state ("All changes saved") + [Preview] [Publish]
Left palette / step nav · Center canvas · Right properties panel (contextual)
```
Used by: Competency Builder, JD Builder, Rubric Editor, Pipeline config, Automation (React Flow),
Theme Builder.

### E. Wizard / Stepper
```
Left vertical stepper (progress) · Center focused form card · footer [Back][Continue]
```
Used by: Onboarding, Create Job, integration connect flows.

### F. Focused single-task (auth / interview)
```
Centered card on branded background (auth)  |  Full-bleed stage (interview)
Minimal chrome. Clear single primary action.
```
Used by: all `(auth)` screens, all `(interview)` screens.

### G. Split / Compare
```
Header + candidate pickers
N synchronized columns (candidates) with aligned rows (competencies, radar, transcript, verdict)
Sticky row labels on the left. Decision matrix footer.
```
Used by: Comparison, transcript compare.

### H. Chat / Copilot
```
Left: conversation list (optional) · Center: message stream + composer + suggested chips ·
Right: context panel (candidate/job the chat is grounded in). Voice-mode overlay.
```

## Responsive rules
- **Desktop (≥1280):** sidebar expanded, multi-column bodies, bento grids up to 4 wide.
- **Tablet (768–1279):** sidebar collapses to icon rail; grids 2-wide; detail rail moves below.
- **Mobile (<768):** sidebar → bottom sheet/drawer; single column; tables → stacked cards;
  builders/canvas → read-optimized or "best on desktop" notice.
