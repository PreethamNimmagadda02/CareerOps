import { afterEach, describe, expect, it, vi } from "vitest";

import { scanCompany } from "../src/lib/scanner.js";
import {
  boardLocation,
  countryCodeOf,
  countryCodeOfName,
  placeCountry,
} from "../src/lib/sources/shared.js";
import type { Company } from "../src/types.js";
import { routeFetch } from "./helpers/fetch-routes.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a country read from a field that holds names", () => {
  it.each([
    ["Namibia", "NA"],
    ["Germany", "DE"],
    ["Deutschland", "DE"],
    ["USA", "US"],
    ["United States", "US"],
    ["Greece", "GR"],
    ["Isle of Man", "IM"],
    ["  Germany ", "DE"],
  ])("reads the name %s", (value, code) => {
    expect(countryCodeOfName(value)).toBe(code);
  });

  it.each([
    "NA",
    "na",
    "Na",
    " NA ",
    "IN",
    "DE",
    "US",
    "NA (Remote)",
    "Remote - NA",
    "ZZ",
    "",
    "N/A",
  ])("never reads a two-letter code or a code in capitals as a country: %j", (value) => {
    expect(countryCodeOfName(value)).toBeNull();
  });

  it.each([49, null, undefined, {}, ["Germany"]])("reads nothing from %j", (value) => {
    expect(countryCodeOfName(value)).toBeNull();
  });

  it("is the one difference from a field that holds codes, where NA is Namibia", () => {
    expect(countryCodeOf("NA")).toBe("NA");
    expect(countryCodeOf("de")).toBe("DE");
    expect(countryCodeOfName("NA")).toBeNull();
    expect(countryCodeOfName("de")).toBeNull();
  });

  it("takes a place's code field first and its name field after", () => {
    expect(placeCountry({ country: "DE", countryName: "Greece" })).toBe("DE");
    expect(placeCountry({ country: "ZZ", countryName: "Greece" })).toBe("GR");
    expect(placeCountry({ country: "NA" })).toBe("NA");
    expect(placeCountry({ countryName: "NA" })).toBeNull();
    expect(placeCountry({ country: "", countryName: "Namibia" })).toBe("NA");
    expect(placeCountry({})).toBeNull();
  });

  it("leaves the location as it is when the name field says NA, and adds Namibia when the code field does", () => {
    expect(boardLocation([{ text: "Remote", countryName: "NA" }], "remote")).toBe("Remote");
    expect(boardLocation([{ text: "Springfield", countryName: "NA" }], null)).toBe("Springfield");
    expect(boardLocation([{ text: "", countryName: "NA" }], "remote")).toBe("Remote");
    expect(boardLocation([{ text: "Remote", country: "NA" }], "remote")).toBe("Remote, Namibia");
    expect(boardLocation([{ text: "Remote", countryName: "Namibia" }], "remote")).toBe(
      "Remote, Namibia",
    );
  });
});

describe("each adapter reads a name field as a name and a code field as a code", () => {
  const company = (name: string, careersUrl: string): Company => ({
    name,
    careers_url: careersUrl,
  });

  it("Ashby: addressCountry is a name, so NA there is not Namibia", async () => {
    const api = "https://api.ashbyhq.com/posting-api/job-board/acme";
    const job = (id: string, addressCountry: string) => ({
      id,
      title: `Platform Engineer ${id}`,
      location: "Remote",
      workplaceType: "Remote",
      address: { postalAddress: { addressCountry } },
      jobUrl: `https://jobs.ashbyhq.com/acme/${id}`,
    });
    routeFetch({ [api]: { body: { jobs: [job("1", "NA"), job("2", "Namibia")] } } });
    const r = await scanCompany(company("Acme", "https://jobs.ashbyhq.com/acme"));
    expect(r.error).toBe("");
    expect(r.jobs.map((j) => j.location)).toEqual(["Remote", "Remote, Namibia"]);
  });

  it("Workable: country is a name and countryCode is a code", async () => {
    const api = "https://apply.workable.com/api/v1/widget/accounts/acme";
    routeFetch({
      [api]: {
        body: {
          jobs: [
            { title: "Name field", shortcode: "A1", telecommuting: true, country: "NA" },
            {
              title: "Listed name field",
              shortcode: "A2",
              telecommuting: true,
              locations: [{ country: "NA", city: "Springfield", hidden: false }],
            },
            {
              title: "Name field only",
              shortcode: "A3",
              telecommuting: true,
              locations: [{ country: "NA", hidden: false }],
            },
            {
              title: "Code field",
              shortcode: "A4",
              telecommuting: true,
              locations: [{ countryCode: "NA", country: "Namibia", hidden: false }],
            },
            {
              title: "Name",
              shortcode: "A5",
              telecommuting: true,
              locations: [{ countryCode: "", country: "Namibia", hidden: false }],
            },
          ],
        },
      },
    });
    const r = await scanCompany(company("Acme", "https://apply.workable.com/acme"));
    expect(r.error).toBe("");
    expect(r.jobs.map((j) => j.location)).toEqual([
      "Remote",
      "Springfield (Remote)",
      "Remote",
      "Namibia (Remote)",
      "Namibia (Remote)",
    ]);
  });

  it("Recruitee: country is a name and country_code is a code", async () => {
    const api = "https://acme.recruitee.com/api/offers/";
    const offer = (id: number, extra: Record<string, unknown>) => ({
      id,
      title: `Offer ${id}`,
      careers_url: `https://acme.recruitee.com/o/${id}`,
      remote: true,
      location: "",
      ...extra,
    });
    routeFetch({
      [api]: {
        body: {
          offers: [
            offer(1, { country: "NA", locations: [] }),
            offer(2, { locations: [{ city: "Springfield", country: "NA" }] }),
            offer(3, { locations: [{ city: "", country: "NA" }] }),
            offer(4, { locations: [{ city: "", country: "Namibia", country_code: "NA" }] }),
            offer(5, { country_code: "NA", locations: [] }),
            offer(6, { country: "Namibia", country_code: "", locations: [] }),
          ],
        },
      },
    });
    const r = await scanCompany(company("Acme", "https://acme.recruitee.com/"));
    expect(r.error).toBe("");
    expect(r.jobs.map((j) => j.location)).toEqual([
      "Remote",
      "Springfield (Remote)",
      "Remote",
      "Namibia (Remote)",
      "Namibia (Remote)",
      "Namibia (Remote)",
    ]);
  });

  it("Lever: country is a code, so NA there is Namibia", async () => {
    const api = "https://api.lever.co/v0/postings/acme?mode=json";
    routeFetch({
      [api]: {
        body: [
          {
            text: "Engineer",
            hostedUrl: "https://jobs.lever.co/acme/1",
            categories: { location: "Remote" },
            country: "NA",
            workplaceType: "remote",
          },
        ],
      },
    });
    const r = await scanCompany(company("Acme", "https://jobs.lever.co/acme"));
    expect(r.error).toBe("");
    expect(r.jobs.map((j) => j.location)).toEqual(["Remote, Namibia"]);
  });

  it("SmartRecruiters: country is a code, so NA there is Namibia", async () => {
    const api = "https://api.smartrecruiters.com/v1/companies/Acme/postings?limit=100&offset=0";
    routeFetch({
      [api]: {
        body: {
          offset: 0,
          limit: 100,
          totalFound: 1,
          content: [
            {
              id: "1",
              name: "Engineer",
              releasedDate: "2026-11-01T00:00:00.000Z",
              location: { city: "", country: "na", remote: true },
            },
          ],
        },
      },
    });
    const r = await scanCompany(company("Acme", "https://careers.smartrecruiters.com/Acme"));
    expect(r.error).toBe("");
    expect(r.jobs.map((j) => j.location)).toEqual(["Namibia (Remote)"]);
  });
});
