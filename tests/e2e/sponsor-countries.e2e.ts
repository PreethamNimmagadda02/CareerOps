/**
 * Sponsor data per country and source against real Postgres, after the
 * `20261223000001_sponsor_countries` migration. The unit tests check the queries against mocks;
 * this runs them through the PrismaPg adapter: a row written the old way, with no country or source
 * columns, reads as US H-1B data; one employer and year can be on two countries' lists at once; and
 * the UK register sample, once imported, reads only for UK jobs.
 *
 * It writes to the shared `EmployerSponsorship` table, so it runs only against an isolated
 * database: the suite skips unless the database's name ends in `_test`. Its own employer keys start
 * with `e2e sponsor`, and the UK register sample's made-up organisations are saved as GB
 * uk-register rows; `beforeAll` and `afterAll` delete both by key.
 */
import { readFileSync } from "node:fs";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db } from "../../src/lib/db.js";
import {
  employerKey,
  importSponsorship,
  readUkRegisterRows,
  sponsorHistoryFor,
  sponsorHistoryLine,
  sponsorImportScope,
  USCIS_H1B,
  type EmployerYear,
} from "../../src/lib/sponsorship.js";
import { isolatedDatabase } from "./setup/isolated-db.js";

const KEY_PREFIX = "e2e sponsor";
const UK_REGISTER = { country: "GB", source: "uk-register" };

/** The UK register sample (made-up organisations) and the employer keys it saves under. */
const UK_SAMPLE = readFileSync(new URL("../fixtures/uk-register-sample.csv", import.meta.url));
const UK_SAMPLE_KEYS = readUkRegisterRows(UK_SAMPLE, 2026).map((r) => r.employerKey);

const ISOLATED = isolatedDatabase("sponsor-countries.e2e");

/** Removes this file's rows, including any a run that stopped early left behind. */
async function deleteTestRows(): Promise<void> {
  await db.employerSponsorship.deleteMany({
    where: {
      OR: [
        { employerKey: { startsWith: KEY_PREFIX } },
        { ...UK_REGISTER, employerKey: { in: UK_SAMPLE_KEYS } },
      ],
    },
  });
}

describe.skipIf(!ISOLATED)("sponsor data per country (live Postgres)", () => {
  beforeAll(deleteTestRows);
  afterAll(deleteTestRows);

  it("a row written the old way, with no country or source columns, reads as US H-1B data", async () => {
    const name = "E2E Sponsor Acme";
    const key = employerKey(name);
    expect(key.startsWith(KEY_PREFIX)).toBe(true);
    // The columns every row had before the migration; country and source come from their defaults.
    await db.$executeRaw`
      INSERT INTO "EmployerSponsorship" (id, "employerKey", "employerName", "fiscalYear", "initialApprovals", "continuingApprovals")
      VALUES (gen_random_uuid(), ${key}, ${name}, 2025, 12, 30)
    `;

    const history = await sponsorHistoryFor([name], "US");

    expect(history.get(name)).toEqual({
      country: "US",
      source: "uscis-h1b",
      employerName: name,
      fiscalYear: 2025,
      initialApprovals: 12,
      continuingApprovals: 30,
    });
    expect((await sponsorHistoryFor([name], "GB")).has(name)).toBe(false);
  });

  it("the same employer and year can be on two countries' lists", async () => {
    const name = "E2E Sponsor Globex";
    const key = employerKey(name);
    expect(key.startsWith(KEY_PREFIX)).toBe(true);
    const year = (initialApprovals: number, continuingApprovals: number): EmployerYear => ({
      employerKey: key,
      employerName: name,
      fiscalYear: 2026,
      initialApprovals,
      continuingApprovals,
    });

    await expect(importSponsorship([year(40, 60)], USCIS_H1B)).resolves.toBe(1);
    await expect(importSponsorship([year(0, 0)], UK_REGISTER)).resolves.toBe(1);

    expect((await sponsorHistoryFor([name], "US")).get(name)).toMatchObject({
      country: "US",
      source: "uscis-h1b",
      fiscalYear: 2026,
      initialApprovals: 40,
      continuingApprovals: 60,
    });
    expect((await sponsorHistoryFor([name], "GB")).get(name)).toMatchObject({
      country: "GB",
      source: "uk-register",
      fiscalYear: 2026,
      initialApprovals: 0,
      continuingApprovals: 0,
    });

    // Re-importing the GB row replaces it, and leaves the US row as it was.
    await expect(importSponsorship([year(3, 4)], UK_REGISTER)).resolves.toBe(1);

    expect((await sponsorHistoryFor([name], "GB")).get(name)).toMatchObject({
      country: "GB",
      initialApprovals: 3,
      continuingApprovals: 4,
    });
    expect((await sponsorHistoryFor([name], "US")).get(name)).toMatchObject({
      country: "US",
      initialApprovals: 40,
      continuingApprovals: 60,
    });
    expect(await db.employerSponsorship.count({ where: { employerKey: key } })).toBe(2);
  });

  it("imports the UK register and reads it only for UK jobs", async () => {
    const rows = readUkRegisterRows(UK_SAMPLE, 2026);

    await expect(
      importSponsorship(rows, sponsorImportScope({ source: "uk-register" })),
    ).resolves.toBe(3);

    const acme = (await sponsorHistoryFor(["Acme Widgets Ltd"], "GB")).get("Acme Widgets Ltd");
    expect(acme).toMatchObject({ country: "GB", source: "uk-register", fiscalYear: 2026 });
    expect(acme && sponsorHistoryLine(acme)).toBe(
      "On the United Kingdom register of licensed visa sponsors (2026)",
    );
    expect((await sponsorHistoryFor(["Acme Widgets Ltd"], "US")).has("Acme Widgets Ltd")).toBe(
      false,
    );
  });
});
