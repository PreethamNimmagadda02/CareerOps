import { AppStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { pruneableApplicationsWhere } from "../src/lib/prune.js";

describe("pruneableApplicationsWhere", () => {
  const where = pruneableApplicationsWhere("user-1");

  it("only looks at the signed-in user's rows", () => {
    expect(where.userId).toBe("user-1");
  });

  it("keeps every status the candidate has acted on", () => {
    expect(where.status).toEqual({
      notIn: [
        AppStatus.Applied,
        AppStatus.Responded,
        AppStatus.Interview,
        AppStatus.Offer,
        AppStatus.Rejected,
      ],
    });
  });

  it("keeps jobs added by hand and rows holding notes or a pasted description", () => {
    expect(where.manual).toBe(false);
    expect(where.notes).toBeNull();
    expect(where.jdText).toBeNull();
  });

  it("keeps a job the candidate marked as closed, because its history goes with the row", () => {
    expect(where.appliedAt).toBeNull();
    expect(where.events).toEqual({ none: {} });
  });

  it("keeps a job with a tailored résumé", () => {
    expect(where.tailoredResume).toEqual({ is: null });
  });
});
