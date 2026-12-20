# MOXIV Enterprise — Component Library (Atomic Design)

Structure: `src/components/{ui,primitives,charts,layout,shared,features}`.

## Atoms (`ui/` — shadcn-based primitives)
Button, IconButton, Input, Textarea, Select, Combobox, Checkbox, Radio, Switch, Slider,
Label, Badge, Chip/Tag, Avatar, AvatarGroup, Tooltip, Separator, Skeleton, Spinner, Progress,
Kbd, ScrollArea, Toggle, Calendar, DatePicker.

## Molecules (`shared/`)
- **StatCard** — metric + delta + sparkline + icon.
- **SectionCard** — titled card w/ header actions, body, footer.
- **PageHeader** — title, subtitle, breadcrumbs slot, actions slot.
- **Breadcrumbs**, **Toolbar**, **FilterBar**, **SearchInput**, **ViewSwitcher** (List/Kanban/Cal).
- **EmptyState**, **ErrorState**, **LoadingState/Skeletons**, **Pagination**, **DataChip**.
- **StatusBadge** (job/candidate/interview/integrity status → color mapping).
- **ScorePill**, **PercentileBar**, **CompetencyBar**, **RiskFlag**, **EvidenceChip**.
- **UserCell** (avatar+name+role), **CandidateCell**, **DateCell**, **Money**, **RelativeTime**.
- **Menu/DropdownMenu**, **ContextMenu**, **CommandItem**, **Tabs**, **Sheet**, **Dialog**,
  **Drawer**, **Popover**, **HoverCard**, **Toast/Sonner**, **AlertDialog**.

## Organisms (`layout/` + `features/`)
- **Sidebar** (rail/expanded, active state, sections, collapse), **TopBar**, **CommandPalette (⌘K)**,
  **NotificationsPanel**, **OrgSwitcher**, **QuickCreateMenu**, **ThemeToggle**, **UserMenu**.
- **DataTable** (TanStack Table: sort, filter, column vis, resize, row select, pagination, sticky, row menu).
- **KanbanBoard** (DnD Kit), **CalendarView**, **Timeline**, **ActivityFeed**.
- **Charts** (Recharts wrappers): AreaTrend, LineTrend, BarChart, FunnelChart, RadarChart,
  Heatmap, DonutChart, GaugeChart, Sparkline — all theme-aware with empty/loading states.
- Feature organisms: **KpiRow**, **HiringFunnelCard**, **PipelineSnapshot**, **InterviewList**,
  **CandidateReport**, **CompetencyRadarPanel**, **EvidencePanel**, **TranscriptView**,
  **ComparisonGrid**, **DecisionMatrix**, **IntegrityTimeline**, **AlertFeed**, **AvatarStage**,
  **VoiceWaveform**, **DeviceCheckPanel**, **WorkflowCanvas** (React Flow), **ThemeBuilderPreview**,
  **ChatStream**, **RubricEditor**, **CompetencyBuilder**, **JDBuilder**.

## Templates (`layout/` shells + route groups)
- **AppShell** (sidebar + topbar + content), **AuthShell**, **InterviewShell**, **OnboardingShell**.
- **ListPageTemplate**, **DetailShellTemplate**, **DashboardGridTemplate**, **BuilderTemplate**,
  **WizardTemplate**, **CompareTemplate**, **ChatTemplate**.

## Conventions
- TypeScript everywhere; props typed; `cn()` for class merging; CVA for variants.
- Client components only where interactivity needed; server components for static shells.
- Forms: React Hook Form + Zod resolver; field components standardized.
- Data: React Query hooks over a typed mock API layer (`src/lib/api/*`) — swappable for real backend.
- All list/detail features implement loading/empty/error states via shared components.
- Keyboard: global shortcut registry; ⌘K palette; per-page shortcuts documented in Help.
