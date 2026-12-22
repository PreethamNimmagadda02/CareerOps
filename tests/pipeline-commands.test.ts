import { existsSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  BACKGROUND_COMMANDS,
  isBackgroundCommand,
  isPipelineCommand,
  isUserCommand,
  PIPELINE_COMMANDS,
  resolveCommandProcess,
  USER_COMMANDS,
} from "../src/lib/pipeline-commands.js";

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
    expect(USER_COMMANDS).toEqual([
      "scan",
      "scan:fallback",
      "evaluate",
      "evaluate:all",
      "evaluate:dry",
    ]);
  });

  it("keeps the user commands out of the background set", () => {
    expect(BACKGROUND_COMMANDS).toEqual(["refresh"]);
    for (const c of USER_COMMANDS) {
      expect(isUserCommand(c), c).toBe(true);
      expect(isBackgroundCommand(c), c).toBe(false);
    }
  });

  it("rejects names that aren't commands", () => {
    for (const c of ["", "unknown", "REFRESH", "refresh "]) {
      expect(isPipelineCommand(c), c).toBe(false);
      expect(isUserCommand(c), c).toBe(false);
      expect(isBackgroundCommand(c), c).toBe(false);
    }
  });
});

describe("what each command runs", () => {
  it("runs the compiled refresh CLI in production", () => {
    process.env.NODE_ENV = "production";
    expect(resolveCommandProcess("refresh")).toEqual({
      cmd: "node",
      args: ["dist/cli/refresh.js", "--concurrency", "12"],
    });
  });

  it("runs the refresh npm script in dev", () => {
    process.env.NODE_ENV = "development";
    expect(resolveCommandProcess("refresh")).toEqual({ cmd: "npm", args: ["run", "refresh"] });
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
