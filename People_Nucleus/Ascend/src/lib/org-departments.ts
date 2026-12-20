import { departmentById, resolveDepartment, type DepartmentProfile } from "./question-types";

/* ==================================================================== *
 * The organisation's departments.
 *
 * Every department belongs to a division and to a family of work. The
 * family decides which question formats suit it (a ticket queue for care, a
 * contract review for legal); the department's own focus line is what makes
 * a question about Treasury read like Treasury rather than "finance in
 * general". Both go to the generator.
 *
 * To add or rename a department, edit this list. A role points at one by id
 * (Admin → Roles & competencies → Assessment question bank).
 * ==================================================================== */

export interface OrgDepartment {
  id: string;
  division: string;
  name: string;
  /** DepartmentProfile id — the family of work and its formats. */
  family: string;
  /** What this department actually does, in one line, for the generator. */
  focus: string;
}

const d = (division: string, name: string, family: string, focus: string): OrgDepartment => ({
  id: `${division} ${name}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, ""),
  division,
  name,
  family,
  focus,
});

export const ORG_DEPARTMENTS: OrgDepartment[] = [
  // Compliance
  d("Compliance", "Compliance (Comp)", "legal", "Compliance programmes and policies, anti-bribery, conflicts of interest, gifts and compliance risk assessments."),
  d("Compliance", "Investigations and Enforcement", "legal", "Investigating misconduct and fraud allegations: evidence, interviews, findings and disciplinary recommendations."),
  d("Compliance", "Diversity & Inclusion", "hr", "Inclusive hiring, gender balance targets, accessibility, employee resource groups and bias in people processes."),

  // Corporate & Regulatory Affairs
  d("Corporate & Regulatory Affairs", "Corporate Affairs", "corporate", "Government and stakeholder relations, public affairs and corporate reputation."),
  d("Corporate & Regulatory Affairs", "HSE & Security", "hse", "Health, safety and environment at sites and offices, physical security, incidents and emergency response."),
  d("Corporate & Regulatory Affairs", "Regulatory Affairs & Public Policy", "corporate", "PTA and SBP regulation, licence obligations, spectrum, consultations and policy positions."),
  d("Corporate & Regulatory Affairs", "Communications & Sustainability", "corporate", "Press and internal communications, crisis communication, ESG reporting and sustainability programmes."),

  // Cyber Security
  d("Cyber Security", "Cyber Sec", "security", "Security operations, threat detection, phishing, vulnerability management, access control and incident response."),

  // Enterprise Solutions
  d("Enterprise Solutions", "SME", "sales", "Selling connectivity and digital solutions to small and medium businesses."),
  d("Enterprise Solutions", "Enterprise Sales", "sales", "Large corporate accounts: connectivity, IoT and managed services, tenders and renewals."),
  d("Enterprise Solutions", "Jazz Business Operations & Customer Experience", "support", "Order-to-activation for business customers, enterprise SLAs, complaints and service quality."),
  d("Enterprise Solutions", "Strategic Alliance", "strategy", "Partnerships with OEMs, platforms and resellers: joint propositions and revenue shares."),
  d("Enterprise Solutions", "Cloud Sales", "sales", "Selling cloud, data-centre and hosting services to enterprises."),
  d("Enterprise Solutions", "B2B Channel Planning, Development & Insights", "data", "B2B channel performance, partner targets, market insights and sales analytics."),
  d("Enterprise Solutions", "B2B Marketing & Products", "marketing", "B2B product portfolio, pricing, launches and campaigns for business customers."),
  d("Enterprise Solutions", "JB - Technology", "engineering", "Technology for business solutions: integrations, enterprise platforms and solution architecture."),
  d("Enterprise Solutions", "Carrier & International Business", "sales", "Wholesale voice and data, roaming partners, interconnect agreements and settlements."),
  d("Enterprise Solutions", "B2G", "sales", "Selling to government bodies: tenders, public procurement rules and long sales cycles."),

  // Finance
  d("Finance", "Procurement & SCM", "finance", "Sourcing, vendor selection, purchase orders, supplier contracts, warehousing and supply chain."),
  d("Finance", "Business Assurance", "audit", "Revenue assurance, leakage detection, fraud management and billing reconciliation."),
  d("Finance", "Treasury", "finance", "Cash and liquidity, FX exposure, bank relationships, payments and funding."),
  d("Finance", "Financial Planning & Analysis", "finance", "Budgets, forecasts, variance analysis, business cases and KPIs."),
  d("Finance", "Financial Control, Risk & Taxation", "finance", "Accounting close, financial controls, enterprise risk and tax compliance."),
  d("Finance", "Mergers, Acquisitions & Strategic Projects", "strategy", "Deal evaluation, valuation, due diligence and strategic transactions."),
  d("Finance", "Service Operations", "finance", "Shared finance services: payables, receivables, payroll and reconciliations."),
  d("Finance", "Finance Transformation", "strategy", "Finance systems, ERP change and process automation programmes."),
  d("Finance", "Tax", "finance", "Corporate income tax, withholding, sales tax filings and tax audits."),
  d("Finance", "Financial Control & Risk", "finance", "Financial reporting, controls over financial reporting and risk registers."),

  // Internal Audit
  d("Internal Audit", "Internal Audit (IA)", "audit", "Risk-based audits, testing controls, audit findings and follow-up."),

  // Jazz Business
  d("Jazz Business", "Jazz Business Operations & Customer Experience", "support", "Business-customer operations and experience: activations, SLAs, escalations and service quality."),

  // Jazz GSM
  d("Jazz GSM", "Customer Experience & Customer Care", "support", "Call centres, franchises and digital care for millions of prepaid and postpaid customers."),
  d("Jazz GSM", "Region Central A", "sales", "Regional sales and distribution in Central A: franchises, retailers, market share and network-led sales."),
  d("Jazz GSM", "Region Central B", "sales", "Regional sales and distribution in Central B: franchises, retailers, market share and network-led sales."),
  d("Jazz GSM", "Jazz Consumer Growth (JCG)", "marketing", "Consumer bundles and pricing, base management, churn and ARPU growth."),
  d("Jazz GSM", "Channel Planning & Distribution", "sales", "Retail and franchise channel, SIM and load distribution, channel incentives and stock."),
  d("Jazz GSM", "Region South", "sales", "Regional sales and distribution in the South: franchises, retailers, market share and network-led sales."),
  d("Jazz GSM", "Region North", "sales", "Regional sales and distribution in the North: franchises, retailers, market share and network-led sales."),
  d("Jazz GSM", "Brands & Communications", "marketing", "Brand campaigns, media planning, sponsorships and brand health."),
  d("Jazz GSM", "Strategic Projects", "strategy", "Cross-functional strategic initiatives, business cases and programme delivery."),
  d("Jazz GSM", "ROX and Digital Services", "product", "Digital self-care apps, value-added services and digital revenue."),

  // Jazz LifeStyle Ventures
  d("Jazz LifeStyle Ventures (JLV)", "Entertainment", "product", "Streaming and entertainment apps, content deals and user engagement."),
  d("Jazz LifeStyle Ventures (JLV)", "InsurTech & HealthTech", "product", "Digital insurance and health services, partners and claims journeys."),
  d("Jazz LifeStyle Ventures (JLV)", "Strategy & Growth - JLV", "strategy", "Growth strategy for lifestyle ventures, market entry and experiments."),
  d("Jazz LifeStyle Ventures (JLV)", "AdTech & Partnerships", "marketing", "Advertising platforms, ad inventory, partner deals and campaign performance."),
  d("Jazz LifeStyle Ventures (JLV)", "President Office - JLV", "management", "Executive office: priorities, governance and coordination across ventures."),
  d("Jazz LifeStyle Ventures (JLV)", "Simosa", "product", "Super-app services, merchants and user growth."),
  d("Jazz LifeStyle Ventures (JLV)", "Digital Solutions", "engineering", "Building digital products and platforms for the lifestyle ventures."),
  d("Jazz LifeStyle Ventures (JLV)", "ZARR", "product", "A digital venture: product growth, partners and day-to-day operations."),

  // JazzCash
  d("JazzCash", "Channel & Enterprise B2B", "fintech", "Agent and merchant network, enterprise disbursements and collections."),
  d("JazzCash", "Product", "fintech", "Wallet, payments, lending and savings products, launches and user journeys."),
  d("JazzCash", "DFS-B2G", "fintech", "Government payments and disbursements through mobile financial services."),
  d("JazzCash", "Customer Experience - DFS", "support", "Wallet customer support: failed transactions, reversals, fraud complaints and KYC."),
  d("JazzCash", "JazzCash Technology", "engineering", "Payments platform engineering: transaction systems, APIs and availability."),
  d("JazzCash", "Strategy & Growth", "strategy", "JazzCash growth strategy, market expansion and new business lines."),
  d("JazzCash", "DFS Technology", "engineering", "Core digital financial services technology and integrations with banks and switches."),
  d("JazzCash", "Finance – JazzCash", "finance", "Finance for the payments business: settlements, reconciliation and regulatory capital."),
  d("JazzCash", "Administration – JazzCash", "hse", "Facilities, travel, vendors and office services."),
  d("JazzCash", "Legal Affairs - JazzCash", "legal", "Legal for payments: SBP regulations and contracts with banks and merchants."),
  d("JazzCash", "Internal Audit - Jazz Cash", "audit", "Audits of the payments business: transaction controls, reconciliations and compliance."),
  d("JazzCash", "Human Resources - JazzCash", "hr", "People operations, hiring and employee relations for JazzCash."),

  // Legal Affairs
  d("Legal Affairs", "Litigation", "legal", "Court cases, claims, disputes and external counsel."),
  d("Legal Affairs", "Corporate Governance", "legal", "Board and committee governance, company secretarial work and statutory filings."),
  d("Legal Affairs", "Data Protection", "legal", "Personal data protection, privacy assessments, data requests and breach handling."),
  d("Legal Affairs", "Contracts", "legal", "Drafting, reviewing and negotiating commercial contracts."),

  // People & Organization
  d("People & Organization", "Workplace & Real Estate", "hse", "Offices, facilities, leases and workplace services."),
  d("People & Organization", "People Experience", "hr", "Employee lifecycle, onboarding, engagement and HR operations."),
  d("People & Organization", "HR Business Partnership", "hr", "Advising business leaders on organisation design, performance and people issues."),
  d("People & Organization", "People Performance, Rewards & Analytics", "hr", "Performance cycles, compensation and benefits, and people analytics."),
  d("People & Organization", "Talent & Leadership Development", "hr", "Talent reviews, succession planning and leadership programmes."),
  d("People & Organization", "Learning & Culture", "hr", "Learning programmes, culture initiatives and capability building."),

  // Strategy
  d("Strategy", "New Business Development", "strategy", "New revenue streams, partnerships and business cases."),
  d("Strategy", "Enterprise PMO", "strategy", "Portfolio and programme management: governance, status reporting and risks."),

  // Technology
  d("Technology", "Regional Operations", "operations", "Field operations: sites, power, maintenance and fault resolution in the regions."),
  d("Technology", "Digital BSS", "engineering", "Billing, CRM and charging systems: releases and integrations."),
  d("Technology", "Data Centers & Transport Networks", "operations", "Data centres, fibre and microwave transport, capacity and outages."),
  d("Technology", "Mobile Networks", "operations", "Radio network (2G to 5G) performance, optimisation and planning."),
  d("Technology", "Technology Performance & Service Assurance", "operations", "NOC monitoring, network KPIs, incident management and service assurance."),
  d("Technology", "Network Development", "operations", "Network rollout, new sites, capacity expansion and vendor delivery."),

  // Teknosys
  d("Teknosys", "Software - TSF", "engineering", "Software development for products and clients."),
  d("Teknosys", "Data Analytics", "data", "Analytics, BI dashboards, data engineering and insights."),
];

export const DIVISIONS = Array.from(new Set(ORG_DEPARTMENTS.map((x) => x.division)));

export const orgDepartmentById = (id: string | undefined) => ORG_DEPARTMENTS.find((x) => x.id === id);

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** An org department by its name — "Treasury", "treasury", "Region North" all match. */
export function orgDepartmentByName(name: string | undefined): OrgDepartment | undefined {
  if (!name?.trim()) return undefined;
  const n = norm(name);
  // Exact names only. The directory often holds a division ("Finance") rather
  // than a department, and a prefix match would file that under whichever
  // department happens to start with the word ("Finance – JazzCash").
  return ORG_DEPARTMENTS.find((x) => norm(x.name) === n);
}

/**
 * Which department a candidate's questions are written for.
 *
 * An administrator's choice on the role wins — either an org department or,
 * for roles set up before the org list existed, a family. Then the person's
 * own department by name, then the role's family/name/description matched
 * against each family's vocabulary.
 */
export function resolveOrgDepartment(input: {
  explicit?: string;
  personDepartment?: string;
  roleText?: string;
}): { org?: OrgDepartment; family: DepartmentProfile } {
  const org = orgDepartmentById(input.explicit) ?? orgDepartmentByName(input.personDepartment);
  if (org) return { org, family: departmentById(org.family) };
  return { family: resolveDepartment(input) };
}
