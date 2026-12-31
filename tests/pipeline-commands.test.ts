import { existsSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  BACKGROUND_COMMANDS,
  childEnv,
  isBackgroundCommand,
  isPipelineCommand,
  isTargetedCommand,
  isUserCommand,
  PIPELINE_COMMANDS,
  readTarget,
  resolveCommandProcess,
  targetProblem,
  USER_COMMANDS,
} from "../src/lib/pipeline-commands.js";

const ID = "3f2b8c1e-1d2a-4c5b-9e8f-0a1b2c3d4e5f";

let savedNodeEnv: string | undefined;

beforeEach(() => {
  savedNodeEnv = process.env.NODE_ENV;
});

afterEach(() => {
  if (savedNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = savedNodeEnv;
});

describe("who may run which command", () => {
  it("lets the worker run refresh but never a user", () => {
    expect(isPipelineCommand("refresh")).toBe(true);
    expect(isUserCommand("refresh")).toBe(false);
    expect(isBackgroundCommand("refresh")).toBe(true);
    expect(USER_COMMANDS).toEqual(["scan:fallback", "evaluate:all"]);
  });

  it("keeps the user commands out of the background set", () => {
    expect(BACKGROUND_COMMANDS).toEqual(["refresh", "reports"]);
    for (const c of USER_COMMANDS) {
      expect(isUserCommand(c), c).toBe(true);
      expect(isBackgroundCommand(c), c).toBe(false);
    }
  });

  it("rejects names that aren't commands", () => {
    for (const c of ["", "unknown", "scan", "evaluate:dry", "REFRESH", "refresh "]) {
      expect(isPipelineCommand(c), c).toBe(false);
      expect(isUserCommand(c), c).toBe(false);
      expect(isBackgroundCommand(c), c).toBe(false);
    }
  });
});

describe("per-job commands", () => {
  it("keeps per-job and background commands away from the pipeline route", () => {
    expect(isTargetedCommand("tailor") && isTargetedCommand("render-cv")).toBe(true);
    expect(isTargetedCommand("scan:fallback")).toBe(false);
    expect(isUserCommand("tailor")).toBe(false);
    expect(isUserCommand("render-cv")).toBe(false);
    expect(isUserCommand("refresh")).toBe(false);
    expect(isTargetedCommand("report")).toBe(true);
    expect(isBackgroundCommand("reports")).toBe(true);
    expect(isUserCommand("report") || isUserCommand("reports")).toBe(false);
  });

  it("passes the target only to per-job commands", () => {
    const env = childEnv({ userId: "u1", command: "tailor", target: ID }, { PATH: "/bin" });
    expect(env).toMatchObject({
      PATH: "/bin",
      CAREER_OPS_USER_ID: "u1",
      CAREER_OPS_TARGET: ID,
      FORCE_COLOR: "0",
      npm_config_progress: "false",
    });
    const scan = childEnv(
      { userId: "u1", command: "scan:fallback", target: null },
      { CAREER_OPS_TARGET: "stale" },
    );
    expect(scan).not.toHaveProperty("CAREER_OPS_TARGET");
  });

  it("refuses a per-job command without a valid target", () => {
    expect(targetProblem({ command: "tailor", target: null })).toBe(
      "tailor needs the id of the job it acts on.",
    );
    expect(targetProblem({ command: "render-cv", target: "nope" })).toBe(
      "render-cv needs the id of the job it acts on.",
    );
    expect(targetProblem({ command: "report", target: null })).toBe(
      "report needs the id of the job it acts on.",
    );
    expect(targetProblem({ command: "scan:fallback", target: null })).toBeNull();
    expect(targetProblem({ command: "reports", target: null })).toBeNull();
  });

  it("registers tailor and render-cv with the worker", () => {
    expect(isPipelineCommand("tailor") && isPipelineCommand("render-cv")).toBe(true);
  });

  it("reads the target from --application before CAREER_OPS_TARGET", () => {
    expect(readTarget(["--application", ID], { CAREER_OPS_TARGET: "x" })).toBe(ID);
    expect(readTarget([`--application=${ID}`], {})).toBe(ID);
    expect(readTarget([], { CAREER_OPS_TARGET: ID })).toBe(ID);
    expect(readTarget(["--application", "nope"], {})).toBeNull();
  });
});

describe("what each command runs", () => {
  it("runs the compiled refresh CLI in production", () => {
    process.env.NODE_ENV = "production";
    expect(resolveCommandProcess("refresh")).toEqual({
      cmd: "node",
      args: ["dist/cli/refresh.js"],
    });
  });

  it("runs the refresh npm script in dev", () => {
    process.env.NODE_ENV = "development";
    expect(resolveCommandProcess("refresh")).toEqual({ cmd: "npm", args: ["run", "refresh"] });
  });

  it("runs the compiled tailor and render-cv CLIs in production", () => {
    process.env.NODE_ENV = "production";
    expect(resolveCommandProcess("tailor")).toEqual({ cmd: "node", args: ["dist/cli/tailor.js"] });
    expect(resolveCommandProcess("render-cv")).toEqual({
      cmd: "node",
      args: ["dist/cli/render-cv.js"],
    });
  });

  it("runs the tailor and render-cv npm scripts in dev", () => {
    process.env.NODE_ENV = "development";
    expect(resolveCommandProcess("tailor")).toEqual({ cmd: "npm", args: ["run", "tailor"] });
    expect(resolveCommandProcess("render-cv")).toEqual({ cmd: "npm", args: ["run", "render-cv"] });
  });

  it("scans with the browser fallback and scores every match in production", () => {
    process.env.NODE_ENV = "production";
    expect(resolveCommandProcess("scan:fallback").args.join(" ")).toBe(
      "dist/cli/scan.js --compact --fallback --browser-concurrency 12",
    );
    expect(resolveCommandProcess("evaluate:all").args.join(" ")).toBe(
      "dist/cli/evaluate.js --limit 99999",
    );
  });

  it("points every production command at a CLI that `npm run build` compiles", () => {
    process.env.NODE_ENV = "production";
    for (const c of PIPELINE_COMMANDS) {
      const script = resolveCommandProcess(c).args[0] as string; // dist/cli/x.js
      expect(existsSync(script.replace(/^dist\//, "src/").replace(/\.js$/, ".ts")), c).toBe(true);
    }
  });

  it("has an npm script for every dev command", () => {
    process.env.NODE_ENV = "development";
    const { scripts } = JSON.parse(readFileSync("package.json", "utf8")) as {
      scripts: Record<string, string>;
    };
    for (const c of PIPELINE_COMMANDS) {
      expect(scripts[resolveCommandProcess(c).args[1] as string], c).toBeDefined();
    }
  });
});
