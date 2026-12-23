import { describe, expect, it } from "vitest";

import { pickJobLinks, type PageAnchor } from "../src/lib/sources/browser-links.js";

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
    const jobs = pickJobLinks(anchors, ctx);
    expect(jobs).toHaveLength(80);
    expect(jobs.map((j) => j.url)).toEqual(anchors.slice(0, 80).map((x) => x.href));
  });

  it("applies the cap after de-duplication", () => {
    const anchors = [
      ...Array.from({ length: 5 }, () => a({ href: "https://acme.com/jobs/1" })),
      a({ href: "https://acme.com/jobs/2", lines: ["Staff Data Engineer"] }),
      a({ href: "https://acme.com/jobs/3", lines: ["Staff ML Engineer"] }),
    ];
    const jobs = pickJobLinks(anchors, { ...ctx, cap: 2 });
    expect(jobs.map((j) => j.url)).toEqual(["https://acme.com/jobs/1", "https://acme.com/jobs/2"]);
  });
});
