import type { ReportView } from "./report-view";

/** Failed answers in a row while a report is being written before the window says so. */
const MISSES = 3;

/**
 * Follows one job's report until it is there or can't be: has it written when nobody asked for it
 * yet, then asks how far it is after each `wait`. Rejects when the first answer, or the start,
 * fails, and when the connection is gone while it waits. Once `closed`, it shows and asks nothing.
 */
export async function followReport({
  ask,
  show,
  wait,
  closed,
}: {
  ask(method: "GET" | "POST"): Promise<ReportView>;
  show(view: ReportView): void;
  wait(): Promise<void>;
  closed(): boolean;
}): Promise<void> {
  let view = await ask("GET");
  if (view.state === "none") {
    if (closed()) return;
    view = await ask("POST");
  }
  let missed = 0;
  while (!closed()) {
    // It was asked for, its job is over, and there is no report.
    if (view.state === "none") view = { state: "failed" };
    if (missed === 0) show(view);
    if (view.state !== "writing") return;
    await wait();
    if (closed()) return;
    try {
      view = await ask("GET");
      missed = 0;
    } catch (err) {
      missed += 1;
      if (missed === MISSES) throw err;
    }
  }
}
