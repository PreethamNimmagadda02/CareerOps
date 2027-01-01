import { describe, expect, it } from "vitest";

import {
  fieldOfTitle,
  isNearField,
  levelOf,
  levelOfTitle,
  stepsAbove,
} from "../src/lib/work-kinds.js";

describe("levelOfTitle", () => {
  it("reads the level a title names", () => {
    expect(levelOfTitle("Senior Backend Engineer")).toBe("senior");
    expect(levelOfTitle("Staff Software Engineer")).toBe("lead");
    expect(levelOfTitle("Engineering Manager")).toBe("manager");
    expect(levelOfTitle("Machine Learning Intern")).toBe("intern");
    expect(levelOfTitle("Software Engineer")).toBeNull();
  });

  it("reads short forms, numerals and words after a comma", () => {
    expect(levelOfTitle("Sr. Software Engineer")).toBe("senior");
    expect(levelOfTitle("Software Engineer II")).toBe("mid");
    expect(levelOfTitle("Software Engineer III")).toBe("senior");
    expect(levelOfTitle("Manager, Data Engineering")).toBe("manager");
    expect(levelOfTitle("VP, Engineering")).toBe("director");
    expect(levelOfTitle("Head of Product – India")).toBe("director");
    expect(levelOfTitle("Associate Software Engineer")).toBe("junior");
    expect(levelOfTitle("Graduate Engineer Trainee")).toBe("intern");
  });

  it("does not take a job that manages a product, a project or accounts for a manager of people", () => {
    expect(levelOfTitle("Product Manager")).toBeNull();
    expect(levelOfTitle("Senior Product Manager")).toBe("senior");
    expect(levelOfTitle("Performance Marketing Manager")).toBeNull();
    expect(levelOfTitle("Key Account Manager")).toBeNull();
    expect(levelOfTitle("Senior Engineering Manager")).toBe("manager");
  });

  it("takes a grade for a grade, not for a team or a seat on the board", () => {
    // What Indian firms call people a few years in. The years say where they stand.
    expect(levelOfTitle("Assistant Manager - Finance")).toBeNull();
    expect(levelOfTitle("Asst. Manager, Accounts Payable")).toBeNull();
    expect(levelOfTitle("Deputy Manager - Operations")).toBeNull();
    expect(levelOfTitle("Associate Manager")).toBeNull();
    expect(levelOfTitle("Assistant General Manager")).toBeNull();
    expect(levelOfTitle("Assistant Vice President")).toBeNull();
    expect(levelOfTitle("AVP - Credit Risk")).toBeNull();
    expect(levelOfTitle("Associate Vice President, Sales")).toBeNull();
    // These still name their level.
    expect(levelOfTitle("Senior Manager - Finance")).toBe("manager");
    expect(levelOfTitle("General Manager")).toBe("manager");
    expect(levelOfTitle("Vice President, Engineering")).toBe("director");
    expect(levelOfTitle("Director of Finance")).toBe("director");
  });

  it("does not read a level into words that only look like one", () => {
    expect(levelOfTitle("Lead Generation Specialist")).toBeNull();
    expect(levelOfTitle("Internal Tools Engineer")).toBeNull();
    expect(levelOfTitle("Associate Director, Finance")).toBe("director");
  });
});

describe("fieldOfTitle", () => {
  it("reads the field of titles outside software too", () => {
    expect(fieldOfTitle("Backend Engineer")).toBe("software");
    expect(fieldOfTitle("Data Scientist")).toBe("data-ai");
    expect(fieldOfTitle("Performance Marketing Manager")).toBe("marketing");
    expect(fieldOfTitle("Financial Controller")).toBe("finance");
    expect(fieldOfTitle("Talent Acquisition Partner")).toBe("people-hr");
    expect(fieldOfTitle("Wizard")).toBeNull();
  });

  it("goes by the job, not by one word in it", () => {
    expect(fieldOfTitle("Product Marketing Manager")).toBe("marketing");
    expect(fieldOfTitle("AI Product Manager")).toBe("product");
    expect(fieldOfTitle("Sales Engineer")).toBe("sales");
    expect(fieldOfTitle("Customer Support Engineer")).toBe("customer-support");
    expect(fieldOfTitle("Design Verification Engineer")).toBe("hardware");
    expect(fieldOfTitle("Product Designer")).toBe("design");
    expect(fieldOfTitle("Salesforce Developer")).toBe("software");
    expect(fieldOfTitle("Machine Learning Engineer")).toBe("data-ai");
    expect(fieldOfTitle("People Operations Specialist")).toBe("people-hr");
    expect(fieldOfTitle("Supply Chain Analyst")).toBe("operations");
    expect(fieldOfTitle("Legal Counsel")).toBe("legal");
    expect(fieldOfTitle("Staff Nurse")).toBe("healthcare");
    expect(fieldOfTitle("Research Scientist, Biology")).toBe("science-research");
  });

  it("can't tell for an engineer of bridges or plants, and never says other", () => {
    expect(fieldOfTitle("Civil Engineer")).toBeNull();
    expect(fieldOfTitle("Chemical Process Engineer")).toBeNull();
    expect(fieldOfTitle("Mechanical Engineer")).toBe("hardware");
    expect(fieldOfTitle("")).toBeNull();
  });
});

describe("levelOf", () => {
  it("gives a person a level", () => {
    expect(levelOf(0.4, ["Machine Learning Intern"])).toBe("junior");
    expect(levelOf(4, ["Software Engineer"])).toBe("mid");
    expect(levelOf(8, ["Senior Product Manager"])).toBe("senior");
    expect(levelOf(3, ["Engineering Manager"])).toBe("manager"); // the newest title wins over years
    expect(levelOf(null, [])).toBeNull();
  });

  it("goes by years when the newest title names no level", () => {
    expect(levelOf(2.9, ["Software Engineer"])).toBe("junior");
    expect(levelOf(3, ["Software Engineer"])).toBe("mid");
    expect(levelOf(6, ["Software Engineer"])).toBe("senior");
    expect(levelOf(10, ["Software Engineer"])).toBe("lead");
    expect(levelOf(4, [])).toBe("mid");
  });

  it("goes by the newest title, not an older one", () => {
    expect(levelOf(5, ["Software Engineer", "Engineering Manager"])).toBe("mid");
    expect(levelOf(null, ["Senior Analyst"])).toBe("senior");
  });

  it("never puts someone below their years for a junior word in the title", () => {
    expect(levelOf(7, ["Associate"])).toBe("senior");
    expect(levelOf(1, ["Junior Developer"])).toBe("junior");
    expect(levelOf(null, ["Marketing Intern"])).toBe("junior");
  });
});

describe("levelOf, for a grade title", () => {
  it("places the person by their years", () => {
    expect(levelOf(3, ["Assistant Manager - Finance", "Management Trainee"])).toBe("mid");
    expect(levelOf(6.5, ["Deputy Manager - Operations"])).toBe("senior");
    expect(levelOf(9, ["Assistant Vice President"])).toBe("senior");
    expect(levelOf(null, ["Assistant Manager"])).toBeNull();
  });
});

describe("stepsAbove", () => {
  it("counts steps on the ladder", () => {
    expect(stepsAbove("senior", "junior")).toBe(2);
    expect(stepsAbove("junior", "senior")).toBe(-2);
    expect(stepsAbove("mid", "mid")).toBe(0);
  });

  it("puts leading and managing on the same rung: they are two tracks, not two steps", () => {
    expect(stepsAbove("manager", "lead")).toBe(0);
    expect(stepsAbove("lead", "manager")).toBe(0);
    // A senior person's first team is one step up, as a staff role is.
    expect(stepsAbove("manager", "senior")).toBe(1);
    expect(stepsAbove("lead", "senior")).toBe(1);
    expect(stepsAbove("director", "lead")).toBe(1);
    expect(stepsAbove("director", "manager")).toBe(1);
    expect(stepsAbove("manager", "mid")).toBe(2);
    expect(stepsAbove("director", "senior")).toBe(2);
  });
});

describe("isNearField", () => {
  it("knows the fields people move between", () => {
    expect(isNearField("software", "data-ai")).toBe(true);
    expect(isNearField("data-ai", "software")).toBe(true);
    expect(isNearField("product", "design")).toBe(true);
    expect(isNearField("sales", "marketing")).toBe(true);
    expect(isNearField("operations", "people-hr")).toBe(true);
  });

  it("says no for fields that are a different kind of work", () => {
    expect(isNearField("software", "finance")).toBe(false);
    expect(isNearField("legal", "design")).toBe(false);
    expect(isNearField("healthcare", "sales")).toBe(false);
  });

  it("does not count a field as near itself, nor 'other' as near anything", () => {
    expect(isNearField("software", "software")).toBe(false);
    expect(isNearField("other", "software")).toBe(false);
    expect(isNearField("software", "other")).toBe(false);
  });
});
