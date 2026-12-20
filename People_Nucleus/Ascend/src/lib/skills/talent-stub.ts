/* ==================================================================== *
 * Stand-ins for the talent system, until it is linked.
 *
 * The BRD's open items ask whether there is a CV source for current
 * employees (C-37, S-15), JDs on file for cold-start drafting (S-39), and an
 * approved certification list (S-19). None is connected yet, so these give
 * the layer believable inputs with the same shape the real sources will
 * have. Replace the functions, not their callers, when the talent system
 * lands. Everything here is marked as a stub wherever it is shown.
 * ==================================================================== */

export const TALENT_STUB = true;

/** JDs on file, by role name (lower case). */
const JDS: Record<string, string> = {
  "ai engineer": `AI Engineer — Digital & AI, Jazz.
Builds and runs the machine-learning and generative-AI features behind Jazz's apps and operations: churn and
propensity models for Commercial, retrieval-augmented assistants for Customer Experience, forecasting for
Technology. Owns models from data to production: prepares data with the data engineering team, trains and
evaluates models, packages them as services, monitors drift and cost in production, and explains results to
business owners. Works in Python with PyTorch and scikit-learn, LLM APIs, vector stores, Docker and Kubernetes
on cloud and on Jazz's private OpenShift platform. Follows Jazz's responsible-AI review for every model that
touches customer data.`,
  "ai associate": `AI Associate — Digital & AI graduate programme, Jazz.
A two-year rotation through the Digital & AI teams. Associates build prototypes with LLMs and classic machine
learning, clean and analyse data in Python, write small services and tests, and present findings to the teams
they rotate through. Supervised by a senior AI engineer; expected to reach working independence on the core
tools by the end of the first year.`,
};

export function jdFor(roleName: string): string | null {
  return JDS[roleName.trim().toLowerCase()] ?? null;
}

/**
 * A CV summary for a current employee. There is no CV source yet (BRD open
 * item), so pre-fill would otherwise use role and learning history only;
 * this stand-in gives it a short, title-shaped background to read.
 */
export function cvFor(person: { name: string; title: string; department: string }): string | null {
  const t = person.title.toLowerCase();
  const lines: string[] = [];
  if (/\b(ai|ml)\b|machine learning|data scien/.test(t)) {
    lines.push(
      "BS Computer Science. Final-year project on text classification with transformers.",
      "Built a churn model in scikit-learn during internship; deployed a small FastAPI service.",
      "Online courses: Deep Learning Specialisation; Generative AI with LLMs.",
    );
  } else if (/\b(engineer|developer|software)\b/.test(t)) {
    lines.push("BS Software Engineering. Three years building backend services in Java and Python.", "Works with Git, CI pipelines and code review daily.");
  } else if (/sales|account|commercial/.test(t)) {
    lines.push("BBA Marketing. Four years in B2B sales; runs a key-account portfolio.", "Completed a negotiation workshop in 2025.");
  } else if (/customer|cx|service|care/.test(t)) {
    lines.push("Five years in customer care and complaint handling; team lead for escalations.");
  } else {
    return null;
  }
  return `[CV on file — stub] ${person.name}, ${person.title || "employee"}, ${person.department || "Jazz"}.\n${lines.join("\n")}`;
}

/** S-19: the approved certification list, each mapped to a skill and the level it counts at. */
export const STUB_CERTIFICATIONS = [
  { id: "aws-ml-specialty", name: "AWS Certified Machine Learning – Specialty", issuer: "Amazon Web Services", skillId: "mlops", level: 3, validMonths: 36 },
  { id: "gcp-pro-ml-engineer", name: "Google Cloud Professional Machine Learning Engineer", issuer: "Google Cloud", skillId: "ai-machine-learning", level: 4, validMonths: 24 },
  { id: "azure-ai-engineer", name: "Microsoft Certified: Azure AI Engineer Associate", issuer: "Microsoft", skillId: "cloud-ai-platforms", level: 3, validMonths: 12 },
  { id: "tf-developer", name: "TensorFlow Developer Certificate", issuer: "Google", skillId: "deep-learning", level: 3, validMonths: 36 },
  { id: "pcep-python", name: "PCAP – Certified Associate Python Programmer", issuer: "Python Institute", skillId: "ai-data-analysis", level: 2, validMonths: 60 },
  { id: "ckad", name: "Certified Kubernetes Application Developer", issuer: "CNCF", skillId: "mlops", level: 2, validMonths: 24 },
];
