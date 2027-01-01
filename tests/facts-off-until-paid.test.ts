import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

/**
 * Reading job facts asks the AI about up to 2,000 postings a scan. On the free AI service that
 * would use up the allowance users' own scores depend on, so no part of this that calls the AI
 * goes to production before a paid service
 * (docs/superpowers/specs/2027-01-01-ai-for-likeliest-jobs-design.md, "Before anything that calls
 * the AI"). Until then every command that starts the shared scan switches the step off.
 *
 * The flags come out, and this test changes, in the change that moves production to the paid
 * service: openwiki/workflows/scan.md, "Job Facts".
 */
const OFF = /--facts-limit 0(?=[\s;]|$)/;

const fileAtRoot = (name: string): string =>
  readFileSync(new URL(`../${name}`, import.meta.url), "utf8");

describe("job facts stay off until production is on a paid AI service", () => {
  const { scripts } = JSON.parse(fileAtRoot("package.json")) as {
    scripts: Record<string, string>;
  };

  it.each(["scan:portals", "scan:portals:prod"])("`npm run %s` reads none", (name) => {
    expect(scripts[name]).toMatch(OFF);
  });

  it("the local scan scheduler reads none", () => {
    const commands = fileAtRoot("docker-compose.yml")
      .split("\n")
      .filter((line) => line.includes("scan-portals.js") && !line.trim().startsWith("#"));
    expect(commands.length).toBeGreaterThan(0);
    for (const command of commands) expect(command).toMatch(OFF);
  });
});
