import { vi, type Mock } from "vitest";

/** Thrown by the stubbed `process.exit`, to stop the CLI the way a real exit would. */
export class ExitSignal extends Error {
  constructor(readonly code: number) {
    super(`process.exit(${code})`);
  }
}

/**
 * Run a CLI in-process, the way `node dist/cli/<name>.js <argv>` would, and
 * return its exit code and the lines it logged.
 *
 * Each CLI runs `main()` when imported and ends with
 * `main().then(closeDb).catch(err => { log.error("❌ Fatal: …"); process.exit(1) })`.
 * The stubbed `process.exit` stops `main` at its own exit, as a real exit
 * would, but lets the top-level handler's exit return: otherwise that exit
 * would become an unhandled rejection. The run is over when `closeDb` is
 * called (a normal end) or when the top-level handler exits.
 *
 * `load` imports the CLI, e.g. `() => import("../src/cli/scan.ts")`. Modules
 * are reset first, so the CLI runs again on every call. Create its mocks in
 * `vi.hoisted`, so every run sees the same instances. `closeDb` is the mocked
 * `closeDb` from `src/lib/db.js`.
 */
export async function runCli(
  load: () => Promise<unknown>,
  argv: string[],
  closeDb: Mock,
): Promise<{ exitCode: number; lines: string[] }> {
  const lines: string[] = [];
  let exitCode: number | undefined;
  let finish!: () => void;
  const finished = new Promise<void>((r) => (finish = r));
  const write = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    for (const l of String(chunk).split("\n").slice(0, -1))
      lines.push(l.replace(/^\[\d\d:\d\d:\d\d\] /, "")); // drop log.step's timestamp
    return true;
  });
  const exit = vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
    exitCode ??= code ?? 0;
    // The top-level handler logs "❌ Fatal: …" just before its own exit: let that one return.
    if (lines.at(-1)?.startsWith("❌ Fatal:")) {
      finish();
      return undefined as never;
    }
    throw new ExitSignal(code ?? 0); // an exit inside main(): stop main like a real exit
  }) as typeof process.exit);
  closeDb.mockImplementation(async () => finish());
  const savedArgv = process.argv;
  process.argv = ["node", "cli", ...argv];
  vi.resetModules();
  try {
    await load();
    await finished;
  } finally {
    process.argv = savedArgv;
    write.mockRestore();
    exit.mockRestore();
  }
  return {
    exitCode: exitCode ?? 0,
    // The handler's report of an exit inside main() is the harness's doing, not the CLI's output.
    lines: lines.filter((l) => !l.startsWith("❌ Fatal: process.exit(")),
  };
}
