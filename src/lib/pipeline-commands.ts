/**
 * Pipeline command definitions, shared by the web tier (which enqueues jobs)
 * and the worker tier (which runs them). Keeping this in `src/lib` — rather than
 * in the Next.js `web/` tree — lets the standalone worker import it without
 * reaching across the web bundle.
 */

export const PIPELINE_COMMANDS = [
  "scan",
  "scan:fallback",
  "evaluate",
  "evaluate:all",
  "evaluate:dry",
  "refresh",
  "tailor",
  "render-cv",
] as const;

export type PipelineCommand = (typeof PIPELINE_COMMANDS)[number];

export function isPipelineCommand(value: string): value is PipelineCommand {
  return (PIPELINE_COMMANDS as readonly string[]).includes(value);
}

/**
 * Commands only the system queues, never a user: `refresh` is the background
 * matching and scoring that runs after the shared scan. The web tier rejects
 * these (see `isUserCommand`), and its browser code can't name them.
 */
export const BACKGROUND_COMMANDS = ["refresh"] as const;

export type BackgroundCommand = (typeof BACKGROUND_COMMANDS)[number];

/**
 * Commands that act on one job (an application), named by `Job.target`: `tailor`
 * writes a tailored résumé for it and `render-cv` makes its PDF. The web tier
 * queues them from their own routes, so the pipeline route rejects them (see
 * `isUserCommand`). They don't hold up the user's scan or score runs, and
 * queued runs don't hold them up: the worker claims them first, so they wait
 * only for a free worker slot. `latestActiveJobForUser` and
 * `refreshCandidateWhere` don't count them as "a run in flight".
 */
export const TARGETED_COMMANDS = [
  "tailor",
  "render-cv",
] as const satisfies readonly PipelineCommand[];

export type TargetedCommand = (typeof TARGETED_COMMANDS)[number];

/** The commands a user may start from the dashboard. */
export type UserCommand = Exclude<PipelineCommand, BackgroundCommand | TargetedCommand>;

export function isBackgroundCommand(value: string): value is BackgroundCommand {
  return (BACKGROUND_COMMANDS as readonly string[]).includes(value);
}

export function isTargetedCommand(value: string): value is TargetedCommand {
  return (TARGETED_COMMANDS as readonly string[]).includes(value);
}

export const USER_COMMANDS: readonly UserCommand[] = PIPELINE_COMMANDS.filter(
  (c): c is UserCommand => !isBackgroundCommand(c) && !isTargetedCommand(c),
);

export function isUserCommand(value: string): value is UserCommand {
  return (USER_COMMANDS as readonly string[]).includes(value);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a string is a UUID: the shape of every id the database holds. */
export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

/**
 * The id a per-job CLI acts on: `--application <id>` or `--application=<id>`,
 * else the `CAREER_OPS_TARGET` the worker sets. Null unless it is a UUID.
 */
export function readTarget(argv: readonly string[], env: NodeJS.ProcessEnv): string | null {
  let fromArgs: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === "--application") {
      fromArgs = argv[i + 1];
      break;
    }
    if (arg.startsWith("--application=")) {
      fromArgs = arg.slice("--application=".length);
      break;
    }
  }
  const value = fromArgs ?? env.CAREER_OPS_TARGET;
  return value !== undefined && isUuid(value) ? value : null;
}

/**
 * Why a job can't run, or null when it can: a per-job command needs the id of
 * the job it acts on. The worker fails such a job without starting anything.
 */
export function targetProblem(job: { command: string; target: string | null }): string | null {
  if (!isTargetedCommand(job.command)) return null;
  if (job.target !== null && isUuid(job.target)) return null;
  return `${job.command} needs the id of the job it acts on.`;
}

/**
 * The environment for a job's child process: the worker's own, plus the job's
 * owner, and its target when the command is a per-job one. A stale
 * `CAREER_OPS_TARGET` in the worker's environment never reaches any other command.
 */
export function childEnv(
  job: { userId: string; command: string; target: string | null },
  base: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...base,
    FORCE_COLOR: "0",
    npm_config_progress: "false",
    // Attribute every scanned/evaluated row to the job's owner.
    CAREER_OPS_USER_ID: job.userId,
  };
  if (isTargetedCommand(job.command) && job.target !== null) env.CAREER_OPS_TARGET = job.target;
  else delete env.CAREER_OPS_TARGET;
  return env;
}

/**
 * The concrete child process to run for a command. In production this executes
 * on the worker tier (`node dist/cli/*`); in dev it runs the tsx npm script.
 * The heavy Playwright/LLM work happens here — never on the web nodes.
 */
export function resolveCommandProcess(command: PipelineCommand): { cmd: string; args: string[] } {
  const isProd = process.env.NODE_ENV === "production";
  const map: Record<PipelineCommand, { cmd: string; args: string[] }> = {
    scan: isProd
      ? { cmd: "node", args: ["dist/cli/scan.js", "--compact", "--concurrency", "12"] }
      : { cmd: "npm", args: ["run", "scan"] },
    "scan:fallback": isProd
      ? {
          cmd: "node",
          args: [
            "dist/cli/scan.js",
            "--compact",
            "--fallback",
            "--concurrency",
            "12",
            "--browser-concurrency",
            "12",
          ],
        }
      : { cmd: "npm", args: ["run", "scan:fallback"] },
    evaluate: isProd
      ? { cmd: "node", args: ["dist/cli/evaluate.js", "--limit", "5", "--concurrency", "12"] }
      : { cmd: "npm", args: ["run", "evaluate"] },
    "evaluate:all": isProd
      ? { cmd: "node", args: ["dist/cli/evaluate.js", "--limit", "99999", "--concurrency", "12"] }
      : { cmd: "npm", args: ["run", "evaluate:all"] },
    "evaluate:dry": isProd
      ? {
          cmd: "node",
          args: ["dist/cli/evaluate.js", "--limit", "5", "--dry-run", "--concurrency", "12"],
        }
      : { cmd: "npm", args: ["run", "evaluate:dry"] },
    refresh: isProd
      ? { cmd: "node", args: ["dist/cli/refresh.js", "--concurrency", "12"] }
      : { cmd: "npm", args: ["run", "refresh"] },
    tailor: isProd
      ? { cmd: "node", args: ["dist/cli/tailor.js"] }
      : { cmd: "npm", args: ["run", "tailor"] },
    "render-cv": isProd
      ? { cmd: "node", args: ["dist/cli/render-cv.js"] }
      : { cmd: "npm", args: ["run", "render-cv"] },
  };
  return map[command];
}
