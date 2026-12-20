/**
 * What each role does in release 1, for the home screen. From the plain BRD
 * section 5 and the owner's role decisions in CLAUDE.md section 4 (R-01 team
 * KPIs, R-04 scorecards, R-07 agent switch, I-4 goal-setting window). The
 * screens that carry them out arrive in phase 2; until then each row says
 * where the work will happen.
 */

export type Duty = {
  id: string;
  title: string;
  detail: string;
  /** Anyone holding one of these roles has this duty. */
  roles: readonly string[];
  href: string;
};

const DUTIES: readonly Duty[] = [
  {
    id: "own-kpis",
    title: "Set your KPIs",
    detail:
      "Each KPI links to a scorecard line or a team KPI; weights add up to 100%.",
    roles: ["employee"],
    href: "/#kpis",
  },
  {
    id: "agree-kpis",
    title: "Agree your direct reports' KPIs",
    detail: "And any mid-year change to them.",
    roles: ["line_manager"],
    href: "/team",
  },
  {
    id: "team-kpis-line",
    title: "Give team KPIs to your line",
    detail: "One KPI to many people below you, each with their own weight.",
    roles: ["line_manager"],
    href: "/team",
  },
  {
    id: "team-kpis-unit",
    title: "Give team KPIs across your unit",
    detail: "One KPI to many people in the unit, each with their own weight.",
    roles: ["unit_cxo"],
    href: "/team",
  },
  {
    id: "unit-scorecard",
    title: "Enter your unit's scorecard",
    detail: "Its lines become the parents your unit's KPIs link to.",
    roles: ["unit_cxo"],
    href: "/scorecards",
  },
  {
    id: "jazzworld-scorecard",
    title: "Enter the JazzWorld scorecard",
    detail: "The top of the cascade; every unit scorecard links to it.",
    roles: ["group_ceo"],
    href: "/scorecards",
  },
  {
    id: "hrbp-follow",
    title: "Follow goal setting in the units you cover",
    detail: "See who has set and agreed their KPIs.",
    roles: ["hrbp"],
    href: "/team",
  },
  {
    id: "settings",
    title: "Set the goal-setting window",
    detail: "And switch the Goal Agent on or off per entity.",
    roles: ["cpo"],
    href: "/settings",
  },
];

export function dutiesFor(roles: readonly string[]): Duty[] {
  return DUTIES.filter((duty) =>
    duty.roles.some((role) => roles.includes(role)),
  );
}
