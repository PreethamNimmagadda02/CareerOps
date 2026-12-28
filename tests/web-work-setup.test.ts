import { describe, expect, it } from "vitest";

import { setupOf, setupPrefs, WORK_SETUPS, withSetup } from "../web/lib/work-setup.ts";

describe("the work setup", () => {
  it("reads back every choice it stores", () => {
    for (const { key } of WORK_SETUPS) expect(setupOf(setupPrefs(key))).toBe(key);
  });

  it("counts remote work as welcome until it is turned off", () => {
    expect(setupOf(undefined)).toBe("either");
    expect(setupOf({})).toBe("either");
    expect(setupOf({ remote_ok: false, remote_only: true })).toBe("on_site");
  });

  it("changes the choice and nothing else, leaving no half of the old one", () => {
    const matching = { role_nouns: ["engineer"], remote_ok: true, remote_only: true };
    expect(withSetup(matching, "either")).toEqual({ role_nouns: ["engineer"], remote_ok: true });
    expect(withSetup(matching, "on_site")).toEqual({ role_nouns: ["engineer"], remote_ok: false });
    expect(withSetup({ remote_ok: false }, "remote")).toEqual({
      remote_ok: true,
      remote_only: true,
    });
  });
});
