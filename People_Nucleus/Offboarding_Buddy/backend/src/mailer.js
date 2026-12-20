const nodemailer = require("nodemailer");

/* Sends the admin console's sign-in codes by email, through the company's mail
   server (details from IT):
     SMTP_HOST, SMTP_PORT (default 587), SMTP_SECURE ("true" for port 465),
     SMTP_USER and SMTP_PASS (leave both out for a relay that accepts the cluster
     without a login), MAIL_FROM (the sender, e.g. "Jazzmin <jazzmin@jazz.com.pk>").
   Without SMTP_HOST, a local run (NODE_ENV not "production") prints each code to
   the server log instead. In production the console then says email isn't set up. */
const HOST = (process.env.SMTP_HOST || "").trim();
const FROM = (process.env.MAIL_FROM || process.env.SMTP_USER || "").trim();
const devLog = !HOST && process.env.NODE_ENV !== "production";

const transport = HOST
  ? nodemailer.createTransport({
      host: HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      secure: String(process.env.SMTP_SECURE).toLowerCase() === "true",
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || "" } : undefined,
      // NODE_EXTRA_CA_CERTS (the cluster's trusted certificates) covers an internal CA
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 20000
    })
  : null;

if (HOST && !FROM) throw new Error("MAIL_FROM must be set to the sender address for admin sign-in codes");
if (HOST) console.log(`Admin sign-in codes are emailed through ${HOST}`);
else if (devLog) console.warn("SMTP_HOST not set: admin sign-in codes are printed to this log (local development only)");
else console.warn("SMTP_HOST not set: the admin console can't email sign-in codes until it is");

const ready = Boolean(transport) || devLog;

async function sendAdminCode(to, code, minutes) {
  if (devLog) {
    console.log(`[dev] admin sign-in code for ${to}: ${code}`);
    return;
  }
  if (!transport) throw new Error("email isn't set up");
  await transport.sendMail({
    from: FROM,
    to,
    subject: "Your Jazzmin admin sign-in code",
    text:
      `Your code for the Jazzmin admin console is ${code}\n\n` +
      `It works once and expires in ${minutes} minutes.\n\n` +
      "If you didn't ask for it, you can ignore this email: nobody can sign in without the code.",
    html:
      `<p>Your code for the Jazzmin admin console is</p>` +
      `<p style="font-size:28px;font-weight:700;letter-spacing:6px;margin:16px 0">${code}</p>` +
      `<p>It works once and expires in ${minutes} minutes.</p>` +
      `<p style="color:#71717a">If you didn't ask for it, you can ignore this email: nobody can sign in without the code.</p>`
  });
}

// Sent when another admin adds them in the console's Admins tab.
async function sendAdminAdded(to, addedBy, consoleUrl) {
  const where = consoleUrl || "the Jazzmin admin console (/admin)";
  if (devLog) {
    console.log(`[dev] admin-added email to ${to} (added by ${addedBy}), console: ${where}`);
    return;
  }
  if (!transport) throw new Error("email isn't set up");
  await transport.sendMail({
    from: FROM,
    to,
    subject: "You've been added as a Jazzmin admin",
    text:
      `${addedBy} has added you as an admin of Jazzmin, JazzWorld's exit-interview platform.\n\n` +
      `To sign in, open ${where}, enter this email address, and type the code we email you.\n\n` +
      "The console holds confidential exit interviews. If you weren't expecting this, please tell the People team.",
    html:
      `<p>${escapeHtml(addedBy)} has added you as an admin of Jazzmin, JazzWorld's exit-interview platform.</p>` +
      `<p>To sign in, open ${consoleUrl ? `<a href="${escapeHtml(consoleUrl)}">${escapeHtml(consoleUrl)}</a>` : escapeHtml(where)}, ` +
      "enter this email address, and type the code we email you.</p>" +
      `<p style="color:#71717a">The console holds confidential exit interviews. If you weren't expecting this, please tell the People team.</p>`
  });
}

/* To Employee Relations, the same day a disclosure is made. Deliberately holds no
   interview text: only the type, the date and where to read it. */
async function sendIncidentNotice(to, { type, interviewDate, consoleUrl }) {
  const where = consoleUrl || "the Jazzmin console (/admin, Incidents)";
  const what = type && type !== "unclassified" ? ` (${String(type).replace(/_/g, " ")})` : "";
  if (devLog) {
    console.log(`[dev] incident notice to ${[].concat(to).join(", ")}${what}, interview ${interviewDate}, console: ${where}`);
    return;
  }
  if (!transport) throw new Error("email isn't set up");
  await transport.sendMail({
    from: FROM,
    to: [].concat(to).join(", "),
    subject: "Jazzmin: a disclosure for Employee Relations",
    text:
      `An employee made a disclosure${what} during their exit interview on ${interviewDate}.\n\n` +
      `Read it in ${where} (Incidents). It is visible to Employee Relations only and is kept out of the HR record.`,
    html:
      `<p>An employee made a disclosure${escapeHtml(what)} during their exit interview on ${escapeHtml(interviewDate)}.</p>` +
      `<p>Read it in ${consoleUrl ? `<a href="${escapeHtml(consoleUrl)}">${escapeHtml(consoleUrl)}</a>` : escapeHtml(where)} (Incidents). ` +
      "It is visible to Employee Relations only and is kept out of the HR record.</p>"
  });
}

async function send(to, subject, lines, devLabel) {
  const list = [].concat(to);
  if (devLog) {
    console.log(`[dev] ${devLabel} to ${list.join(", ")}: ${lines.map(l => (typeof l === "string" ? l : l.text)).join(" | ")}`);
    return;
  }
  if (!transport) throw new Error("email isn't set up");
  await transport.sendMail({
    from: FROM,
    to: list.join(", "),
    subject,
    text: lines.map(l => (typeof l === "string" ? l : l.text)).join("\n\n"),
    html: lines.map(l => (typeof l === "string" ? `<p>${escapeHtml(l)}</p>` : l.html)).join("")
  });
}
const link = (url, label) => ({ text: `${label}: ${url}`, html: `<p><a href="${escapeHtml(url)}">${escapeHtml(label)}</a></p>` });

/* A new insight alert, to the entity's HRBPs: the rule and where to read it. No names,
   no interview text. */
async function sendAlertNotice(to, { title, rule, consoleUrl }) {
  await send(to, `Jazzmin alert: ${rule}`, [`A new exit-insight alert fired: ${title}.`, link(consoleUrl || "/admin", "Open it in the Jazzmin console (Alerts)"), "Alerts are for HRBP follow-up and aren't shown to managers."], "alert notice");
}

// An HR colleague sending an exit record to an HRBP: a link and their note, nothing from the record.
async function sendRecordLink(to, { from, note, consoleUrl }) {
  await send(to, "Jazzmin: an exit record for you", [`${from} sent you an exit record in Jazzmin.`, ...(note ? [`Their note: ${note}`] : []), link(consoleUrl || "/admin", "Open the record")], "record link");
}

/* The one line a leaver chose to share with their manager, word for word. It is the
   only attributable text a manager ever receives. */
async function sendConsentedLine(to, { line, sentBy }) {
  await send(
    to,
    "A message from a member of your team who has left",
    [
      "During their exit interview, a member of your team who is leaving JazzWorld chose to share this with you directly:",
      { text: `"${line}"`, html: `<p style="font-size:17px;font-style:italic;margin:16px 0">"${escapeHtml(line)}"</p>` },
      `Sent on their behalf by ${sentBy} (People team). Nothing else from the interview is shared.`
    ],
    "consented line"
  );
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

module.exports = { ready, sendAdminCode, sendAdminAdded, sendIncidentNotice, sendAlertNotice, sendRecordLink, sendConsentedLine };
