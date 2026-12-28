import { describe, expect, it } from "vitest";
import {
  eligibilityContext,
  jobNeed,
  judgeEligibility,
  parseEligibility,
  quoteFound,
  readEligibilityFacts,
} from "../src/lib/eligibility.js";
import { countrySentenceForms } from "../src/lib/geo/country-forms.js";
import { foldText } from "../src/lib/geo/fold.js";
import type { Profile } from "../src/lib/profile-store.js";
import { refusesSponsorship } from "../src/lib/quote-evidence.js";
import { isInAnotherLanguage } from "../src/lib/text-language.js";
import {
  ENGLISH_SENTENCE_WORDS,
  EXCEPTION_WORDS,
  OTHER_LANGUAGE_WORDS,
  SPONSORSHIP_REFUSAL_WORDS,
} from "../src/lib/world-words.js";

// Review A, finding 6: quotes in other languages lost the facts they back.

const INDIAN = eligibilityContext({
  location: { visa_status: "Indian citizen", country: "India" },
} as Profile);
const GERMAN = eligibilityContext({
  location: { visa_status: "German citizen", country: "Germany" },
} as Profile);

function factsFrom(jd: string, lines: { sponsorship?: string; remote?: string }) {
  const report = [
    "## ELIGIBILITY",
    `SPONSORSHIP: ${lines.sponsorship ?? "UNKNOWN — none"}`,
    "WORK_AUTHORIZATION: NONE — none",
    "MIN_YEARS: NONE — none",
    "CLEARANCE: NO — none",
    `REMOTE_SCOPE: ${lines.remote ?? "NOT_REMOTE — none"}`,
    "LANGUAGES: NONE — none",
  ].join("\n");
  const facts = parseEligibility(report, `About us. ${jd} Apply now.`);
  if (facts === null) throw new Error("no facts");
  return facts;
}

describe("a quote in a script without spaces", () => {
  it.each([
    ["Japanese", "日本国内在住の方のみ応募可能"],
    ["Chinese", "本职位不提供工作签证担保"],
    ["Korean", "비자스폰서십은제공하지않습니다"],
    ["Thai", "ต้องมีใบอนุญาตทำงานในประเทศไทย"],
  ])("is found in %s", (_, quote) => {
    expect(quoteFound(quote, `説明 ${quote}。`)).toBe(true);
    expect(quoteFound(`${quote}。`, `説明 ${quote}`)).toBe(true);
    expect(quoteFound(quote, "日本 別の文 签证 비자 งาน")).toBe(false);
  });

  it.each([
    ["Japanese", "ビザのサポートはありません", "ビザのサポートは\nありません"],
    [
      "Japanese, after a comma",
      "現在、ビザのサポートはありません",
      "現在、\r\n  ビザのサポートはありません",
    ],
    ["Chinese", "本职位不提供工作签证担保", "本职位不提供工作\n签证担保"],
    ["Chinese beside Latin letters", "需要具备H1B签证担保资格", "需要具备 H1B\n签证担保资格"],
    ["Korean", "비자 스폰서십은 제공하지 않습니다", "비자 스폰서십은 제공하\n지 않습니다"],
    ["Thai", "บริษัทไม่สนับสนุนวีซ่าทำงาน", "บริษัทไม่สนับสนุน\nวีซ่าทำงาน"],
  ])("is found across a line break in %s", (_, joined, broken) => {
    expect(quoteFound(joined, `はじめに。${broken}。以上`)).toBe(true);
    expect(quoteFound(broken, `はじめに。${joined}。以上`)).toBe(true);
  });

  it("is read across a line break too", () => {
    expect(refusesSponsorship("ビザのサポ\nートはありません")).toBe(true);
    const quote = "日本国\n内在住の方に限る勤務";
    const facts = factsFrom(quote, { remote: `Japan — "${quote.replace("\n", " ")}"` });
    expect(facts.remoteScope.quote).not.toBeNull();
  });

  it("still needs its spaces in other scripts", () => {
    expect(quoteFound("no visa sponsorship", "no visasponsorship")).toBe(false);
  });

  it.each([
    ["ประเทศไทย"],
    ["สิงคโปร์"],
    ["ประเทศสิงคโปร์"],
    ["ニュージーランド"],
    ["アラブ首長国連邦"],
    ["阿拉伯联合酋长国"],
  ])("isn't a country's name alone: %s", (name) => {
    expect(quoteFound(name, `勤務地 ${name}。`)).toBe(false);
  });

  it("counts a short Thai sentence, whose vowel and tone marks aren't letters", () => {
    expect(quoteFound("ไม่สนับสนุนวีซ่า", "บริษัท ไม่สนับสนุนวีซ่า")).toBe(true);
    expect(quoteFound("วีซ่าทำงาน", "ต้องมี วีซ่าทำงาน")).toBe(false);
  });

  it("needs 8 letters of that script, or 8 characters over 2 words", () => {
    expect(quoteFound("日本国内在住", "日本国内在住の方")).toBe(false);
    expect(quoteFound("日本。。。。。。語", "日本。。。。。。語")).toBe(false);
    expect(quoteFound("Arbeitserlaubnis", "Arbeitserlaubnis erforderlich")).toBe(false);
    expect(quoteFound("Visum nötig", "Ein Visum nötig")).toBe(true);
  });
});

describe("refusesSponsorship", () => {
  it.each([
    ["German", "Wir können leider kein Visum sponsern und keine Visa-Unterstützung anbieten."],
    ["German", "Visa-Sponsoring ist leider nicht möglich"],
    ["French", "Nous ne sommes pas en mesure de parrainer un visa de travail"],
    ["French", "Pas de sponsoring de visa pour ce poste"],
    ["Spanish", "No ofrecemos patrocinio de visado; se requiere permiso de trabajo en España"],
    ["Spanish", "Patrocinio de visa: no disponible"],
    ["Portuguese", "Não oferecemos patrocínio de visto"],
    ["Italian", "Non offriamo la sponsorizzazione del visto"],
    ["Dutch", "Wij kunnen helaas geen visum sponsoren"],
    ["Polish", "Nie oferujemy sponsorowania wizy"],
    ["Swedish", "Vi erbjuder tyvärr inte visumsponsring"],
    ["Norwegian", "Vi tilbyr ikke visumsponsing"],
    ["Danish", "Vi tilbyder ikke visumsponsorering"],
    ["Finnish", "Emme tarjoa viisumisponsorointia"],
    ["Czech", "Nenabízíme vízové sponzorství"],
    ["Turkish", "Vize sponsorluğu sağlamıyoruz"],
    ["Russian", "Мы не предоставляем визовую поддержку"],
    ["Ukrainian", "Ми не надаємо візову підтримку"],
    ["Arabic", "لا نقدم كفالة التأشيرة"],
    ["Hebrew", "איננו מציעים חסות לוויזה"],
    ["Indonesian", "Kami tidak menyediakan sponsor visa"],
    ["Vietnamese", "Công ty không hỗ trợ visa"],
    ["Japanese", "就労ビザのスポンサーはできません。日本での就労資格が必要です。"],
    ["Chinese", "本职位不提供工作签证担保"],
    ["Traditional Chinese", "本職位不提供工作簽證擔保"],
    ["Korean", "비자 스폰서십은 제공하지 않습니다"],
    ["Thai", "บริษัทไม่สนับสนุนวีซ่า"],
  ])("reads a refusal in %s: %s", (_, quote) => {
    expect(refusesSponsorship(quote)).toBe(true);
  });

  it.each([
    "Visa-Sponsoring ist kein Problem",
    "Wir bieten Visa-Sponsoring an, aber keinen Firmenwagen",
    "Wir bieten nicht nur Visa-Sponsoring, sondern auch Umzugshilfe",
    "Leider keine Umzugshilfe; Visa-Sponsoring möglich",
    "Visa-Unterstützung ist nicht ausgeschlossen",
    "N'hésitez pas à postuler, nous offrons le parrainage de visa",
    "Nous offrons le parrainage de visa, dont les frais",
    "Pas d'aide au déménagement mais parrainage de visa possible",
    "Ofrecemos patrocinio de visa, no importa tu país",
    "No ofrecemos reubicación, pero sí patrocinio de visa",
    "Ofrecemos patrocinio de visa. No se ofrece coche de empresa",
    "Oferecemos patrocínio de visto, mas não oferecemos carro",
    "Oferecemos patrocínio de visto no Brasil",
    "Offriamo sponsorizzazione del visto, nessuna auto aziendale",
    "Wij bieden visumsponsoring, maar geen leaseauto",
    "Oferujemy sponsorowanie wizy, ale nie zapewniamy samochodu",
    "Vi erbjuder visumsponsring men ingen flytthjälp",
    "Предоставляем визовую поддержку, релокацию не предлагаем",
    "ビザサポートあり、引越し手当はありません",
    "ビザサポートが不可欠な方も歓迎",
    "提供工作签证担保,不提供搬迁补助",
    "비자 지원 제공, 이사 비용은 지원하지 않습니다",
    "비자 지원에 제한이 없습니다",
  ])("never reads an offer as a refusal: %s", (quote) => {
    expect(refusesSponsorship(quote)).toBe(false);
  });

  // Whole-branch review, B2: offers and work-permit requests that read as refusals.
  it.each([
    // applicants who can't show a permit, and visa holders who can't apply
    "无法提供工作许可的申请人将不予考虑",
    "不能提供工作签证者请勿投递",
    "无法提供工作签证者，恕不录用",
    "无法提供工作许可，请勿投递",
    "無法提供工作許可者請勿投遞",
    "不能提供工作簽證者，恕不受理",
    "관광비자 지원 불가 (취업비자 소지자만 지원 가능)",
    "학생 비자 지원 불가, 취업비자 소지자는 환영합니다",
    "해당 비자 지원 불가",
    // offers to people without a visa
    "Bewerber ohne Arbeitsvisum sponsern wir gerne",
    "Auch Kandidaten ohne Visum sponsern wir",
    "Ohne Visum? Sponsern wir gern",
    "Kandidaten zonder werkvisum sponsoren wij graag",
    "Kein Visum sponsern zu müssen ist kein Kriterium",
    "Vous êtes sans parrainage de visa ? Contactez-nous",
    "Candidatos sin patrocinio de visa son bienvenidos",
    "มีวีซ่าหรือไม่ สนับสนุนวีซ่าให้",
    "คุณมีใบอนุญาตทำงานหรือไม่ สนับสนุนวีซ่าให้ทุกคน",
    "Có visa hay không hỗ trợ visa đều được",
    "비자 지원은 불가피한 경우를 제외하고 모두 제공합니다",
    "有无签证支持均可",
    "没有签证担保名额限制",
    "没有签证担保也可以申请",
    "ビザサポートなしでも応募できます",
    // a refusal of something about the support, not of the support
    "Keine Visa-Sponsoring-Gebühren",
    "Kein Visa-Sponsoring Limit",
    "No ofrecemos patrocinio de visa a precio de costo, es gratis",
    "Aucun parrainage de visa refusé à ce jour",
    "Nie ma sponsorowania wizy bez umowy",
    "Vize sponsorluğu yok denemez",
    "ビザサポート不可欠な方も歓迎",
    // a refusal with an exception, or limited to some
    "Kein Visa-Sponsoring, außer für Senior-Positionen",
    "Kein Visa-Sponsoring. Ausnahmen sind möglich",
    "Pas de sponsoring de visa sauf pour les CDI",
    "Para prácticas, no ofrecemos patrocinio de visa",
    "Für Praktika kein Visa-Sponsoring",
    "不提供签证担保，高级职位除外",
    // a question
    "Kein Visa-Sponsoring?",
    "Công ty không hỗ trợ visa?",
    "ビザサポートなし？",
  ])("never reads an offer or a permit request as a refusal: %s", (quote) => {
    expect(refusesSponsorship(quote)).toBe(false);
  });

  it.each([
    "Apoyo con la visa, no necesitas experiencia",
    "Damos visa, no importa tu nacionalidad",
    "Ayuda con tu visa: no te preocupes",
    "Visa incluida, no se requiere inglés",
    "Sponsor de visa, no te lo pierdas",
    "Visa sí, no hay ayuda de vivienda",
    "Contar con visa americana vigente, no indispensable",
    "¿No tienes visa? Te patrocinamos",
    "No patrocinamos visas de turista",
    "Clientes como Visa e Mastercard no portfólio",
    "Damos sponsorship de visto no Canadá",
    "Visa sponsorship no Canadá e em Portugal",
    "Somos sponsor no Reino Unido",
    "Ajudamos com o visa no Brasil",
    "Sponsorizziamo il tuo visto, no problem",
    "Visa sponsorship inclusa, no esperienza richiesta",
    "Vi tilbyr visa sponsorship. Kontakt jobb@firma.no",
    "Vi tilbyr visa sponsorship, se firma.no for mer",
    "We offer visa sponsorship. Contact jobs@firma.no",
    "Vi tilbyr visa sponsorship. Les mer på firma.no",
    "Offriamo visa sponsorship, trasferimento no.",
    "Ofrecemos patrocinio de visa; reubicación no.",
    "Ofrecemos visa sponsorship. Viajes: no.",
    "Patrocinamos tu visa, cómo no.",
    "¿Necesitas visa? No. Nosotros te la tramitamos",
  ])("doesn't take another language's 'no' for an English refusal: %s", (quote) => {
    expect(refusesSponsorship(quote)).toBe(false);
  });

  it.each([
    "Wir sponsern derzeit keine Visa",
    "Visa-Sponsoring bieten wir nicht an",
    "Visa-Sponsoring: Nein",
    "Nous ne pouvons actuellement pas parrainer de visa",
    "Nous n'offrons pas de sponsoring de visa",
    "Actualmente, no ofrecemos patrocinio de visa",
    "Patrocinio de visa: no",
    "Wij sponsoren momenteel geen visa",
    "Vi kan i øjeblikket ikke sponsorere visum",
    "Vi kan dessverre ikke tilby visumsponsing",
    "Визовой поддержки нет",
    "ビザスポンサーは出来ません",
    "ビザサポートは対象外です",
    "签证担保：不提供",
    "公司不赞助签证",
    "公司不贊助簽證",
    "我们无法提供工作签证",
    "ไม่มีสปอนเซอร์วีซ่า",
  ])("reads a plain refusal, whatever small words it holds: %s", (quote) => {
    expect(refusesSponsorship(quote)).toBe(true);
  });

  it.each(["Kein Visa-Sponsoring nötig", "Kein Visum erforderlich", "无需签证担保"])(
    "doesn't read 'not needed' as a refusal: %s",
    (quote) => {
      expect(refusesSponsorship(quote)).toBe(false);
    },
  );

  it.each([
    "We offer visa sponsorship but do not offer relocation",
    "We offer visa sponsorship; no company car",
    "No relocation, visa sponsorship offered",
    "We will sponsor visas. A degree is required.",
  ])("reads an English offer beside another refusal: %s", (quote) => {
    expect(refusesSponsorship(quote)).toBe(false);
  });

  it.each([
    "We do not, at this time, offer visa sponsorship",
    "We offer visa sponsorship but not for this role",
    "Visa sponsorship is available, but not at this time for this position",
    "We do not offer relocation, or provide visa sponsorship",
    "Must be authorized to work in the US; we cannot sponsor",
    "No visa sponsorship, San José or El Paso",
    "Las Vegas - no visas",
    "Visa sponsorship: no (San José, CA)",
    "Visa sponsorship available? No.",
    // beside a name that is a word in another language
    "Sponsorship available: No. Contact: Tu Nguyen",
    "Sponsorship available: No. Client: Con Edison",
    "Sponsorship available: No. Event: Comic-Con",
    "Con Edison | Sponsorship: No | Hybrid",
    "H-1B sponsorship: No; Contact: Tu Nguyen",
    "No C2C or visa sponsorship",
    "dont sponsor visas",
    "Visa sponsorship is offered; however, remote roles are not eligible",
  ])("still reads an English refusal: %s", (quote) => {
    expect(refusesSponsorship(quote)).toBe(true);
  });

  it("blocks someone who needs a sponsor, and only them", () => {
    const quote = "Wir können leider kein Visum sponsern";
    const facts = factsFrom(`${quote}.`, { sponsorship: `NO — "${quote}"` });
    expect(facts.sponsorship).toEqual({ value: "no", quote });
    expect(judgeEligibility(facts, INDIAN, "Berlin, Germany").status).toBe("blocked");
    expect(judgeEligibility(facts, GERMAN, "Berlin, Germany").status).toBe("ok");
  });
});

describe("a remote limit quoted in another language", () => {
  it.each([
    ["Germany", "Homeoffice innerhalb Deutschlands möglich"],
    ["Poland", "Praca zdalna wyłącznie z terenu Polski"],
    ["Austria", "Arbeiten aus ganz Österreich, Teil Österreichs"],
    ["Switzerland", "Arbeitsort: überall in der Schweiz"],
    ["Czech Republic", "Práce z domova v rámci České republiky"],
    ["Norway", "Hjemmekontor innenfor Norges grenser"],
    ["Finland", "Etätyö mahdollinen kaikkialla Suomessa"],
    ["Hungary", "Távmunka Magyarországon belül"],
    ["Russia", "Удалённая работа только на территории России"],
    ["Ukraine", "Віддалена робота лише в межах України"],
    ["Israel", "עבודה מהבית בישראל בלבד"],
    ["Egypt", "العمل عن بعد للمقيمين بمصر فقط"],
    ["Japan", "フルリモート勤務可（日本国内在住の方に限る）"],
    ["South Korea", "한국에서 거주하는 분만 재택근무 가능"],
    ["China", "仅限中国境内远程办公人员"],
  ])("names %s in a sentence", (country, quote) => {
    const facts = factsFrom(quote, { remote: `${country} — "${quote}"` });
    expect(facts.remoteScope).toEqual({ value: [country], quote });
    expect(judgeEligibility(facts, INDIAN, "Remote").status).toBe("blocked");
  });

  it("doesn't find a country inside another country's name", () => {
    const quote = "仅限印度尼西亚境内远程办公";
    expect(factsFrom(quote, { remote: `India — "${quote}"` }).remoteScope.quote).toBeNull();
    expect(factsFrom(quote, { remote: `Indonesia — "${quote}"` }).remoteScope.quote).toBe(quote);
  });

  // Whole-branch review, B1: words that hold a country's name without naming the place.
  const NOT_A_PLACE: ReadonlyArray<[string, string]> = [
    // a language
    ["Japan", "日本語ネイティブレベルの方"],
    ["Japan", "ビジネスレベルの日本語力をお持ちの方"],
    ["China", "中国語ネイティブレベルの方"],
    ["China", "中国語と英語が堪能な方歓迎"],
    ["Taiwan", "台湾華語が話せる方を歓迎"],
    ["Thailand", "สื่อสารภาษาไทยได้ดี"],
    ["South Korea", "한국어 능통자 우대합니다"],
    ["Finland", "Erinomainen suomen kielen taito"],
    ["Finland", "Suomen ja englannin kieli sujuvasti"],
    ["Finland", "Suomi äidinkielenä tai vastaava"],
    ["Sweden", "Ruotsi ja englanti eduksi"],
    ["Poland", "Język polski na poziomie C1"],
    ["Poland", "Polski i angielski na poziomie B2"],
    ["Poland", "Kontakt z klientem po polsku"],
    ["Poland", "Polska och svenska i tal och skrift"],
    ["Estonia", "Väga hea eesti keele oskus"],
    ["Estonia", "Eesti keel kõrgtasemel"],
    ["Netherlands", "Vloeiend Nederlands en Engels"],
    ["Japan", "Kennis van Japans is een plus"],
    ["Italy", "Vous parlez italien et anglais"],
    ["Italy", "Italien et anglais courants"],
    ["Italy", "Français, Italien et Anglais courants"],
    ["Indonesia", "Indonésien courant exigé"],
    ["Indonesia", "Fasih berbahasa Indonesia dan Inggris"],
    ["Japan", "Menguasai bahasa Jepang tingkat N2"],
    ["South Korea", "Thành thạo tiếng Hàn Quốc"],
    ["Japan", "Japán nyelvtudás előny"],
    ["Romania", "Sujuva romania ja englanti"],
    // a nationality
    ["Japan", "日本最大級の求人サイトを運営"],
    ["Japan", "日本酒が好きな方歓迎です"],
    ["China", "中国企业工作经验者优先考虑"],
    ["South Korea", "한국 기업에서 일한 경험"],
    ["Czech Republic", "Stabilní česká společnost"],
    ["Czech Republic", "Česká společnost s tradicí"],
    ["Czech Republic", "Česko-německý tým vývojářů"],
    ["Germany", "Německá společnost s tradicí"],
    ["Slovakia", "Slovenská spoločnosť s tradíciou"],
    ["Croatia", "Vodeća hrvatska tvrtka"],
    ["Croatia", "Hrvatska tvrtka s tradicijom"],
    ["Estonia", "Eesti ettevõte pika ajalooga"],
    ["Finland", "Suomen johtava ohjelmistotalo"],
    ["Argentina", "Knowledge of Argentine tax law"],
    ["Argentina", "Una empresa argentina en crecimiento"],
    ["Argentina", "EMPRESA ARGENTINA LÍDER"],
    ["China", "Trato con clientela china"],
    ["Switzerland", "Experience with Swiss private banking"],
    ["Switzerland", "Fluent Swiss German is a plus"],
    ["Switzerland", "Allemand et suisse allemand courants"],
    ["Philippines", "Filipina and Asian cuisine"],
    ["Japan", "Bekerja di perusahaan Jepang ternama"],
    // a product, a company or a unit
    ["United Kingdom", "Laptop with 16 GB of RAM"],
    ["United Kingdom", "Process 500 GB per day of logs"],
    ["UK", "Datasets of 100GB and more"],
    ["GB", "Laptop, 16 GB RAM"],
    ["GB", "Laptop with 16-GB memory"],
    ["GB", "Datasets of 100GB and more"],
    ["United Kingdom", "GB applicants only"],
    ["Switzerland", "Projets chez Credit Suisse"],
    ["Guernsey", "Company jerseys and guernseys"],
    // a word that is a country's name in capitals
    ["Togo", "Кроме того, гибкий график"],
    ["United States", "El equipo usa Python y Go"],
  ];

  it.each(NOT_A_PLACE)(
    "isn't proved by a quote that isn't about the place: %s, %s",
    (country, quote) => {
      const { remoteScope } = factsFrom(quote, { remote: `${country} — "${quote}"` });
      expect(remoteScope.quote).toBeNull();
      const facts = factsFrom(quote, { remote: `${country} — "${quote}"` });
      expect(judgeEligibility(facts, INDIAN, "Remote").status).not.toBe("blocked");
    },
  );

  it.each([
    ["Poland", "Praca zdalna, cała Polska"],
    ["Poland", "Zatrudniamy na terytorium Polski"],
    ["Poland", "Praca zdalna z Polski"],
    ["Germany", "Praca zdalna z Niemiec"],
    ["Germany", "Homeoffice, Deutschland"],
    ["Czech Republic", "Práce na dálku z celého Česka"],
    ["Germany", "Práce na dálku z Německa"],
    ["Slovakia", "Práca na diaľku na Slovensku"],
    ["Slovakia", "Práca z domu zo Slovenska"],
    ["Croatia", "Rad od kuće iz Hrvatske"],
    ["Croatia", "Rad na daljinu u cijeloj Hrvatskoj"],
    ["Estonia", "Kaugtöö kogu Eesti piires"],
    ["Estonia", "Kaugtöö ainult Eestis"],
    ["Finland", "Etätyö Suomen rajojen sisällä"],
    ["Finland", "Etätyö, koko Suomi"],
    ["Italy", "Homeoffice nur in Italien möglich"],
    ["Italy", "Distansarbete från Italien"],
    ["Switzerland", "Télétravail depuis la Suisse"],
    ["Argentina", "Télétravail depuis l'Argentine"],
    ["Argentina", "Trabajo a distancia desde Argentina"],
    ["Japan", "Kerja jarak jauh dari Jepang"],
    ["Indonesia", "Kerja dari rumah di Indonesia"],
    ["Vietnam", "Làm việc từ xa tại Việt Nam"],
    ["Japan", "日本国内からのリモート勤務"],
    ["Japan", "日本に在住している方が対象"],
    ["China", "必须在中国大陆远程办公"],
    ["China", "僅限中國大陸地區遠端工作"],
    ["Taiwan", "僅限台灣境內遠端工作人員"],
    ["South Korea", "한국 거주자만 재택근무 가능"],
    ["South Korea", "대한민국 내에서 재택근무"],
    ["Thailand", "ทำงานจากที่บ้านในประเทศไทยเท่านั้น"],
    ["Thailand", "ทำงานทางไกลได้ทั่วไทยเท่านั้น"],
    ["United States", "Trabajo a distancia solo en USA"],
    ["India", "open to india applicants"],
    ["GB", "GB applicants only"],
    ["GB", "Applicants from G.B. only"],
    ["Argentina", "OPEN TO ARGENTINA APPLICANTS"],
  ])("is proved by the country's name or its place form: %s, %s", (country, quote) => {
    const facts = factsFrom(quote, { remote: `${country} — "${quote}"` });
    expect(facts.remoteScope).toEqual({ value: [country], quote });
  });

  const UNREAD = "Homeoffice nur mit Wohnsitz im Inland möglich";

  it("stays a limit without a country when the quote names none", () => {
    const facts = factsFrom(UNREAD, { remote: `Germany — "${UNREAD}"` });
    expect(facts.remoteScope).toEqual({ value: ["Germany"], quote: null, unread: true });
    expect(judgeEligibility(facts, INDIAN, "Remote").status).toBe("check");
    expect(judgeEligibility(facts, GERMAN, "Remote").status).toBe("ok");
    expect(jobNeed(facts, INDIAN, "Remote").need).toBe("unknown");
  });

  // Whole-branch review, B4: limits that name no country and were dropped, so the job read as ok.
  it.each([
    ["Germany", "Wohnsitz in der BRD zwingend"],
    ["Germany", "Mobiles Arbeiten im Inland"],
    ["Germany", "Arbeiten im gesamten Bundesgebiet"],
    ["Germany", "Mobiles Arbeiten im Team, bundesgebietsweit, Wohnsitz hier"],
    ["France", "Travail depuis le territoire national"],
    ["Spain", "Solo candidatos del territorio nacional"],
    ["Italy", "Smart working sul territorio nazionale"],
    ["Italy", "Lavorare sul territorio nazionale"],
    ["Netherlands", "Woonachtig in Randstad"],
    ["Poland", "Praca z dowolnego miejsca w kraju"],
    ["Sweden", "Arbeta hemma för hela landet"],
    ["Denmark", "Hjemmearbejde i hele landet"],
    ["Norway", "Hjemmekontor i hele landet"],
    ["Czech Republic", "Práce z domova po celé republice"],
    ["Czech Republic", "Home office v cele CR"],
    ["Indonesia", "Kerja dari rumah di seluruh nusantara"],
    ["Romania", "Lucru de acasa in toata tara"],
    ["Hungary", "Csak itteni lakohely eseten"],
    ["Croatia", "Rad na daljinu unutar granica"],
    ["Estonia", "Ainult kohalik kaugtoo"],
    ["Turkey", "Evden calisma, yurt genelinde"],
  ])("stays a limit in %s: %s", (country, quote) => {
    const facts = factsFrom(quote, { remote: `${country} — "${quote}"` });
    expect(facts.remoteScope).toEqual({ value: [country], quote: null, unread: true });
    expect(judgeEligibility(facts, INDIAN, "Remote").status).toBe("check");
  });

  // H1 review, Important 2: short limits that name the country without a word that makes it a place.
  it.each([
    ["Finland", "Vain Suomi"],
    ["Finland", "Sijainti: Suomi"],
    ["Croatia", "Lokacija: Hrvatska"],
    ["Croatia", "Samo za Hrvatsku"],
    ["Switzerland", "Lieu de travail: Suisse"],
    ["Poland", "Rezydencja podatkowa: Polska"],
    ["Estonia", "Asukoht: Eesti"],
    ["Slovakia", "Rezidenti Slovenska"],
    ["Italy", "Einsatzort Italien"],
    ["Argentina", "SOLO ARGENTINA"],
    ["India", "SOLO INDIA"],
  ])("asks when a quote may name the country: %s, %s", (country, quote) => {
    const facts = factsFrom(quote, { remote: `${country} — "${quote}"` });
    expect(facts.remoteScope).toEqual({ value: [country], quote: null, unread: true });
    const mexican = eligibilityContext({
      location: { visa_status: "Mexican citizen", country: "Mexico" },
    } as Profile);
    expect(judgeEligibility(facts, mexican, "Remote").status).toBe("check");
  });

  it.each([
    ["Ireland", "Northern Ireland clients"],
    ["Guinea", "Papua New Guinea project"],
    ["Sudan", "South Sudan mission"],
    ["Samoa", "American Samoa office"],
    ["Switzerland", "Swiss watch industry"],
    ["Switzerland", "Credit Suisse account team"],
    ["Argentina", "Argentine tax law"],
    ["Somalia", "Somali interpreter"],
    ["Philippines", "Filipina caregiver community"],
    ["United Kingdom", "Laptop, 16 GB RAM"],
    ["China", "Fine china sales"],
  ])("still drops an English quote that isn't about %s: %s", (country, quote) => {
    const { remoteScope } = factsFrom(quote, { remote: `${country} — "${quote}"` });
    expect(remoteScope).toEqual({ value: "not_remote", quote: null });
  });

  it("keeps the mark in storage", () => {
    const facts = factsFrom(UNREAD, { remote: `Germany — "${UNREAD}"` });
    expect(readEligibilityFacts(JSON.parse(JSON.stringify(facts)))).toEqual(facts);
  });

  it("never blocks on an unread limit, even beside a refusal to sponsor", () => {
    const refusal = "Kein Visa-Sponsoring";
    const facts = factsFrom(`${UNREAD}. ${refusal}.`, {
      sponsorship: `NO — "${refusal}"`,
      remote: `Germany — "${UNREAD}"`,
    });
    expect(judgeEligibility(facts, INDIAN, "Remote").status).toBe("check");
  });

  it("still drops an English quote about something else", () => {
    const quote = "5+ years of backend experience";
    expect(factsFrom(quote, { remote: `Germany — "${quote}"` }).remoteScope).toEqual({
      value: "not_remote",
      quote: null,
    });
  });
});

describe("isInAnotherLanguage", () => {
  it.each([
    "Homeoffice innerhalb der EU",
    "Nur für Bewerber",
    "日本国内在住の方のみ",
    "Télétravail possible",
  ])("is true for %s", (text) => expect(isInAnotherLanguage(text)).toBe(true));
  it.each([
    "Based in San José with our team",
    "Los Angeles, Del Mar or Las Vegas",
    "Open to US residents",
    "San José office",
    "Life at Nestlé",
    "résumé needed",
    "Distributed systems",
    "Rio Grande do Sul office",
    "Residence in Fond du Lac",
    "Notre Dame graduates",
    "Van der Waals forces",
    "Fluent in Dari",
    "EST, IST or CET hours",
    "TODO lists and IM",
    "Big Sur, CA",
  ])("is false for %s", (text) => expect(isInAnotherLanguage(text)).toBe(false));
});

describe("the word lists", () => {
  it("are stored folded", () => {
    const words = [
      ...SPONSORSHIP_REFUSAL_WORDS.flatMap((language) =>
        Object.values(language).flatMap((list) => (Array.isArray(list) ? (list as string[]) : [])),
      ),
      ...EXCEPTION_WORDS,
      ...ENGLISH_SENTENCE_WORDS,
      ...OTHER_LANGUAGE_WORDS,
    ];
    expect(words.filter((word) => foldText(word) !== word)).toEqual([]);
  });

  it("don't share a word between English and the other languages", () => {
    expect(OTHER_LANGUAGE_WORDS.filter((word) => ENGLISH_SENTENCE_WORDS.includes(word))).toEqual(
      [],
    );
  });

  it("give Iceland no form that is the English word 'islands'", () => {
    expect(countrySentenceForms("IS")).not.toContain("islands");
    expect(countrySentenceForms("DE")).toContain("deutschlands");
  });
});

describe("hostile quotes", () => {
  // Each takes well under a tenth of the limit.
  it.each(["kein ", "pas de ", "no ofrecemos ", "ビザ", "비자 지원 ", "visa, no ", "不提供任何"])(
    "are read in linear time: %s",
    (unit) => {
      const text = unit.repeat(Math.ceil(100_000 / unit.length));
      const start = performance.now();
      refusesSponsorship(text);
      isInAnotherLanguage(text);
      quoteFound(text, text);
      expect(performance.now() - start).toBeLessThan(5_000);
    },
  );
});
