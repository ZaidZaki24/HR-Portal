const express = require("express");
const router = express.Router();
const prisma = require("../db");
const { PRIMARY_REASONS, DEEPDIVE } = require("../taxonomy");
const { fromJson } = require("../jsonField");
const { language } = require("../languages");

const crypto = require("crypto");
const tokens = require("../tokens");
const mailer = require("../mailer");
const access = require("../access");
const revocation = require("../revocation");
const sessions = require("../sessions");
const { consoleOrigin, GENERIC_ERROR } = require("../security");
const { isAtRisk } = require("../ratingBands");
const { ROLES, ROLE_LABELS, BUILT_IN, DOMAINS, normEmail, normEntity, nameFromEmail, onAllowedDomain, consoleUser, requireConsole, requireDisclosures, scopeWhere, canView, redactTranscript, flagLabel, audit, DISCLOSURE_ACCESS, canSeeDisclosures } = access;

/* The console holds every exit interview. Sign-in is a one-time code emailed to a
   work address; there is no shared password. Who sees what is decided by the
   person's role (src/access.js): Group P&O sees all, an HRBP only their entities,
   Employee Relations only disclosures. Every request is logged against a person.

   No defaults, on purpose: without ADMIN_EMAILS the server stops instead of quietly
   running a console nobody, or anybody, can open (checked in access.js). */
const isConsoleUser = async email => Boolean(await consoleUser(email));

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE_MINUTES = 10;
const CODE_TTL_MS = CODE_MINUTES * 60 * 1000;
const MAX_TRIES = 5; // wrong guesses before a code stops working
const RESEND_AFTER_MS = 60 * 1000;
const CODES_PER_HOUR = 5;
const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // one working day

// Public: tells the login screen whether codes can be sent at all.
router.get("/auth-config", (req, res) => {
  res.json({ emailCode: true, emailReady: mailer.ready, codeMinutes: CODE_MINUTES });
});

/* Always the same answer, admin or not, sent or held back by the limits below, so
   the list of admins can't be worked out from outside. The one exception is a mail
   server failure for a real admin: they have to know the email isn't coming. */
router.post("/code", async (req, res) => {
  const email = normEmail(req.body && req.body.email);
  if (!EMAIL.test(email)) return res.status(400).json({ error: "Enter your work email address." });
  if (!mailer.ready) return res.status(503).json({ error: "Email isn't set up on the server yet, so no code can be sent." });
  const answer = { sent: true, codeMinutes: CODE_MINUTES, resendAfterMs: RESEND_AFTER_MS };

  try {
    if (!(await isConsoleUser(email))) {
      console.log(`admin code not sent: ${email} has no console access`);
      return res.json(answer);
    }
    const now = Date.now();
    // codes are only useful for minutes; keep the table small
    prisma.adminCode.deleteMany({ where: { createdAt: { lt: new Date(now - 24 * 3600 * 1000) } } }).catch(() => {});
    const recent = await prisma.adminCode.findMany({
      where: { email, createdAt: { gt: new Date(now - 3600 * 1000) } },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true }
    });
    if (recent.length && now - recent[0].createdAt.getTime() < RESEND_AFTER_MS) {
      console.log(`admin code not sent: ${email} asked again within a minute`);
      return res.json(answer);
    }
    if (recent.length >= CODES_PER_HOUR) {
      console.log(`admin code not sent: ${email} reached ${CODES_PER_HOUR} codes this hour`);
      return res.json(answer);
    }

    const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
    // a new code replaces any earlier one
    await prisma.adminCode.updateMany({ where: { email, usedAt: null }, data: { usedAt: new Date(now) } });
    const row = await prisma.adminCode.create({
      data: { email, codeHash: tokens.digest(`${email}:${code}`), expiresAt: new Date(now + CODE_TTL_MS) }
    });
    try {
      await mailer.sendAdminCode(email, code, CODE_MINUTES);
    } catch (e) {
      await prisma.adminCode.update({ where: { id: row.id }, data: { usedAt: new Date() } }).catch(() => {});
      console.error(`admin code email to ${email} failed:`, e.message);
      return res.status(502).json({ error: "The code email couldn't be sent. Try again in a minute, or ask IT to check Jazzmin's mail settings." });
    }
    console.log(`admin code sent to ${email}`);
    res.json(answer);
  } catch (e) {
    console.error("admin code error", e);
    res.status(500).json({ error: "Something went wrong. Try again." });
  }
});

router.post("/verify", async (req, res) => {
  const email = normEmail(req.body && req.body.email);
  const code = String((req.body && req.body.code) || "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: "Enter the 6-digit code from the email." });
  const wrong = () => res.status(401).json({ error: "That code is wrong or has expired." });
  try {
    const user = await consoleUser(email);
    if (!user) return wrong();
    const row = await prisma.adminCode.findFirst({
      where: { email, usedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" }
    });
    if (!row) return wrong();
    // Count the guess before checking it, in one conditional update, so parallel
    // guesses can't get past MAX_TRIES.
    const counted = await prisma.adminCode.updateMany({
      where: { id: row.id, usedAt: null, attempts: { lt: MAX_TRIES } },
      data: { attempts: { increment: 1 } }
    });
    if (!counted.count) {
      return res.status(429).json({ error: "Too many wrong tries. Ask for a new code." });
    }
    if (!tokens.same(tokens.digest(`${email}:${code}`), row.codeHash)) {
      console.log(`admin code wrong for ${email} (try ${row.attempts + 1} of ${MAX_TRIES})`);
      return row.attempts + 1 >= MAX_TRIES
        ? res.status(429).json({ error: "Too many wrong tries. Ask for a new code." })
        : wrong();
    }
    // a code works once, even if two tabs send it at the same moment
    const claimed = await prisma.adminCode.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
    if (!claimed.count) return wrong();
    console.log(`admin ${email} signed in (${user.role})`);
    audit(user, "sign_in");
    const token = tokens.issue("admin", { email }, SESSION_TTL_MS);
    await sessions.open(tokens.read("admin", token)); // start the server-side session
    res.json({ token, expiresInMs: SESSION_TTL_MS, email, role: user.role });
  } catch (e) {
    console.error("admin verify error", e);
    res.status(500).json({ error: "Something went wrong. Try again." });
  }
});

// Any signed-in console user; the routes below narrow it per role.
const anyRole = requireConsole();
const hrRoles = requireConsole("group_po", "hrbp");

router.get("/me", anyRole, (req, res) => res.json({ ...req.admin, via: "email code", canSeeDisclosures: canSeeDisclosures(req.user), disclosureAccess: DISCLOSURE_ACCESS }));

/* Signing out ends the session on the server, not only in the browser: the token
   presented here is refused from now until it would have expired. Clearing the
   browser still matters, but a token someone else captured can no longer be used. */
router.post("/logout", anyRole, async (req, res) => {
  try {
    await revocation.revoke(req.session);
    await sessions.close(req.session && req.session.jti);
    audit(req.user, "sign_out");
  } catch (e) {
    console.error("admin logout", e);
    return res.status(500).json({ error: "Couldn't sign you out on the server. Try again." });
  }
  res.json({ ok: true });
});

// ---- Access tab --------------------------------------------------------
/* Group P&O can give anyone any role. An HRBP can add or remove HRBPs for their own
   entities only ("an HRBP adds an HRBP, just like them"). Nobody can change a
   built-in person (ADMIN_EMAILS) or themselves. */
function accessView(user, row) {
  return {
    email: user.email,
    name: nameFromEmail(user.email),
    role: user.role,
    roleLabel: ROLE_LABELS[user.role],
    entityCodes: user.entityCodes,
    builtIn: user.builtIn,
    addedBy: row ? row.addedBy : null,
    addedAt: row ? row.createdAt : null
  };
}

const parseEntities = v => [...new Set([].concat(v || []).flatMap(x => String(x).split(/[\s,;]+/)).map(normEntity).filter(Boolean))];

function mayManage(actor, target) {
  if (actor.role === "group_po") return true;
  if (actor.role !== "hrbp" || target.role !== "hrbp") return false;
  return target.entityCodes.length > 0 && target.entityCodes.every(c => actor.entityCodes.includes(c));
}

router.get("/access", hrRoles, async (req, res) => {
  try {
    const rows = await prisma.consoleUser.findMany({ orderBy: { createdAt: "asc" } });
    const builtIn = [...BUILT_IN].map(email => accessView({ email, role: "group_po", entityCodes: [], builtIn: true }, null));
    const added = rows
      .filter(r => !BUILT_IN.has(r.email))
      .map(r => accessView({ email: r.email, role: r.role, entityCodes: r.entityCodes, builtIn: false }, r));
    // an HRBP sees the people who share their entities, plus Group P&O
    const visible = req.user.role === "group_po"
      ? [...builtIn, ...added]
      : [...builtIn, ...added.filter(u => u.role === "group_po" || u.entityCodes.some(c => req.user.entityCodes.includes(c)))];
    res.json({
      users: visible.map(u => ({ ...u, canManage: !u.builtIn && u.email !== req.user.email && mayManage(req.user, u) })),
      roles: (req.user.role === "group_po" ? ROLES : ["hrbp"]).map(r => ({ key: r, label: ROLE_LABELS[r] })),
      myEntities: req.user.entityCodes,
      domains: DOMAINS,
      me: req.user.email,
      myRole: req.user.role
    });
  } catch (e) {
    console.error("list access", e);
    res.status(500).json({ error: "Couldn't load who has access. Try again." });
  }
});

function validateGrant(actor, role, entityCodes) {
  if (!ROLES.includes(role)) return "Choose a role.";
  if (role === "hrbp" && !entityCodes.length) return "An HRBP needs at least one entity (for example JAZZCASH).";
  if (actor.role !== "group_po") {
    if (role !== "hrbp") return "You can only add HRBPs.";
    if (!entityCodes.every(c => actor.entityCodes.includes(c))) return "You can only add HRBPs for your own entities.";
  }
  return null;
}

router.post("/access", hrRoles, async (req, res) => {
  const email = normEmail(req.body && req.body.email);
  const role = String((req.body && req.body.role) || (req.user.role === "hrbp" ? "hrbp" : "")).trim();
  const entityCodes = role === "hrbp" ? parseEntities(req.body && req.body.entityCodes) : [];
  if (!EMAIL.test(email)) return res.status(400).json({ error: "Enter their work email address." });
  if (!onAllowedDomain(email)) {
    return res.status(400).json({ error: `Only official addresses can have access: ${DOMAINS.map(d => `@${d}`).join(", ")}.` });
  }
  const problem = validateGrant(req.user, role, entityCodes);
  if (problem) return res.status(400).json({ error: problem });
  try {
    if (await consoleUser(email)) return res.status(409).json({ error: `${email} already has access.` });
    const row = await prisma.consoleUser.create({ data: { email, role, entityCodes, addedBy: req.user.email } });
    console.log(`console ${req.user.email} gave ${email} the ${role} role ${entityCodes.join(",")}`);
    audit(req.user, "access_grant", "console_user", email, { role, entityCodes });
    let notified = false;
    if (mailer.ready) {
      const origin = consoleOrigin(req);
      notified = await mailer
        .sendAdminAdded(email, req.admin.name || req.user.email, origin ? `${origin}/admin` : null)
        .then(() => true, e => (console.error(`access email to ${email} failed:`, e.message), false));
    }
    res.status(201).json({ user: accessView({ email, role, entityCodes, builtIn: false }, row), notified });
  } catch (e) {
    if (e && e.code === "P2002") return res.status(409).json({ error: `${email} already has access.` });
    console.error("grant access", e);
    res.status(500).json({ error: "Couldn't give access. Try again." });
  }
});

router.patch("/access/:email", hrRoles, async (req, res) => {
  const email = normEmail(req.params.email);
  if (BUILT_IN.has(email)) return res.status(400).json({ error: "This person is set in Jazzmin's settings (ADMIN_EMAILS). Ask IT to change it there." });
  if (email === req.user.email) return res.status(400).json({ error: "You can't change your own access. Ask someone else." });
  try {
    const target = await consoleUser(email);
    if (!target || !mayManage(req.user, target)) return res.status(404).json({ error: `${email} isn't someone you can manage.` });
    const role = String((req.body && req.body.role) || target.role).trim();
    const entityCodes = role === "hrbp" ? parseEntities(req.body && req.body.entityCodes !== undefined ? req.body.entityCodes : target.entityCodes) : [];
    const problem = validateGrant(req.user, role, entityCodes);
    if (problem) return res.status(400).json({ error: problem });
    const row = await prisma.consoleUser.update({ where: { email }, data: { role, entityCodes } });
    audit(req.user, "access_change", "console_user", email, { from: { role: target.role, entityCodes: target.entityCodes }, to: { role, entityCodes } });
    res.json({ user: accessView({ email, role, entityCodes, builtIn: false }, row) });
  } catch (e) {
    console.error("change access", e);
    res.status(500).json({ error: "Couldn't change access. Try again." });
  }
});

router.delete("/access/:email", hrRoles, async (req, res) => {
  const email = normEmail(req.params.email);
  if (BUILT_IN.has(email)) {
    return res.status(400).json({ error: "This person is set in Jazzmin's settings (ADMIN_EMAILS). Ask IT to change it there." });
  }
  // nobody locks themselves out by accident; someone else can remove them
  if (email === req.user.email) return res.status(400).json({ error: "You can't remove yourself. Ask someone else." });
  try {
    const target = await consoleUser(email);
    if (!target || !mayManage(req.user, target)) return res.status(404).json({ error: `${email} isn't someone you can manage.` });
    await prisma.consoleUser.delete({ where: { email } });
    // any code they were sent stops working too
    await prisma.adminCode.updateMany({ where: { email, usedAt: null }, data: { usedAt: new Date() } });
    console.log(`console ${req.user.email} removed ${email}`);
    audit(req.user, "access_remove", "console_user", email, { role: target.role, entityCodes: target.entityCodes });
    res.json({ removed: email });
  } catch (e) {
    console.error("remove access", e);
    res.status(500).json({ error: "Couldn't remove access. Try again." });
  }
});

// ---- Employee Relations: disclosures -------------------------------------
/* Employee Relations sees these: the incident, and the messages that carry it.
   Also anyone on the DISCLOSURE_EMAILS allowlist, and (with DISCLOSURE_ACCESS=console)
   HR console users — an HRBP only for their own entities. requireDisclosures runs the
   console check, then canSeeDisclosures. */
const erOnly = requireDisclosures;
const incidentScope = user => (user.role === "hrbp" ? { interview: { entityCode: { in: user.entityCodes.length ? user.entityCodes : ["__none__"] } } } : {});

router.get("/incidents", erOnly, async (req, res) => {
  try {
    const rows = await prisma.incident.findMany({
      where: incidentScope(req.user),
      orderBy: { createdAt: "desc" },
      include: { interview: { select: { id: true, employeeName: true, employeeEmail: true, startedAt: true, language: true } } }
    });
    res.json({
      incidents: rows.map(r => ({
        id: r.id,
        type: r.type,
        summary: r.summary,
        status: r.status,
        createdAt: r.createdAt,
        emailedAt: r.emailedAt,
        messageCount: r.messageIds.length,
        employeeName: r.interview.employeeName,
        employeeEmail: r.interview.employeeEmail,
        interviewDate: r.interview.startedAt,
        language: r.interview.language
      }))
    });
  } catch (e) {
    console.error("list incidents", e);
    res.status(500).json({ error: GENERIC_ERROR });
  }
});

router.get("/incidents/:id", erOnly, async (req, res) => {
  try {
    const r = await prisma.incident.findFirst({ where: { id: req.params.id, ...incidentScope(req.user) }, include: { interview: true } });
    if (!r) return res.status(404).json({ error: "incident not found" });
    const messages = await prisma.message.findMany({
      where: { interviewId: r.interviewId, OR: [{ visibility: "er_only" }, { id: { in: r.messageIds } }] },
      orderBy: { seq: "asc" }
    });
    audit(req.user, "view_incident", "incident", r.id);
    res.json({
      incident: {
        id: r.id,
        type: r.type,
        summary: r.summary,
        status: r.status,
        erNotes: r.erNotes,
        createdAt: r.createdAt,
        emailedTo: r.emailedTo,
        emailedAt: r.emailedAt,
        employeeName: r.interview.employeeName,
        employeeEmail: r.interview.employeeEmail,
        interviewDate: r.interview.startedAt,
        language: r.interview.language,
        languageName: language(r.interview.language).name,
        messages: messages.map(m => ({ id: m.id, seq: m.seq, role: m.role, text: m.text, textEn: m.textEn, createdAt: m.createdAt }))
      }
    });
  } catch (e) {
    console.error("incident", e);
    res.status(500).json({ error: GENERIC_ERROR });
  }
});

router.patch("/incidents/:id", erOnly, async (req, res) => {
  try {
    const { status, erNotes } = req.body || {};
    if (status !== undefined && !["open", "acknowledged", "closed"].includes(status)) {
      return res.status(400).json({ error: "status must be open, acknowledged or closed" });
    }
    if (!(await prisma.incident.findFirst({ where: { id: req.params.id, ...incidentScope(req.user) }, select: { id: true } }))) return res.status(404).json({ error: "incident not found" });
    const data = {};
    if (status !== undefined) data.status = status;
    if (erNotes !== undefined) data.erNotes = String(erNotes).slice(0, 5000);
    const r = await prisma.incident.update({ where: { id: req.params.id }, data });
    audit(req.user, "update_incident", "incident", r.id, { status: data.status });
    res.json({ id: r.id, status: r.status, erNotes: r.erNotes });
  } catch (e) {
    if (e && e.code === "P2025") return res.status(404).json({ error: "incident not found" });
    console.error("update incident", e);
    res.status(500).json({ error: GENERIC_ERROR });
  }
});

function countBy(arr, fn) {
  const m = {};
  arr.forEach(x => {
    const k = fn(x);
    if (k === undefined || k === null) return;
    m[k] = (m[k] || 0) + 1;
  });
  return m;
}
function countMulti(arr, fn) {
  const m = {};
  arr.forEach(x => {
    (fn(x) || []).forEach(k => {
      m[k] = (m[k] || 0) + 1;
    });
  });
  return m;
}
function sortDesc(obj) {
  return Object.entries(obj).sort((a, b) => b[1] - a[1]);
}

router.get("/trends", hrRoles, async (req, res) => {
  try {
    /* "Started" means someone actually answered something, not that a page was
       opened. The interviews list already drops zero-answer sessions as
       abandoned page loads; counting them here too made the two screens
       disagree (4 of 15 on the list against 4 of 162 in the report) and pushed
       the completion rate toward zero on noise. */
    const all = await prisma.interview.findMany({
      where: scopeWhere(req.user),
      include: {
        deepdiveRatings: true,
        messages: { select: { role: true } }
      }
    });
    const interviews = all.filter(i => i.messages.some(m => m.role === "employee"));
    const completed = interviews.filter(i => i.status === "completed");

    const primaryCatCounts = countBy(completed, i => {
      const cat = PRIMARY_REASONS.find(c => c.key === i.primaryCategory);
      return cat ? cat.label : i.primaryCategory;
    });
    const subReasonCounts = countMulti(completed, i => fromJson(i.primarySubs, []));
    const biggestFactorCounts = countBy(completed, i => i.biggestFactor);

    const npsValues = completed.map(i => i.nps).filter(v => v != null);
    const npsHist = Array.from({ length: 10 }, (_, idx) => npsValues.filter(v => v === idx + 1).length);
    const promoters = npsValues.filter(v => v >= 9).length;
    const passives = npsValues.filter(v => v >= 7 && v < 9).length;
    const detractors = npsValues.filter(v => v < 7).length;
    const enps = npsValues.length ? Math.round(((promoters - detractors) / npsValues.length) * 100) : 0;
    const npsReasonCounts = countMulti(completed, i => fromJson(i.npsReasons, []));

    const engTrendCounts = countBy(completed, i => i.engagementTrend);
    const referCounts = countBy(completed, i => i.referFriend);
    const boomerangCounts = countBy(completed, i => i.boomerang);
    const candorCounts = countBy(completed, i => i.candor);

    const destMoveCounts = countBy(completed, i => i.destMoveType);
    const industryCounts = countBy(completed, i => i.destIndustry);
    const compRangeCounts = countBy(completed, i => i.destCompRange);
    const wouldReturnCounts = countBy(completed, i => i.wouldReturn);
    const closingEmojiCounts = countBy(completed, i => i.closingEmoji);

    const zoneSplits = DEEPDIVE.map(d => {
      const vals = [];
      completed.forEach(i => i.deepdiveRatings.forEach(r => { if (r.categoryKey === d.key) vals.push(r.rating); }));
      const red = vals.filter(v => v <= 6).length;
      const green = vals.filter(v => v >= 7).length;
      const avg = vals.length ? (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1) : "0.0";
      return { key: d.key, title: d.title, red, green, avg, n: vals.length };
    });

    const factorLeaderboard = {};
    completed.forEach(i =>
      i.deepdiveRatings.forEach(r => {
        if (!r.drivingFactor) return;
        const cat = DEEPDIVE.find(d => d.key === r.categoryKey);
        const key = `${cat ? cat.title.split(" ")[0] : r.categoryKey} – ${r.drivingFactor}`;
        factorLeaderboard[key] = (factorLeaderboard[key] || 0) + 1;
      })
    );

    const monthCounts = countBy(completed, i => (i.completedAt ? new Date(i.completedAt).toISOString().slice(0, 7) : null));

    // Newly captured survey dimensions (decision timeline + whether they spoke up first)
    const timelineWindowCounts = countBy(completed, i => i.timelineWindow);
    const exploredCounts = countBy(completed, i => i.exploredInternal);
    const couldChangeMindCounts = countBy(completed, i => i.couldChangeMind);
    const raisedWithHRCounts = countBy(completed, i => i.raisedWithHR);

    res.json({
      totalStarted: interviews.length,
      totalCompleted: completed.length,
      completionRate: interviews.length ? Math.round((completed.length / interviews.length) * 100) : 0,
      enps, npsHist, promoters, passives, detractors,
      primaryCatCounts: sortDesc(primaryCatCounts),
      subReasonCounts: sortDesc(subReasonCounts),
      biggestFactorCounts: sortDesc(biggestFactorCounts),
      npsReasonCounts: sortDesc(npsReasonCounts),
      engTrendCounts: sortDesc(engTrendCounts),
      referCounts: sortDesc(referCounts),
      boomerangCounts: sortDesc(boomerangCounts),
      candorCounts: sortDesc(candorCounts),
      destMoveCounts: sortDesc(destMoveCounts),
      industryCounts: sortDesc(industryCounts),
      compRangeCounts: sortDesc(compRangeCounts),
      wouldReturnCounts: sortDesc(wouldReturnCounts),
      closingEmojiCounts: sortDesc(closingEmojiCounts),
      zoneSplits,
      factorLeaderboard: sortDesc(factorLeaderboard),
      monthCounts: sortDesc(monthCounts),
      timelineWindowCounts: sortDesc(timelineWindowCounts),
      exploredCounts: sortDesc(exploredCounts),
      couldChangeMindCounts: sortDesc(couldChangeMindCounts),
      raisedWithHRCounts: sortDesc(raisedWithHRCounts)
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: GENERIC_ERROR });
  }
});

// ---- helpers shared by the list + profile views -------------------------
const { TOPICS } = require("../topics");
const insightTx = require("../insights/taxonomy");
const { entityName } = require("../hr/entities");
const { OFF_TOPIC_TAG } = require("../offTopic");

const SURVEY_FIELDS = [
  "primaryCategory", "primarySubs", "biggestFactor",
  "timelineWindow", "tippingPoint", "exploredInternal", "exploredWhyNot",
  "couldChangeMind", "couldChangeDetail",
  "nps", "npsReasons",
  "engagementTrend", "referFriend", "boomerang", "candor",
  "destMoveType", "destIndustry", "destCompany", "destJobTitle", "destCompRange", "destAttracted",
  "raisedWithHR", "raisedResponse",
  "valued", "likedLeast", "recommendManager", "doBetter", "additional", "wouldReturn"
];

function isFilled(v) {
  if (v === null || v === undefined || v === "") return false;
  if (typeof v === "string" && (v === "null" || !v.trim())) return false;
  return true;
}

/* Net score rather than the most common tag. A plain mode let a 5-positive /
   5-neutral / 4-difficult interview be labelled "positive" on a tie-break, which
   badly misread an exit whose author rated their manager 2/10. Netting the
   positives against the difficults makes a genuinely mixed conversation read as
   neutral, and only a real lean either way gets a directional label. */
const SENTIMENT_LEAN = 0.15;
function dominantSentiment(messages) {
  const tags = messages.filter(m => m.role === "employee" && m.sentimentTag).map(m => m.sentimentTag);
  if (!tags.length) return "neutral";
  const pos = tags.filter(t => t === "positive").length;
  const neg = tags.filter(t => t === "difficult").length;
  const net = (pos - neg) / tags.length;
  if (net <= -SENTIMENT_LEAN) return "difficult";
  if (net >= SENTIMENT_LEAN) return "positive";
  return "neutral";
}

function categoryLabel(key) {
  const c = PRIMARY_REASONS.find(x => x.key === key);
  return c ? c.label : key || null;
}
function areaTitle(key) {
  const d = DEEPDIVE.find(x => x.key === key);
  return d ? d.title : key;
}
function topicLabel(key) {
  if (key === OFF_TOPIC_TAG) return "Off-topic";
  const t = TOPICS.find(x => x.key === key);
  return t ? t.label : null;
}

/** Interview list for HR — one lightweight row per session that has any answers. */
router.get("/interviews", hrRoles, async (req, res) => {
  try {
    const rows = await prisma.interview.findMany({
      where: scopeWhere(req.user),
      orderBy: { startedAt: "desc" },
      include: { deepdiveRatings: true, messages: { select: { role: true, sentimentTag: true } } }
    });
    // the insight layer's headline and HR context for each, when there is one
    const ids = rows.map(r => r.id);
    const codings = await prisma.exitCoding.findMany({ where: { interviewId: { in: ids } }, orderBy: { version: "desc" }, select: { interviewId: true, data: true, source: true } });
    const latestCoding = new Map();
    codings.forEach(c => !latestCoding.has(c.interviewId) && latestCoding.set(c.interviewId, c));
    const nos = rows.map(r => r.hrEmployeeNo).filter(Boolean);
    const [hrEmps, hrSeps] = await Promise.all([
      prisma.hrEmployee.findMany({ where: { employeeNo: { in: nos } }, select: { employeeNo: true, department: true, team: true, grade: true, jobTitle: true } }),
      prisma.hrSeparation.findMany({ where: { employeeNo: { in: nos } }, select: { employeeNo: true, regrettable: true } })
    ]);
    const empBy = new Map(hrEmps.map(e => [e.employeeNo, e]));
    const sepBy = new Map(hrSeps.map(s => [s.employeeNo, s]));

    const interviews = rows
      .map(i => {
        const answersCount = i.messages.filter(m => m.role === "employee").length;
        const ratings = i.deepdiveRatings || [];
        const lowest = ratings.length ? ratings.reduce((a, b) => (b.rating < a.rating ? b : a)) : null;
        const coverage = fromJson(i.coverage, {}) || {};
        const done = TOPICS.filter(t => (coverage[t.key] || 0) > 0).length;

        return {
          id: i.id,
          shortId: i.id.slice(0, 8),
          employeeName: i.employeeName,
          employeeEmail: i.employeeEmail,
          employeeTenure: i.employeeTenure,
          language: i.language,
          languageName: language(i.language).name,
          status: i.status,
          startedAt: i.startedAt,
          completedAt: i.completedAt,
          answersCount,
          progress: { done, total: TOPICS.length },
          primaryCategory: i.primaryCategory,
          primaryCategoryLabel: categoryLabel(i.primaryCategory),
          biggestFactor: i.biggestFactor,
          nps: i.nps,
          avgRating: ratings.length
            ? Math.round((ratings.reduce((s, r) => s + r.rating, 0) / ratings.length) * 10) / 10
            : null,
          dominantSentiment: dominantSentiment(i.messages),
          wouldReturn: i.wouldReturn,
          destMoveType: i.destMoveType,
          lowestArea: lowest ? { categoryKey: lowest.categoryKey, title: areaTitle(lowest.categoryKey), rating: lowest.rating } : null,
          atRisk: isAtRisk(i, ratings),
          isFlagged: i.isFlagged,
          flagReason: flagLabel(req.user, i),
          entityCode: i.entityCode,
          codingStatus: i.codingStatus,
          headline: latestCoding.has(i.id) && latestCoding.get(i.id).data.diagnosis ? latestCoding.get(i.id).data.diagnosis.headline : null,
          primaryDriver: latestCoding.has(i.id) && latestCoding.get(i.id).data.coding.drivers[0] ? latestCoding.get(i.id).data.coding.drivers[0].code : null,
          // the coded main reason in words (same labels as Insights), else the interview's own category
          primaryDriverLabel: latestCoding.has(i.id) && latestCoding.get(i.id).data.coding.drivers[0] ? insightTx.driverLabel(latestCoding.get(i.id).data.coding.drivers[0].code) : categoryLabel(i.primaryCategory),
          entityName: i.entityCode ? entityName(i.entityCode) : null,
          reviewed: latestCoding.has(i.id) && latestCoding.get(i.id).source === "human",
          department: i.hrEmployeeNo && empBy.get(i.hrEmployeeNo) ? empBy.get(i.hrEmployeeNo).department : null,
          team: i.hrEmployeeNo && empBy.get(i.hrEmployeeNo) ? empBy.get(i.hrEmployeeNo).team : null,
          grade: i.hrEmployeeNo && empBy.get(i.hrEmployeeNo) ? empBy.get(i.hrEmployeeNo).grade : null,
          regrettable: i.hrEmployeeNo && sepBy.get(i.hrEmployeeNo) ? sepBy.get(i.hrEmployeeNo).regrettable : null
        };
      })
      // sessions with no answers are just abandoned page loads — noise for HR
      .filter(i => i.answersCount > 0);

    res.json({ interviews });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: GENERIC_ERROR });
  }
});

/** Full candidate profile — the exit-form record reconstructed from the conversation. */
router.get("/interviews/:id", hrRoles, async (req, res) => {
  try {
    const i = await prisma.interview.findUnique({
      where: { id: req.params.id },
      include: {
        deepdiveRatings: true,
        rankedReasons: { orderBy: { rank: "asc" } },
        farewellNote: true,
        consentNotes: { orderBy: { createdAt: "asc" } },
        messages: { orderBy: { seq: "asc" } }
      }
    });
    // 404 either way: someone outside the scope can't tell the record exists
    if (!i || !canView(req.user, i)) return res.status(404).json({ error: "interview not found" });
    audit(req.user, "view_record", "interview", i.id);
    const visibleMessages = redactTranscript(req.user, i.messages);

    const missing = SURVEY_FIELDS.filter(f => !isFilled(i[f]));
    const coverage = fromJson(i.coverage, {}) || {};

    res.json({
      interview: {
        id: i.id,
        shortId: i.id.slice(0, 8),
        employeeName: i.employeeName,
        employeeEmail: i.employeeEmail,
        language: i.language,
        languageName: language(i.language).name,
        status: i.status,
        startedAt: i.startedAt,
        completedAt: i.completedAt,
        answersCount: i.messages.filter(m => m.role === "employee").length,
        progress: { done: TOPICS.filter(t => (coverage[t.key] || 0) > 0).length, total: TOPICS.length },
        dominantSentiment: dominantSentiment(i.messages),
        completeness: { captured: SURVEY_FIELDS.length - missing.length, total: SURVEY_FIELDS.length, missing },
        isFlagged: i.isFlagged,
        flagReason: flagLabel(req.user, i),
        entityCode: i.entityCode,
        activeDurationSeconds: i.activeDurationSeconds,

        reason: {
          primaryCategory: i.primaryCategory,
          primaryCategoryLabel: categoryLabel(i.primaryCategory),
          primarySubs: fromJson(i.primarySubs, []) || [],
          biggestFactor: i.biggestFactor
        },
        timeline: {
          timelineWindow: i.timelineWindow,
          tippingPoint: i.tippingPoint,
          exploredInternal: i.exploredInternal,
          exploredWhyNot: i.exploredWhyNot,
          couldChangeMind: i.couldChangeMind,
          couldChangeDetail: i.couldChangeDetail
        },
        recommendation: { nps: i.nps, npsReasons: fromJson(i.npsReasons, []) || [] },
        engagement: {
          engagementTrend: i.engagementTrend,
          referFriend: i.referFriend,
          boomerang: i.boomerang,
          candor: i.candor
        },
        destination: {
          destMoveType: i.destMoveType,
          destIndustry: i.destIndustry,
          destCompany: i.destCompany,
          destJobTitle: i.destJobTitle,
          destCompRange: i.destCompRange,
          destAttracted: i.destAttracted,
          raisedWithHR: i.raisedWithHR,
          raisedResponse: i.raisedResponse
        },
        closing: {
          valued: i.valued,
          likedLeast: i.likedLeast,
          recommendManager: i.recommendManager,
          doBetter: i.doBetter,
          additional: i.additional,
          wouldReturn: i.wouldReturn,
          closingEmoji: i.closingEmoji
        },

        deepdive: DEEPDIVE.map(d => {
          const r = i.deepdiveRatings.find(x => x.categoryKey === d.key);
          return r
            ? {
                categoryKey: d.key,
                title: d.title,
                rating: r.rating,
                direction: r.direction,
                drivingFactor: r.drivingFactor,
                factors: fromJson(r.factors, []) || [],
                note: r.note
              }
            : { categoryKey: d.key, title: d.title, rating: null, direction: null, drivingFactor: null, factors: [], note: null };
        }),

        // The consent gate: what the employee approved (or withheld) for their
        // manager and for leadership. Only "shared" lines may ever leave HR.
        consent: i.consentNotes
          .filter(n => n.status !== "routed_er")
          .map(n => ({ audience: n.audience, status: n.status, text: n.text || n.textOriginal, textEn: n.textEn, decidedAt: n.decidedAt })),
        rankedReasons: i.rankedReasons.map(r => ({ reasonText: r.reasonText, rank: r.rank })),
        farewellNote: i.farewellNote ? i.farewellNote.text : null,
        farewellNoteEn: i.farewellNote ? i.farewellNote.textEn : null,

        transcript: visibleMessages.map(m => ({
          id: m.id,
          seq: m.seq,
          role: m.role,
          text: m.text,
          // English for HR when the interview was in another language
          textEn: m.textEn,
          topic: m.categoryTag,
          topicLabel: topicLabel(m.categoryTag),
          sentiment: m.sentimentTag,
          createdAt: m.createdAt
        }))
      }
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: GENERIC_ERROR });
  }
});

module.exports = router;
