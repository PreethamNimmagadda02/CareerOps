import { describe, expect, it } from "vitest";
import { readableReport } from "../web/lib/readable-report";
import { stackTables } from "../web/lib/stack-tables";

const HEADING = `# Evaluation: Northwind — Backend Engineer — Payments

**Date:** 2026-12-30
**URL:** https://jobs.test/1
**Provider:** Nvidia (nemotron)
**Report #:** 7

---

`;
const BODY = `## A) ROLE SUMMARY
Payments.

---

**Date:** as soon as possible
`;

describe("readableReport", () => {
  it("drops the heading we store, and keeps the day from it", () => {
    expect(readableReport(HEADING + BODY)).toEqual({ text: BODY, writtenOn: "30 Dec 2026" });
  });

  it("shows a report without that heading whole", () => {
    expect(readableReport(BODY)).toEqual({ text: BODY, writtenOn: null });
    const shortHeading = HEADING.replace(/^\*\*Provider.*\n/m, "") + BODY;
    expect(readableReport(shortHeading)).toEqual({ text: shortHeading, writtenOn: null });
  });

  it("takes the heading only from the top", () => {
    const quoted = BODY + HEADING;
    expect(readableReport(quoted)).toEqual({ text: quoted, writtenOn: null });
  });
});

/** A table as react-markdown hands it over: cells and rows with line ends between them. */
type Node = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
};
const text = (value: string): Node => ({ type: "text", value });
const el = (tagName: string, children: Node[]): Node => ({
  type: "element",
  tagName,
  properties: {},
  children: children.flatMap((child) => [text("\n"), child]),
});
const row = (tag: "th" | "td", cells: string[]) =>
  el(
    "tr",
    cells.map((cell) => ({ ...el(tag, []), children: [el("strong", []), text(cell)] })),
  );
const table = (head: string[] | null, ...rows: string[][]) =>
  el("table", [
    ...(head ? [el("thead", [row("th", head)])] : []),
    el(
      "tbody",
      rows.map((cells) => row("td", cells)),
    ),
  ]);

function all(node: Node, tagName: string): Node[] {
  const inside = (node.children ?? []).flatMap((child) => all(child, tagName));
  return node.tagName === tagName ? [node, ...inside] : inside;
}
function stacked(node: Node): Node {
  const root = { type: "root", children: [el("section", [node])] };
  stackTables()(root);
  return root;
}

describe("stackTables", () => {
  it("names each cell of a wide table, and keeps it a table for screen readers", () => {
    const tree = stacked(
      table(["Needs", "Yours", "Strength"], ["Go", "4 years", "Strong"], ["SQL", "None", "Gap"]),
    );
    expect(all(tree, "table")[0]!.properties).toEqual({ dataStack: "", role: "table" });
    expect(all(tree, "tr").map((r) => r.properties!.role)).toEqual(["row", "row", "row"]);
    expect(all(tree, "th").map((c) => c.properties!.role)).toEqual(Array(3).fill("columnheader"));
    expect([all(tree, "thead"), all(tree, "tbody")].flat().map((g) => g.properties)).toEqual(
      Array(2).fill({ role: "rowgroup" }),
    );
    expect(
      all(tree, "td")
        .slice(0, 3)
        .map((c) => c.properties),
    ).toEqual([
      { role: "cell", dataHeading: "" },
      { role: "cell", dataLabel: "Yours" },
      { role: "cell", dataLabel: "Strength" },
    ]);
  });

  it("puts what a numbered row is about beside its number", () => {
    const tree = stacked(table(["#", "Section", "Why"], ["1", "Summary", "Too long"]));
    expect(all(tree, "td").map((c) => c.properties)).toEqual([
      { role: "cell", dataHeading: "" },
      { role: "cell", dataHeading: "" },
      { role: "cell", dataLabel: "Why" },
    ]);
  });

  it("leaves a table of two columns alone, and one without a head", () => {
    for (const plain of [
      table(["Field", "Value"], ["Remote", "Yes"]),
      table(null, ["a", "b", "c"]),
    ]) {
      const before = JSON.stringify(plain);
      stacked(plain);
      expect(JSON.stringify(plain)).toBe(before);
    }
  });
});
