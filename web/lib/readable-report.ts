import { formatDay } from "../../src/lib/dates";

/**
 * What the stored file starts with (see `writeReport`): the window has the company, the role and
 * the link above the report already, and the service's name and the number say nothing to a reader.
 */
const HEADING =
  /^# Evaluation: .+\n\n\*\*Date:\*\* (\d{4}-\d{2}-\d{2})\n\*\*URL:\*\* .*\n\*\*Provider:\*\* .*\n\*\*Report #:\*\* .*\n\n---\n+/;

/** A stored report as it is shown: without its heading, and the day it was written on. */
export function readableReport(markdown: string): { text: string; writtenOn: string | null } {
  const heading = HEADING.exec(markdown);
  if (!heading) return { text: markdown, writtenOn: null };
  return {
    text: markdown.slice(heading[0].length),
    writtenOn: formatDay(new Date(heading[1]!)) || null,
  };
}
