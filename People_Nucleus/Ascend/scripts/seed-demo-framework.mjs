#!/usr/bin/env node
/* ==================================================================== *
 * A small demonstration framework for local development.
 *
 * The real framework is uploaded by an administrator from the master
 * workbook (Admin → Framework). Until one has been, there are no
 * competencies or roles and nobody can sit an assessment. This writes three
 * roles in three departments — Support, Engineering, Sales — each with three
 * competencies, so the tiered assessment can be exercised end to end.
 *
 *   node scripts/seed-demo-framework.mjs                # only if the framework is empty
 *   node scripts/seed-demo-framework.mjs --force        # replace whatever is there
 *   node scripts/seed-demo-framework.mjs --assign someone@jazz.com.pk:demo-support-specialist
 *
 * It writes data/competencies.json and data/roles.json. Do not commit those
 * changes — the shipped files are empty on purpose.
 * ==================================================================== */

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const DATA = path.join(process.cwd(), "data");
const args = process.argv.slice(2);
const force = args.includes("--force");
const assign = args.includes("--assign") ? args[args.indexOf("--assign") + 1] : null;

const levels = (l1, l2, l3, l4, l5) => ({ 1: l1, 2: l2, 3: l3, 4: l4, 5: l5 });

const competencies = [
  {
    id: "demo-customer-communication",
    name: "Customer Communication",
    domain: "Customer Experience",
    summary: "Communicating with customers clearly and empathetically across chat, phone and email, especially when they are frustrated.",
    levelDescriptors: levels(
      "Follows scripts to greet, verify and close a contact politely.",
      "Adapts tone to the customer and explains standard policies in plain language.",
      "De-escalates upset customers and sets accurate expectations without over-promising.",
      "Handles complex, emotional or high-value contacts and recovers trust after failures.",
      "Sets communication standards, coaches others and shapes how the organisation speaks to customers.",
    ),
    subSkills: ["De-escalation", "Setting expectations", "Plain-language explanation", "Empathy and ownership"],
    criticalFor: ["demo-support-specialist"],
    hoursPerLevel: 14,
  },
  {
    id: "demo-problem-resolution",
    name: "Problem Resolution",
    domain: "Customer Experience",
    summary: "Diagnosing customer problems — billing, network, account and fraud — and resolving or routing them correctly the first time.",
    levelDescriptors: levels(
      "Resolves simple, well-documented issues using the knowledge base.",
      "Diagnoses common billing and service issues and knows when to escalate.",
      "Resolves multi-cause problems and spots fraud and safety signals.",
      "Handles edge cases in policy and coordinates across teams to resolve them.",
      "Finds root causes across many cases and changes processes to prevent them.",
    ),
    subSkills: ["Diagnosis", "Escalation judgement", "Fraud awareness", "Policy application"],
    criticalFor: ["demo-support-specialist"],
    hoursPerLevel: 16,
  },
  {
    id: "demo-prioritisation",
    name: "Prioritisation Under Pressure",
    domain: "Ways of Working",
    summary: "Deciding what to do first when demands exceed time — weighing urgency, impact, SLAs and risk — and acting quickly.",
    levelDescriptors: levels(
      "Works through tasks in the order given and flags when overloaded.",
      "Orders own work by urgency and SLA.",
      "Weighs impact against urgency and rebalances when new demands arrive.",
      "Prioritises across a team under pressure and makes trade-offs explicit.",
      "Designs triage systems and decides priorities for the organisation in a crisis.",
    ),
    subSkills: ["Urgency versus impact", "SLA management", "Acting under time pressure", "Trade-off communication"],
    criticalFor: ["demo-support-specialist", "demo-sales-executive"],
    hoursPerLevel: 12,
  },
  {
    id: "demo-debugging",
    name: "Debugging & Troubleshooting",
    domain: "Software Engineering",
    summary: "Finding and fixing defects in code and running systems from symptoms, logs and metrics.",
    levelDescriptors: levels(
      "Reproduces a bug from clear steps and reads a stack trace.",
      "Isolates simple defects and writes a correct fix with a test.",
      "Debugs across modules and data, distinguishing cause from symptom.",
      "Diagnoses production incidents from metrics and logs under pressure.",
      "Builds observability and practices that make whole classes of bugs easy to find.",
    ),
    subSkills: ["Reading errors and logs", "Isolating root cause", "Choosing a correct fix", "Production diagnosis"],
    criticalFor: ["demo-software-engineer"],
    hoursPerLevel: 20,
  },
  {
    id: "demo-secure-coding",
    name: "Secure Coding",
    domain: "Software Engineering",
    summary: "Writing and reviewing code that protects customer data and money: injection, access control, secrets and input handling.",
    levelDescriptors: levels(
      "Knows the common vulnerability classes by name.",
      "Avoids injection and handles input safely in own code.",
      "Spots access-control and data-exposure flaws in code review.",
      "Threat-models features and designs secure-by-default APIs.",
      "Sets secure-development standards and leads security reviews across teams.",
    ),
    subSkills: ["Injection prevention", "Access control", "Secrets handling", "Secure code review"],
    criticalFor: ["demo-software-engineer"],
    hoursPerLevel: 18,
  },
  {
    id: "demo-production-ops",
    name: "Production Operations",
    domain: "Software Engineering",
    summary: "Running services reliably: deploys, rollbacks, scaling, monitoring and incident response.",
    levelDescriptors: levels(
      "Follows the deploy runbook and knows how to raise an incident.",
      "Reads dashboards and recognises an abnormal service.",
      "Chooses between rollback, scaling and hotfix for a degraded service.",
      "Leads incident response and coordinates teams during outages.",
      "Designs reliability targets, capacity plans and incident processes.",
    ),
    subSkills: ["Monitoring and alerts", "Rollback and release safety", "Capacity and scaling", "Incident leadership"],
    criticalFor: ["demo-software-engineer"],
    hoursPerLevel: 18,
  },
  {
    id: "demo-consultative-selling",
    name: "Consultative Selling",
    domain: "Commercial",
    summary: "Uncovering what a business customer actually needs and positioning the right solution on value rather than price.",
    levelDescriptors: levels(
      "Presents standard packages accurately.",
      "Asks discovery questions and matches packages to stated needs.",
      "Uncovers unstated needs and frames the offer around the customer's outcomes.",
      "Shapes complex multi-product deals around the customer's business case.",
      "Builds the organisation's value propositions and coaches the sales team.",
    ),
    subSkills: ["Discovery questioning", "Value framing", "Handling objections", "Solution design"],
    criticalFor: ["demo-sales-executive"],
    hoursPerLevel: 15,
  },
  {
    id: "demo-negotiation",
    name: "Negotiation",
    domain: "Commercial",
    summary: "Reaching agreements that keep the customer and protect margin: concessions, terms and walk-away points.",
    levelDescriptors: levels(
      "Knows the price list and approval limits.",
      "Trades concessions rather than giving them away.",
      "Negotiates within margin limits using the customer's priorities.",
      "Structures multi-year, multi-product deals and handles hard procurement.",
      "Sets commercial policy and negotiates the organisation's largest deals.",
    ),
    subSkills: ["Concession trading", "Margin protection", "Contract terms", "Reading the other side"],
    criticalFor: ["demo-sales-executive"],
    hoursPerLevel: 15,
  },
];

const roles = [
  {
    id: "demo-support-specialist",
    department: "jazz-gsm-customer-experience-customer-care",
    name: "Customer Support Specialist",
    family: "Customer Experience",
    description: "Customer Experience · Contact centre",
    requirements: [
      { competencyId: "demo-customer-communication", targetLevel: 3, critical: true },
      { competencyId: "demo-problem-resolution", targetLevel: 3, critical: true },
      { competencyId: "demo-prioritisation", targetLevel: 3, critical: false },
    ],
  },
  {
    id: "demo-software-engineer",
    department: "teknosys-software-tsf",
    name: "Software Engineer",
    family: "Technology",
    description: "Technology · Digital platforms",
    requirements: [
      { competencyId: "demo-debugging", targetLevel: 3, critical: true },
      { competencyId: "demo-secure-coding", targetLevel: 3, critical: true },
      { competencyId: "demo-production-ops", targetLevel: 3, critical: false },
    ],
  },
  {
    id: "demo-sales-executive",
    department: "enterprise-solutions-enterprise-sales",
    name: "Enterprise Sales Executive",
    family: "Enterprise Sales",
    description: "Commercial · Key accounts",
    requirements: [
      { competencyId: "demo-consultative-selling", targetLevel: 3, critical: true },
      { competencyId: "demo-negotiation", targetLevel: 3, critical: true },
      { competencyId: "demo-prioritisation", targetLevel: 3, critical: false },
    ],
  },
].map((r) => ({ ...r, createdAt: new Date().toISOString() }));

const read = async (file) => JSON.parse(await readFile(path.join(DATA, file), "utf8").catch(() => "[]"));

const existing = await read("competencies.json");
if (existing.length && !force) {
  console.log(`data/competencies.json already has ${existing.length} competencies — leaving it alone (use --force to replace).`);
} else {
  await writeFile(path.join(DATA, "competencies.json"), JSON.stringify(competencies, null, 2));
  await writeFile(path.join(DATA, "roles.json"), JSON.stringify(roles, null, 2));
  console.log(`Wrote ${competencies.length} competencies and ${roles.length} roles.`);
}

if (assign) {
  const [email, roleId] = assign.split(":");
  const users = await read("users.json");
  const user = users.find((u) => u.email.toLowerCase() === email.toLowerCase());
  if (!user) {
    console.error(`No user with email ${email}.`);
    process.exit(1);
  }
  user.jobRoleId = roleId;
  await writeFile(path.join(DATA, "users.json"), JSON.stringify(users, null, 2));
  console.log(`Assigned ${email} to ${roleId}.`);
}
