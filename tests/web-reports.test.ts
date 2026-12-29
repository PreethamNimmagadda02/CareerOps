import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The file store: each key's text. Like the real one, it lists at most 1,000 keys a request. */
const store = vi.hoisted(() => ({ files: new Map<string, { text: string; at: Date }>() }));
vi.mock("@aws-sdk/client-s3", () => {
  class Command {
    constructor(readonly input: { Prefix?: string; Key?: string }) {}
  }
  class ListObjectsV2Command extends Command {}
  class GetObjectCommand extends Command {}
  class S3Client {
    async send(command: Command) {
      if (command instanceof ListObjectsV2Command) {
        const keys = [...store.files.keys()].filter((key) =>
          key.startsWith(command.input.Prefix ?? ""),
        );
        const page = keys.sort().slice(0, 1000);
        return {
          IsTruncated: page.length < keys.length,
          Contents: page.map((Key) => ({ Key, LastModified: store.files.get(Key)?.at })),
        };
      }
      const file = store.files.get(command.input.Key ?? "");
      if (!file) throw new Error("NoSuchKey");
      return { Body: { transformToString: async () => file.text } };
    }
  }
  return { S3Client, ListObjectsV2Command, GetObjectCommand };
});

import { readReportByNumber } from "../web/lib/reports.js";

function save(user: string, name: string, at = "2026-12-20") {
  const text = `# Evaluation: ${name} — Engineer\n\n**URL:** https://jobs.test/${name}\n`;
  store.files.set(`Reports/${user}/${name}`, { text, at: new Date(at) });
}
const opened = async (user: string, num: string) => (await readReportByNumber(user, num))?.company;

beforeEach(() => {
  store.files.clear();
  vi.stubEnv("MINIO_ENDPOINT", "http://files.test");
  vi.stubEnv("MINIO_ACCESS_KEY", "key");
  vi.stubEnv("MINIO_SECRET_KEY", "secret");
});
afterEach(() => vi.unstubAllEnvs());

describe("readReportByNumber", () => {
  it("opens the newest report of someone with thousands of them", async () => {
    for (let n = 1; n <= 2400; n += 1) save("u1", `${String(n).padStart(3, "0")}-acme.md`);
    expect(await opened("u1", "7")).toBe("007-acme.md");
    expect(await opened("u1", "985")).toBe("985-acme.md");
    expect(await opened("u1", "2400")).toBe("2400-acme.md");
  });

  it("opens the latest file when a number was used twice", async () => {
    save("u1", "012-zebra.md", "2026-12-21");
    save("u1", "012-acme.md", "2026-07-01");
    expect(await opened("u1", "012")).toBe("012-zebra.md");
  });

  it("finds nothing for another person's report, or a number that isn't there", async () => {
    save("u2", "005-acme.md");
    expect(await readReportByNumber("u1", "5")).toBeNull();
    save("u1", "0051-acme.md");
    expect(await readReportByNumber("u1", "5")).toBeNull();
  });
});
