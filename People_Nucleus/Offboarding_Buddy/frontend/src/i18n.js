/* Everything the employee sees or hears from the app itself, per interview language.
 *
 * The English strings are the app's original wording, unchanged. Urdu and Turkish
 * are DRAFTS for the native reviewers (decision 5 of the multilingual plan: fixed
 * text is written by people, not generated). Jazzmin's questions come from the
 * backend; this file is the screens around them.
 *
 * Which languages are offered is the backend's call (INTERVIEW_LANGUAGES), so a
 * language only appears once it is switched on there.
 */
import { createContext, useContext } from "react";

const en = {
  dir: "ltr",
  title: "Let's talk about your time here.",
  greeting: name =>
    `Hi ${name || "there"}, I'm Jazzmin. I'll be running your exit interview today. We'll talk for about fifteen minutes about your time at JazzWorld: why you're moving on, what worked, and what didn't. There are no wrong or right answers.`,
  platform: "Exit Interview Platform",
  badge: "Confidential & personalised",
  intro:
    "A 15-minute voice conversation with Jazzmin about your time at JazzWorld: what empowered you, what could have been better, and where you're heading next.",
  getStarted: "Get started",
  formTitle: "Just a few details",
  formLead: "Help us tailor your conversation with Jazzmin.",
  nameLabel: "Your full name",
  namePlaceholder: "e.g. Alyan Naqvi",
  tenureLabel: "Years worked at JazzWorld",
  tenurePlaceholder: "e.g. 4",
  tenureInvalid: "Enter a whole number of years between 0 and 60.",
  confidential: "Your candid feedback is confidential and directly informs leadership action.",
  connect: "Connect with Jazzmin",
  continueLabel: "Continue",
  // "Confirm your details" screen, shown to a signed-in employee before the disclaimer
  verifyTitle: "Please confirm your details",
  verifyLead: "Jazzmin already knows your context — we pulled this from your JazzWorld HR record. Take a quick look before we begin.",
  verifyLoading: "Getting your details…",
  verifyUnavailable: "We couldn't load your details just now, but you can still continue with your interview.",
  verifyConfirm: "Yes, this looks right",
  verifyMismatch: "Something off? You can still continue — just mention it to Jazzmin or your HR team.",
  verifyYears: n => `${n} ${n === 1 ? "year" : "years"}`,
  // Tenure from whole months: months under a year, years (and months) above.
  verifyTenure: m => {
    if (!Number.isInteger(m)) return "";
    if (m < 1) return "Less than a month";
    if (m < 12) return `${m} ${m === 1 ? "month" : "months"}`;
    const y = Math.floor(m / 12), r = m % 12;
    const yPart = `${y} ${y === 1 ? "year" : "years"}`;
    return r ? `${yPart} ${r} ${r === 1 ? "month" : "months"}` : yPart;
  },
  fieldName: "Name",
  fieldTenure: "Time at JazzWorld",
  fieldDivision: "Division",
  fieldGrade: "Grade",
  fieldRegion: "Region",
  fieldManager: "Line manager",
  fieldHrbp: "HR Business Partner",
  disclaimerTitle: "Before we begin",
  disclaimer: [
    "Please be advised this tool uses AI to ask questions, transcribe and summarise your responses as part of employee offboarding. AI outputs may contain inaccuracies, so we recommend you review your responses before submitting them. Participation is voluntary. If you prefer, you may request your exit interview with a member of HR.",
    "The information will be processed for legitimate HR offboarding purposes in accordance with the JazzWorld applicable data protection notice. For any discrepancy or concern, contact your HR representative.",
  ],
  disclaimerAgree: "I have read and understood this disclaimer.",
  disclaimerNext: "Start interview",
  disclaimerBack: "Back",
  connectingTitle: "Connecting with Jazzmin…",
  speakingTitle: "Jazzmin is speaking…",
  connectingLead: "Establishing secure audio connection",
  speakingLead: "Listen to the brief greeting or proceed when ready",
  connectingButton: "Connecting…",
  speakingButton: "Speaking…",
  wrongTitle: "Something went wrong",
  startError: "We couldn't start your interview. Check your connection and try again.",
  tryAgain: "Try again",
  // Microsoft sign-in (the welcome screen)
  signInHint: "Sign in with your Jazz work account to begin.",
  switchAccount: "Not you? Switch account",
  alreadyDoneTitle: "You've already completed your exit interview",
  alreadyDoneLead: "Thank you. Your answers are saved and the People team has them.",
  signInExpired: "Your sign-in has expired. Please sign in again to start.",
  signInAgain: "Sign in again",
  audioConnected: "Audio connected",
  readyTitle: "Jazzmin is ready for you",
  readyLead: "The session is live. Click below to enter your exit interview.",
  begin: "Begin interview",
  storedSecurely: "Your answers are stored securely for the People team.",
  jazzmin: "Jazzmin",
  aiInterviewer: "AI Interviewer",
  avatarJoining: "Jazzmin is joining…",
  avatarVoiceOnly: "Jazzmin is here in voice only — her video didn't connect.",

  microcopy: ["Take your time.", "There's no wrong answer.", "Speak freely and naturally.", "As much or as little as you like."],
  transcribingVoice: "Transcribing your voice…",
  tapOrPause: "(tap mic or pause to submit)",
  transcribing: "Transcribing…",
  converting: "Converting speech to text",
  analyzing: "Analyzing response & synthesizing reply",
  typePlaceholder: "Type your response here if you prefer typing over voice…",
  agent: "JazzWorld AI Agent",
  finalizing: "Responses saved • Finalizing interview",
  listeningInterim: "Listening… (tap mic or pause to submit)",
  listening: "Listening… speak your answer",
  transcribingAnswer: "Transcribing your answer…",
  analyzingAnswer: "Analyzing your response…",
  jazzminSpeaking: "Jazzmin is speaking…",
  idleHint: "Tap mic to speak or use pencil to type",
  stillThere: seconds => `Still there? This session will end in ${seconds} seconds without an answer.`,
  imHere: "I'm here",
  unsupported: "This browser doesn't support web speech. Reopen in Chrome, Edge, or Safari, or use the pencil to type.",
  ended: "This interview has already ended.",
  unreachable: "Unable to reach Jazzmin. Tap the mic to try again.",
  didntCatch: "Didn't catch that. Tap the mic to speak or use the pencil to type.",
  micBlocked: "Microphone access is blocked. Allow mic access in your browser settings to continue.",
  noMic: "No microphone detected. Check your mic and tap to try again, or use the pencil to type.",
  slow: "Synthesizing response, one moment…",
  transcriptTitle: "Interview transcript",
  transcriptLead: "Live record of questions and answers",
  jazzminLabel: "Jazzmin • AI Interviewer",
  youLabel: "You • Candidate",
  exitTitle: "Wrap up exit interview?",
  covered: (done, total) => `You've covered ${done} of ${total} topics so far. `,
  exitBody: "If you finish now, what you've shared is still saved. Or continue the conversation with Jazzmin to cover the rest.",
  continueInterview: "Continue interview",
  finish: "Submit & finish",

  // null: the progress bar keeps the labels the backend sends, as it always has
  phases: null,
  topicsOf: (done, total) => [done, ` of ${total} topics`],
  interview: "Interview",
  writingNote: "Writing your note…",
  duration: "Interview duration",
  transitions: {
    neutral: [
      "Got it. Now let's zoom out and look at your time at JazzWorld overall.",
      "That's really helpful context. Let's take a step back and look at the bigger picture now."
    ],
    positive: [
      "Thanks for walking me through that. Before we wrap up, let's look back at your time here as a whole.",
      "I appreciate you sharing that. One last part, let's walk through your journey here."
    ],
    difficult: [
      "Thank you for being open about that. Let's finish by reflecting on the whole journey.",
      "I appreciate you sharing that. One last part, let's walk through your journey here."
    ]
  },
  doneThanks: "That's everything — thank you.",
  farewellFallback: "Thank you for being so open with us. We hope the next thing treats you well.",
  team: "JazzWorld People team",
  recorded: "Your answers are recorded. You can close this window whenever you're ready.",
  // the consent gate: nothing is passed on unless they choose "Share as written"
  consentTitle: "One last thing",
  consentLead: { manager: "Your manager will see exactly these words, and nothing else from your interview:", leadership: "JazzWorld's leadership will see exactly these words:" },
  consentShare: "Share as written",
  consentDecline: "Don't share",
  consentShared: "Will be shared",
  consentDeclined: "Won't be shared",
  consentChange: "Change",
  consentError: "Couldn't save your choice. Please try again.",
  timedOutTitle: "This session has timed out.",
  timedOutBody:
    "We didn't hear from you for a couple of minutes, so we've ended the interview here. Everything you shared up to this point has been saved.",
  canClose: "You can close this window."
};

const ur = {
  ...en,
  dir: "rtl",
  title: "آئیے، یہاں آپ کے وقت کے بارے میں بات کرتے ہیں۔",
  greeting: name =>
    `السلام علیکم${name ? ` ${name}` : ""}، میں Jazzmin ہوں۔ آج آپ کا exit interview میں کروں گی۔ ہم تقریباً پندرہ منٹ JazzWorld میں آپ کے وقت کے بارے میں بات کریں گے: آپ کیوں جا رہے ہیں، کیا اچھا رہا، اور کیا بہتر ہو سکتا تھا۔ کوئی جواب غلط یا صحیح نہیں ہے۔`,
  platform: "ایگزٹ انٹرویو پلیٹ فارم",
  badge: "رازدارانہ اور آپ کے مطابق",
  intro:
    "Jazzmin کے ساتھ پندرہ منٹ کی گفتگو، JazzWorld میں آپ کے وقت کے بارے میں: کس چیز نے آپ کا ساتھ دیا، کیا بہتر ہو سکتا تھا، اور آپ آگے کہاں جا رہے ہیں۔",
  getStarted: "شروع کریں",
  formTitle: "بس چند تفصیلات",
  formLead: "تاکہ Jazzmin کے ساتھ آپ کی گفتگو آپ کے مطابق ہو۔",
  nameLabel: "آپ کا پورا نام",
  namePlaceholder: "مثلاً علی احمد",
  tenureLabel: "JazzWorld میں کام کے سال",
  tenurePlaceholder: "مثلاً 4",
  tenureInvalid: "0 سے 60 کے درمیان سالوں کی مکمل تعداد درج کریں۔",
  confidential: "آپ کی کھلی رائے رازدارانہ رہے گی اور براہِ راست قیادت کے فیصلوں میں کام آئے گی۔",
  connect: "Jazzmin سے رابطہ کریں",
  continueLabel: "جاری رکھیں",
  verifyTitle: "براہِ کرم اپنی تفصیلات کی تصدیق کریں",
  verifyLead: "Jazzmin آپ کے بارے میں پہلے سے جانتی ہیں — یہ تفصیلات ہم نے آپ کے JazzWorld HR ریکارڈ سے لی ہیں۔ شروع کرنے سے پہلے ایک نظر ڈال لیں۔",
  verifyLoading: "آپ کی تفصیلات لی جا رہی ہیں…",
  verifyUnavailable: "ہم ابھی آپ کی تفصیلات حاصل نہیں کر سکے، لیکن آپ اپنا انٹرویو جاری رکھ سکتے ہیں۔",
  verifyConfirm: "جی ہاں، یہ درست ہیں",
  verifyMismatch: "کچھ غلط ہے؟ آپ پھر بھی جاری رکھ سکتے ہیں — بس Jazzmin یا اپنی HR ٹیم کو بتا دیں۔",
  verifyYears: n => `${n} سال`,
  verifyTenure: m => {
    if (!Number.isInteger(m)) return "";
    if (m < 1) return "ایک ماہ سے کم";
    if (m < 12) return `${m} ماہ`;
    const y = Math.floor(m / 12), r = m % 12;
    const yPart = `${y} سال`;
    return r ? `${yPart} ${r} ماہ` : yPart;
  },
  fieldName: "نام",
  fieldTenure: "JazzWorld میں مدت",
  fieldDivision: "ڈویژن",
  fieldGrade: "گریڈ",
  fieldRegion: "ریجن",
  fieldManager: "لائن منیجر",
  fieldHrbp: "HR بزنس پارٹنر",
  disclaimerTitle: "شروع کرنے سے پہلے",
  disclaimer: [
    "براہِ کرم نوٹ کریں کہ یہ ٹول ملازم کی آف بورڈنگ کے حصے کے طور پر سوالات پوچھنے، آپ کے جوابات کو تحریر کرنے اور ان کا خلاصہ بنانے کے لیے مصنوعی ذہانت (AI) استعمال کرتا ہے۔ AI کے نتائج میں غلطیاں ہو سکتی ہیں، اس لیے ہم تجویز کرتے ہیں کہ جمع کرانے سے پہلے آپ اپنے جوابات پر نظرِ ثانی کر لیں۔ شرکت رضاکارانہ ہے۔ اگر آپ چاہیں تو اپنا ایگزٹ انٹرویو کسی HR رکن کے ساتھ کرنے کی درخواست کر سکتے ہیں۔",
    "یہ معلومات JazzWorld کے قابلِ اطلاق ڈیٹا پروٹیکشن نوٹس کے مطابق جائز HR آف بورڈنگ مقاصد کے لیے استعمال کی جائیں گی۔ کسی بھی تضاد یا تشویش کی صورت میں اپنے HR نمائندے سے رابطہ کریں۔",
  ],
  disclaimerAgree: "میں نے یہ ڈسکلیمر پڑھ اور سمجھ لیا ہے۔",
  disclaimerNext: "انٹرویو شروع کریں",
  disclaimerBack: "واپس",
  connectingTitle: "Jazzmin سے رابطہ ہو رہا ہے…",
  speakingTitle: "Jazzmin بول رہی ہیں…",
  connectingLead: "محفوظ آڈیو کنکشن قائم ہو رہا ہے",
  speakingLead: "مختصر خوش آمدید سنیں، یا تیار ہوں تو آگے بڑھیں",
  connectingButton: "رابطہ ہو رہا ہے…",
  speakingButton: "بول رہی ہیں…",
  wrongTitle: "کچھ گڑبڑ ہو گئی",
  startError: "ہم آپ کا انٹرویو شروع نہیں کر سکے۔ اپنا کنکشن چیک کر کے دوبارہ کوشش کریں۔",
  tryAgain: "دوبارہ کوشش کریں",
  signInHint: "شروع کرنے کے لیے اپنے Jazz ورک اکاؤنٹ سے سائن اِن کریں۔",
  switchAccount: "آپ نہیں ہیں؟ اکاؤنٹ بدلیں",
  alreadyDoneTitle: "آپ اپنا ایگزٹ انٹرویو پہلے ہی مکمل کر چکے ہیں",
  alreadyDoneLead: "شکریہ۔ آپ کے جوابات محفوظ ہیں اور People team کے پاس پہنچ چکے ہیں۔",
  signInExpired: "آپ کا سائن اِن ختم ہو گیا ہے۔ شروع کرنے کے لیے دوبارہ سائن اِن کریں۔",
  signInAgain: "دوبارہ سائن اِن کریں",
  audioConnected: "آڈیو منسلک ہے",
  readyTitle: "Jazzmin آپ کے لیے تیار ہیں",
  readyLead: "سیشن شروع ہو چکا ہے۔ اپنے exit interview میں جانے کے لیے نیچے کلک کریں۔",
  begin: "انٹرویو شروع کریں",
  aiInterviewer: "AI انٹرویور",
  avatarJoining: "Jazzmin شامل ہو رہی ہیں…",
  avatarVoiceOnly: "Jazzmin صرف آواز کے ساتھ موجود ہیں، ان کی ویڈیو منسلک نہیں ہو سکی۔",
  storedSecurely: "آپ کے جوابات People team کے لیے محفوظ طریقے سے رکھے جاتے ہیں۔",

  microcopy: ["اپنا وقت لیجیے۔", "کوئی جواب غلط نہیں ہے۔", "آرام سے اور کھل کر بولیے۔", "جتنا چاہیں، اتنا بتائیے۔"],
  transcribingVoice: "آپ کی آواز لکھی جا رہی ہے…",
  tapOrPause: "(بھیجنے کے لیے mic دبائیں یا رک جائیں)",
  transcribing: "لکھا جا رہا ہے…",
  converting: "آواز کو تحریر میں بدلا جا رہا ہے",
  analyzing: "جواب سمجھا جا رہا ہے اور اگلا سوال تیار ہو رہا ہے",
  typePlaceholder: "اگر لکھنا پسند کریں تو اپنا جواب یہاں لکھیں…",
  agent: "JazzWorld AI ایجنٹ",
  finalizing: "جوابات محفوظ ہو گئے • انٹرویو مکمل کیا جا رہا ہے",
  listeningInterim: "سن رہی ہوں… (بھیجنے کے لیے mic دبائیں یا رک جائیں)",
  listening: "سن رہی ہوں… اپنا جواب بولیے، بات ختم ہونے پر رک جائیں",
  transcribingAnswer: "آپ کا جواب لکھا جا رہا ہے…",
  analyzingAnswer: "آپ کا جواب سمجھا جا رہا ہے…",
  jazzminSpeaking: "Jazzmin بول رہی ہیں…",
  idleHint: "بولنے کے لیے mic دبائیں، یا لکھنے کے لیے پنسل",
  stillThere: seconds => `کیا آپ موجود ہیں؟ جواب نہ ملنے پر یہ سیشن ${seconds} سیکنڈ میں ختم ہو جائے گا۔`,
  imHere: "میں یہیں ہوں",
  unsupported: "یہ browser آواز کی سہولت نہیں دیتا۔ Chrome، Edge یا Safari میں کھولیں، یا پنسل سے لکھ کر جواب دیں۔",
  ended: "یہ انٹرویو پہلے ہی ختم ہو چکا ہے۔",
  unreachable: "Jazzmin سے رابطہ نہیں ہو سکا۔ دوبارہ کوشش کے لیے mic دبائیں۔",
  didntCatch: "آواز صاف سنائی نہیں دی۔ دوبارہ بولنے کے لیے mic دبائیں، یا پنسل سے لکھیں۔",
  micBlocked: "مائیکروفون کی اجازت بند ہے۔ جاری رکھنے کے لیے browser کی settings میں mic کی اجازت دیں۔",
  noMic: "کوئی مائیکروفون نہیں ملا۔ اپنا mic چیک کر کے دوبارہ کوشش کریں، یا پنسل سے لکھیں۔",
  slow: "جواب تیار ہو رہا ہے، ایک لمحہ…",
  transcriptTitle: "انٹرویو کی تحریر",
  transcriptLead: "سوالات اور جوابات کا براہِ راست ریکارڈ",
  jazzminLabel: "Jazzmin • AI انٹرویور",
  youLabel: "آپ",
  exitTitle: "ایگزٹ انٹرویو ختم کریں؟",
  covered: (done, total) => `آپ اب تک ${total} میں سے ${done} موضوعات پر بات کر چکے ہیں۔ `,
  exitBody: "اگر آپ ابھی ختم کریں تو جو کچھ آپ نے بتایا وہ محفوظ رہے گا۔ یا باقی باتوں کے لیے Jazzmin سے گفتگو جاری رکھیں۔",
  continueInterview: "انٹرویو جاری رکھیں",
  finish: "جمع کریں اور ختم کریں",

  phases: { why: "جانے کی وجہ", work: "کام اور کردار", people: "لوگ اور ٹیم", growth: "ترقی اور معاوضہ", next: "آگے کا سفر" },
  topicsOf: (done, total) => [done, ` / ${total} موضوعات`],
  interview: "انٹرویو",
  writingNote: "آپ کے لیے پیغام لکھا جا رہا ہے…",
  duration: "انٹرویو کا دورانیہ",
  transitions: {
    neutral: [
      "ٹھیک ہے۔ اب مجموعی طور پر JazzWorld میں آپ کے وقت پر نظر ڈالتے ہیں۔",
      "یہ بہت مفید تھا۔ اب ایک قدم پیچھے ہٹ کر پوری تصویر دیکھتے ہیں۔"
    ],
    positive: [
      "یہ سب بتانے کا شکریہ۔ ختم کرنے سے پہلے یہاں آپ کے پورے وقت پر ایک نظر ڈالتے ہیں۔",
      "آپ کی باتوں کا شکریہ۔ آخری حصہ: یہاں آپ کے سفر پر ایک نظر۔"
    ],
    difficult: [
      "کھل کر بتانے کا شکریہ۔ آخر میں پورے سفر پر ایک نظر ڈالتے ہیں۔",
      "آپ کی باتوں کا شکریہ۔ آخری حصہ: یہاں آپ کے سفر پر ایک نظر۔"
    ]
  },
  doneThanks: "بس یہی سب تھا، شکریہ۔",
  farewellFallback: "اتنی کھل کر بات کرنے کا شکریہ۔ امید ہے آگے کا سفر آپ کے لیے بہت اچھا ہو۔",
  team: "JazzWorld People team",
  recorded: "آپ کے جوابات محفوظ ہو گئے ہیں۔ جب چاہیں یہ ونڈو بند کر سکتے ہیں۔",
  consentTitle: "ایک آخری بات",
  consentLead: { manager: "آپ کے manager کو بالکل یہی الفاظ دکھائے جائیں گے، آپ کے انٹرویو کی کوئی اور بات نہیں:", leadership: "JazzWorld کی قیادت کو بالکل یہی الفاظ دکھائے جائیں گے:" },
  consentShare: "جیسے ہیں ویسے بھیج دیں",
  consentDecline: "نہ بھیجیں",
  consentShared: "بھیج دیے جائیں گے",
  consentDeclined: "نہیں بھیجے جائیں گے",
  consentChange: "تبدیل کریں",
  consentError: "آپ کا انتخاب محفوظ نہیں ہو سکا۔ دوبارہ کوشش کریں۔",
  timedOutTitle: "وقت ختم ہونے پر یہ سیشن بند ہو گیا ہے۔",
  timedOutBody:
    "چند منٹ تک آپ کی طرف سے کوئی جواب نہیں آیا، اس لیے ہم نے انٹرویو یہیں ختم کر دیا ہے۔ اب تک آپ نے جو کچھ بتایا وہ سب محفوظ ہے۔",
  canClose: "آپ یہ ونڈو بند کر سکتے ہیں۔"
};

const tr = {
  ...en,
  dir: "ltr",
  title: "Burada geçirdiğiniz zamanı konuşalım.",
  greeting: name =>
    `Merhaba${name ? ` ${name}` : ""}, ben Jazzmin. Bugün çıkış mülakatınızı ben yürüteceğim. Yaklaşık on beş dakika boyunca JazzWorld'de geçirdiğiniz zamanı konuşacağız: neden ayrıldığınızı, neyin iyi gittiğini ve neyin gitmediğini. Doğru ya da yanlış cevap yok.`,
  platform: "Çıkış Mülakatı Platformu",
  badge: "Gizli ve kişiye özel",
  intro:
    "JazzWorld'de geçirdiğiniz zaman hakkında Jazzmin ile 15 dakikalık sesli bir görüşme: sizi neyin güçlendirdiği, neyin daha iyi olabileceği ve bundan sonra nereye gittiğiniz.",
  getStarted: "Başlayın",
  formTitle: "Birkaç bilgi",
  formLead: "Jazzmin ile görüşmenizi size göre uyarlamamıza yardımcı olun.",
  nameLabel: "Adınız ve soyadınız",
  namePlaceholder: "örn. Ayşe Yılmaz",
  tenureLabel: "JazzWorld'de çalıştığınız yıl",
  tenurePlaceholder: "örn. 4",
  tenureInvalid: "0 ile 60 arasında tam bir yıl sayısı girin.",
  confidential: "Açık geri bildiriminiz gizli tutulur ve doğrudan yönetimin aksiyonlarına yön verir.",
  connect: "Jazzmin'e bağlanın",
  continueLabel: "Devam et",
  verifyTitle: "Lütfen bilgilerinizi onaylayın",
  verifyLead: "Jazzmin sizi şimdiden tanıyor — bu bilgileri JazzWorld İK kaydınızdan aldık. Başlamadan önce bir göz atın.",
  verifyLoading: "Bilgileriniz alınıyor…",
  verifyUnavailable: "Bilgilerinizi şu anda yükleyemedik, ancak mülakatınıza devam edebilirsiniz.",
  verifyConfirm: "Evet, bu doğru",
  verifyMismatch: "Bir şey mi yanlış? Yine de devam edebilirsiniz — Jazzmin'e ya da İK ekibinize söylemeniz yeterli.",
  verifyYears: n => `${n} yıl`,
  verifyTenure: m => {
    if (!Number.isInteger(m)) return "";
    if (m < 1) return "Bir aydan az";
    if (m < 12) return `${m} ay`;
    const y = Math.floor(m / 12), r = m % 12;
    const yPart = `${y} yıl`;
    return r ? `${yPart} ${r} ay` : yPart;
  },
  fieldName: "Ad soyad",
  fieldTenure: "JazzWorld'deki süre",
  fieldDivision: "Bölüm",
  fieldGrade: "Kademe",
  fieldRegion: "Bölge",
  fieldManager: "Bağlı olunan yönetici",
  fieldHrbp: "İK İş Ortağı",
  disclaimerTitle: "Başlamadan önce",
  disclaimer: [
    "Lütfen dikkat: bu araç, çalışan işten ayrılma sürecinin bir parçası olarak soru sormak, yanıtlarınızı yazıya dökmek ve özetlemek için yapay zekâ kullanır. Yapay zekâ çıktıları hatalar içerebilir; bu nedenle yanıtlarınızı göndermeden önce gözden geçirmenizi öneririz. Katılım gönüllüdür. Dilerseniz çıkış görüşmenizi bir İK çalışanıyla yapmayı talep edebilirsiniz.",
    "Bilgiler, JazzWorld'ün geçerli veri koruma bildirimine uygun olarak meşru İK işten ayrılma amaçlarıyla işlenecektir. Herhangi bir uyuşmazlık veya endişe için İK temsilcinizle iletişime geçin.",
  ],
  disclaimerAgree: "Bu açıklamayı okudum ve anladım.",
  disclaimerNext: "Görüşmeyi başlat",
  disclaimerBack: "Geri",
  connectingTitle: "Jazzmin'e bağlanılıyor…",
  speakingTitle: "Jazzmin konuşuyor…",
  connectingLead: "Güvenli ses bağlantısı kuruluyor",
  speakingLead: "Kısa karşılamayı dinleyin ya da hazır olduğunuzda devam edin",
  connectingButton: "Bağlanılıyor…",
  speakingButton: "Konuşuyor…",
  wrongTitle: "Bir sorun oluştu",
  startError: "Mülakatınızı başlatamadık. Bağlantınızı kontrol edip tekrar deneyin.",
  tryAgain: "Tekrar deneyin",
  signInHint: "Başlamak için Jazz iş hesabınızla oturum açın.",
  switchAccount: "Siz değil misiniz? Hesap değiştirin",
  alreadyDoneTitle: "Çıkış mülakatınızı zaten tamamladınız",
  alreadyDoneLead: "Teşekkürler. Cevaplarınız kaydedildi ve İnsan Kaynakları ekibine ulaştı.",
  signInExpired: "Oturumunuzun süresi doldu. Başlamak için lütfen tekrar oturum açın.",
  signInAgain: "Tekrar oturum açın",
  audioConnected: "Ses bağlandı",
  readyTitle: "Jazzmin sizin için hazır",
  readyLead: "Oturum başladı. Çıkış mülakatınıza girmek için aşağıya tıklayın.",
  begin: "Mülakata başlayın",
  aiInterviewer: "Yapay Zekâ Görüşmeci",
  avatarJoining: "Jazzmin katılıyor…",
  avatarVoiceOnly: "Jazzmin yalnızca sesle burada, görüntüsü bağlanamadı.",
  storedSecurely: "Cevaplarınız İnsan Kaynakları ekibi için güvenle saklanır.",

  microcopy: ["Acele etmeyin.", "Yanlış cevap yok.", "Rahatça ve doğal konuşun.", "İstediğiniz kadar anlatın."],
  transcribingVoice: "Sesiniz yazıya dökülüyor…",
  tapOrPause: "(göndermek için mikrofona dokunun ya da susun)",
  transcribing: "Yazıya dökülüyor…",
  converting: "Konuşma yazıya çevriliyor",
  analyzing: "Cevabınız değerlendiriliyor, yanıt hazırlanıyor",
  typePlaceholder: "Yazmayı tercih ederseniz cevabınızı buraya yazın…",
  agent: "JazzWorld Yapay Zekâ Asistanı",
  finalizing: "Cevaplar kaydedildi • Mülakat tamamlanıyor",
  listeningInterim: "Dinliyorum… (göndermek için mikrofona dokunun ya da susun)",
  listening: "Dinliyorum… cevabınızı söyleyin, bitince susun",
  transcribingAnswer: "Cevabınız yazıya dökülüyor…",
  analyzingAnswer: "Cevabınız değerlendiriliyor…",
  jazzminSpeaking: "Jazzmin konuşuyor…",
  idleHint: "Konuşmak için mikrofona, yazmak için ataşa dokunun",
  stillThere: seconds => `Orada mısınız? Cevap gelmezse bu oturum ${seconds} saniye içinde sona erecek.`,
  imHere: "Buradayım",
  unsupported: "Bu tarayıcı sesli konuşmayı desteklemiyor. Chrome, Edge veya Safari'de açın ya da ataşa dokunarak yazın.",
  ended: "Bu mülakat zaten sona erdi.",
  unreachable: "Jazzmin'e ulaşılamadı. Tekrar denemek için mikrofona dokunun.",
  didntCatch: "Anlayamadım. Konuşmak için mikrofona dokunun ya da ataşla yazın.",
  micBlocked: "Mikrofon erişimi engellenmiş. Devam etmek için tarayıcı ayarlarından mikrofona izin verin.",
  noMic: "Mikrofon bulunamadı. Mikrofonunuzu kontrol edip tekrar deneyin ya da ataşla yazın.",
  slow: "Yanıt hazırlanıyor, bir dakika…",
  transcriptTitle: "Mülakat dökümü",
  transcriptLead: "Soruların ve cevapların canlı kaydı",
  jazzminLabel: "Jazzmin • Yapay Zekâ Görüşmeci",
  youLabel: "Siz",
  exitTitle: "Çıkış mülakatını bitirmek istiyor musunuz?",
  covered: (done, total) => `Şu ana kadar ${total} konudan ${done} tanesini konuştunuz. `,
  exitBody: "Şimdi bitirirseniz paylaştıklarınız yine kaydedilir. Ya da kalan konular için Jazzmin ile konuşmaya devam edin.",
  continueInterview: "Mülakata devam edin",
  finish: "Gönder ve bitir",

  phases: { why: "Ayrılma nedeni", work: "İş ve rol", people: "İnsanlar ve ekip", growth: "Gelişim ve ücret", next: "Gelecek" },
  topicsOf: (done, total) => [done, ` / ${total} konu`],
  interview: "Mülakat",
  writingNote: "Notunuz yazılıyor…",
  duration: "Mülakat süresi",
  transitions: {
    neutral: [
      "Anladım. Şimdi JazzWorld'de geçirdiğiniz zamana genel olarak bakalım.",
      "Bu çok faydalı oldu. Şimdi bir adım geri çekilip büyük resme bakalım."
    ],
    positive: [
      "Bunları anlattığınız için teşekkürler. Bitirmeden önce burada geçirdiğiniz zamana bir bütün olarak bakalım.",
      "Paylaştığınız için teşekkür ederim. Son bölüm: buradaki yolculuğunuz."
    ],
    difficult: [
      "Bu konuda açık olduğunuz için teşekkür ederim. Bütün yolculuğa bakarak bitirelim.",
      "Paylaştığınız için teşekkür ederim. Son bölüm: buradaki yolculuğunuz."
    ]
  },
  doneThanks: "Hepsi bu kadar, teşekkür ederiz.",
  farewellFallback: "Bizimle bu kadar açık konuştuğunuz için teşekkür ederiz. Bundan sonraki yolunuzun güzel geçmesini dileriz.",
  team: "JazzWorld İnsan Kaynakları ekibi",
  recorded: "Cevaplarınız kaydedildi. Bu pencereyi istediğiniz zaman kapatabilirsiniz.",
  consentTitle: "Son bir şey",
  consentLead: { manager: "Yöneticiniz tam olarak bu sözleri görecek, görüşmenizden başka hiçbir şeyi görmeyecek:", leadership: "JazzWorld yönetimi tam olarak bu sözleri görecek:" },
  consentShare: "Olduğu gibi paylaş",
  consentDecline: "Paylaşma",
  consentShared: "Paylaşılacak",
  consentDeclined: "Paylaşılmayacak",
  consentChange: "Değiştir",
  consentError: "Seçiminiz kaydedilemedi. Lütfen tekrar deneyin.",
  timedOutTitle: "Bu oturumun süresi doldu.",
  timedOutBody:
    "Birkaç dakikadır sizden cevap gelmediği için mülakatı burada sonlandırdık. Bu ana kadar paylaştığınız her şey kaydedildi.",
  canClose: "Bu pencereyi kapatabilirsiniz."
};

export const STRINGS = { en, ur, tr };

/* How each language is heard and spoken, beyond the words on screen.
   - speechLang: for the browser's own voice, the fallback when the avatar can't connect.
   - whisperOnly: skip the browser's live recogniser. Phase 0 showed Chrome returns
     nothing for Urdu on the Jazz network, so these answers go straight to Whisper.
   - pronounce: spellings the voice gets right. Applied only to what Jazzmin SAYS,
     never to what is shown: Nisha read شکریہ as "shukrie" and گزارنا as "gazarna"
     until the vowel marks were written in (Phase 0, round 3). Reviewers add words here. */
export const SPEECH = {
  en: { speechLang: null, whisperOnly: false, pronounce: [] },
  ur: {
    speechLang: "ur-PK",
    whisperOnly: true,
    pronounce: [
      // The Urdu voice read the Latin brand words wrong — "Jazz" came out as
      // "jauz". Respell them in Urdu script so the voice says them correctly.
      // Longer tokens first: once "JazzWorld"/"Jazzmin" are respelt, the bare
      // "Jazz" rule has nothing left to double-match inside them.
      [/JazzWorld/gi, "جاز ورلڈ"],
      [/Jazzmin/gi, "جازمِن"],
      [/\bJazz\b/gi, "جاز"],
      [/شکریہ/g, "شُکرِیَہ"],
      [/گزار/g, "گُزار"],
      // reviewer, 3 Nov: "behotar", "kach", "paichay", "eahdy"
      [/بہتر/g, "بَہْتَر"], // also بہتری، بہترین
      [/کچھ/g, "کُچھ"],
      [/پیچھ/g, "پِیچھ"], // پیچھے، پیچھا
      [/عہد(?=ہ|ے|وں)/g, "عُہْد"] // عہدہ، عہدے، عہدوں (not عہد, "era", said differently)
    ]
  },
  tr: { speechLang: "tr-TR", whisperOnly: true, pronounce: [] }
};

/** Text as shown on screen. Kept separate from speakable(): screen text is never respelt. */
export function displayText(text) {
  return String(text || "");
}

/** The text Jazzmin's voice is given: the screen text with pronunciation fixes. */
export function speakable(text, lang) {
  const rules = (SPEECH[lang] || SPEECH.en).pronounce;
  return rules.reduce((s, [re, to]) => s.replace(re, to), String(text || ""));
}

/* Urdu reads in Nastaliq. The font is fetched only when Urdu is offered, so an
   English-only page loads exactly what it always did. */
let urduFontLoaded = false;
export function loadLanguageFont(lang) {
  if (lang !== "ur" || urduFontLoaded || typeof document === "undefined") return;
  urduFontLoaded = true;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "https://fonts.googleapis.com/css2?family=Noto+Nastaliq+Urdu:wght@400;600;700&display=swap";
  document.head.appendChild(link);
}

export const LanguageContext = createContext("en");

/** The current interview language and its strings. */
export function useLanguage() {
  const lang = useContext(LanguageContext) || "en";
  return { lang, t: STRINGS[lang] || STRINGS.en, speech: SPEECH[lang] || SPEECH.en };
}
