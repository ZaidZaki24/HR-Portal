import type { SeedExample } from "./seed-examples";

/* ==================================================================== *
 * Seed examples for the hands-on and visual formats: reverse questions,
 * lightning rounds, estimates, priority matrices, highlighting, sheets,
 * diagrams, workplace pictures, stories and architecture reviews.
 *
 * Same rules as the main seed bank: raw generator shape, spread across
 * departments, never served to a candidate.
 * ==================================================================== */

export const MORE_SEED_EXAMPLES: SeedExample[] = [
  /* --------------------------- reverse question --------------------------- */
  {
    type: "reverse_question",
    department: "support",
    difficulty: 3,
    raw: {
      subSkill: "Escalation judgement",
      stem: "Here is the answer. Write the customer situation it is the right response to.",
      answer: "Block the SIM immediately, then escalate to the fraud desk before doing anything else.",
      criteria: [
        { id: "c1", description: "Describes a likely account takeover or SIM-swap fraud, not an ordinary fault", points: 2 },
        { id: "c2", description: "Includes a sign of urgency or loss in progress (OTPs arriving, wallet debits, a swap they did not request)", points: 1 },
        { id: "c3", description: "The situation would not be better answered by a routine fix (restart, replacement SIM, refund)", points: 1 },
      ],
      modelAnswer: "A customer calls saying their phone lost signal an hour ago, and now their JazzCash app shows two transfers they did not make — they never asked for a new SIM.",
      keywords: ["lost signal", "JazzCash", "transfers", "did not make", "new SIM", "never asked"],
      rationale: "Blocking first and escalating to fraud is right only when someone else may control the number right now; a good question makes that unmistakable.",
    },
  },
  {
    type: "reverse_question",
    department: "management",
    difficulty: 4,
    raw: {
      subSkill: "Delegation",
      stem: "Here is the answer. What was the question?",
      answer: "Delegate it to Sana with the outcome and deadline, and check in once halfway — not every day.",
      criteria: [
        { id: "c1", description: "A task the manager should not do personally but that matters (so it needs an outcome and deadline)", points: 1 },
        { id: "c2", description: "Sana is plausibly capable, so daily check-ins would be micromanaging", points: 1 },
        { id: "c3", description: "Framed as a question asking what the manager should do", points: 1 },
      ],
      modelAnswer: "Sana is a capable senior analyst. You have the quarterly churn deep-dive due in two weeks and three escalations of your own this week — what should you do with the deep-dive?",
      keywords: ["capable", "deadline", "outcome", "your own", "what should", "senior"],
      rationale: "The answer implies trust in a capable person and a task that still matters; the question has to set up both.",
    },
  },

  /* ---------------------------- lightning round ---------------------------- */
  {
    type: "lightning_round",
    department: "support",
    difficulty: 2,
    raw: {
      subSkill: "Product knowledge",
      stem: "Five quick ones — ten seconds each. Type the answer.",
      secondsPerRound: 10,
      rounds: [
        { id: "q1", prompt: "USSD code to check a Jazz balance", accepted: ["*111#", "111"] },
        { id: "q2", prompt: "Hours in a standard complaint SLA of two days", accepted: ["48", "48 hours"] },
        { id: "q3", prompt: "Wallet app Jazz customers send money with", accepted: ["JazzCash", "Jazz Cash"] },
        { id: "q4", prompt: "Regulator for telecom in Pakistan (abbreviation)", accepted: ["PTA"] },
        { id: "q5", prompt: "Digits in a Pakistani CNIC number", accepted: ["13", "thirteen"] },
      ],
      rationale: "Instant recall of codes, limits and names separates someone fluent in the job from someone looking things up.",
    },
  },
  {
    type: "lightning_round",
    department: "data",
    difficulty: 3,
    raw: {
      subSkill: "SQL and statistics fluency",
      stem: "Ten seconds each — type the answer.",
      secondsPerRound: 10,
      rounds: [
        { id: "q1", prompt: "SQL keyword that filters after GROUP BY", accepted: ["HAVING"] },
        { id: "q2", prompt: "Median of 3, 9, 4, 10, 6", accepted: ["6"] },
        { id: "q3", prompt: "Join keeping every row from the left table", accepted: ["LEFT JOIN", "left", "left outer join"] },
        { id: "q4", prompt: "20 churned out of 400 — churn rate in %", accepted: ["5", "5%"] },
        { id: "q5", prompt: "Function that counts unique values in SQL", accepted: ["COUNT(DISTINCT)", "count distinct", "COUNT(DISTINCT x)"] },
      ],
      rationale: "Everyday query and arithmetic fluency — the things a data analyst should not need to look up.",
    },
  },

  /* -------------------------------- estimate -------------------------------- */
  {
    type: "estimate",
    department: "finance",
    difficulty: 3,
    raw: {
      subSkill: "Cash-flow forecasting",
      stem: "Estimate the cash balance at the end of the quarter.",
      brief: "Opening cash is PKR 420m. Each month brings PKR 310m in collections and PKR 285m of operating payments. A one-off licence fee of PKR 60m is paid in month two.",
      sliderLabel: "Closing cash",
      unit: "PKR m",
      min: 200,
      max: 700,
      step: 5,
      target: 435,
      tolerance: 15,
      rationale: "420 + 3 × (310 − 285) − 60 = 420 + 75 − 60 = 435.",
    },
  },
  {
    type: "estimate",
    department: "marketing",
    difficulty: 2,
    raw: {
      subSkill: "Campaign metrics",
      stem: "What click-through rate did the campaign achieve?",
      brief: "The SMS campaign went to 250,000 customers. 240,000 messages were delivered and 6,000 people clicked the link.",
      table: { caption: "Campaign results", columns: ["Sent", "Delivered", "Clicks"], rows: [["250,000", "240,000", "6,000"]] },
      sliderLabel: "Click-through rate (on delivered)",
      unit: "%",
      min: 0,
      max: 10,
      step: 0.1,
      target: 2.5,
      tolerance: 0.2,
      rationale: "CTR is clicks over delivered: 6,000 / 240,000 = 2.5%. Using sent (2.4%) is close but measures the wrong base.",
    },
  },

  /* ----------------------------- priority matrix ----------------------------- */
  {
    type: "priority_matrix",
    department: "management",
    difficulty: 3,
    raw: {
      subSkill: "Prioritisation",
      stem: "Place each item on your desk this Monday.",
      xLabel: "Urgency",
      xLow: "Can wait",
      xHigh: "Urgent",
      yLabel: "Importance",
      yLow: "Low impact",
      yHigh: "High impact",
      items: [
        { id: "t1", text: "Regional outage affecting 40 enterprise clients", quadrant: "hh" },
        { id: "t2", text: "Next year's team capability plan", quadrant: "lh" },
        { id: "t3", text: "Reply-all thread about the office parking rota", quadrant: "hl" },
        { id: "t4", text: "Reorganise the shared drive folders", quadrant: "ll" },
        { id: "t5", text: "Sign off a hire before the offer expires today", quadrant: "hh" },
        { id: "t6", text: "Coaching a struggling team lead", quadrant: "lh" },
      ],
      rationale: "Outage and an expiring offer are both urgent and consequential; coaching and planning matter most long-term but have no deadline today, which is why they get squeezed out unless scheduled.",
    },
  },
  {
    type: "priority_matrix",
    department: "product",
    difficulty: 3,
    raw: {
      subSkill: "Backlog prioritisation",
      stem: "Place these backlog items for the next quarter of the self-care app.",
      xLabel: "Effort",
      xLow: "Small",
      xHigh: "Large",
      yLabel: "Customer value",
      yLow: "Low",
      yHigh: "High",
      items: [
        { id: "t1", text: "One-tap bundle renewal from the home screen", quadrant: "lh" },
        { id: "t2", text: "Rebuild the app in a new framework", quadrant: "hl" },
        { id: "t3", text: "Urdu language support across all screens", quadrant: "hh" },
        { id: "t4", text: "Change the splash-screen animation", quadrant: "ll" },
        { id: "t5", text: "Show remaining data in MB as well as %", quadrant: "lh" },
      ],
      rationale: "Small, high-value items are quick wins; Urdu support is large but valuable to millions of customers; a framework rebuild is large with little visible value this quarter.",
    },
  },

  /* ---------------------------- highlight errors ---------------------------- */
  {
    type: "highlight_errors",
    department: "support",
    difficulty: 3,
    raw: {
      subSkill: "Complaint handling",
      stem: "This reply is about to go to a customer. Tap every sentence that breaks policy or will make things worse.",
      kind: "email",
      title: "Re: Charged for a bundle I didn't subscribe to",
      from: "Jazz Care",
      sentences: [
        { id: "s1", text: "Dear Mr. Raza, thank you for contacting Jazz about the charge on your number." },
        { id: "s2", text: "I have checked your account and can see the Weekly Social bundle was activated on 3 March." },
        { id: "s3", text: "Customers often subscribe by mistake and then blame us for it." },
        { id: "s4", text: "I have deactivated the bundle so it will not renew." },
        { id: "s5", text: "A refund of PKR 250 will reach your balance within 24 hours." },
        { id: "s6", text: "For your security, please reply with your CNIC number and PIN so I can verify you." },
        { id: "s7", text: "If anything else comes up, you can reach us any time on 111." },
      ],
      wrong: ["s3", "s6"],
      rationale: "s3 blames the customer; s6 asks for a PIN, which Jazz never requests and which is exactly what phishing does. The rest is accurate and resolves the issue.",
    },
  },
  {
    type: "highlight_errors",
    department: "hr",
    difficulty: 4,
    raw: {
      subSkill: "Policy knowledge",
      stem: "Tap the clauses in this draft leave policy that cannot stand.",
      kind: "policy",
      title: "Draft — Annual and Special Leave",
      sentences: [
        { id: "s1", text: "Permanent employees accrue annual leave from their first day of service." },
        { id: "s2", text: "Annual leave requests are approved by the line manager in the HR portal." },
        { id: "s3", text: "Female employees are entitled to two weeks of maternity leave." },
        { id: "s4", text: "Unused annual leave of up to ten days may be carried into the next year." },
        { id: "s5", text: "Employees on sick leave beyond three days submit a medical certificate." },
        { id: "s6", text: "Employees who take sick leave in their first year forfeit their annual bonus." },
        { id: "s7", text: "Emergency leave may be approved retrospectively by the line manager." },
      ],
      wrong: ["s3", "s6"],
      rationale: "Two weeks is far below the legal maternity entitlement, and penalising lawful sick leave with a forfeited bonus is discriminatory; the other clauses are normal policy choices.",
    },
  },

  /* ------------------------------- spreadsheet ------------------------------- */
  {
    type: "spreadsheet",
    department: "finance",
    difficulty: 3,
    raw: {
      subSkill: "Variance analysis",
      stem: "Complete the variance and the total. Type a value or a formula.",
      title: "Q3 operating cost — Lahore region (PKR m)",
      columns: ["Cost line", "Budget", "Actual", "Variance"],
      rows: [
        ["Site rentals", "120", "126", "6"],
        ["Electricity", "85", "97", ""],
        ["Field staff", "64", "61", "-3"],
        ["Total", "269", "284", ""],
      ],
      answers: [
        { cell: "D3", accepted: ["12"] },
        { cell: "D5", accepted: ["15"] },
      ],
      rationale: "Variance is actual minus budget: electricity 97 − 85 = 12; the total variance is 284 − 269 = 15, which also equals 6 + 12 − 3.",
    },
  },
  {
    type: "spreadsheet",
    department: "data",
    difficulty: 3,
    raw: {
      subSkill: "KPI calculation",
      stem: "Work out the conversion rate for each channel. A formula like =C2/B2 is fine.",
      title: "Bundle upsell — September",
      columns: ["Channel", "Offers shown", "Purchased", "Conversion"],
      rows: [
        ["App", "40000", "3200", ""],
        ["SMS", "120000", "2400", ""],
        ["Retail", "8000", "960", "12%"],
      ],
      answers: [
        { cell: "D2", accepted: ["8%"] },
        { cell: "D3", accepted: ["2%"] },
      ],
      rationale: "Purchased over offers shown: 3,200 / 40,000 = 8%; 2,400 / 120,000 = 2%. SMS sells the most bundles in absolute terms but converts worst.",
    },
  },

  /* ------------------------------ diagram label ------------------------------ */
  {
    type: "diagram_label",
    department: "operations",
    difficulty: 2,
    raw: {
      subSkill: "Network fundamentals",
      stem: "Drag the labels onto the blank boxes of this mobile data path.",
      diagram: {
        kind: "flow",
        title: "From a customer's phone to the internet",
        nodes: [
          { id: "n1", label: "Smartphone", icon: "smartphone" },
          { id: "n2", label: "Cell tower (eNodeB)", icon: "tower" },
          { id: "n3", label: "Transmission", icon: "cable" },
          { id: "n4", label: "Packet core", icon: "server" },
          { id: "n5", label: "Internet gateway", icon: "globe" },
        ],
        edges: [
          { from: "n1", to: "n2", label: "radio" },
          { from: "n2", to: "n3" },
          { from: "n3", to: "n4" },
          { from: "n4", to: "n5" },
        ],
      },
      hiddenNodes: ["n2", "n3", "n4"],
      distractors: ["Billing system"],
      rationale: "Traffic goes over the air to the tower, back over transmission (fibre or microwave) to the packet core, then out to the internet. Billing is not on the data path.",
    },
  },
  {
    type: "diagram_label",
    department: "hr",
    difficulty: 2,
    raw: {
      subSkill: "Recruitment process",
      stem: "Place the missing stages of the hiring process.",
      diagram: {
        kind: "flow",
        title: "Hiring a new team member",
        nodes: [
          { id: "n1", label: "Requisition approved", icon: "clipboard" },
          { id: "n2", label: "Job posted", icon: "megaphone" },
          { id: "n3", label: "Shortlisting", icon: "user-check" },
          { id: "n4", label: "Interviews", icon: "people" },
          { id: "n5", label: "Offer", icon: "document" },
          { id: "n6", label: "Onboarding", icon: "badge" },
        ],
        edges: [
          { from: "n1", to: "n2" },
          { from: "n2", to: "n3" },
          { from: "n3", to: "n4" },
          { from: "n4", to: "n5" },
          { from: "n5", to: "n6" },
        ],
      },
      hiddenNodes: ["n3", "n5", "n6"],
      distractors: ["Exit interview"],
      rationale: "Shortlisting comes before interviews, the offer after them, and onboarding last. An exit interview belongs to leaving, not joining.",
    },
  },

  /* ----------------------------- diagram question ----------------------------- */
  {
    type: "diagram_question",
    department: "support",
    difficulty: 3,
    raw: {
      subSkill: "Process analysis",
      stem: "Complaints are taking 9 days to close against a 3-day target. The numbers on each step are average days. Click where the time is being lost.",
      diagram: {
        kind: "flow",
        title: "Billing complaint journey",
        nodes: [
          { id: "n1", label: "Call logged", icon: "agent" },
          { id: "n2", label: "Tier-2 review", icon: "clipboard" },
          { id: "n3", label: "Finance approval", icon: "bank" },
          { id: "n4", label: "Refund issued", icon: "cash" },
          { id: "n5", label: "Customer told", icon: "phone" },
        ],
        edges: [
          { from: "n1", to: "n2", label: "0.5 days" },
          { from: "n2", to: "n3", label: "1 day" },
          { from: "n3", to: "n4", label: "6 days" },
          { from: "n4", to: "n5", label: "0.5 days" },
        ],
      },
      answerNodes: ["n3"],
      rationale: "Six of the nine days sit between finance approval and the refund; fixing tier-2 or the call would save hours, not days.",
    },
  },
  {
    type: "diagram_question",
    department: "operations",
    difficulty: 4,
    raw: {
      subSkill: "Network resilience",
      stem: "Which site's failure would take the most other sites off air?",
      diagram: {
        kind: "hub",
        title: "Microwave links around the Multan aggregation",
        nodes: [
          { id: "n1", label: "Multan hub", icon: "tower" },
          { id: "n2", label: "Site A", icon: "tower" },
          { id: "n3", label: "Site B", icon: "tower" },
          { id: "n4", label: "Site C", icon: "tower" },
          { id: "n5", label: "Site D", icon: "tower" },
          { id: "n6", label: "Site E", icon: "tower" },
        ],
        edges: [
          { from: "n1", to: "n2" },
          { from: "n1", to: "n3" },
          { from: "n1", to: "n4" },
          { from: "n4", to: "n5" },
          { from: "n4", to: "n6" },
        ],
      },
      answerNodes: ["n1"],
      rationale: "Every site reaches the core through the hub, so losing it isolates all five; Site C would take down only D and E.",
    },
  },

  /* ----------------------------- picture question ----------------------------- */
  {
    type: "picture_question",
    department: "hse",
    difficulty: 2,
    raw: {
      subSkill: "Hazard spotting",
      stem: "You arrive for a rooftop site visit. Click every hazard before anyone starts work.",
      scene: {
        title: "Rooftop cell site — Gulberg",
        backdrop: "tower-site",
        elements: [
          { id: "e1", icon: "helmet", label: "Rigger", note: "No harness clipped", x: 22, y: 34 },
          { id: "e2", icon: "tower", label: "Antenna mast", x: 52, y: 20 },
          { id: "e3", icon: "power", label: "Power cabinet", note: "Door open, cables loose", x: 78, y: 56 },
          { id: "e4", icon: "extinguisher", label: "Fire extinguisher", note: "Checked last month", x: 18, y: 72 },
          { id: "e5", icon: "tools", label: "Toolbox", x: 46, y: 62 },
          { id: "e6", icon: "clipboard", label: "Permit to work", note: "Signed today", x: 70, y: 82 },
          { id: "e7", icon: "door", label: "Roof edge", note: "No barrier", x: 88, y: 28 },
        ],
      },
      answerElements: ["e1", "e3", "e7"],
      rationale: "Working at height unclipped, live power exposed, and an unguarded edge are the three ways someone gets hurt today; the permit and extinguisher are in order.",
    },
  },
  {
    type: "picture_question",
    department: "fintech",
    difficulty: 3,
    raw: {
      subSkill: "Agent compliance",
      stem: "You are visiting a JazzCash agent shop. Click the compliance and fraud risks.",
      scene: {
        title: "JazzCash agent — Saddar",
        backdrop: "store",
        elements: [
          { id: "e1", icon: "id-card", label: "Customer CNICs", note: "Photocopies in a pile", x: 20, y: 30 },
          { id: "e2", icon: "smartphone", label: "Agent phone", note: "Shared PIN on sticky note", x: 48, y: 26 },
          { id: "e3", icon: "receipt", label: "Receipt printer", x: 78, y: 30 },
          { id: "e4", icon: "flag", label: "Tariff poster", note: "Current rates", x: 82, y: 70 },
          { id: "e5", icon: "cash", label: "Cash drawer", note: "Locked", x: 50, y: 64 },
          { id: "e6", icon: "customer", label: "Customer", note: "Depositing for a stranger", x: 22, y: 74 },
        ],
      },
      answerElements: ["e1", "e2", "e6"],
      rationale: "Stored CNIC copies and a written-down PIN expose customers to identity fraud, and depositing for someone else is a classic mule pattern; the locked drawer, receipts and posted tariffs are as they should be.",
    },
  },

  /* ----------------------------- story questions ----------------------------- */
  {
    type: "story_questions",
    department: "sales",
    difficulty: 3,
    raw: {
      subSkill: "Account management",
      stem: "Read what happened with this renewal, then answer three questions.",
      title: "The renewal that slipped",
      paragraphs: [
        { id: "p1", text: "Faisal manages a 600-line textile account worth PKR 14m a year. The contract renews on 30 June, and the client's IT head, Nadia, is happy with the service." },
        { id: "p2", text: "In May, Nadia mentions a new CFO has joined who \"is reviewing every vendor\". Faisal notes it and sends the standard renewal quote the same week." },
        { id: "p3", text: "On 12 June the CFO asks for a meeting. Faisal is on leave and his cover forwards the request to him; the meeting is set for 26 June." },
        { id: "p4", text: "At the meeting the CFO has a rival offer 9% cheaper with free devices. Faisal has no approval to match it before the 30th, and the account moves." },
      ],
      momentPrompt: "Tap the paragraph where the renewal was really lost.",
      momentParagraph: "p2",
      factPrompt: "How much was the account worth per year (PKR m)?",
      factAnswers: ["14", "14m", "PKR 14m"],
      writtenPrompt: "What should Faisal have done differently? One or two sentences.",
      criteria: [
        { id: "c1", description: "Engage the new CFO early, as soon as the review was mentioned", points: 1 },
        { id: "c2", description: "Build a value case or secure pricing approval before the deadline, instead of a standard quote", points: 1 },
      ],
      modelAnswer: "As soon as Nadia mentioned the CFO's review, Faisal should have met the CFO himself with a value case and got pricing approval lined up, instead of sending the standard quote.",
      keywords: ["CFO", "early", "meet", "value", "approval", "pricing"],
      rationale: "A new decision-maker reviewing vendors is the warning sign; treating it as routine (p2) is where the account was lost. Everything later was a consequence.",
    },
  },
  {
    type: "story_questions",
    department: "hse",
    difficulty: 3,
    raw: {
      subSkill: "Incident reporting",
      stem: "A short story from a site visit. Read it, then answer three questions.",
      title: "The near miss nobody reported",
      paragraphs: [
        { id: "p1", text: "Imran's team of three arrives at a rooftop site in Rawalpindi at 7am to swap a radio unit. The permit is signed and the weather is clear." },
        { id: "p2", text: "While lifting the unit, a spanner slips off the platform and lands a metre from a security guard on the ground below." },
        { id: "p3", text: "Nobody is hurt. The team agrees it was lucky, finishes the swap by 10am and leaves for the next site." },
        { id: "p4", text: "Two weeks later, at another site, a falling bolt cuts a technician's forehead. The investigation finds tools were not tethered on either job." },
      ],
      momentPrompt: "Tap the paragraph where the chance to prevent the injury was missed.",
      momentParagraph: "p3",
      factPrompt: "How many people were in Imran's team?",
      factAnswers: ["3", "three"],
      writtenPrompt: "What should the team have done after the spanner fell?",
      criteria: [
        { id: "c1", description: "Report it as a near miss", points: 1 },
        { id: "c2", description: "Fix the cause before continuing — tether tools or set an exclusion zone below", points: 1 },
      ],
      modelAnswer: "Stop and report it as a near miss, tether their tools and cordon off the area below before carrying on — so the lesson reaches other teams.",
      keywords: ["report", "near miss", "tether", "exclusion zone", "stop", "cordon"],
      rationale: "The near miss was the warning; treating it as luck (p3) meant the cause — untethered tools — reached the next job.",
    },
  },

  /* --------------------------- architecture review --------------------------- */
  {
    type: "architecture_review",
    department: "engineering",
    difficulty: 4,
    raw: {
      subSkill: "System design",
      stem: "Every Eid, the self-care app slows to a crawl and then fails for everyone. Click the weak point, then choose the fix.",
      diagram: {
        kind: "layers",
        title: "Jazz World app — current design",
        groups: [
          { id: "g1", label: "Clients" },
          { id: "g2", label: "Edge" },
          { id: "g3", label: "Services" },
          { id: "g4", label: "Data" },
        ],
        nodes: [
          { id: "n1", label: "Mobile app", group: "g1", icon: "smartphone" },
          { id: "n2", label: "Load balancer", group: "g2", icon: "balancer" },
          { id: "n3", label: "API servers ×6", group: "g3", icon: "server" },
          { id: "n4", label: "Offers service", group: "g3", icon: "api" },
          { id: "n5", label: "Single SQL database", group: "g4", icon: "database" },
          { id: "n6", label: "Billing system", group: "g4", icon: "receipt" },
        ],
        edges: [
          { from: "n1", to: "n2" },
          { from: "n2", to: "n3" },
          { from: "n3", to: "n4" },
          { from: "n3", to: "n5", label: "every balance check" },
          { from: "n4", to: "n5" },
          { from: "n3", to: "n6" },
        ],
      },
      weakNodes: ["n5"],
      fixes: [
        { id: "a", text: "Add a cache for balances and bundles, and read replicas behind it" },
        { id: "b", text: "Add four more API servers" },
        { id: "c", text: "Move the load balancer to a bigger machine" },
        { id: "d", text: "Rewrite the mobile app in a faster framework" },
      ],
      correctFix: "a",
      rationale: "Six API servers all hit one database on every balance check; more servers only add load to it. Caching hot reads and adding replicas takes the pressure off the real bottleneck.",
    },
  },
  {
    type: "architecture_review",
    department: "data",
    difficulty: 4,
    raw: {
      subSkill: "Data pipeline design",
      stem: "The churn dashboard sometimes shows yesterday's numbers twice. Click where the problem comes from, then choose the fix.",
      diagram: {
        kind: "layers",
        title: "Daily churn pipeline",
        groups: [
          { id: "g1", label: "Sources" },
          { id: "g2", label: "Processing" },
          { id: "g3", label: "Serving" },
        ],
        nodes: [
          { id: "n1", label: "CDR files", group: "g1", icon: "document" },
          { id: "n2", label: "CRM export", group: "g1", icon: "database" },
          { id: "n3", label: "Nightly loader", group: "g2", icon: "terminal" },
          { id: "n4", label: "Retry on failure", group: "g2", icon: "queue" },
          { id: "n5", label: "Warehouse table", group: "g3", icon: "database" },
          { id: "n6", label: "Churn dashboard", group: "g3", icon: "chart" },
        ],
        edges: [
          { from: "n1", to: "n3" },
          { from: "n2", to: "n3" },
          { from: "n3", to: "n4", label: "appends rows" },
          { from: "n4", to: "n5", label: "re-runs whole day" },
          { from: "n5", to: "n6" },
        ],
      },
      weakNodes: ["n4"],
      fixes: [
        { id: "a", text: "Make the load idempotent: replace the day's partition instead of appending" },
        { id: "b", text: "Run the loader twice as often" },
        { id: "c", text: "Add a second dashboard to compare" },
        { id: "d", text: "Turn off retries" },
      ],
      correctFix: "a",
      rationale: "A retry that re-runs a whole day on top of an appending loader duplicates rows. Replacing the partition makes re-runs safe; turning retries off just trades duplicates for gaps.",
    },
  },
];
