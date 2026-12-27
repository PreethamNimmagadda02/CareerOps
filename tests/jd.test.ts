import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Browser } from "playwright";

vi.mock("node:dns/promises", () => ({ lookup: vi.fn() }));

import { lookup } from "node:dns/promises";
import { checkJdReadable, fetchJD, isJdOk, visitJobPage } from "../src/lib/jd.js";

describe("fetchJD's check of the job link", () => {
  const newPage = vi.fn();
  const browser = { newPage } as unknown as Browser;
  beforeEach(() => vi.clearAllMocks());

  it("calls a site that doesn't exist unreadable, not private, without opening it", async () => {
    vi.mocked(lookup).mockRejectedValueOnce(
      Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" }),
    );
    const text = await fetchJD(browser, "https://careers.no-such-company.org/jobs/1");
    expect(checkJdReadable(text)).toEqual({ ok: false, reason: "the page couldn't be opened" });
    expect(newPage).not.toHaveBeenCalled();
  });

  it("refuses a link that resolves inside the network without opening it", async () => {
    vi.mocked(lookup).mockResolvedValueOnce([{ address: "10.0.0.7", family: 4 }] as never);
    const text = await fetchJD(browser, "https://careers.acme.org/jobs/1");
    expect(checkJdReadable(text)).toEqual({
      ok: false,
      reason: "the link points to a private network",
    });
    expect(newPage).not.toHaveBeenCalled();
  });
});

describe("visitJobPage", () => {
  /** A browser whose one page answers with `status`, from the address `from`. */
  function browserAt(from: string, status = 200) {
    const handlers = new Map<string, (event: unknown) => void>();
    const response = { status: () => status, serverAddr: async () => ({ ipAddress: from }) };
    const page = {
      on: (event: string, handler: (event: unknown) => void) => handlers.set(event, handler),
      routeWebSocket: async () => undefined,
      route: async () => undefined,
      goto: async () => {
        handlers.get("response")?.(response);
        return response;
      },
      waitForTimeout: async () => undefined,
      locator: () => ({ innerText: async () => "Menu\nThe whole page\nFooter" }),
      evaluate: async () => "The description",
      close: vi.fn(async () => undefined),
    };
    return { page, browser: { newPage: async () => page } as unknown as Browser };
  }
  const LINK = "https://careers.acme.org/jobs/1";
  beforeEach(() =>
    vi.mocked(lookup).mockResolvedValue([{ address: "93.184.216.34", family: 4 }] as never),
  );

  it("gives the status, the whole text and the description from one visit", async () => {
    const { browser, page } = browserAt("93.184.216.34", 404);
    expect(await visitJobPage(browser, LINK, { wholePage: true })).toEqual({
      status: 404,
      wholeText: "Menu\nThe whole page\nFooter",
      jd: "The description",
    });
    expect(page.close).toHaveBeenCalledTimes(1);
  });

  it("gives no description when the page was answered from inside the network", async () => {
    const { browser } = browserAt("10.0.0.7");
    const visit = await visitJobPage(browser, LINK);
    expect(visit.status).toBe(200);
    expect(checkJdReadable(visit.jd)).toEqual({
      ok: false,
      reason: "the link points to a private network",
    });
  });
});

const REAL_JD = [
  "Backend Engineer, Payments",
  "About the role: you will design and run the services that move money for millions of users.",
  "Responsibilities: own APIs end to end, improve reliability, mentor engineers.",
  "Requirements: 3+ years of experience with Go or Java, PostgreSQL, Kafka; strong system design skills.",
  "Benefits: health cover, learning budget, hybrid work from our Bengaluru office.",
].join("\n");

describe("checkJdReadable", () => {
  it("accepts a real job description, even one with a 'Sign in to apply' button", () => {
    expect(checkJdReadable(REAL_JD)).toEqual({ ok: true });
    expect(checkJdReadable(`Sign in to apply\n${REAL_JD}`)).toEqual({ ok: true });
  });

  it("accepts a description in another language", () => {
    const german =
      "Wir suchen eine Backend-Entwicklerin oder einen Backend-Entwickler für unser Zahlungsteam in Berlin. " +
      "Deine Aufgaben: Du entwickelst skalierbare Dienste in Go, betreibst sie in Kubernetes und arbeitest eng mit dem Produktteam zusammen. " +
      "Dein Profil: mehrere Jahre Erfahrung mit verteilten Systemen.";
    expect(checkJdReadable(german)).toEqual({ ok: true });
  });

  it("refuses a sign-in wall instead of scoring it", () => {
    const wall = [
      "Sign in to view more jobs",
      "Email or phone",
      "Password",
      "Forgot password?",
      "Sign in",
      "New to LinkedIn? Join now",
      "By clicking Continue to join or sign in, you agree to the User Agreement, Privacy Policy and Cookie Policy.",
    ].join("\n");
    expect(checkJdReadable(wall)).toEqual({
      ok: false,
      reason: "the site asked for a sign-in or a robot check",
    });
  });

  it("reads a page that only starts with a bracket", () => {
    expect(checkJdReadable(`(株)サンプル\n${REAL_JD}`)).toEqual({ ok: true });
    expect(checkJdReadable(`(Senior) Backend Engineer (m/w/d)\n${REAL_JD}`)).toEqual({ ok: true });
    expect(isJdOk("(株)サンプル")).toBe(true);
    // Every message fetchJD itself writes is still a failure, one over several lines included.
    for (const failed of [
      "(Could not extract text)",
      "(JD fetch failed: invalid URL)",
      "(JD fetch failed: page.goto: net::ERR_ABORTED at https://jobs.test/1\nCall log:\n  - navigating)",
    ]) {
      expect(isJdOk(failed)).toBe(false);
      expect(checkJdReadable(failed).ok).toBe(false);
    }
  });

  it("refuses fetch failures, empty pages and near-empty pages, saying why", () => {
    expect(checkJdReadable("(JD fetch failed: page.goto: Timeout 30000ms exceeded)")).toEqual({
      ok: false,
      reason: "the page took too long to load",
    });
    expect(checkJdReadable("(JD fetch failed: net::ERR_NAME_NOT_RESOLVED)")).toEqual({
      ok: false,
      reason: "the page couldn't be opened",
    });
    expect(
      checkJdReadable("(JD fetch failed: the page tried to reach a private network address)"),
    ).toEqual({ ok: false, reason: "the link points to a private network" });
    expect(checkJdReadable("(Could not extract text)")).toEqual({
      ok: false,
      reason: "the page had no readable text",
    });
    expect(checkJdReadable("Just a moment...")).toEqual({
      ok: false,
      reason: "the page had almost no text",
    });
  });
});

describe("checkJdReadable in other languages", () => {
  it("accepts a real description with a sign-in link in the header", () => {
    const real = [
      // German
      "Anmelden\nWir suchen eine Data Engineerin oder einen Data Engineer in Hamburg für unser Analytics-Team. " +
        "Deine Aufgaben: Du baust und betreibst Datenpipelines und arbeitest eng mit den Fachbereichen zusammen. " +
        "Dein Profil: mehrere Jahre Erfahrung mit Python und SQL sowie Kenntnisse in Cloud-Plattformen. " +
        "Wir bieten: flexible Arbeitszeiten, 30 Urlaubstage und ein Weiterbildungsbudget.",
      // French
      "Se connecter\nNous recherchons une développeuse ou un développeur backend pour notre équipe paiements à Paris. " +
        "Vos missions : concevoir et exploiter des services scalables en Go, en lien étroit avec l'équipe produit. " +
        "Profil recherché : plusieurs années d'expérience sur des systèmes distribués, avec de bonnes compétences en bases de données.",
      // Spanish
      "Iniciar sesión\nBuscamos una ingeniera o un ingeniero de datos para nuestro equipo de plataforma en Madrid. " +
        "Funciones: diseñar y mantener pipelines de datos fiables y colaborar con el equipo de producto. " +
        "Requisitos: varios años de experiencia con Python y SQL y conocimientos de computación en la nube. " +
        "Ofrecemos: horario flexible, teletrabajo parcial y presupuesto de formación.",
      // Portuguese
      "Fazer login\nProcuramos uma pessoa desenvolvedora backend para o nosso time de pagamentos em São Paulo. " +
        "Responsabilidades: projetar e operar serviços escaláveis, em contato próximo com o time de produto. " +
        "Requisitos: vários anos de experiência com sistemas distribuídos e bancos de dados. " +
        "Benefícios: plano de saúde, vale-refeição e orçamento para estudos.",
    ];
    for (const text of real) {
      expect(text.length, text).toBeGreaterThan(200);
      expect(checkJdReadable(text), text).toEqual({ ok: true });
    }
  });

  it("refuses a sign-in wall in other languages", () => {
    const walls = [
      // German
      "Anmelden\nE-Mail-Adresse\nPasswort\nPasswort vergessen?\nKonto erstellen\n" +
        "Mit der Anmeldung stimmen Sie unseren Nutzungsbedingungen und der Datenschutzerklärung zu. " +
        "Noch kein Konto? Jetzt registrieren und Stellenangebote speichern.",
      // French
      "Se connecter\nAdresse e-mail\nMot de passe\nMot de passe oublié ?\nCréer un compte\n" +
        "En vous connectant, vous acceptez nos conditions d'utilisation et notre politique de confidentialité. " +
        "Pas encore de compte ? Inscrivez-vous gratuitement.",
      // Spanish
      "Iniciar sesión\nCorreo electrónico\nContraseña\n¿Olvidaste tu contraseña?\nCrear cuenta\n" +
        "Al continuar, aceptas las condiciones de uso y la política de privacidad del sitio. " +
        "¿Todavía no tienes cuenta? Regístrate gratis hoy mismo.",
      // Portuguese
      "Fazer login\nE-mail\nSenha\nEsqueceu a senha?\nCriar conta\n" +
        "Ao continuar, você concorda com os termos de uso e a política de privacidade do site. " +
        "Ainda não tem conta? Cadastre-se gratuitamente agora e salve suas vagas favoritas.",
    ];
    for (const text of walls) {
      expect(text.length, text).toBeGreaterThan(200);
      expect(checkJdReadable(text), text).toEqual({
        ok: false,
        reason: "the site asked for a sign-in or a robot check",
      });
    }
  });

  it("counts a concept once in any language", () => {
    const text =
      "Sign in\n" + "Responsibilities / Verantwortlichkeiten / Responsabilidades\n".repeat(4);
    expect(text.length).toBeGreaterThan(200);
    expect(checkJdReadable(text)).toEqual({
      ok: false,
      reason: "the site asked for a sign-in or a robot check",
    });
  });

  it("keeps English walls refused when a French word that is also English turns up", () => {
    // One English signal ("skills") plus "experiences", which is not the English signal "experience".
    const experiences =
      "Sign in\nEmail\nPassword\nForgot password?\nJoin our talent network to get jobs that match your skills " +
      "and share your past experiences with recruiters. By continuing you agree to the Terms of Use and the Privacy Policy of this site.";
    // No English signal at all, then "exigences" and "competences", which are also English words in a list.
    const exigences =
      "Log in\nEmail address\nPassword\nForgot your password?\nCreate an account to save jobs. We list the exigences and competences " +
      "employers ask for. By continuing you agree to the Terms of Use and the Privacy Policy of this site, today.";
    for (const text of [experiences, exigences]) {
      expect(text.length, text).toBeGreaterThan(200);
      expect(checkJdReadable(text), text).toEqual({
        ok: false,
        reason: "the site asked for a sign-in or a robot check",
      });
    }
  });

  it("does not refuse a real description that has an everyday word for signing up in it", () => {
    const real = [
      // Portuguese: "Cadastre-se em nosso banco de talentos" is boilerplate at the end of a posting.
      "Vaga: Auxiliar Administrativo em Campinas. Atividades: lançamento de notas fiscais, arquivo de documentos e " +
        "atendimento telefônico. Horário comercial, segunda a sexta. Salário compatível com o mercado. " +
        "Não encontrou a vaga ideal? Cadastre-se em nosso banco de talentos.",
      // Italian: "registrati" is "registered" here.
      "Cerchiamo un magazziniere per il nostro deposito di Bologna. Si occuperà di controllare la merce in entrata e " +
        "di verificare i dati registrati nel gestionale. Orario full time dal lunedì al venerdì. Contratto a tempo " +
        "indeterminato. Inviare il CV tramite il modulo.",
      // Russian: the courier has to register as self-employed.
      "Курьер в службу доставки, Москва. Свободный график, выплаты каждую неделю, доставка пешком или на велосипеде. " +
        "Для начала работы нужно зарегистрироваться как самозанятый, мы поможем. Возраст от 18 лет. " +
        "Оставьте отклик, и менеджер перезвонит вам в течение дня.",
    ];
    for (const text of real) {
      expect(text.trim().length, text).toBeGreaterThan(200);
      expect(checkJdReadable(text), text).toEqual({ ok: true });
    }
  });
});
