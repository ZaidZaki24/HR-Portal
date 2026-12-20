/* HR Business Partner by division — Jazzmin's own copy.
 *
 * Nucleus tells Jazzmin which division an employee belongs to; Jazzmin maps that
 * division to its HRBP(s) here, so the HRBP names don't depend on a Nucleus field.
 * Modules can't share code, so this intentionally duplicates Talent Acquisition's
 * config.HRBP_BY_DIVISION (keep the two in step when HR reassigns an HRBP). Division
 * names must match exactly what the HR record / Nucleus returns.
 *
 * Only a display name is derived from the work email (never anything sensitive);
 * the email is kept so the name can be shown or, later, linked.
 */

const HRBP_BY_DIVISION = {
  "Jazz GSM": ["amreen.khan@jazz.com.pk", "amna.ali@jazz.com.pk"],
  "JLV": ["amreen.khan@jazz.com.pk", "amna.ali@jazz.com.pk"],
  "Technology": ["esha.aftab1@jazz.com.pk", "khadija.safdar@jazz.com.pk"],
  "AI": ["esha.aftab1@jazz.com.pk", "khadija.safdar@jazz.com.pk"],
  "JazzCash": ["ali.ashraf4@jazz.com.pk"],
  "Teknosys": ["esha.aftab1@jazz.com.pk", "khadija.safdar@jazz.com.pk", "amna.ali@jazz.com.pk"],
  "Legal Affairs": ["esha.aftab1@jazz.com.pk", "khadija.safdar@jazz.com.pk", "amna.ali@jazz.com.pk"],
  "Corporate & Regulatory Affairs": ["esha.aftab1@jazz.com.pk", "khadija.safdar@jazz.com.pk", "amna.ali@jazz.com.pk"],
  "Strategy": ["esha.aftab1@jazz.com.pk", "khadija.safdar@jazz.com.pk", "amna.ali@jazz.com.pk"],
  "Ethics & Compliance": ["esha.aftab1@jazz.com.pk", "khadija.safdar@jazz.com.pk", "amna.ali@jazz.com.pk"],
  "Enterprise Solutions": ["sarah.ayaz@jazz.com.pk", "khadija.nasir@jazz.com.pk"],
  "Finance": ["sarah.ayaz@jazz.com.pk", "khadija.nasir@jazz.com.pk"]
  // TPL: no HRBP assigned
};

// "amreen.khan@jazz.com.pk" -> "Amreen Khan". Trailing digits are dropped
// ("esha.aftab1" -> "Esha Aftab"), matching how Talent Acquisition names an HRBP.
function nameFromEmail(email) {
  const local = String(email || "").split("@")[0];
  return local
    .split(".")
    .filter(Boolean)
    .map(p => p.replace(/\d+$/, ""))
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/** [{ name, email }] for a division, or [] when the division has no HRBP / is unknown. */
function hrbpFor(division) {
  const emails = HRBP_BY_DIVISION[String(division || "").trim()] || [];
  return emails.map(email => ({ name: nameFromEmail(email), email }));
}

module.exports = { HRBP_BY_DIVISION, nameFromEmail, hrbpFor };
