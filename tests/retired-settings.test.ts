import { describe, expect, it } from "vitest";

import { profileToYaml } from "../src/lib/candidate-loader.js";
import type { Profile } from "../src/lib/profile-store.js";
import { cleanProfilePatch } from "../src/lib/profile-validation.js";
import { withoutRetiredSettings } from "../src/lib/retired-settings.js";

/** A profile as saved before the settings went. */
const OLD = {
  candidate: {
    full_name: "Ada",
    email: "ada@example.com",
    phone: "1",
    location: "London",
    linkedin: "https://linkedin.com/in/ada",
    portfolio_url: "https://ada.dev",
    github: "https://github.com/ada",
    twitter: "https://x.com/ada",
    languages: [{ name: "English" }],
  },
  target_roles: {
    primary: ["Old Title"],
    archetypes: [{ name: "Platform", level: "Senior", fit: "primary" }],
    avoid: ["sales"],
  },
  narrative: {
    headline: "Engineer",
    exit_story: "Ships.",
    superpowers: ["systems"],
    proof_points: [{ name: "X", hero_metric: "10x" }],
  },
  compensation: {
    target_range: "€90k + equity",
    currency: "EUR",
    minimum: "€80k",
    location_flexibility: "Remote",
  },
  location: { country: "UK", city: "London", timezone: "Europe/London", visa_status: "Citizen" },
  matching: { include_titles: ["backend engineer"], remote_ok: true },
  updatedAt: "2026-01-01",
};

describe("withoutRetiredSettings", () => {
  it("drops what the app no longer asks for and keeps the rest as it was", () => {
    const { github: _g, twitter: _t, ...candidate } = OLD.candidate;
    const { minimum: _m, ...compensation } = OLD.compensation;
    expect(withoutRetiredSettings(OLD)).toEqual({
      ...OLD,
      candidate,
      target_roles: { primary: ["backend engineer"], avoid: ["sales"] },
      narrative: { headline: "Engineer", exit_story: "Ships." },
      compensation,
      matching: {
        include_titles: ["backend engineer"],
        work_setups: ["remote", "hybrid", "on_site"],
      },
    });
  });

  it("turns the two older answers on remote work into the list of setups", () => {
    const matching = (stored: object) => withoutRetiredSettings({ matching: stored }).matching;
    expect(matching({ remote_ok: false, preferred_locations: ["berlin"] })).toEqual({
      preferred_locations: ["berlin"],
      work_setups: ["hybrid", "on_site"],
    });
    expect(matching({ remote_ok: true, remote_only: true })).toEqual({ work_setups: ["remote"] });
    expect(matching({ remote_ok: false, work_setups: ["hybrid"] })).toEqual({
      work_setups: ["hybrid"],
    });
    // Nothing answered yet stays so: a résumé may still say.
    expect(matching({ role_nouns: ["cook"] })).toEqual({ role_nouns: ["cook"] });
  });

  it("changes nothing in a profile that has none of it, twice over, and never its input", () => {
    const before = structuredClone(OLD);
    const once = withoutRetiredSettings(OLD);
    expect(withoutRetiredSettings(once)).toEqual(once);
    expect(OLD).toEqual(before);
  });

  it.each([
    ["https://github.com/ada", "https://github.com/ada"],
    ["github.com/ada", "github.com/ada"],
    ["ada", "https://github.com/ada"],
    [" @ada ", "https://github.com/ada"],
  ])("keeps the GitHub page %s as the website when there is no other", (github, website) => {
    for (const portfolio_url of ["", " ", undefined]) {
      expect(withoutRetiredSettings({ candidate: { github, portfolio_url } })).toEqual({
        candidate: { portfolio_url: website },
      });
    }
  });

  it("adds no website when there is no GitHub page either", () => {
    for (const github of ["", " ", null, 5, undefined]) {
      expect(withoutRetiredSettings({ candidate: { github, portfolio_url: "" } })).toEqual({
        candidate: { portfolio_url: "" },
      });
    }
  });

  it("keeps the suggested roles until the user has a list of titles", () => {
    const target_roles = { primary: ["Data Engineer"] };
    for (const matching of [undefined, null, {}, { include_titles: [] }]) {
      expect(withoutRetiredSettings({ target_roles, matching }).target_roles).toEqual(target_roles);
    }
  });

  it("keeps the lowest pay as the target when there is no other", () => {
    const pay = (compensation: object) => withoutRetiredSettings({ compensation }).compensation;
    expect(pay({ minimum: "€80k", target_range: "" })).toEqual({ target_range: "€80k" });
    expect(pay({ minimum: "€80k" })).toEqual({ target_range: "€80k" });
    expect(pay({ minimum: "€80k", target_range: "€90k" })).toEqual({ target_range: "€90k" });
    // The amounts are the target, and no text beside them says otherwise.
    for (const amounts of [{ min_amount: 90000 }, { max_amount: 100000 }]) {
      expect(pay({ ...amounts, minimum: "€80k", target_range: "+ equity" })).toEqual({
        ...amounts,
        target_range: "",
      });
      expect(pay({ ...amounts, minimum: "€80k" })).toEqual(amounts);
    }
  });

  it("reads a damaged profile without an error", () => {
    for (const bad of [null, "x", 5, []]) {
      const profile = {
        candidate: bad,
        narrative: bad,
        target_roles: bad,
        compensation: bad,
        matching: bad,
      };
      expect(withoutRetiredSettings(profile)).toEqual(profile);
    }
    expect(withoutRetiredSettings({})).toEqual({});
  });
});

describe("where the settings went", () => {
  it("saves none of them, even from a page opened before they went", () => {
    const saved = cleanProfilePatch(OLD);
    const text = JSON.stringify(saved);
    for (const gone of [
      "github",
      "twitter",
      "superpowers",
      "proof_points",
      "archetypes",
      "minimum",
    ]) {
      expect(text, gone).not.toContain(gone);
    }
  });

  it("tells the scoring AI none of them", () => {
    const yaml = profileToYaml(withoutRetiredSettings(OLD) as unknown as Profile);
    for (const gone of [
      "github",
      "twitter",
      "superpowers",
      "proof_points",
      "archetypes",
      "minimum",
    ]) {
      expect(yaml, gone).not.toContain(gone);
    }
    // One list of titles, the one the user edits.
    expect(yaml).toContain('  primary:\n    - "backend engineer"');
    expect(yaml).not.toContain("Old Title");
  });
});
