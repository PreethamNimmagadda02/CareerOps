import { afterEach, describe, expect, it, vi } from "vitest";

import { companiesSafeToRetire, scanCompany } from "../src/lib/scanner.js";
import { SOURCES, boardFor } from "../src/lib/sources/index.js";
import { parsePersonioXml, personio } from "../src/lib/sources/personio.js";
import { recruitee } from "../src/lib/sources/recruitee.js";
import type { Company } from "../src/types.js";
import { routeFetch } from "./helpers/fetch-routes.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

const rtApi = "https://acme.recruitee.com/api/offers/";
const rtCompany: Company = { name: "Acme", careers_url: "https://acme.recruitee.com/" };
const pxApi = "https://acme.jobs.personio.de/xml";
const pxCompany: Company = { name: "Acme", careers_url: "https://acme.jobs.personio.de" };

/** A feed of one position, wrapped in the root element. */
function feed(...positions: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?><workzag-jobs>${positions.join("")}</workzag-jobs>`;
}

describe("Recruitee and Personio boards", () => {
  it.each([
    ["https://acme.recruitee.com/", "recruitee", "acme"],
    ["https://acme.recruitee.com/o/backend-developer", "recruitee", "acme"],
    ["https://ACME.recruitee.com/o/x", "recruitee", "acme"],
    ["https://acme.jobs.personio.de", "personio", "acme"],
    ["https://acme.jobs.personio.de/job/1234567?language=de", "personio", "acme"],
    ["https://acme.jobs.personio.com/", "personio", "com:acme"],
    ["https://ACME.jobs.personio.COM/job/1", "personio", "com:acme"],
    ["https://acme-gmbh.jobs.personio.de/", "personio", "acme-gmbh"],
  ])("finds Recruitee and Personio boards: %s", (url, id, slug) => {
    const board = boardFor(url);
    expect(board && { id: board.source.id, slug: board.slug }).toEqual({ id, slug });
  });

  it.each([
    "https://www.recruitee.com/",
    "https://recruitee.com/",
    "https://www.personio.de/",
    "https://personio.de/",
    "https://app.recruitee.com/",
    "https://api.recruitee.com/",
    "https://docs.recruitee.com/",
    "https://help.recruitee.com/",
    "https://support.recruitee.com/",
    "https://blog.recruitee.com/",
    "https://WWW.recruitee.com/",
    "https://jobs.personio.de/",
    "https://acme.recruitee.com.evil.example/",
    "https://acme.jobs.personio.de.evil.example/",
    "https://acme.jobs.personio.org/",
    "https://a.b.recruitee.com/",
    "https://-bad.recruitee.com/",
    "https://-bad.jobs.personio.de/",
    "https://caf\u00e9.recruitee.com/",
    "https://caf\u00e9.jobs.personio.com/",
    "https://user@acme.recruitee.com/",
  ])("finds no board in %s", (url) => {
    expect(boardFor(url)).toBeNull();
  });

  it("adds both boards after the first five, so today's discovery order holds", () => {
    expect(SOURCES.slice(0, 7).map((s) => s.id)).toEqual([
      "ashby",
      "lever",
      "greenhouse",
      "smartrecruiters",
      "workable",
      "recruitee",
      "personio",
    ]);
  });

  it("builds each board's API URL", () => {
    expect(recruitee.apiUrl("acme")).toBe(rtApi);
    expect(personio.apiUrl("acme")).toBe(pxApi);
    expect(personio.apiUrl("com:acme")).toBe("https://acme.jobs.personio.com/xml");
  });
});

describe("reading a Recruitee board", () => {
  it("reads Recruitee offers with every location, the remote flag and the publish date", async () => {
    routeFetch({
      [rtApi]: {
        body: {
          offers: [
            {
              id: 1,
              title: "Backend Developer",
              careers_url: "https://acme.recruitee.com/o/backend-developer",
              remote: false,
              published_at: "2026-10-13 10:58:56 UTC",
              location: "Lisbon, Portugal",
              locations: [
                { city: "Lisbon", state: "Lisbon", country: "Portugal", country_code: "PT" },
                { city: "Berlin", state: "Berlin", country: "Germany", country_code: "DE" },
              ],
            },
            {
              id: 2,
              title: "Customer Success",
              careers_url: "https://acme.recruitee.com/o/customer-success",
              remote: true,
              published_at: "2026-11-01 08:00:00 UTC",
              location: "",
              locations: [],
            },
            {
              id: 3,
              title: "Field Engineer",
              careers_url: "https://acme.recruitee.com/o/field-engineer",
              remote: false,
              location: "Kifisia",
              country_code: "GR",
              locations: [],
            },
          ],
        },
      },
    });
    const r = await scanCompany(rtCompany);
    expect(r.method).toBe("recruitee");
    expect(r.error).toBe("");
    expect("complete" in r).toBe(false);
    expect(r.jobs).toEqual([
      {
        company: "Acme",
        title: "Backend Developer",
        url: "https://acme.recruitee.com/o/backend-developer",
        // The brief had "Lisbon / Berlin": boardLocation joins with "; ". Lisbon and Berlin are
        // known cities of PT and DE, so it adds no country to them.
        location: "Lisbon; Berlin",
        source: rtApi,
        postedAt: new Date("2026-10-13T10:58:56Z"),
      },
      {
        company: "Acme",
        title: "Customer Success",
        url: "https://acme.recruitee.com/o/customer-success",
        location: "Remote",
        source: rtApi,
        postedAt: new Date("2026-11-01T08:00:00Z"),
      },
      {
        company: "Acme",
        title: "Field Engineer",
        url: "https://acme.recruitee.com/o/field-engineer",
        location: "Kifisia, Greece",
        source: rtApi,
        postedAt: null,
      },
    ]);
  });

  it("marks each place of a remote offer, and reads the country by name when the code is missing or unknown", async () => {
    routeFetch({
      [rtApi]: {
        body: {
          offers: [
            {
              title: "Remote in two places",
              careers_url: "https://acme.recruitee.com/o/a",
              remote: true,
              locations: [
                { city: "Kifisia", country: "Greece" },
                { city: "Marousi", country_code: "XX", country: "Greece" },
              ],
            },
            {
              title: "Country only",
              careers_url: "https://acme.recruitee.com/o/b",
              locations: [{ city: "", state: "", country_code: "DE" }],
            },
            {
              title: "Nothing usable in locations",
              careers_url: "https://acme.recruitee.com/o/c",
              location: "Kifisia",
              country: "Greece",
              locations: [null, "Berlin", { city: "", country_code: "" }],
            },
          ],
        },
      },
    });
    const r = await scanCompany(rtCompany);
    expect(r.error).toBe("");
    expect(r.jobs.map((j) => j.location)).toEqual([
      "Kifisia, Greece (Remote); Marousi, Greece (Remote)",
      "Germany",
      "Kifisia, Greece",
    ]);
  });

  it("an offer with no publish date, or one that isn't a date, has none", async () => {
    routeFetch({
      [rtApi]: {
        body: {
          offers: [
            { title: "A", careers_url: "https://acme.recruitee.com/o/a" },
            { title: "B", careers_url: "https://acme.recruitee.com/o/b", published_at: "soon" },
            { title: "C", careers_url: "https://acme.recruitee.com/o/c", published_at: 12 },
          ],
        },
      },
    });
    const r = await scanCompany(rtCompany);
    expect(r.jobs.map((j) => j.postedAt)).toEqual([null, null, null]);
  });

  it("keeps an offer that has a link but no title, and skips one with no link or no shape", async () => {
    routeFetch({
      [rtApi]: {
        body: {
          offers: [
            { title: "Good", careers_url: "https://acme.recruitee.com/o/good" },
            { careers_url: "https://acme.recruitee.com/o/untitled" },
            { title: "   ", careers_url: "https://acme.recruitee.com/o/blank" },
            { title: "No link" },
            { title: "Blank link", careers_url: "  " },
            null,
            "text",
            { title: "Also good", careers_url: "https://acme.recruitee.com/o/also-good" },
          ],
        },
      },
    });
    const r = await scanCompany(rtCompany);
    expect(r.error).toBe("");
    expect(r.jobs.map((j) => [j.url, j.title])).toEqual([
      ["https://acme.recruitee.com/o/good", "Good"],
      ["https://acme.recruitee.com/o/untitled", ""],
      ["https://acme.recruitee.com/o/blank", ""],
      ["https://acme.recruitee.com/o/also-good", "Also good"],
    ]);
    // The offers with no link and the ones that are no offer are skipped: the read is partial.
    expect(r.complete).toBe(false);
    expect(companiesSafeToRetire([r], [])).toEqual([]);
  });

  it("a board whose offers all have links is read in full even when some have no title", async () => {
    routeFetch({
      [rtApi]: {
        body: {
          offers: [
            { title: "Good", careers_url: "https://acme.recruitee.com/o/good" },
            { careers_url: "https://acme.recruitee.com/o/untitled" },
          ],
        },
      },
    });
    const r = await scanCompany(rtCompany);
    expect(r.jobs.map((j) => j.title)).toEqual(["Good", ""]);
    expect("complete" in r).toBe(false);
    expect(companiesSafeToRetire([r], [])).toEqual(["Acme"]);
  });

  it("is an error when no offer can be read", async () => {
    routeFetch({ [rtApi]: { body: { offers: [{ title: "No link" }, null] } } });
    const r = await scanCompany(rtCompany);
    expect(r.error).toBe("2 postings unreadable");
    expect(r.jobs).toEqual([]);
  });

  it("an empty board is read in full", async () => {
    routeFetch({ [rtApi]: { body: { offers: [] } } });
    const r = await scanCompany(rtCompany);
    expect(r.error).toBe("");
    expect(r.jobs).toEqual([]);
    expect("complete" in r).toBe(false);
    expect(companiesSafeToRetire([r], [])).toEqual(["Acme"]);
  });

  it("makes one request, with the scan's user agent", async () => {
    const mock = routeFetch({ [rtApi]: { body: { offers: [] } } });
    await scanCompany(rtCompany);
    expect(mock.mock.calls.map((call) => call[0])).toEqual([rtApi]);
    expect(new Headers(mock.mock.calls[0]?.[1]?.headers).get("user-agent")).toBe(
      "career-ops-scan/1.0",
    );
  });

  it("reports an HTTP error, with no jobs", async () => {
    routeFetch({ [rtApi]: { status: 503, body: "Service Unavailable" } });
    const r = await scanCompany(rtCompany);
    expect(r.error).toContain("503");
    expect(r.jobs).toEqual([]);
  });
});

const PERSONIO_FEED = `<?xml version="1.0" encoding="UTF-8"?>
<workzag-jobs>
  <position>
    <id>1234567</id><subcompany>Acme GmbH</subcompany><office>München</office>
    <additionalOffices><office>Berlin</office><office>Remote</office></additionalOffices>
    <department>Engineering</department>
    <name><![CDATA[Softwareentwickler (m/w/d) Backend & APIs]]></name>
    <jobDescriptions><jobDescription><name>Deine Aufgaben</name>
      <value><![CDATA[<p>Du baust <name>APIs</name></p>]]></value></jobDescription></jobDescriptions>
    <employmentType>permanent</employmentType><createdAt>2026-11-02T09:15:00+0100</createdAt>
  </position>
  <position><id>7654321</id><office>Wien</office><name>R&amp;D Engineer &#8211; Sensors</name><createdAt>not a date</createdAt></position>
</workzag-jobs>`;

describe("reading a Personio board", () => {
  it("reads Personio's XML feed without a parser library", async () => {
    routeFetch({ [pxApi]: { body: PERSONIO_FEED } });
    const r = await scanCompany(pxCompany);
    expect(r.method).toBe("personio");
    expect(r.error).toBe("");
    expect("complete" in r).toBe(false);
    expect(r.jobs).toEqual([
      {
        company: "Acme",
        title: "Softwareentwickler (m/w/d) Backend & APIs",
        url: "https://acme.jobs.personio.de/job/1234567",
        // The brief had "München / Berlin / Remote": boardLocation joins with "; ".
        location: "München; Berlin; Remote",
        source: pxApi,
        postedAt: new Date("2026-11-02T08:15:00.000Z"),
      },
      {
        company: "Acme",
        title: "R&D Engineer – Sensors",
        url: "https://acme.jobs.personio.de/job/7654321",
        location: "Wien",
        source: pxApi,
        postedAt: null,
      },
    ]);
  });

  it("reads a board on the .com host through the same feed, with links on that host", async () => {
    const mock = routeFetch({
      "https://acme.jobs.personio.com/xml": {
        body: feed("<position><id>42</id><office>Dublin</office><name>Engineer</name></position>"),
      },
    });
    const r = await scanCompany({ name: "Acme", careers_url: "https://acme.jobs.personio.com/" });
    expect(r.error).toBe("");
    expect(r.jobs).toEqual([
      {
        company: "Acme",
        title: "Engineer",
        url: "https://acme.jobs.personio.com/job/42",
        location: "Dublin",
        source: "https://acme.jobs.personio.com/xml",
        postedAt: null,
      },
    ]);
    // One request, no language parameter: a posting with no translation must not be dropped.
    expect(mock.mock.calls.map((call) => call[0])).toEqual(["https://acme.jobs.personio.com/xml"]);
    expect(new Headers(mock.mock.calls[0]?.[1]?.headers).get("user-agent")).toBe(
      "career-ops-scan/1.0",
    );
  });

  it("puts a position's id in its link as one path segment", async () => {
    routeFetch({
      [pxApi]: {
        body: feed(
          "<position><id>12/3 4</id><name>Odd id</name></position>",
          "<position><id>99</id><name>Plain id</name></position>",
        ),
      },
    });
    const r = await scanCompany(pxCompany);
    expect(r.jobs.map((j) => j.url)).toEqual([
      "https://acme.jobs.personio.de/job/12%2F3%204",
      "https://acme.jobs.personio.de/job/99",
    ]);
  });

  it("keeps a position that has an id but no name, and skips one with no id", async () => {
    routeFetch({
      [pxApi]: {
        body: feed(
          "<position><id>1</id><name>Good</name><office>Wien</office></position>",
          "<position><id>2</id><office>Wien</office></position>",
          "<position><id>3</id><name>   </name><office>Wien</office></position>",
          "<position><name>No id</name><office>Wien</office></position>",
          "<position></position>",
          "<position><id>6</id><name>Also good</name></position>",
        ),
      },
    });
    const r = await scanCompany(pxCompany);
    expect(r.error).toBe("");
    expect(r.jobs.map((j) => [j.url, j.title])).toEqual([
      ["https://acme.jobs.personio.de/job/1", "Good"],
      ["https://acme.jobs.personio.de/job/2", ""],
      ["https://acme.jobs.personio.de/job/3", ""],
      ["https://acme.jobs.personio.de/job/6", "Also good"],
    ]);
    // The positions with no id are skipped: the read is partial.
    expect(r.complete).toBe(false);
    expect(companiesSafeToRetire([r], [])).toEqual([]);
  });

  it("a board whose positions all have ids is read in full even when some have no name", async () => {
    routeFetch({
      [pxApi]: {
        body: feed(
          "<position><id>1</id><name>Good</name></position>",
          "<position><id>2</id></position>",
        ),
      },
    });
    const r = await scanCompany(pxCompany);
    expect(r.jobs.map((j) => j.title)).toEqual(["Good", ""]);
    expect("complete" in r).toBe(false);
    expect(companiesSafeToRetire([r], [])).toEqual(["Acme"]);
  });

  it("is an error when no position can be read", async () => {
    routeFetch({
      [pxApi]: { body: feed("<position><name>No id</name></position>", "<position/>") },
    });
    const r = await scanCompany(pxCompany);
    expect(r.error).toBe("2 postings unreadable");
    expect(r.jobs).toEqual([]);
  });

  it("a feed cut off inside a position leaves the read partial", async () => {
    routeFetch({
      [pxApi]: {
        body: `<workzag-jobs><position><id>1</id><name>Good</name></position><position><id>2</id><name>Cut o`,
      },
    });
    const r = await scanCompany(pxCompany);
    expect(r.error).toBe("");
    expect(r.jobs.map((j) => j.title)).toEqual(["Good"]);
    expect(r.complete).toBe(false);
    expect(companiesSafeToRetire([r], [])).toEqual([]);
  });

  it("a feed with no closing root leaves the read partial, even when it ends between positions", async () => {
    routeFetch({
      [pxApi]: {
        body: `<?xml version="1.0"?><workzag-jobs><position><id>1</id><name>Good</name></position>`,
      },
    });
    const r = await scanCompany(pxCompany);
    expect(r.error).toBe("");
    expect(r.jobs.map((j) => j.title)).toEqual(["Good"]);
    expect(r.complete).toBe(false);
    expect(companiesSafeToRetire([r], [])).toEqual([]);
  });

  it.each([
    ["the root alone", "<workzag-jobs>"],
    ["the prolog and the root", '<?xml version="1.0" encoding="UTF-8"?>\n<workzag-jobs>\n  '],
    ["a root with an attribute", '<workzag-jobs xmlns="x">'],
  ])("a feed cut off right after %s is an error, not an empty board", async (_what, body) => {
    routeFetch({ [pxApi]: { body } });
    const r = await scanCompany(pxCompany);
    expect(r.error).toBe("1 posting unreadable");
    expect(r.jobs).toEqual([]);
    expect(companiesSafeToRetire([r], [])).toEqual([]);
  });

  it.each([
    ["an empty root", "<workzag-jobs></workzag-jobs>"],
    ["a self-closed root", "<workzag-jobs/>"],
    ["an empty root with its prolog", '<?xml version="1.0"?>\n<workzag-jobs>\n</workzag-jobs>\n'],
  ])("%s is a board with no jobs, read in full", async (_what, body) => {
    routeFetch({ [pxApi]: { body } });
    const r = await scanCompany(pxCompany);
    expect(r.error).toBe("");
    expect(r.jobs).toEqual([]);
    expect("complete" in r).toBe(false);
    expect(companiesSafeToRetire([r], [])).toEqual(["Acme"]);
  });

  it.each([
    ["jobDescriptions", "<jobDescriptions><jobDescription><name>Aufgaben</name>"],
    ["additionalOffices", "<additionalOffices><office>Berlin</office>"],
  ])(
    "a position with an unclosed %s is unreadable: skipped, and the read is partial",
    async (_tag, open) => {
      routeFetch({
        [pxApi]: {
          body: feed(
            "<position><id>1</id><name>Good</name></position>",
            `<position><id>2</id><name>Broken</name>${open}<id>9</id></position>`,
            "<position><id>3</id><name>Also good</name></position>",
          ),
        },
      });
      const r = await scanCompany(pxCompany);
      expect(r.error).toBe("");
      expect(r.jobs.map((j) => [j.url, j.title])).toEqual([
        ["https://acme.jobs.personio.de/job/1", "Good"],
        ["https://acme.jobs.personio.de/job/3", "Also good"],
      ]);
      expect(r.complete).toBe(false);
      expect(companiesSafeToRetire([r], [])).toEqual([]);
    },
  );

  it("reports an HTTP error, with no jobs", async () => {
    routeFetch({ [pxApi]: { status: 500, body: "boom" } });
    const r = await scanCompany(pxCompany);
    expect(r.error).toContain("500");
    expect(r.jobs).toEqual([]);
  });
});

describe("parsePersonioXml", () => {
  it("decodes XML text once", () => {
    expect(
      parsePersonioXml(
        "<workzag-jobs><position><id>1</id><name>A &amp;lt; B &#x2013; &quot;C&quot; &apos;D&apos;</name></position></workzag-jobs>",
      ),
    ).toEqual([{ id: "1", name: `A &lt; B – "C" 'D'`, offices: [], createdAt: null }]);
  });

  it("decodes &gt; and &lt;, hex in either case, and leaves what is not an entity as it is", () => {
    const [position] = parsePersonioXml(
      feed(
        "<position><id>1</id><name>&lt;b&gt; &#X41;&#x42;&#67; &nbsp; &bogus; &#0; &#xD800; &#1114112; &amp</name></position>",
      ),
    );
    expect(position?.name).toBe("<b> ABC &nbsp; &bogus; &#0; &#xD800; &#1114112; &amp");
  });

  it("unwraps CDATA, joins pieces and collapses white space", () => {
    const [position] = parsePersonioXml(
      feed(
        "<position><id> 1 </id><name>\n  <![CDATA[ Senior\n   Engineer ]]>  &amp;  <![CDATA[ (m/f/d) ]]>\n</name></position>",
      ),
    );
    expect(position).toEqual({
      id: "1",
      name: "Senior Engineer & (m/f/d)",
      offices: [],
      createdAt: null,
    });
  });

  it("reads the office and every additional office, the main one first", () => {
    const [position] = parsePersonioXml(
      feed(
        `<position><additionalOffices><office>Berlin</office><office> </office><office>Köln</office></additionalOffices>
         <id>1</id><office>München</office><name>X</name><createdAt>2026-11-02T09:15:00+0100</createdAt></position>`,
      ),
    );
    expect(position).toEqual({
      id: "1",
      name: "X",
      offices: ["München", "Berlin", "Köln"],
      createdAt: "2026-11-02T09:15:00+0100",
    });
  });

  it("reads nothing from the job descriptions, even a name, id or office in their HTML", () => {
    const description = `<jobDescriptions><jobDescription><name>Deine Aufgaben</name><id>999</id><office>Paris</office>
      <value><![CDATA[<p><name>APIs</name><id>998</id><office>Rom</office><createdAt>2020-01-01T00:00:00+0000</createdAt></p>]]></value></jobDescription></jobDescriptions>`;
    expect(
      parsePersonioXml(
        feed(
          `<position>${description}<id>5</id></position>`,
          `<position><id>6</id><name>Real</name>${description}<office>Wien</office></position>`,
        ),
      ),
    ).toEqual([
      { id: "5", name: "", offices: [], createdAt: null },
      { id: "6", name: "Real", offices: ["Wien"], createdAt: null },
    ]);
  });

  it("is not fooled by markup inside CDATA, even a closing position tag", () => {
    const positions = parsePersonioXml(
      feed(
        `<position><id>1</id><name>One</name><jobDescriptions><jobDescription><value><![CDATA[<p>text</position><position><id>999</id><name>Fake</name></position></jobDescriptions><p>]]></value></jobDescription></jobDescriptions></position>`,
        `<position><id>2</id><name><![CDATA[Two </name> still two]]></name></position>`,
      ),
    );
    expect(positions).toEqual([
      { id: "1", name: "One", offices: [], createdAt: null },
      { id: "2", name: "Two </name> still two", offices: [], createdAt: null },
    ]);
  });

  it("reads tags with attributes and self-closing ones, and not a longer tag name", () => {
    const positions = parsePersonioXml(
      `<workzag-jobs xmlns:x="y"><positions><position kind="a"><id kind="n">1</id><office/><name lang="de">Eins</name><nameplate>No</nameplate><createdAt/></position><position/></positions></workzag-jobs>`,
    );
    expect(positions).toEqual([
      { id: "1", name: "Eins", offices: [], createdAt: null },
      { id: "", name: "", offices: [], createdAt: null },
    ]);
  });

  it("returns a position cut off before its closing tag as an empty one, and stops there", () => {
    expect(
      parsePersonioXml(
        "<workzag-jobs><position><id>1</id></position><position><id>2</id><name>Cut",
      ),
    ).toEqual([
      { id: "1", name: "", offices: [], createdAt: null },
      { id: "", name: "", offices: [], createdAt: null },
    ]);
  });

  it("returns a position with an unclosed jobDescriptions or additionalOffices as an empty one", () => {
    expect(
      parsePersonioXml(
        feed(
          "<position><id>1</id><name>A</name><jobDescriptions><jobDescription></position>",
          "<position><id>2</id><name>B</name><additionalOffices><office>Berlin</office></position>",
          "<position><id>3</id><name>C</name></position>",
        ),
      ),
    ).toEqual([
      { id: "", name: "", offices: [], createdAt: null },
      { id: "", name: "", offices: [], createdAt: null },
      { id: "3", name: "C", offices: [], createdAt: null },
    ]);
  });

  it("returns a marker for a feed with no closing root, after the positions it has", () => {
    const marker = { id: "", name: "", offices: [], createdAt: null };
    expect(parsePersonioXml("<workzag-jobs>")).toEqual([marker]);
    expect(parsePersonioXml('<workzag-jobs xmlns="x">\n')).toEqual([marker]);
    expect(parsePersonioXml("<workzag-jobs><position><id>1</id><name>A</name></position>")).toEqual(
      [{ id: "1", name: "A", offices: [], createdAt: null }, marker],
    );
    // A position cut off in a feed with no closing root is one marker, not two.
    expect(parsePersonioXml("<workzag-jobs><position><id>1</id><name>A")).toEqual([marker]);
  });

  it("reads no position past the closing root, and marks the read as cut off", () => {
    expect(
      parsePersonioXml(
        "<workzag-jobs></workzag-jobs><position><id>9</id><name>Late</name></position>",
      ),
    ).toEqual([{ id: "", name: "", offices: [], createdAt: null }]);
  });

  it("decodes the text of a CDATA section too, once", () => {
    const [position] = parsePersonioXml(
      feed(
        "<position><id>1</id><name><![CDATA[R&amp;D]]></name><office><![CDATA[A &amp;lt; B]]></office></position>",
      ),
    );
    expect(position).toEqual({ id: "1", name: "R&D", offices: ["A &lt; B"], createdAt: null });
  });

  it("an empty feed has no positions", () => {
    expect(parsePersonioXml("<workzag-jobs></workzag-jobs>")).toEqual([]);
    expect(parsePersonioXml("<workzag-jobs/>")).toEqual([]);
    expect(parsePersonioXml('<?xml version="1.0"?><workzag-jobs>\n</workzag-jobs>')).toEqual([]);
  });

  it.each([
    ["an HTML page", "<html><body>Wartungsarbeiten</body></html>"],
    ["an empty body", ""],
    ["JSON", '{"error":"Not Found"}'],
    ["a different root", "<jobs><position><id>1</id></position></jobs>"],
    ["a longer root name", "<workzag-jobsfoo></workzag-jobsfoo>"],
    ["a root hidden in CDATA", "<html><![CDATA[<workzag-jobs></workzag-jobs>]]></html>"],
  ])("throws for %s", (_what, text) => {
    expect(() => parsePersonioXml(text)).toThrow("unexpected Personio response");
  });
});

describe("a body of the wrong shape", () => {
  it("a body of the wrong shape is an error, not an empty board", async () => {
    routeFetch({ [rtApi]: { body: { error: "Not Found" } } });
    const recruiteeResult = await scanCompany(rtCompany);
    expect(recruiteeResult.error).toBe("unexpected Recruitee response");
    expect(recruiteeResult.jobs).toEqual([]);
    expect(recruiteeResult.method).toBe("recruitee");

    routeFetch({ [rtApi]: { body: { offers: { 0: {} } } } });
    expect((await scanCompany(rtCompany)).error).toBe("unexpected Recruitee response");
    routeFetch({ [rtApi]: { body: [] } });
    expect((await scanCompany(rtCompany)).error).toBe("unexpected Recruitee response");

    routeFetch({ [pxApi]: { body: "<html><body>Wartungsarbeiten</body></html>" } });
    const personioResult = await scanCompany(pxCompany);
    expect(personioResult.error).toBe("unexpected Personio response");
    expect(personioResult.jobs).toEqual([]);
    expect(personioResult.method).toBe("personio");

    routeFetch({ [pxApi]: { body: "<workzag-jobs></workzag-jobs>" } });
    const empty = await scanCompany(pxCompany);
    expect(empty.jobs).toEqual([]);
    expect(empty.error).toBe("");
    expect("complete" in empty).toBe(false);
    expect(companiesSafeToRetire([empty], [])).toEqual(["Acme"]);
  });
});

describe("parsePersonioXml on large input", () => {
  const repeat = (text: string, times: number) => text.repeat(times);

  function timed(xml: string): { ms: number; positions: number } {
    const start = performance.now();
    const positions = parsePersonioXml(xml).length;
    return { ms: performance.now() - start, positions };
  }

  it("reads 20,000 positions with long descriptions in well under a few seconds", () => {
    const description = `<jobDescriptions><jobDescription><name>Aufgaben</name><value><![CDATA[${repeat("<p>Du baust <b>APIs</b> &amp; mehr.</p>", 20)}]]></value></jobDescription></jobDescriptions>`;
    const one = `<position><id>1</id><office>München</office><additionalOffices><office>Berlin</office></additionalOffices><name>Engineer &amp; Co</name>${description}<createdAt>2026-11-02T09:15:00+0100</createdAt></position>`;
    const { ms, positions } = timed(feed(repeat(one, 20_000)));
    expect(positions).toBe(20_000);
    expect(ms).toBeLessThan(3000);
  });

  it.each([
    ["positions that never close", repeat("<position>", 200_000)],
    [
      "names that never close, in many positions",
      repeat("<position><id>1</id><name></position>", 100_000),
    ],
    ["names that never close in one position", `<position>${repeat("<name>", 300_000)}</position>`],
    [
      "many small CDATA sections",
      `<position><name>${repeat("<![CDATA[a]]>", 300_000)}</name></position>`,
    ],
    [
      "CDATA that never closes",
      `<position><name>${repeat("<![CDATA[", 200_000)}</name></position>`,
    ],
    [
      "offices that never close",
      `<position><additionalOffices>${repeat("<office>", 200_000)}</additionalOffices></position>`,
    ],
    [
      "tags that only start like the ones read",
      `<position>${repeat("<nameX<idX<officeX", 100_000)}</position>`,
    ],
    [
      "entities that never end",
      `<position><id>1</id><name>${repeat("&#", 300_000)}</name></position>`,
    ],
    [
      "descriptions that never close",
      `<position>${repeat("<jobDescriptions>", 200_000)}<id>1</id></position>`,
    ],
    ["white space", `<position><name>${repeat(" \n", 500_000)}x</name></position>`],
  ])("reads %s in linear time", (_what, body) => {
    const { ms } = timed(feed(body));
    expect(ms).toBeLessThan(1500);
  });
});

describe("a closing root that came early", () => {
  const marker = { id: "", name: "", offices: [], createdAt: null };
  const first = "<position><id>1</id><name>A</name></position>";
  const late = "<position><id>2</id><name>B</name></position>";

  it("returns a marker after the positions read, so the read is partial", () => {
    expect(parsePersonioXml(`<workzag-jobs>${first}</workzag-jobs>${late}</workzag-jobs>`)).toEqual(
      [{ id: "1", name: "A", offices: [], createdAt: null }, marker],
    );
    expect(parsePersonioXml(`<workzag-jobs/>${late}`)).toEqual([marker]);
  });

  it.each([
    ["white space", "\n  \n"],
    ["a position-like tag name", "<positions><id>2</id></positions>"],
    ["an unrelated element", "<footer>bye</footer>"],
  ])("does not mark a feed that ends in %s after the closing root", (_what, tail) => {
    expect(parsePersonioXml(`<workzag-jobs>${first}</workzag-jobs>${tail}`)).toEqual([
      { id: "1", name: "A", offices: [], createdAt: null },
    ]);
  });

  it("does not mark a feed whose descriptions hold a closing root and a position inside CDATA", () => {
    const description = `<jobDescriptions><jobDescription><value><![CDATA[</workzag-jobs>${late}]]></value></jobDescription></jobDescriptions>`;
    expect(
      parsePersonioXml(
        `<workzag-jobs><position><id>1</id><name>A</name>${description}</position></workzag-jobs>`,
      ),
    ).toEqual([{ id: "1", name: "A", offices: [], createdAt: null }]);
  });

  it("leaves the board's read partial, so no posting is retired on it", async () => {
    routeFetch({
      [pxApi]: { body: `<workzag-jobs>${first}</workzag-jobs>${late}</workzag-jobs>` },
    });
    const r = await scanCompany(pxCompany);
    expect(r.error).toBe("");
    expect(r.jobs.map((j) => j.title)).toEqual(["A"]);
    expect(r.complete).toBe(false);
    expect(companiesSafeToRetire([r], [])).toEqual([]);
  });

  it("still reads a whole feed with a closing root as complete", async () => {
    routeFetch({ [pxApi]: { body: `${feed(first, late)}\n` } });
    const r = await scanCompany(pxCompany);
    expect(r.error).toBe("");
    expect(r.jobs.map((j) => j.title)).toEqual(["A", "B"]);
    expect(r.complete).toBeUndefined();
    expect(companiesSafeToRetire([r], [])).toEqual(["Acme"]);
  });
});
