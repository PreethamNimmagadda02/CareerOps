import { describe, expect, it } from "vitest";

import { groupKeyFor, normaliseGroupPart } from "../src/lib/trust.js";

describe("normaliseGroupPart", () => {
  it.each([
    ["Senior Software Engineer (R-12345)", "senior software engineer"],
    ["Senior Software Engineer - R12345", "senior software engineer"],
    ["Backend Engineer, Payments [REQ-1234]", "backend engineer payments"],
    ["Data Engineer (Req #4567)", "data engineer"],
    ["Data Engineer (Req. 4567)", "data engineer"],
    ["Staff Engineer JR123456", "staff engineer"],
    ["Staff Engineer (JR-123456)", "staff engineer"],
    ["Site Reliability Engineer – Job ID: 98765", "site reliability engineer"],
    ["Requisition 123456 - Product Manager", "product manager"],
    ["Product Designer #10234", "product designer"],
    ["ML Engineer 2024567", "ml engineer"],
    ["  Account Executive,   AI Sales ", "account executive ai sales"],
    [
      "High School Internship, Software Engineering (Summer 2027)",
      "high school internship software engineering summer 2027",
    ],
    ["Software Engineer III", "software engineer iii"],
    ["Jr. Developer", "jr developer"],
    ["R&D Engineer", "r d engineer"],
    ["C++ Developer", "cplusplus developer"],
    ["C# Developer", "csharp developer"],
    ["ASP.NET Developer", "asp dotnet developer"],
    ["Ingeniero/a de Software — München", "ingeniero a de software münchen"],
    ["सॉफ्टवेयर इंजीनियर", "सॉफ्टवेयर इंजीनियर"],
    ["R-12345", ""],
    ["San Francisco, CA", "san francisco ca"],
    ["US-NYC", "us nyc"],
    ["Austin, TX 78701", "austin tx"],
  ])("normaliseGroupPart(%j) is %j", (input, expected) => {
    expect(normaliseGroupPart(input)).toBe(expected);
  });
});

describe("groupKeyFor", () => {
  it("gives a repost the same key as the original, whatever its requisition ID or spacing", () => {
    const original = { company: "Stripe", title: "Legal Entity Controller", location: "Bangalore" };
    expect(groupKeyFor(original)).toBe("Stripe|legal entity controller|bangalore");
    expect(
      groupKeyFor({
        ...original,
        title: "Legal Entity Controller (R-1001)",
        location: "Bangalore ",
      }),
    ).toBe(groupKeyFor(original));
  });

  it("keeps different roles and places apart", () => {
    const base = { company: "Acme", title: "C++ Developer", location: "Remote" };
    expect(groupKeyFor(base)).not.toBe(groupKeyFor({ ...base, title: "C# Developer" }));
    expect(groupKeyFor(base)).not.toBe(groupKeyFor({ ...base, location: "Berlin" }));
    expect(groupKeyFor(base)).not.toBe(groupKeyFor({ ...base, company: "Globex" }));
  });

  it("gives no key when the title is only a requisition ID", () => {
    expect(groupKeyFor({ company: "Acme", title: "R-12345", location: "Remote" })).toBe("");
  });
});
