import { describe, expect, it } from "vitest";

import {
  jobsOnPage,
  looksLikeJob,
  pickJobLinks,
  type PageAnchor,
} from "../src/lib/sources/browser-links.js";

/** One link the page reported, with the defaults of an ordinary job card. */
function a(partial: Partial<PageAnchor> = {}): PageAnchor {
  return {
    href: "https://acme.com/jobs/123",
    lines: ["Senior Backend Engineer"],
    parentText: "Senior Backend Engineer",
    samePage: false,
    listLevels: [],
    ...partial,
  };
}

const ctx = { company: "Acme", pageUrl: "https://acme.com/careers", cap: 80 };

describe("pickJobLinks", () => {
  it("keeps a job link and reads its location from the link's other lines", () => {
    const jobs = pickJobLinks(
      [a({ lines: ["Senior Backend Engineer", "Berlin, Germany", "·", "Apply now"] })],
      ctx,
    );
    expect(jobs).toEqual([
      {
        company: "Acme",
        title: "Senior Backend Engineer",
        url: "https://acme.com/jobs/123",
        location: "Berlin, Germany",
        source: "https://acme.com/careers",
      },
    ]);
  });

  it("takes the job's name when the link starts with its department", () => {
    const [job] = pickJobLinks(
      [
        a({
          lines: [
            "Software Engineering",
            "Application Developer-IT Automation",
            "Professional",
            "Bangalore, IN",
          ],
        }),
      ],
      ctx,
    );
    expect(job).toMatchObject({
      title: "Application Developer-IT Automation",
      location: "Professional, Bangalore, IN",
    });
  });

  it.each([
    [["Software Engineering", "Bangalore, IN"], "Software Engineering"],
    [["Security Engineer", "Platform Engineer team"], "Security Engineer"],
  ])("keeps the first line of %j", (lines, title) => {
    expect(pickJobLinks([a({ lines })], ctx)[0]?.title).toBe(title);
  });

  it("leaves how long ago it was posted, and the button, out of the location", () => {
    const locations = pickJobLinks(
      [
        a({ lines: ["Data Engineer", "Bangalore, India", "Posted 14 hours ago"] }),
        a({
          href: "https://acme.com/jobs/124",
          lines: ["C++ Software Engineer"],
          parentText: "C++ Software Engineer Gurugram Hybrid Full-time view →",
        }),
      ],
      ctx,
    ).map((job) => job.location);
    expect(locations).toEqual(["Bangalore, India", "Gurugram Hybrid Full-time"]);
  });

  it("prefers the list items next to the link for the location", () => {
    const jobs = pickJobLinks(
      [
        a({
          lines: ["Senior Backend Engineer", "Berlin"],
          listLevels: [
            ["Senior Backend Engineer"],
            ["Remote", "Full-time", "Senior Backend Engineer"],
          ],
        }),
      ],
      ctx,
    );
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.location).toBe("Remote, Full-time");
  });

  it("takes the card text when the link only says Apply now", () => {
    const jobs = pickJobLinks(
      [a({ lines: ["→ Apply now"], parentText: "Data Scientist London" })],
      ctx,
    );
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.title).toBe("Data Scientist London");
    expect(jobs[0]?.location).toBe("");
  });

  it("uses the rest of the card as the location", () => {
    const jobs = pickJobLinks(
      [a({ lines: ["Data Scientist"], parentText: "Data Scientist London, UK Full-time" })],
      ctx,
    );
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.title).toBe("Data Scientist");
    expect(jobs[0]?.location).toBe("London, UK Full-time");
  });

  it("gives each job exactly the Job fields, with no postedAt key", () => {
    const [job] = pickJobLinks([a()], ctx);
    expect(Object.keys(job ?? {}).sort()).toEqual([
      "company",
      "location",
      "source",
      "title",
      "url",
    ]);
  });

  describe("drops links that aren't jobs", () => {
    it("drops a privacy link", () => {
      expect(pickJobLinks([a({ lines: ["Privacy Policy and Terms"] })], ctx)).toEqual([]);
    });

    it("drops a title that is too short", () => {
      expect(pickJobLinks([a({ lines: ["Eng"], parentText: "Eng" })], ctx)).toEqual([]);
    });

    it("drops a link with no role word and no job path", () => {
      expect(
        pickJobLinks([a({ lines: ["Our Company Story"], href: "https://acme.com/story" })], ctx),
      ).toEqual([]);
    });

    it("drops a same-page jump whose text names no role", () => {
      expect(
        pickJobLinks(
          [
            a({
              samePage: true,
              lines: ["Meet the team"],
              href: "https://acme.com/careers#team",
            }),
          ],
          ctx,
        ),
      ).toEqual([]);
    });

    it("drops a language switcher", () => {
      expect(
        pickJobLinks([a({ lines: ["Deutsch (German)"], parentText: "Deutsch (German)" })], ctx),
      ).toEqual([]);
    });

    it("drops a title over 180 characters", () => {
      const title = `Senior Engineer ${"x".repeat(165)}`;
      expect(title).toHaveLength(181);
      expect(pickJobLinks([a({ lines: [title], parentText: title })], ctx)).toEqual([]);
    });
  });

  it("keeps a link with no role word when its path is a job path", () => {
    const jobs = pickJobLinks(
      [a({ lines: ["Our Company Story"], href: "https://acme.com/careers/story" })],
      ctx,
    );
    expect(jobs.map((j) => j.url)).toEqual(["https://acme.com/careers/story"]);
    expect(jobs[0]?.title).toBe("Our Company Story");
  });

  it("keeps a same-page link whose text names a role", () => {
    const jobs = pickJobLinks([a({ samePage: true, lines: ["Platform Engineer"] })], ctx);
    expect(jobs.map((j) => j.title)).toEqual(["Platform Engineer"]);
  });

  describe("keeps one job per link", () => {
    it("lets a real title replace a generic anchor on the same href", () => {
      const jobs = pickJobLinks(
        [
          a({ lines: ["Apply"], parentText: "Product Designer, Remote" }),
          a({ lines: ["Product Designer"], parentText: "Product Designer, Remote" }),
        ],
        ctx,
      );
      expect(jobs).toHaveLength(1);
      expect(jobs[0]?.title).toBe("Product Designer");
    });

    it("keeps the longer of two text anchors, at the first one's position", () => {
      const jobs = pickJobLinks(
        [
          a({ href: "https://acme.com/jobs/1", lines: ["Product Designer"] }),
          a({ href: "https://acme.com/jobs/2", lines: ["Staff Data Engineer"] }),
          a({ href: "https://acme.com/jobs/1", lines: ["Senior Product Designer"] }),
        ],
        ctx,
      );
      expect(jobs.map((j) => [j.url, j.title])).toEqual([
        ["https://acme.com/jobs/1", "Senior Product Designer"],
        ["https://acme.com/jobs/2", "Staff Data Engineer"],
      ]);
    });
  });

  it("stops at the cap", () => {
    const anchors = Array.from({ length: 100 }, (_, i) =>
      a({
        href: `https://acme.com/jobs/${i}`,
        lines: [`Senior Backend Engineer ${i}`],
        parentText: `Senior Backend Engineer ${i}`,
      }),
    );
    const jobs = jobsOnPage(anchors, ctx);
    expect(jobs).toHaveLength(80);
    expect(jobs.map((j) => j.url)).toEqual(anchors.slice(0, 80).map((x) => x.href));
  });

  it("applies the cap after de-duplication", () => {
    const anchors = [
      ...Array.from({ length: 5 }, () => a({ href: "https://acme.com/jobs/1" })),
      a({ href: "https://acme.com/jobs/2", lines: ["Staff Data Engineer"] }),
      a({ href: "https://acme.com/jobs/3", lines: ["Staff ML Engineer"] }),
    ];
    const jobs = jobsOnPage(anchors, { ...ctx, cap: 2 });
    expect(jobs.map((j) => j.url)).toEqual(["https://acme.com/jobs/1", "https://acme.com/jobs/2"]);
  });
});

/** A link whose own text is the whole card, on a path that says nothing about jobs. */
function other(title: string, partial: Partial<PageAnchor> = {}): PageAnchor {
  return a({ href: "https://acme.com/x/1", lines: [title], parentText: title, ...partial });
}

describe("other languages", () => {
  it.each([
    "Softwareentwickler (m/w/d)",
    "Werkstudent Data Analytics (w/m/d)",
    "Développeur Backend H/F",
    "Chargé de recrutement (F/H)",
    "Ingeniero de Software Senior",
    "Becario de Ventas",
    "Desenvolvedor(a) Full Stack Pleno",
    "Estagiário de Engenharia",
    "Sviluppatore Java",
    "Ontwikkelaar .NET",
    "Programista Java",
    "Systemutvecklare",
    "Ohjelmistokehittäjä",
    "Yazılım Geliştirici",
    "Разработчик Python",
    "ソフトウェアエンジニア",
    "后端开发工程师",
    "백엔드 개발자",
    "Kỹ sư phần mềm",
    "Insinyur Perangkat Lunak",
  ])("keeps job titles in other languages: %s", (title) => {
    const jobs = pickJobLinks([other(title)], ctx);
    expect(jobs.map((j) => j.title)).toEqual([title]);
  });

  it.each(["Inicio", "Über", "Kontakt"])(
    "still drops a short label that is not a job word, even on a job path: %s",
    (label) => {
      expect(pickJobLinks([a({ lines: [label], parentText: label })], ctx)).toEqual([]);
    },
  );

  it("keeps a same-page link whose text names a role in another language", () => {
    const jobs = pickJobLinks(
      [other("Softwareentwickler (m/w/d)", { samePage: true, href: "https://acme.de/karriere#x" })],
      ctx,
    );
    expect(jobs.map((j) => j.title)).toEqual(["Softwareentwickler (m/w/d)"]);
  });

  it("drops a same-page jump whose text names no role in any language", () => {
    expect(
      pickJobLinks(
        [other("Unser Team", { samePage: true, href: "https://acme.de/karriere#team" })],
        ctx,
      ),
    ).toEqual([]);
  });

  it.each([
    ["https://acme.de/karriere/stellenangebote/vertrieb-innendienst-42", "Vertrieb Innendienst"],
    ["https://acme.nl/vacatures/klantenservice-utrecht", "Klantenservice Utrecht"],
    ["https://acme.es/empleos/atencion-al-cliente", "Atención al cliente"],
    ["https://acme.br/vagas/atendimento-ao-cliente", "Atendimento ao Cliente"],
    ["https://acme.fr/offres-emploi/service-client-lyon", "Service client Lyon"],
  ])("keeps a link whose path is a job path in another language: %s", (href, title) => {
    const jobs = pickJobLinks([other(title, { href })], ctx);
    expect(jobs.map((j) => [j.url, j.title])).toEqual([[href, title]]);
  });

  describe("treats apply and read-more buttons in other languages as buttons", () => {
    it("drops a button whose card is the same button", () => {
      expect(
        pickJobLinks([a({ lines: ["Jetzt bewerben"], parentText: "Jetzt bewerben" })], ctx),
      ).toEqual([]);
    });

    it("takes the card text when the link only says Postuler", () => {
      const jobs = pickJobLinks(
        [a({ lines: ["Postuler"], parentText: "Analyste de données - Lyon" })],
        ctx,
      );
      expect(jobs.map((j) => j.title)).toEqual(["Analyste de données - Lyon"]);
    });

    it("leaves a button out of the location", () => {
      const jobs = pickJobLinks(
        [
          a({
            lines: ["Analista de Datos", "Madrid", "Postúlate"],
            parentText: "Analista de Datos",
          }),
        ],
        ctx,
      );
      expect(jobs).toHaveLength(1);
      expect(jobs[0]?.title).toBe("Analista de Datos");
      expect(jobs[0]?.location).toBe("Madrid");
    });
  });

  describe("drops legal and sign-in links in other languages, even on a job path", () => {
    it.each([
      "Datenschutzerklärung",
      "Impressum und Datenschutz",
      "Politique de confidentialité",
      "Aviso legal y privacidad",
      "Política de Privacidade",
      "Iniciar sesión en tu cuenta",
    ])("drops %s", (title) => {
      expect(pickJobLinks([other(title, { href: "https://acme.de/karriere/info" })], ctx)).toEqual(
        [],
      );
    });

    it("drops a legal page by its path when its title names no role", () => {
      expect(
        pickJobLinks(
          [other("Rechtliche Hinweise", { href: "https://acme.de/karriere/impressum" })],
          ctx,
        ),
      ).toEqual([]);
    });

    it("reads a path that is percent-encoded", () => {
      expect(
        pickJobLinks(
          [
            other("Rechtliche Hinweise", {
              href: "https://acme.de/karriere/datenschutzerkl%C3%A4rung",
            }),
          ],
          ctx,
        ),
      ).toEqual([]);
    });
  });

  it.each([
    ["https://acme.es/historia", "Nuestra historia"],
    ["https://acme.de/werte", "Unsere Werte und Kultur"],
  ])("still drops pages that aren't jobs: %s", (href, title) => {
    expect(pickJobLinks([other(title, { href })], ctx)).toEqual([]);
  });
});

describe("pins rules moved in Task 6", () => {
  it("keeps the first of two text anchors whose titles are equally long", () => {
    const jobs = pickJobLinks(
      [
        a({ lines: ["Backend Engineer A", "Berlin"], parentText: "Backend Engineer A" }),
        a({ lines: ["Backend Engineer B", "Munich"], parentText: "Backend Engineer B" }),
      ],
      ctx,
    );
    expect(jobs.map((j) => [j.title, j.location])).toEqual([["Backend Engineer A", "Berlin"]]);
  });

  it("keeps the first of two generic anchors whose cards are equally long", () => {
    const jobs = pickJobLinks(
      [
        a({ lines: ["Apply"], parentText: "Backend Engineer A" }),
        a({ lines: ["Apply"], parentText: "Backend Engineer B" }),
      ],
      ctx,
    );
    expect(jobs.map((j) => j.title)).toEqual(["Backend Engineer A"]);
  });

  it("cuts a generic anchor's card text at 140 characters", () => {
    const parentText = `Senior Backend Engineer ${"abcdefghij".repeat(15)}`;
    expect(parentText).toHaveLength(174);
    const jobs = pickJobLinks([a({ lines: ["Apply"], parentText })], ctx);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.title).toHaveLength(140);
    expect(jobs[0]?.title).toBe(parentText.slice(0, 140));
    expect(jobs[0]?.location).toBe(parentText.slice(140));
  });
});

describe("other languages: words that are everyday in their own language", () => {
  it.each([
    ["https://acme.com/x/1", "Referent Datenschutz (m/w/d)"],
    ["https://acme.com/x/1", "Datenschutz-Koordinator (m/w/d)"],
    ["https://acme.com/x/1", "Werkstudent Datenschutz (w/m/d)"],
    ["https://acme.com/x/1", "Analista de Privacidade"],
    ["https://acme.com/x/1", "Especialista en Privacidad"],
    ["https://acme.com/x/1", "Abogado de privacidad"],
    ["https://acme.de/jobs/referent-datenschutz-m-w-d-42", "Referent Datenschutz (m/w/d)"],
    ["https://acme.br/vagas/analista-de-privacidade-123", "Analista de Privacidade"],
  ])("keeps a data-protection job, by its title and by its URL: %s %s", (href, title) => {
    const jobs = pickJobLinks([other(title, { href })], ctx);
    expect(jobs.map((j) => j.title)).toEqual([title]);
  });

  it.each([
    ["https://acme.com/products/agb-series", "Software Engineer"],
    ["https://acme.com/press/connexion-award", "Data Scientist"],
  ])("keeps an English job title whatever legal word its path has: %s %s", (href, title) => {
    const jobs = pickJobLinks([other(title, { href })], ctx);
    expect(jobs.map((j) => j.title)).toEqual([title]);
  });

  it.each([
    ["https://acme.com/products/agb-series", "Datenschutzerklärung"],
    ["https://acme.com/press/connexion-award", "Connexion"],
    ["https://acme.com/careers/datenschutz", "Datenschutzerklärung"],
    ["https://acme.fr/emplois/connexion", "Connexion"],
  ])("still drops a legal title with no role word: %s %s", (href, title) => {
    expect(pickJobLinks([other(title, { href })], ctx)).toEqual([]);
  });

  it.each([
    ["https://acme.fr/offres-emploi/mentions-legales", "Informations légales"],
    ["https://acme.es/empleos/aviso-legal", "Información legal"],
    ["https://acme.nl/vacatures/algemene-voorwaarden", "Leitfaden für Bewerber"],
  ])("drops a legal page whose path joins its words with hyphens: %s", (href, title) => {
    expect(pickJobLinks([other(title, { href })], ctx)).toEqual([]);
  });

  it.each([
    "Servicio técnico",
    "Resumen ejecutivo",
    "Une entreprise responsable",
    "Uzman görüşü",
    "Quản lý tài khoản",
    "Phúc lợi nhân viên",
    "מילות מפתח",
    "Våra medarbetare",
    "ติดต่อเจ้าหน้าที่",
    "Unsere Mitarbeiter",
    "Halbleiter für Autos",
    "M/V Ever Given fleet",
  ])("drops a link that only uses a word that is everyday in its language: %s", (title) => {
    expect(pickJobLinks([other(title)], ctx)).toEqual([]);
  });

  it("reads a gender marker only in brackets or as the last word", () => {
    expect(pickJobLinks([other("Flotte M/V Ever Given")], ctx)).toEqual([]);
    expect(pickJobLinks([other("Flotte Ever Given H/F")], ctx)).toHaveLength(1);
    expect(pickJobLinks([other("Flotte Ever Given (m/w/d) Hamburg")], ctx)).toHaveLength(1);
  });

  it.each([
    ["https://acme.com/service/antrag-stellen", "Antrag online stellen"],
    ["https://acme.fr/aide/mode-d-emploi", "Mode d'emploi du site"],
  ])("does not read a job into a path that only has a common word: %s", (href, title) => {
    expect(pickJobLinks([other(title, { href })], ctx)).toEqual([]);
  });

  it.each([
    "Vertriebsmitarbeiter (m/w/d)",
    "Teamleiter Logistik",
    "Projektleiterin Bau",
    "Pflegeteamleiter Nord",
    "Développeur Backend H/F",
    "Kundenservice H/F",
    "Sachbearbeitung Einkauf (m/w/d)",
    "Yazılım Geliştiricisi",
    "백엔드개발자",
    "데이터엔지니어",
  ])("still keeps a compound or marked title: %s", (title) => {
    const jobs = pickJobLinks([other(title)], ctx);
    expect(jobs.map((j) => j.title)).toEqual([title]);
  });

  it("keeps the town Lamar as a location, not a button", () => {
    const jobs = pickJobLinks(
      [a({ lines: ["Store Manager", "Lamar"], parentText: "Store Manager" })],
      ctx,
    );
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.location).toBe("Lamar");
  });
});

describe("other languages: fix round 2", () => {
  it.each([
    ["https://acme.com/jobs/cgu-registrar-456", "Registered Nurse"],
    ["https://acme.com/jobs/AGB-2024-17", "Truck Driver"],
    ["https://acme.com/jobs/123?src=cgv", "Pharmacist"],
    ["https://acme.com/careers/connexion/12", "Registered Nurse"],
    ["https://acme.com/careers/accedi-team/9", "Registered Nurse"],
    ["https://acme.com/jobs/impressum-printing-3", "Registered Nurse"],
    ["https://acme.com/careers/regulamin/4", "Registered Nurse"],
  ])(
    "keeps an English job on an English job path, whatever legal word it has: %s %s",
    (href, title) => {
      const jobs = pickJobLinks([other(title, { href })], ctx);
      expect(jobs.map((j) => j.title)).toEqual([title]);
    },
  );

  it.each([
    ["https://acme.com/jobs/1", "CGV Theater Usher"],
    ["https://acme.com/jobs/2", "CGU Registrar Office Clerk"],
    ["https://acme.com/careers/3", "AGB Warehouse Picker"],
  ])("does not read AGB, CGU or CGV in a title as a legal link: %s %s", (href, title) => {
    const jobs = pickJobLinks([other(title, { href })], ctx);
    expect(jobs.map((j) => j.title)).toEqual([title]);
  });

  it("still drops AGB, CGU and CGV as a path word when nothing else makes it a job path", () => {
    expect(
      pickJobLinks([other("Rechtliche Hinweise", { href: "https://acme.de/karriere/agb" })], ctx),
    ).toEqual([]);
    expect(pickJobLinks([other("Mentions", { href: "https://acme.fr/emplois/cgv" })], ctx)).toEqual(
      [],
    );
  });

  it.each(["Kundenservice-Mitarbeiter", "Lager-Mitarbeiter", "Pflege-Teamleiter"])(
    "reads a compound ending after a hyphen: %s",
    (title) => {
      const jobs = pickJobLinks([other(title)], ctx);
      expect(jobs.map((j) => j.title)).toEqual([title]);
    },
  );

  it("still needs the ending to touch a letter: a space before it is a whole word", () => {
    expect(pickJobLinks([other("Unsere Mitarbeiter")], ctx)).toEqual([]);
    expect(pickJobLinks([other("Karriere - Mitarbeiter")], ctx)).toEqual([]);
  });

  it.each([
    "Bauleiter Hochbau",
    "Schichtleiter Produktion",
    "Lagerleiter",
    "Marktleiter Nord",
    "Niederlassungsleiter Wien",
    "Werkstattleiter Kfz",
    "Kitaleiterin",
    "Einrichtungsleiterin Pflege",
    "Objektleiter Sicherheit",
  ])("keeps a post that ends in -leiter: %s", (title) => {
    const jobs = pickJobLinks([other(title)], ctx);
    expect(jobs.map((j) => j.title)).toEqual([title]);
  });

  it.each([
    "Chargé d'affaires H/F - Nantes",
    "Pflegefachkraft - m/w/d - Teilzeit",
    "Pflegefachkraft m/w/d | Hamburg",
    "Kellner m/w/d, Vollzeit",
    "Kundenservice Berlin (m/w/div)",
    "Kundenservice Berlin d/m/w",
    "Kundenservice Berlin Mitte (gn)",
    "Kundenservice Berlin Mitte (all genders)",
  ])("reads a gender marker before a separator, and the other markers: %s", (title) => {
    const jobs = pickJobLinks([other(title)], ctx);
    expect(jobs.map((j) => j.title)).toEqual([title]);
  });

  it.each([
    "M/V Ever Given fleet",
    "Flotte M/V Ever Given",
    "Restrooms for all genders",
    "Kundenservice Berlin Mitte gn",
  ])(
    "does not read a marker that sits in the middle of a title, or a bracket word without brackets: %s",
    (title) => {
      expect(pickJobLinks([other(title)], ctx)).toEqual([]);
    },
  );

  it("reads the Hebrew slash forms, and still drops 'keywords'", () => {
    expect(pickJobLinks([other("מפתח/ת Backend")], ctx)).toHaveLength(1);
    expect(pickJobLinks([other("מנהל/ת מוצר")], ctx)).toHaveLength(1);
    expect(pickJobLinks([other("מתכנת/ת Python")], ctx)).toHaveLength(1);
    expect(pickJobLinks([other("מילות מפתח")], ctx)).toEqual([]);
  });

  it("checks a same-page line of 20,000 characters in under 50 ms", () => {
    const text = "Unsere Werte und Kultur bei Acme in Berlin ".repeat(500).slice(0, 20_000);
    const anchor = a({
      href: "https://acme.com/careers#values",
      lines: [text],
      parentText: text,
      samePage: true,
    });
    expect(text).toHaveLength(20_000);
    pickJobLinks([anchor], ctx); // builds the word patterns
    const times = Array.from({ length: 3 }, () => {
      const start = performance.now();
      expect(pickJobLinks([anchor], ctx)).toEqual([]);
      return performance.now() - start;
    });
    expect(Math.min(...times)).toBeLessThan(50);
  });

  it("skips the role-word check for a same-page line over the 180-character cap, and changes nothing at the cap", () => {
    const line = (length: number) =>
      "Platform Engineer for the Acme platform team".padEnd(length, "e");
    const samePage = (length: number) =>
      a({
        href: "https://acme.com/careers#roles",
        lines: [line(length)],
        parentText: line(length),
        samePage: true,
      });
    expect(pickJobLinks([samePage(180)], ctx).map((j) => j.title)).toEqual([line(180)]);
    expect(pickJobLinks([samePage(181)], ctx)).toEqual([]);
    expect(pickJobLinks([samePage(20_000)], ctx)).toEqual([]);
  });
});

describe("final fix wave: connexion is a path word, not a title word", () => {
  it.each(["Connexion Point Cashier", "Connexion Lounge Host"])(
    "keeps the English job %s on a job path",
    (title) => {
      const jobs = pickJobLinks([a({ lines: [title], parentText: title })], ctx);
      expect(jobs.map((j) => j.title)).toEqual([title]);
    },
  );

  it.each([
    ["https://acme.fr/emplois/connexion", "Connexion"],
    ["https://acme.fr/emplois/connexion", "Espace candidat"],
  ])("still drops a link whose legal path says connexion: %s %s", (href, title) => {
    expect(pickJobLinks([other(title, { href })], ctx)).toEqual([]);
  });

  it("leaves a bare 'Connexion' on an English job path alone, as it was before the language words", () => {
    const jobs = pickJobLinks(
      [other("Connexion", { href: "https://acme.com/careers/connexion" })],
      ctx,
    );
    expect(jobs.map((j) => j.title)).toEqual(["Connexion"]);
  });
});

describe("a careers page whose job list hasn't loaded", () => {
  const link = (title: string, url: string) => ({ title, url });

  it.each([
    ["DeveloperAccess digital resources", "https://developer.ibm.com/?lnk=L0G"],
    ["Turn on Job Alerts", "https://careers.ibm.com/en_US/careers/JobAlerts?source=WEB_Search_NA"],
    ["Search jobs", "https://www.ibm.com/careers/search"],
    ["Explore our Locations", "https://www.ibm.com/careers/locations"],
    ["Early careers", "mailto:earlycareers@acme.com"],
  ])("knows a menu link from a job: %s", (title, url) => {
    expect(looksLikeJob(link(title, url))).toBe(false);
  });

  it.each([
    ["Application Developer-IT Automation", "https://careers.ibm.com/careers/JobDetail?jobId=1"],
    ["Strategic Account Executive", "https://acme.com/open/strategic-account-executive"],
    ["Softwareentwickler (m/w/d)", "https://acme.de/stellen/software"],
    ["Growth, Netherlands", "https://acme.com/jobs/4471823"],
  ])("knows a job by its title or its job number: %s", (title, url) => {
    expect(looksLikeJob(link(title, url))).toBe(true);
  });

  // Titles job boards listed on 2027-01-01, of kinds the word list didn't know: it missed 15% of them.
  it.each([
    "Channel Account Leader (East Coast)",
    "Delivery Driver",
    "Shift Supervisor",
    "Forklift Operator",
    "Member of Technical Staff",
    "Chief of Staff to the CEO",
    "Software Engineering Internship",
    "Content Strategist",
    "Vice President, Finance",
    "Registered Nurse",
    "Senior Medical Communications Writer",
    "Research Infrastructure Programmer",
    "Customer Advocate",
  ])("knows the job %s by its title alone", (title) => {
    expect(looksLikeJob(link(title, "https://acme.com/open/role"))).toBe(true);
  });

  // Words left out of the list on purpose: they name jobs, and menu links as often.
  it.each(["Partner Directory", "Our Staff", "Principal Financial Group", "Graduate programmes"])(
    "still takes %s for a menu link",
    (title) => {
      expect(looksLikeJob(link(title, "https://acme.com/open/role"))).toBe(false);
    },
  );

  it.each(["javascript:void(0)", "mailto:jobs@acme.com", "tel:+15550100"])(
    "never takes a link that opens no page as a job: %s",
    (href) => {
      const jobs = pickJobLinks([a({ href, lines: ["Software Engineer (21)"] })], ctx);
      expect(jobs).toEqual([]);
    },
  );

  it("reads the job's name under a department for a title without an engineering word", () => {
    const lines = ["Sales", "Strategic Account Executive - Federal", "Professional", "Austin, US"];
    const [job] = pickJobLinks([a({ lines, parentText: lines.join(" ") })], ctx);
    expect(job).toMatchObject({
      title: "Strategic Account Executive - Federal",
      location: "Professional, Austin, US",
    });
  });
});

describe("a careers page's menu links are not saved as jobs", () => {
  /** A link with a one-line label of its own, as a menu or a job list gives it. */
  const link = (title: string, href: string): PageAnchor =>
    a({ href, lines: [title], parentText: title });
  const titles = (anchors: PageAnchor[], cap = ctx.cap): string[] =>
    jobsOnPage(anchors, { ...ctx, cap }).map((job) => job.title);

  // Each was an open "job" in production on 2027-01-01, under another employer's name.
  it.each([
    ["Board of Directors", "https://investor.acme.com/corporate-governance/board-of-directors"],
    ["Kilkenny, Ireland", "https://www.acme.com/company/careers/featured-locations/ireland"],
    ["Search Jobs", "https://careersatacme.com/job-search/"],
    ["Early Careers", "https://www.acme.com/company/careers/earlycareers"],
    ["Marketing", "https://careers.acme.com/us/en/c/marketing-jobs"],
    ["Life at Acme", "https://www.acme.com/careers/life-at-acme/"],
    ["Growth & Strategy", "https://www.acme.com/careers?department=growth-strategy"],
  ])("drops the menu link %s", (title, href) => {
    expect(titles([link(title, href)])).toEqual([]);
  });

  it("counts the cap in jobs, so a menu link takes no job's place", () => {
    const anchors = [
      link("Life at Acme", "https://acme.com/careers/life-at-acme"),
      link("Early Careers", "https://acme.com/careers/early-careers"),
      link("Backend Engineer", "https://acme.com/jobs/1001"),
      link("Data Analyst", "https://acme.com/jobs/1002"),
    ];
    expect(titles(anchors, 2)).toEqual(["Backend Engineer", "Data Analyst"]);
  });

  it("keeps a job whose title names no role when two plain jobs share its folder", () => {
    const anchors = [
      link("Founding Product Engineer", "https://acme.com/careers/founding-product-engineer"),
      link("Account Executive", "https://acme.com/careers/account-executive"),
      link("Customer Advocate", "https://acme.com/careers/customer-advocate"),
    ];
    expect(titles(anchors)).toEqual([
      "Founding Product Engineer",
      "Account Executive",
      "Customer Advocate",
    ]);
  });

  it("keeps a job under a department label, found before the plain jobs beside it", () => {
    // sakana.ai: some cards give the department as the link's first line.
    const anchors = [
      link("CORPORATE", "https://acme.ai/careers/internal-auditor/"),
      link("Research Scientist", "https://acme.ai/careers/research-scientist/"),
      link("Software Engineer", "https://acme.ai/careers/software-engineer/"),
    ];
    expect(titles(anchors)).toEqual(["CORPORATE", "Research Scientist", "Software Engineer"]);
  });

  it("doesn't take a menu link for a job because one job shares its folder", () => {
    const anchors = [
      link("Founding Product Engineer", "https://acme.com/careers/founding-product-engineer"),
      link("Life at Acme", "https://acme.com/careers/life-at-acme"),
    ];
    expect(titles(anchors)).toEqual(["Founding Product Engineer"]);
  });

  it("doesn't take a menu link for a job because jobs sit in another folder", () => {
    const anchors = [
      link("Backend Engineer", "https://acme.com/jobs/backend-engineer"),
      link("Data Analyst", "https://acme.com/jobs/data-analyst"),
      link("Early Careers", "https://acme.com/careers/early-careers"),
    ];
    expect(titles(anchors)).toEqual(["Backend Engineer", "Data Analyst"]);
  });

  it("doesn't take a page at the top of the site for a job, whatever sits beside it", () => {
    // A jobs site's own sections: two name a job in their title, the third is an article.
    const anchors = [
      link("Financial Consultant careers", "https://acmejobs.com/financial-consultant"),
      link("Branch Manager careers", "https://acmejobs.com/branch-manager"),
      link("Career changers", "https://acmejobs.com/career-changers"),
    ];
    expect(titles(anchors)).toEqual(["Financial Consultant careers", "Branch Manager careers"]);
  });

  it("reads the job's name from its card when the link says only 'View position'", () => {
    // cyera.io: each job's only link is a button, and the card around it has the name.
    const card = "Sales Engineer - Canada Calgary Sales Full-time View position";
    const anchors = [
      a({
        href: "https://www.comeet.com/jobs/acme/17.008/careers/4C.A33",
        lines: ["View position"],
        parentText: card,
      }),
    ];
    expect(titles(anchors)).toEqual([card]);
  });

  it("tells the jobs a page lists by a query from its other queries", () => {
    const anchors = [
      link("Research Scientist", "https://acme.com/Careers.action?jobs=true&position=scientist"),
      link("Data Center Specialist", "https://acme.com/Careers.action?jobs=true&position=dc"),
      link("Data Programmer", "https://acme.com/Careers.action?jobs=true&position=programmer"),
      link("Growth & Strategy", "https://acme.com/Careers.action?department=growth-strategy"),
    ];
    expect(titles(anchors)).toEqual([
      "Research Scientist",
      "Data Center Specialist",
      "Data Programmer",
    ]);
  });
});
