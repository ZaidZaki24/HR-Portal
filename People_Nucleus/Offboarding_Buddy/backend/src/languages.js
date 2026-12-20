/* The languages an employee can do their interview in.
 *
 * English is the original and stays exactly as it was: every path below that
 * differs for another language checks `code !== "en"` first. Urdu and Turkish
 * carry their own topic questions, Jazzmin's fixed lines, the rule that tells the
 * interviewer model which language to speak, and the speech-to-text settings that
 * Phase 0 tested (Nov 2026).
 *
 * The Urdu and Turkish text is DRAFT until the native reviewers have signed it
 * off. INTERVIEW_LANGUAGES (default "en") decides which ones employees can pick,
 * so a language only goes live when it is switched on.
 *
 * HR always reads English: the report is written in English and the transcript
 * is translated at the end (decision 3 of the multilingual plan).
 */

const URDU_NUMBERS = [
  "", "ایک", "دو", "تین", "چار", "پانچ", "چھ", "سات", "آٹھ", "نو", "دس",
  "گیارہ", "بارہ", "تیرہ", "چودہ", "پندرہ", "سولہ", "سترہ", "اٹھارہ", "انیس", "بیس",
  "اکیس", "بائیس", "تئیس", "چوبیس", "پچیس", "چھبیس", "ستائیس", "اٹھائیس", "انتیس", "تیس",
  "اکتیس", "بتیس", "تینتیس", "چونتیس", "پینتیس", "چھتیس", "سینتیس", "اڑتیس", "انتالیس", "چالیس"
];

const TR_ONES = ["", "bir", "iki", "üç", "dört", "beş", "altı", "yedi", "sekiz", "dokuz"];
const TR_TENS = ["", "on", "yirmi", "otuz", "kırk"];
const turkishNumber = n => [TR_TENS[Math.floor(n / 10)], TR_ONES[n % 10]].filter(Boolean).join(" ");

function splitTenure(tenure) {
  const num = parseFloat(tenure);
  if (isNaN(num) || num < 0) return null;
  const years = Math.floor(num);
  return { years, months: Math.round((num - years) * 12) };
}

const LANGUAGES = {
  en: { code: "en", name: "English", nativeName: "English" },

  ur: {
    code: "ur",
    name: "Urdu",
    nativeName: "اردو",
    anchors: {
      primary: "آپ نے JazzWorld چھوڑنے کا فیصلہ کیوں کیا؟ اس کی سب سے بڑی وجہ کیا تھی؟",
      timeline: "یہ بات کتنے عرصے سے آپ کے ذہن میں تھی، اور کیا کوئی خاص لمحہ تھا جب آپ نے فیصلہ کر لیا؟",
      internal: "فیصلہ کرنے سے پہلے، کیا آپ نے JazzWorld کے اندر کسی دوسرے عہدے یا ٹیم کے بارے میں سوچا تھا؟",
      retention: "کیا آپ کے آخری چند مہینوں میں JazzWorld کچھ ایسا کر سکتا تھا جس سے آپ کا ارادہ بدل جاتا؟",
      job: "آپ اپنی روزمرہ ذمہ داریوں اور کام کے بوجھ کے بارے میں کیسا محسوس کرتے تھے، اور کیا یہ کردار ویسا ہی تھا جیسا آپ کو بتایا گیا تھا؟",
      env: "کام کا ماحول کیسا تھا، یعنی دفتر کی جگہ، استعمال ہونے والے tools، اور کام کرنے کے طریقے؟",
      manager: "آپ اپنے manager کے ساتھ اپنے تعلق کو کیسے بیان کریں گے، خاص طور پر سپورٹ اور بات چیت کے لحاظ سے؟",
      team: "روزانہ کی بنیاد پر آپ کی ٹیم کا ماحول کیسا تھا، اور کیا آپ کو لگتا تھا کہ آپ وہاں کا حصہ ہیں؟",
      growth: "کیا آپ کو لگتا تھا کہ یہاں آگے بڑھنے کا کوئی حقیقی راستہ ہے، یعنی ترقی، promotion، سیکھنے اور تنخواہ کے لحاظ سے؟",
      recommend: "کیا آپ اپنے کسی دوست یا گھر والے کو JazzWorld میں کام کرنے کا مشورہ دیں گے؟ اس کی وجہ کیا ہے؟",
      engagement: "یہاں اپنے آخری چھ مہینوں میں، کیا آپ نے کام میں پہلے سے زیادہ، اتنی ہی، یا کم دلچسپی محسوس کی؟ اور کیا آپ کسی دوست کو اپنی ٹیم میں آنے کا مشورہ دیں گے؟",
      destination: "اب آپ کا اگلا قدم کیا ہے، اور اس میں آپ کو خاص طور پر کس چیز نے متوجہ کیا؟",
      raised: "فیصلہ کرنے سے پہلے کیا آپ نے ان باتوں کا ذکر HR یا اپنے manager سے کیا تھا، اور جواب کیا ملا؟",
      closing: "پیچھے مڑ کر دیکھیں تو آپ کو یہاں سب سے زیادہ کیا اچھا لگا، سب سے کم کیا پسند آیا، آپ اپنے manager کو کیا مختلف کرنے کا مشورہ دیں گے، اور کیا آپ کبھی JazzWorld واپس آنے کا سوچیں گے؟"
    },
    // Nisha says numbers right only as words (Phase 0), so tenure is spelt out.
    tenure(t) {
      const s = splitTenure(t);
      if (!s) return null;
      const parts = [];
      if (s.years > 0) parts.push(`${URDU_NUMBERS[s.years] || s.years} سال`);
      if (s.months > 0) parts.push(`${URDU_NUMBERS[s.months]} ${s.months === 1 ? "مہینہ" : "مہینے"}`);
      return parts.join(" اور ") || "ایک مہینے سے کم عرصہ";
    },
    // The closing line Zaid listened to in Phase 0 (closing_words), with the tenure filled in.
    closing: tenure =>
      tenure
        ? `بس، مجھے یہی سب پوچھنا تھا۔ اتنی کھل کر بات کرنے کا بہت شکریہ، اور JazzWorld کے ساتھ ${tenure} گزارنے کا بھی شکریہ۔ ہم آپ کے آنے والے کل کے لیے نیک خواہشات رکھتے ہیں۔`
        : "بس، مجھے یہی سب پوچھنا تھا۔ اتنی کھل کر بات کرنے کا بہت شکریہ۔",
    redirects: [
      "معاف کیجیے، میں ٹھیک سے سمجھ نہیں پائی۔",
      "میں آپ کا جواب صحیح طرح سمجھنا چاہتی ہوں، اس لیے آئیے اسی سوال پر رہتے ہیں۔",
      "میں جانتی ہوں کہ یہ گفتگو آسان نہیں ہوتی، لیکن آپ کا سچا جواب ہمارے لیے بہت اہم ہے۔ آئیے ایک ایک سوال کر کے بات کرتے ہیں۔"
    ],
    giveUp: "لگتا ہے ابھی اس گفتگو کا صحیح وقت نہیں ہے، اس لیے ہم یہیں ختم کرتے ہیں۔ آپ کے وقت کا شکریہ۔",
    anythingElse: "کیا آپ اپنے یہاں کے وقت کے بارے میں کوئی اور بات بتانا چاہیں گے جو ہمیں معلوم ہونی چاہیے؟",
    // The consent gate: only words the employee approves are ever passed on (DRAFT, needs review)
    consentManager: "آخر میں، کیا آپ اپنے manager تک براہِ راست کوئی بات پہنچانا چاہیں گے؟ صرف وہی الفاظ آگے جائیں گے جن کی آپ اجازت دیں گے۔",
    consentLeadership: "اور کیا آپ JazzWorld کی قیادت کے لیے کوئی بات کہنا چاہیں گے؟",
    defaultFarewell: "JazzWorld کے لیے آپ کی تمام محنت کا شکریہ۔ آنے والے وقت کے لیے ہماری نیک خواہشات آپ کے ساتھ ہیں۔",
    // fallback only: several anchors spoken as one question
    join: anchors => anchors.join(" اور "),
    speakRule:
      "Write every question in natural, spoken, respectful Urdu in Urdu script, addressing the employee as آپ. " +
      "Always use the respectful plural verb forms with آپ (کریں گے، تھے، چاہیں گے) whatever the employee's gender, and never switch to feminine or singular forms for them. " +
      "You, Jazzmin, are a woman, so verbs about yourself are feminine (میں سمجھ سکتی ہوں). " +
      "Common English workplace words that Pakistani professionals say in English (manager, team, HR, promotion, salary, workload, feedback) may stay in English letters. " +
      "Always write JazzWorld and Jazzmin in English letters, and write numbers as Urdu words. " +
      "Every question is spoken aloud, so keep it under about 45 words.",
    farewellRule: "Write the note in Urdu, in Urdu script, since the employee reads it. Keep JazzWorld in English letters.",
    // Phase 0 STT: a sample sentence, not a title (a title-like prompt gets echoed back).
    whisperPrompt: "میں JazzWorld میں کام کرتا تھا۔ میرے manager اور team کے ساتھ تجربہ اچھا تھا، لیکن workload بہت زیادہ تھا۔",
    // Urdu-script spellings Whisper produced for "JazzWorld" in Phase 0.
    brandFixes: [
      [/(?:جائز|جاز|جیز|جیس|جیسا|جہیز|جہاز|جاس)\s*(?:ورلڈ|ورڈ|برلڈ|برڈ|وولڈ)/g, "JazzWorld"],
      [/(?:جیزمین|جازمین)/g, "Jazzmin"]
    ],
    // Backup incident check, used only when the interviewer model is unavailable.
    incidentWords: /ہراس|ہراساں|جنسی|زیادتی|دھمکی|دھمکا|تشدد|مارپیٹ|امتیاز|انتقام|بدسلوکی|چھیڑ|harass|abuse|bully|discriminat|threat/i
  },

  tr: {
    code: "tr",
    name: "Turkish",
    nativeName: "Türkçe",
    anchors: {
      primary: "JazzWorld'den ayrılmaya karar vermenizin asıl nedeni neydi?",
      timeline: "Bu düşünce ne zamandır içinizdeydi ve kararınızı netleştiren belirli bir an oldu mu?",
      internal: "Karar vermeden önce JazzWorld içinde başka bir pozisyon ya da ekip düşündünüz mü?",
      retention: "Son birkaç ayınızda JazzWorld'ün yapabileceği herhangi bir şey fikrinizi değiştirebilir miydi?",
      job: "Günlük sorumluluklarınız ve iş yükünüz hakkında ne hissediyordunuz ve rol size anlatıldığı gibi miydi?",
      env: "Çalışma ortamı nasıldı; mekân, kullandığınız araçlar ve çalışma şekli açısından?",
      manager: "Yöneticinizle ilişkinizi destek ve iletişim açısından nasıl tanımlarsınız?",
      team: "Ekibinizdeki günlük ortam nasıldı ve kendinizi oraya ait hissediyor muydunuz?",
      growth: "Burada gelişim, terfi, öğrenme ve maaş açısından gerçek bir ilerleme yolu olduğunu hissettiniz mi?",
      recommend: "JazzWorld'ü bir arkadaşınıza ya da yakınınıza işveren olarak tavsiye eder miydiniz? Bunun nedeni ne?",
      engagement: "Buradaki son altı ayınızda kendinizi işe daha bağlı mı, aynı mı, yoksa daha az mı bağlı hissettiniz? Bir arkadaşınızı ekibinize önerir miydiniz?",
      destination: "Bundan sonra sizi ne bekliyor ve sizi özellikle ona çeken şey ne oldu?",
      raised: "Karar vermeden önce bunları İK'ya ya da yöneticinize ilettiniz mi ve nasıl bir yanıt aldınız?",
      closing: "Geriye dönüp baktığınızda en çok neye değer verdiniz, en az neyi sevdiniz, yöneticinize neyi farklı yapmasını söylerdiniz ve bir gün JazzWorld'e geri dönmeyi düşünür müydünüz?"
    },
    tenure(t) {
      const s = splitTenure(t);
      if (!s) return null;
      const parts = [];
      if (s.years > 0) parts.push(`${turkishNumber(s.years)} yıl`);
      if (s.months > 0) parts.push(`${turkishNumber(s.months)} ay`);
      return parts.join(" ") || "bir aydan kısa bir süre";
    },
    closing: tenure =>
      tenure
        ? `Sormak istediklerim bu kadardı. Her şeyi bu kadar açık paylaştığınız için çok teşekkür ederim, JazzWorld'de geçirdiğiniz ${tenure} için de teşekkür ederiz. Bundan sonraki yolunuzda size başarılar diliyoruz.`
        : "Sormak istediklerim bu kadardı. Her şeyi bu kadar açık paylaştığınız için çok teşekkür ederim.",
    redirects: [
      "Kusura bakmayın, tam anlayamadım.",
      "Cevabınızı doğru anlamak istiyorum, o yüzden bu soruyla devam edelim.",
      "Bu konuşmanın kolay olmayabileceğini biliyorum ama dürüst cevabınız bizim için gerçekten önemli. Soruları tek tek ele alalım."
    ],
    giveUp: "Şu an bu konuşma için doğru zaman değil gibi görünüyor, bu yüzden burada bitirelim. Zaman ayırdığınız için teşekkür ederiz.",
    anythingElse: "Burada geçirdiğiniz zamanla ilgili bilmemiz gereken başka bir şey var mı?",
    // The consent gate: only words the employee approves are ever passed on (DRAFT, needs review)
    consentManager: "Bitirmeden önce, yöneticinizin doğrudan duymasını istediğiniz bir şey var mı? Yalnızca sizin onayladığınız sözler iletilir.",
    consentLeadership: "Peki, JazzWorld yönetimine iletmek istediğiniz bir şey var mı?",
    defaultFarewell: "JazzWorld'e kattığınız her şey için teşekkür ederiz. Bundan sonraki yolunuzda size en iyisini diliyoruz.",
    join: anchors => anchors.map((a, i) => (i === 0 ? a : `Ayrıca, ${a.charAt(0).toLocaleLowerCase("tr")}${a.slice(1)}`)).join(" "),
    speakRule:
      "Write every question in natural, spoken, respectful Turkish, addressing the employee formally (siz). " +
      "Always write JazzWorld and Jazzmin exactly like that, with Turkish suffixes after an apostrophe (JazzWorld'de). " +
      "Write numbers as words. Every question is spoken aloud, so keep it under about 45 words.",
    farewellRule: "Write the note in Turkish, since the employee reads it.",
    whisperPrompt: "JazzWorld'de çalışıyordum. Yöneticim ve ekibimle deneyimim iyiydi ama iş yükü çok fazlaydı.",
    brandFixes: [],
    incidentWords: /taciz|cinsel|saldır|tehdit|zorbal|mobbing|ayrımcılık|şiddet|misilleme|istismar|harass|abuse|bully|threat/i
  }
};

// Which languages employees can pick. English is always available.
const ENABLED = (process.env.INTERVIEW_LANGUAGES || "en")
  .split(",")
  .map(s => s.trim().toLowerCase())
  .filter(code => LANGUAGES[code]);
if (!ENABLED.includes("en")) ENABLED.unshift("en");

/** The language to run an interview in: a known, enabled code, else English. */
function resolveLanguage(code) {
  const c = String(code || "").toLowerCase();
  return ENABLED.includes(c) ? c : "en";
}

function language(code) {
  return LANGUAGES[code] || LANGUAGES.en;
}

/** A topic's scripted question in the interview's language. */
function anchorFor(topic, code) {
  const lang = LANGUAGES[code];
  return (lang && lang.anchors && lang.anchors[topic.key]) || topic.anchor;
}

function enabledLanguages() {
  return ENABLED.map(code => ({ code, name: LANGUAGES[code].name, nativeName: LANGUAGES[code].nativeName }));
}

/** Corrects the brand names in a transcript written in that language's script. */
function fixBrandsFor(text, code) {
  const lang = LANGUAGES[code];
  if (!lang || !lang.brandFixes) return text;
  return lang.brandFixes.reduce((s, [re, to]) => s.replace(re, to), String(text || ""));
}

module.exports = { LANGUAGES, resolveLanguage, language, anchorFor, enabledLanguages, fixBrandsFor };
