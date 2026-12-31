import { describe, expect, it } from "vitest";

import { placeNotice, remainingAfter } from "../web/lib/notices.ts";

describe("placeNotice", () => {
  const list = [
    { id: 1, key: "status-a" },
    { id: 2, key: undefined },
  ];

  it("puts a new notice last", () => {
    expect(placeNotice(list, { id: 3, key: "status-b" }).map((n) => n.id)).toEqual([1, 2, 3]);
    expect(placeNotice(list, { id: 3, key: undefined }).map((n) => n.id)).toEqual([1, 2, 3]);
  });

  it("puts one about the same thing in the place of the older one", () => {
    expect(placeNotice(list, { id: 3, key: "status-a" }).map((n) => n.id)).toEqual([3, 2]);
  });
});

describe("remainingAfter", () => {
  it("goes on with the time that was left when it was held", () => {
    expect(remainingAfter(8000, 3000)).toBe(5000);
  });

  it("leaves two seconds at least, so it doesn't go the moment it is let go", () => {
    expect(remainingAfter(8000, 7500)).toBe(2000);
    expect(remainingAfter(1000, 0)).toBe(1000);
  });
});
