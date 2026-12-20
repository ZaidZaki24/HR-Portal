/* How the console works, in the words Jazzmin uses to guide people through it. Kept
   short and factual: Jazzmin answers "how do I…" from this, and opens the right tab. */
module.exports = `
CONSOLE LAYOUT
Four tabs at the top: Home, Exits, Insights, Alerts. HR data and Access are in the account menu (the round initials button, top right), with the look switch and Sign out.
- Home: the last finished quarter in one sentence, four key figures (exits interviewed, regrettable, the main reason, alerts needing a conversation), the alerts to look at first, and the latest exits. Every figure is the same number the Insights report shows.
- Exits: every exit interview, one row each: name, department and grade, the one-line headline, the main reason, Regrettable. Click a row to open the person's record. Search box and chips (All, Regrettable, Needs review, Incomplete); Jazzmin can also filter it (dates, entity, department, team, grade, regrettable, reason).
- Insights: the quarterly report (pick quarter, entity, department at the top): coverage, why people left (regrettable vs not), timing against the pay review (ASR), what would have kept them, experience (how leavers rated the job, manager, team, growth and environment, and eNPS: would they recommend JazzWorld), the manager heatmap (3+ coded exits in 12 months, codes not names), pay uplift by grade, destinations, alumni. Groups under 3 show "<3".
- Alerts: two parts. Pattern alerts are rules computed nightly (single regrettable manager exit, team repeat, manager threshold, team spike, pay review cluster, destination cluster); alerts of the same kind for the same team are grouped in one row. Open one to see why it fired, the exits that count, who it goes to, whether the manager is told, what clears it, and mark it acknowledged, actioned or dismissed. "Check the rules now" re-runs them. Disclosures (shown only to people allowed to see them) are what employees reported in interviews: harassment, misconduct, discrimination, threats, safety, ethics; they never appear in the exit record. The number on the Alerts tab counts open alerts plus open disclosures.
- HR data (account menu): download the Excel template, fill the four sheets (Employees, Leavers, Events, Pay cycles), upload, read the preview (every problem is listed before anything is saved), then "Save this upload". The latest upload can be rolled back. Interviews match HR records by work email. Only Group P&O uploads.
- Access (account menu): give someone access with their @jazz.com.pk email and a role. Group P&O sees everything; an HRBP sees their own entities; Employee Relations sees disclosures only. Group P&O can grant any role; an HRBP can add HRBPs for their own entities. Nobody changes their own access.
- There is no separate bell any more: everything that needs attention is on the Alerts tab.

THE EXIT RECORD (open from Exits)
- Headline, four figures (months since promotion, internal moves declined, weeks from trigger to resignation, the offer they took), "How it happened" (HR dates solid, interview dates dashed, the amber stretch is the window HR could have acted in), why (reasons ranked, push or pull, confidence, evidence that opens the transcript at that minute), what would have kept them, the pattern (linked alert), the line for the manager (only if they chose to share it), and folded away: the restricted manager signal (opening it is logged), all quotes and destination, candour and red flags.
- "Confirm or adjust coding": HR reorders or changes the reasons and the lever; that version is kept and the AI never overwrites it.
- "Send to HRBP" emails the entity's HRBPs a link. "Share the consented line" emails the manager the exact line the leaver chose to share (needs the manager's email in the HR data). At the top of the record, "Exit record" and "Interview answers" switch between the analysis and everything they said: the area ratings, their answers in full and the transcript.

THE INTERVIEW (employee side)
- Employees sign in with Microsoft and talk to Jazzmin in English, Urdu or Turkish, by voice or typing; about 10 questions. At the end they are asked what they want their manager and leadership to hear, and choose Share or Don't share for each line. The analysis runs in the background a minute after they finish.

SIGN-IN
- The console signs in with a 6-digit code emailed to your work address (5 codes an hour). Sessions last a working day.
`;
