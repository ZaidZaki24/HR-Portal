/* The employee off-boarding guide, in the interview's language.

   ENGLISH is word for word from "off-boarding guide/JW_OffboardingGuide_Employee.pdf"
   (JazzWorld): `text` and the contact details are exactly what the PDF says. `say`
   is what Jazzmin speaks: the same sentence with a short spoken lead-in, "/" read as
   "or" and "POC" as "point of contact".

   URDU and TURKISH are translations of the same content (DRAFT: to be checked by a
   native reviewer before release, like the interview's own text). On screen each
   translated card also shows the PDF's exact English sentence as the official
   wording. Names, email addresses, phone numbers and system names (People Hub,
   OneDrive, Jazz Experience Centre) are never translated. In Urdu `say` lines,
   English names are written in Urdu script so Nisha's voice pronounces them.

   The downloadable PDF is the English original (it is the only version). If the PDF
   changes, change the English here, update the translations, and replace the PDF in
   frontend/public/offboarding/. */

export const GUIDE_PDF = "/offboarding/JW_OffboardingGuide_Employee.pdf";
export const GUIDE_PDF_NAME = "JW_OffboardingGuide_Employee.pdf";

// ---------------------------------------------------------------- English (the PDF)
const EN = {
  title: "Employee Off-boarding Guidelines",
  subtitle: "Guidelines for when an employee is expected to no longer be a part of the JazzWorld organization",
  intro:
    "Before you go, let me walk you through your off-boarding steps, so nothing is missed. There are three steps, and then your off-boarding partners. You can download the full guide at the end.",
  end: "That's the whole guide. You can download it now as a PDF, so you have every step and contact with you. Thank you, and all the best for what's next.",
  sections: {
    before: { label: "Step 1", title: "Before Last Day of Work" },
    "last-day": { label: "Step 2", title: "On your Last Day of Work" },
    poc: { label: "Step 3", title: "Contact respective POC" },
    partners: { label: "Off-boarding Partners", title: "Off-boarding Partners" }
  },
  items: {
    "handing-over": {
      title: "Handing Over",
      text: "Handing over of official data by uploading data on OneDrive.",
      say: "Step one is what to do before your last day of work. First, handing over. Handing over of official data by uploading data on OneDrive."
    },
    "salary-tax": {
      title: "Salary and Tax",
      text: "Download your salary slips and tax certificates from People Hub/People App for future reference.",
      say: "Next, salary and tax. Download your salary slips and tax certificates from People Hub or People App for future reference."
    },
    "expense-claims": {
      title: "Expense Claims",
      text: "Submit your expense claims (medical, travel or other) via People Hub/App for timely reimbursement of expenses.",
      say: "Then, expense claims. Submit your expense claims, medical, travel or other, via People Hub or App for timely reimbursement of expenses."
    },
    zakat: {
      title: "Zakat Affidavit Form",
      text: "Submit the Zakat Affidavit form to your off-boarding partner in order to avoid Zakat deduction from your final settlement.",
      say: "And the Zakat Affidavit Form. Submit the Zakat Affidavit form to your off-boarding partner in order to avoid Zakat deduction from your final settlement."
    },
    // "Exit Interview" (coordinate with your HRBP) is left out: the employee has just
    // completed it with Jazzmin. It is still in the downloadable PDF.
    "employee-card": {
      title: "Employee Card",
      text: "Submit your Employee Card to Regional Security POC to avoid any deduction from your final settlement.",
      say: "Step two is for your last day of work. First, your employee card. Submit your Employee Card to Regional Security point of contact to avoid any deduction from your final settlement."
    },
    "it-assets": {
      title: "Removal of IT Assets",
      text: "Remove your IT Assets from domain with support of Local IT team.",
      say: "Next, removal of IT assets. Remove your IT Assets from domain with support of Local IT team."
    },
    "fuel-card": {
      title: "Fuel Card",
      text: "Submit Your Fuel Card to Regional Admin POC in order to avoid any potential misuse of the card in the future.",
      say: "Then, your fuel card. Submit Your Fuel Card to Regional Admin point of contact in order to avoid any potential misuse of the card in the future."
    },
    biometric: {
      title: "Biometric Activity for Official Number",
      text: "Convert your Official Number to Ex-Employee Package through Biometric verification in order to avoid blocking of number within three working days after your last working day at the nearest Jazz Experience Centre.",
      say: "And biometric activity for your official number. Convert your Official Number to Ex-Employee Package through Biometric verification in order to avoid blocking of number within three working days after your last working day at the nearest Jazz Experience Centre."
    },
    "poc-access-card": {
      title: "Access Card",
      say: "Step three: contact the respective point of contact. For your access card: in the North, Saleem Jibran. In Central, Moazzam Abbas Khan. And in the South, Raheel Khan. Their email addresses and phone numbers are on your screen."
    },
    "poc-fuel-card": {
      title: "Fuel Card",
      say: "For your fuel card: in the North, Mr. Zeeshan Haider. In Central, Mr. Tasveer Ahmad. And in the South, Urooj Fatima. Their details are on your screen too."
    },
    partners: {
      title: "Off-boarding Partners",
      say: "Finally, your off-boarding partners are Fahad Faisal and Muhammad Akmal Asghar. Their email addresses and phone numbers are on your screen."
    }
  },
  regions: { North: "North", Central: "Central", South: "South" },
  pocIntro: "Step three: contact the respective point of contact.",
  pocSayOne: (thing, region, name) => `For your ${String(thing).toLowerCase()}, your ${region} point of contact is ${name}. Their email address and phone number are on your screen.`,
  ui: {
    doneEyebrow: "Before you go",
    doneLead: "Jazzmin will walk you through your off-boarding steps, one by one, and you can download the guide at the end.",
    doneCta: "See your next mandatory steps",
    progress: "Off-boarding guide",
    items: n => `${n} items`,
    nOf: (i, n) => `${i} of ${n}`,
    done: "Done",
    doneAria: "Done, close the guide",
    startEyebrow: "Your next mandatory steps",
    startCard: "Jazzmin will walk you through each step: before your last day of work, on your last day of work, who to contact, and your off-boarding partners. You can download the full guide at the end.",
    start: "Start the guide",
    introducing: "Jazzmin is introducing the guide",
    back: "Back",
    repeat: "Repeat",
    next: "Next",
    finish: "Finish",
    fromGuide: "From your off-boarding guide",
    official: "Official wording (English)",
    allSet: "You're all set",
    checklist: "Your off-boarding checklist",
    downloadGuide: "Download the off-boarding guide (PDF)",
    downloadPdf: "Download PDF",
    goodbyeEyebrow: "You're all done",
    goodbye: "Thank you for your time today. Your exit interview is complete and you have your off-boarding steps. We wish you all the very best for what's next."
  }
};

// ---------------------------------------------------------------- Urdu (draft translation)
const UR = {
  title: "ملازمین کے لیے آف بورڈنگ رہنما اصول",
  subtitle: "اُس وقت کے لیے رہنما اصول جب کوئی ملازم JazzWorld کا حصہ نہیں رہے گا",
  intro:
    "جانے سے پہلے، آئیے میں آپ کو آپ کے آف بورڈنگ کے مراحل ایک ایک کر کے بتاتی ہوں، تاکہ کوئی بات رہ نہ جائے۔ تین مراحل ہیں، اور پھر آپ کے آف بورڈنگ پارٹنرز۔ آخر میں آپ پوری گائیڈ ڈاؤن لوڈ کر سکتے ہیں۔",
  end: "یہ پوری گائیڈ تھی۔ آپ اسے ابھی پی ڈی ایف کی صورت میں ڈاؤن لوڈ کر سکتے ہیں، تاکہ ہر مرحلہ اور ہر رابطہ آپ کے پاس رہے۔ آپ کا شکریہ، اور آگے کے لیے بہت سی نیک خواہشات۔",
  sections: {
    before: { label: "مرحلہ 1", title: "کام کے آخری دن سے پہلے" },
    "last-day": { label: "مرحلہ 2", title: "کام کے آخری دن" },
    poc: { label: "مرحلہ 3", title: "متعلقہ POC سے رابطہ کریں" },
    partners: { label: "آف بورڈنگ پارٹنرز", title: "آف بورڈنگ پارٹنرز" }
  },
  items: {
    "handing-over": {
      title: "ہینڈنگ اوور",
      text: "OneDrive پر ڈیٹا اپ لوڈ کر کے اپنا دفتری ڈیٹا حوالے کریں۔",
      say: "پہلا مرحلہ آپ کے کام کے آخری دن سے پہلے کا ہے۔ سب سے پہلے، ہینڈنگ اوور۔ ون ڈرائیو پر ڈیٹا اپ لوڈ کر کے اپنا دفتری ڈیٹا حوالے کریں۔"
    },
    "salary-tax": {
      title: "تنخواہ اور ٹیکس",
      text: "آئندہ حوالے کے لیے People Hub/People App سے اپنی تنخواہ کی سلپس اور ٹیکس سرٹیفکیٹس ڈاؤن لوڈ کریں۔",
      say: "اس کے بعد، تنخواہ اور ٹیکس۔ آئندہ حوالے کے لیے پیپل ہب یا پیپل ایپ سے اپنی تنخواہ کی سلپس اور ٹیکس سرٹیفکیٹس ڈاؤن لوڈ کر لیں۔"
    },
    "expense-claims": {
      title: "اخراجات کے کلیمز",
      text: "اخراجات کی بروقت ادائیگی کے لیے اپنے اخراجات کے کلیمز (طبی، سفری یا دیگر) People Hub/App کے ذریعے جمع کروائیں۔",
      say: "پھر، اخراجات کے کلیمز۔ اخراجات کی بروقت ادائیگی کے لیے اپنے طبی، سفری یا دیگر کلیمز پیپل ہب یا ایپ کے ذریعے جمع کروائیں۔"
    },
    zakat: {
      title: "زکوٰۃ ایفیڈیوٹ فارم",
      text: "اپنی فائنل سیٹلمنٹ سے زکوٰۃ کی کٹوتی سے بچنے کے لیے زکوٰۃ ایفیڈیوٹ فارم اپنے آف بورڈنگ پارٹنر کو جمع کروائیں۔",
      say: "اور زکوٰۃ ایفیڈیوٹ فارم۔ اپنی فائنل سیٹلمنٹ سے زکوٰۃ کی کٹوتی سے بچنے کے لیے زکوٰۃ ایفیڈیوٹ فارم اپنے آف بورڈنگ پارٹنر کو جمع کروائیں۔"
    },
    "employee-card": {
      title: "ملازمت کارڈ",
      text: "اپنی فائنل سیٹلمنٹ سے کسی بھی کٹوتی سے بچنے کے لیے اپنا ملازمت کارڈ ریجنل سیکیورٹی POC کو جمع کروائیں۔",
      say: "دوسرا مرحلہ آپ کے کام کے آخری دن کا ہے۔ سب سے پہلے، آپ کا ملازمت کارڈ۔ اپنی فائنل سیٹلمنٹ سے کسی بھی کٹوتی سے بچنے کے لیے اپنا ملازمت کارڈ ریجنل سیکیورٹی کے پوائنٹ آف کانٹیکٹ کو جمع کروائیں۔"
    },
    "it-assets": {
      title: "IT اثاثوں کا اخراج",
      text: "مقامی IT ٹیم کی مدد سے اپنے IT اثاثے ڈومین سے ہٹوائیں۔",
      say: "اس کے بعد، آئی ٹی اثاثوں کا اخراج۔ مقامی آئی ٹی ٹیم کی مدد سے اپنے آئی ٹی اثاثے ڈومین سے ہٹوائیں۔"
    },
    "fuel-card": {
      title: "فیول کارڈ",
      text: "مستقبل میں کارڈ کے کسی بھی ممکنہ غلط استعمال سے بچنے کے لیے اپنا فیول کارڈ ریجنل ایڈمن POC کو جمع کروائیں۔",
      say: "پھر، آپ کا فیول کارڈ۔ مستقبل میں کارڈ کے کسی بھی ممکنہ غلط استعمال سے بچنے کے لیے اپنا فیول کارڈ ریجنل ایڈمن کے پوائنٹ آف کانٹیکٹ کو جمع کروائیں۔"
    },
    biometric: {
      title: "دفتری نمبر کے لیے بائیو میٹرک",
      text: "اپنے آخری ورکنگ ڈے کے بعد تین ورکنگ دنوں کے اندر قریبی Jazz Experience Centre پر بائیو میٹرک تصدیق کے ذریعے اپنا دفتری نمبر Ex-Employee Package میں تبدیل کروائیں، تاکہ نمبر بلاک نہ ہو۔",
      say: "اور آپ کے دفتری نمبر کے لیے بائیو میٹرک۔ اپنے آخری ورکنگ ڈے کے بعد تین ورکنگ دنوں کے اندر قریبی جاز ایکسپیرینس سینٹر پر بائیو میٹرک تصدیق کے ذریعے اپنا دفتری نمبر ایکس ایمپلائی پیکیج میں تبدیل کروائیں، تاکہ آپ کا نمبر بلاک نہ ہو۔"
    },
    "poc-access-card": {
      title: "ایکسس کارڈ",
      say: "تیسرا مرحلہ: متعلقہ پوائنٹ آف کانٹیکٹ سے رابطہ کریں۔ ایکسس کارڈ کے لیے: نارتھ میں سلیم جبران، سینٹرل میں معظم عباس خان، اور ساؤتھ میں راحیل خان۔ ان کے ای میل اور فون نمبر آپ کی اسکرین پر موجود ہیں۔"
    },
    "poc-fuel-card": {
      title: "فیول کارڈ",
      say: "فیول کارڈ کے لیے: نارتھ میں زیشان حیدر صاحب، سینٹرل میں تصویر احمد صاحب، اور ساؤتھ میں عروج فاطمہ۔ ان کی تفصیلات بھی آپ کی اسکرین پر موجود ہیں۔"
    },
    partners: {
      title: "آف بورڈنگ پارٹنرز",
      say: "آخر میں، آپ کے آف بورڈنگ پارٹنرز فہد فیصل اور محمد اکمل اصغر ہیں۔ ان کے ای میل اور فون نمبر آپ کی اسکرین پر موجود ہیں۔"
    }
  },
  regions: { North: "نارتھ", Central: "سینٹرل", South: "ساؤتھ" },
  pocIntro: "مرحلہ 3: متعلقہ پوائنٹ آف کانٹیکٹ سے رابطہ کریں۔",
  pocSayOne: (thing, region, name) => `آپ کے ${thing} کے لیے، آپ کے ${region} ریجن کے پوائنٹ آف کانٹیکٹ ${name} ہیں۔ ان کا ای میل اور فون نمبر آپ کی اسکرین پر موجود ہے۔`,
  ui: {
    doneEyebrow: "جانے سے پہلے",
    doneLead: "Jazzmin آپ کو آف بورڈنگ کے مراحل ایک ایک کر کے بتائیں گی، اور آخر میں آپ گائیڈ ڈاؤن لوڈ کر سکتے ہیں۔",
    doneCta: "اپنے اگلے لازمی مراحل دیکھیں",
    progress: "آف بورڈنگ گائیڈ",
    items: n => `${n} نکات`,
    nOf: (i, n) => `${n} میں سے ${i}`,
    done: "مکمل",
    doneAria: "مکمل، گائیڈ بند کریں",
    startEyebrow: "آپ کے اگلے لازمی مراحل",
    startCard: "Jazzmin آپ کو ہر مرحلہ بتائیں گی: کام کے آخری دن سے پہلے، کام کے آخری دن، کس سے رابطہ کرنا ہے، اور آپ کے آف بورڈنگ پارٹنرز۔ آخر میں آپ پوری گائیڈ ڈاؤن لوڈ کر سکتے ہیں۔",
    start: "گائیڈ شروع کریں",
    introducing: "Jazzmin گائیڈ کا تعارف کروا رہی ہیں",
    back: "واپس",
    repeat: "دوبارہ سنیں",
    next: "آگے",
    finish: "ختم کریں",
    fromGuide: "آپ کی آف بورڈنگ گائیڈ سے",
    official: "اصل الفاظ (انگریزی)",
    allSet: "آپ تیار ہیں",
    checklist: "آپ کی آف بورڈنگ چیک لسٹ",
    downloadGuide: "آف بورڈنگ گائیڈ ڈاؤن لوڈ کریں (PDF)",
    downloadPdf: "PDF ڈاؤن لوڈ کریں",
    goodbyeEyebrow: "سب مکمل ہو گیا",
    goodbye: "آج اپنا وقت دینے کا شکریہ۔ آپ کا ایگزٹ انٹرویو مکمل ہو گیا ہے اور آپ کے پاس آف بورڈنگ کے مراحل موجود ہیں۔ آگے کے لیے آپ کو بہت سی نیک خواہشات۔"
  }
};

// ---------------------------------------------------------------- Turkish (draft translation)
const TR = {
  title: "Çalışan İşten Ayrılma Rehberi",
  subtitle: "Bir çalışanın artık JazzWorld organizasyonunun bir parçası olmayacağı durumlar için yönergeler",
  intro:
    "Ayrılmadan önce, hiçbir şeyin atlanmaması için işten ayrılma adımlarınızı tek tek anlatayım. Üç adım var, ardından işten ayrılma sorumlularınız. Sonunda rehberin tamamını indirebilirsiniz.",
  end: "Rehberin tamamı bu kadar. Her adım ve iletişim bilgisi yanınızda olsun diye şimdi PDF olarak indirebilirsiniz. Teşekkür ederim, bundan sonrası için her şeyin gönlünüzce olmasını dilerim.",
  sections: {
    before: { label: "Adım 1", title: "Son İş Gününüzden Önce" },
    "last-day": { label: "Adım 2", title: "Son İş Gününüzde" },
    poc: { label: "Adım 3", title: "İlgili POC ile İletişime Geçin" },
    partners: { label: "İşten Ayrılma Sorumluları", title: "İşten Ayrılma Sorumluları" }
  },
  items: {
    "handing-over": {
      title: "Devir Teslim",
      text: "Resmî verilerin OneDrive'a yüklenerek devredilmesi.",
      say: "Birinci adım, son iş gününüzden önce yapmanız gerekenler. İlk olarak, devir teslim. Resmî verilerinizi OneDrive'a yükleyerek devredin."
    },
    "salary-tax": {
      title: "Maaş ve Vergi",
      text: "Maaş bordrolarınızı ve vergi belgelerinizi ileride başvurmak üzere People Hub/People App üzerinden indirin.",
      say: "Sonra, maaş ve vergi. Maaş bordrolarınızı ve vergi belgelerinizi ileride başvurmak üzere People Hub ya da People App üzerinden indirin."
    },
    "expense-claims": {
      title: "Masraf Talepleri",
      text: "Masraflarınızın zamanında ödenmesi için masraf taleplerinizi (sağlık, seyahat veya diğer) People Hub/App üzerinden gönderin.",
      say: "Ardından, masraf talepleri. Masraflarınızın zamanında ödenmesi için sağlık, seyahat veya diğer masraf taleplerinizi People Hub ya da App üzerinden gönderin."
    },
    zakat: {
      title: "Zekât Beyan Formu",
      text: "Nihai hesap kesiminizden zekât kesintisi yapılmaması için Zekât Beyan Formu'nu (Zakat Affidavit) işten ayrılma sorumlunuza teslim edin.",
      say: "Ve zekât beyan formu. Nihai hesap kesiminizden zekât kesintisi yapılmaması için zekât beyan formunu işten ayrılma sorumlunuza teslim edin."
    },
    "employee-card": {
      title: "Çalışan Kartı",
      text: "Nihai hesap kesiminizden herhangi bir kesinti yapılmaması için çalışan kartınızı Bölge Güvenlik POC'sine teslim edin.",
      say: "İkinci adım, son iş gününüz için. İlk olarak, çalışan kartınız. Nihai hesap kesiminizden herhangi bir kesinti yapılmaması için çalışan kartınızı bölge güvenlik irtibat kişisine teslim edin."
    },
    "it-assets": {
      title: "BT Varlıklarının Kaldırılması",
      text: "Yerel BT ekibinin desteğiyle BT varlıklarınızı etki alanından (domain) kaldırın.",
      say: "Sonra, BT varlıklarının kaldırılması. Yerel BT ekibinin desteğiyle BT varlıklarınızı etki alanından kaldırın."
    },
    "fuel-card": {
      title: "Yakıt Kartı",
      text: "Kartın ileride kötüye kullanılmasını önlemek için yakıt kartınızı Bölge İdari İşler POC'sine teslim edin.",
      say: "Ardından, yakıt kartınız. Kartın ileride kötüye kullanılmasını önlemek için yakıt kartınızı bölge idari işler irtibat kişisine teslim edin."
    },
    biometric: {
      title: "Resmî Numara için Biyometrik İşlem",
      text: "Numaranızın bloke edilmemesi için son iş gününüzden sonraki üç iş günü içinde en yakın Jazz Experience Centre'da biyometrik doğrulama ile resmî numaranızı Ex-Employee Package'a dönüştürün.",
      say: "Ve resmî numaranız için biyometrik işlem. Numaranızın bloke edilmemesi için son iş gününüzden sonraki üç iş günü içinde en yakın Jazz Experience Centre'da biyometrik doğrulama ile resmî numaranızı Ex-Employee Package'a dönüştürün."
    },
    "poc-access-card": {
      title: "Giriş Kartı",
      say: "Üçüncü adım: ilgili irtibat kişisiyle iletişime geçin. Giriş kartınız için: Kuzey'de Saleem Jibran, Merkez'de Moazzam Abbas Khan ve Güney'de Raheel Khan. E-posta adresleri ve telefon numaraları ekranınızda."
    },
    "poc-fuel-card": {
      title: "Yakıt Kartı",
      say: "Yakıt kartınız için: Kuzey'de Zeeshan Haider Bey, Merkez'de Tasveer Ahmad Bey ve Güney'de Urooj Fatima Hanım. Bilgileri ekranınızda."
    },
    partners: {
      title: "İşten Ayrılma Sorumluları",
      say: "Son olarak, işten ayrılma sorumlularınız Fahad Faisal ve Muhammad Akmal Asghar. E-posta adresleri ve telefon numaraları ekranınızda."
    }
  },
  regions: { North: "Kuzey", Central: "Merkez", South: "Güney" },
  pocIntro: "Adım 3: İlgili irtibat kişisiyle iletişime geçin.",
  pocSayOne: (thing, region, name) => `${thing} için ${region} bölgesindeki irtibat kişiniz ${name}. E-posta adresi ve telefon numarası ekranınızda.`,
  ui: {
    doneEyebrow: "Ayrılmadan önce",
    doneLead: "Jazzmin işten ayrılma adımlarınızı tek tek anlatacak; sonunda rehberi indirebilirsiniz.",
    doneCta: "Sonraki zorunlu adımlarınızı görün",
    progress: "İşten ayrılma rehberi",
    items: n => `${n} madde`,
    nOf: (i, n) => `${i} / ${n}`,
    done: "Tamam",
    doneAria: "Tamam, rehberi kapat",
    startEyebrow: "Sonraki zorunlu adımlarınız",
    startCard: "Jazzmin her adımı anlatacak: son iş gününüzden önce, son iş gününüzde, kiminle iletişime geçeceğiniz ve işten ayrılma sorumlularınız. Sonunda rehberin tamamını indirebilirsiniz.",
    start: "Rehberi başlat",
    introducing: "Jazzmin rehberi tanıtıyor",
    back: "Geri",
    repeat: "Tekrarla",
    next: "İleri",
    finish: "Bitir",
    fromGuide: "İşten ayrılma rehberinizden",
    official: "Resmî metin (İngilizce)",
    allSet: "Her şey hazır",
    checklist: "İşten ayrılma kontrol listeniz",
    downloadGuide: "İşten ayrılma rehberini indir (PDF)",
    downloadPdf: "PDF'yi indir",
    goodbyeEyebrow: "Hepsi bu kadar",
    goodbye: "Bugün zaman ayırdığınız için teşekkür ederiz. Çıkış görüşmeniz tamamlandı ve işten ayrılma adımlarınız elinizde. Bundan sonrası için en iyi dileklerimizle."
  }
};

// The guide's structure, the same in every language (contacts exactly as in the PDF).
const STRUCTURE = [
  { key: "before", items: ["handing-over", "salary-tax", "expense-claims", "zakat"] },
  { key: "last-day", items: ["employee-card", "it-assets", "fuel-card", "biometric"] },
  {
    key: "poc",
    items: [
      {
        key: "poc-access-card",
        contacts: [
          { region: "North", name: "Saleem Jibran", email: "saleem.malik@jazz.com.pk", phone: "+92-301-1112303" },
          { region: "Central", name: "Moazzam Abbas Khan", email: "moazzam.khan@jazz.com.pk", phone: "+92 301 8460288" },
          { region: "South", name: "Raheel Khan", email: "raheel.khan@jazz.com.pk", phone: "+92 302 8232864" }
        ]
      },
      {
        key: "poc-fuel-card",
        contacts: [
          { region: "North", name: "Mr. Zeeshan Haider", email: "zeeshan.haider2@jazz.com.pk", phone: "+92 306 5201234" },
          { region: "Central", name: "Mr. Tasveer Ahmad", email: "tasveer.ahmad@jazz.com.pk", phone: "+92 301 8470007" },
          { region: "South", name: "Urooj Fatima", email: "urooj.fatima@jazz.com.pk", phone: "+92 302 8764612" }
        ]
      }
    ]
  },
  {
    key: "partners",
    items: [
      {
        key: "partners",
        contacts: [
          { name: "Fahad Faisal", email: "fahad.faisal1@jazz.com.pk", phone: "+92-307-1583140" },
          { name: "Muhammad Akmal Asghar", email: "akmal.asghar@jazz.com.pk", phone: "+92-303-5423333" }
        ]
      }
    ]
  }
];

const LANGS = { en: EN, ur: UR, tr: TR };

/** The guide in one language: sections, the one-at-a-time slides, and the screen labels.
    For Urdu and Turkish each card also carries the PDF's exact English as `official`. */
export function guideFor(lang, region) {
  const L = LANGS[lang] || EN;
  const translated = L !== EN;
  // The employee's region (from Nucleus HR). When known, the POC section shows and
  // speaks only their regional contact; unknown falls back to all regions as before.
  const reg = ["North", "Central", "South"].includes(region) ? region : "";
  const sections = STRUCTURE.map(sec => {
    const items = sec.items.map((raw, idx) => {
      const it = typeof raw === "string" ? { key: raw } : raw;
      const words = L.items[it.key];
      let contacts = it.contacts || null;
      let say = words.say;
      if (contacts) {
        // Keep region-less contacts (e.g. off-boarding partners); filter the rest.
        const filtered = reg ? contacts.filter(c => !c.region || c.region === reg) : contacts;
        contacts = filtered.map(c => ({ ...c, regionLabel: c.region ? L.regions[c.region] : null }));
        // One regional contact → say only that one, not all three regions.
        const one = reg ? filtered.find(c => c.region === reg) : null;
        if (one) {
          say = (sec.key === "poc" && idx === 0 ? `${L.pocIntro} ` : "") +
            L.pocSayOne(words.title, L.regions[reg] || reg, one.name);
        }
      }
      return {
        key: it.key,
        title: words.title,
        text: words.text || null,
        official: translated ? EN.items[it.key].text || null : null,
        say,
        contacts
      };
    });
    return { key: sec.key, ...L.sections[sec.key], items };
  });
  return {
    lang: LANGS[lang] ? lang : "en",
    title: L.title,
    subtitle: L.subtitle,
    intro: L.intro,
    end: L.end,
    ui: L.ui,
    sections,
    slides: sections.flatMap(section => section.items.map(item => ({ ...item, section })))
  };
}
