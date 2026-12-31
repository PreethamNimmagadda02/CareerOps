/** The parts of a page's tree (hast) that this needs. */
interface Node {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
}

const ROLES: Record<string, string> = {
  table: "table",
  thead: "rowgroup",
  tbody: "rowgroup",
  tr: "row",
  th: "columnheader",
  td: "cell",
};

const childrenNamed = (node: Node, ...names: string[]) =>
  (node.children ?? []).filter((child) => child.tagName && names.includes(child.tagName));

const textOf = (node: Node): string =>
  node.value ?? (node.children ?? []).map(textOf).join("").trim();

function stack(table: Node): void {
  const groups = childrenNamed(table, "thead", "tbody");
  const head = groups.find((group) => group.tagName === "thead");
  const columns = head ? childrenNamed(head, "tr").flatMap((row) => childrenNamed(row, "th")) : [];
  if (columns.length < 3) return;

  const labels = columns.map(textOf);
  // A first column of plain numbers ("#") says nothing alone: what the row is about goes with it.
  const headings = /\p{L}/u.test(labels[0]!) ? 1 : 2;
  const mark = (node: Node, more: Record<string, unknown> = {}) => {
    node.properties = { ...node.properties, ...more, role: ROLES[node.tagName!] };
  };
  mark(table, { dataStack: "" });
  for (const group of groups) {
    mark(group);
    for (const row of childrenNamed(group, "tr")) {
      mark(row);
      childrenNamed(row, "th", "td").forEach((cell, i) => {
        if (cell.tagName === "th") mark(cell);
        else mark(cell, i < headings ? { dataHeading: "" } : { dataLabel: labels[i] });
      });
    }
  }
}

/**
 * Rehype plugin: a table with three or more columns is too wide for a phone, so the page shows each
 * of its rows as a block there (`[data-stack]` in globals.css). This names every cell after its
 * column for that. The roles keep it a table for screen readers, which the blocks would undo.
 */
export function stackTables() {
  return (tree: Node): void => {
    const visit = (node: Node) => {
      if (node.tagName === "table") stack(node);
      else node.children?.forEach(visit);
    };
    visit(tree);
  };
}
