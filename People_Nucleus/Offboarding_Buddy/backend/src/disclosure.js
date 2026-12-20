/* Which messages belong to a disclosure (visibility er_only). The interviewer
   model's own flags help but can't be trusted alone, so the text is checked too:
   incident keywords in the interview's language, and words that so far appear only
   in the disclosure (a project name, a place, "touched"...), which is how a recap
   like "you mentioned what happened in the ZEBRA review" gives itself away. */
const GENERIC_WORDS = new Set(
  ("about above after again against always another anything around because before being between could during every " +
    "everything feel felt from have having into just know like little might more most much never other people really " +
    "should since some something still than that their them then there these they thing things think this those " +
    "though through time very want were what when where which while with within without would year years your yours " +
    "manager managers team teams colleague colleagues office project projects review company jazzworld promotion " +
    "promotions role roles work working worked someone anyone everyone other reported report").split(/\s+/)
);
const termsOf = text => (String(text || "").toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}-]{3,}/gu) || []).filter(w => w.length >= 5 && !GENERIC_WORDS.has(w));

/** Words that occur in the disclosure's messages and nowhere in the record. */
function disclosureTerms(erTexts, recordTexts) {
  const common = new Set(recordTexts.flatMap(termsOf));
  return new Set(erTexts.flatMap(termsOf).filter(w => !common.has(w)));
}
/** True when the text names an incident (incidentWords) or uses a word only the disclosure has used. */
const mentionsDisclosure = (text, terms, incidentWords) => incidentWords.test(text) || termsOf(text).some(w => terms.has(w));

module.exports = { termsOf, disclosureTerms, mentionsDisclosure };
