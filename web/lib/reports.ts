import { GetObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";

import { resolveConfig } from "../../src/lib/minio";
import type { ReportPayload } from "./types";

const reUrl = /^\*\*URL:\*\*\s*(https?:\/\/\S+)/m;
const reProvider = /^\*\*Provider:\*\*\s*(.+)$/m;
const reDate = /^\*\*Date:\*\*\s*(.+)$/m;
const reTitle = /^#\s*Evaluation:\s*(.+?)\s+[—-]\s+(.+)$/m;

const BUCKET = process.env.MINIO_BUCKET ?? "careerops";

/** What the top of a report's text says about it. */
function parseReportSummary(text: string) {
  const head = text.slice(0, 4000);
  const title = head.match(reTitle);
  return {
    url: head.match(reUrl)?.[1] ?? null,
    provider: head.match(reProvider)?.[1]?.trim() ?? null,
    date: head.match(reDate)?.[1]?.trim() ?? null,
    company: title?.[1]?.trim() ?? "",
    role: title?.[2]?.trim() ?? "",
  };
}

/**
 * Read a full report by its number from MinIO, scoped to a specific user.
 *
 * @param userId — the report owner's user id
 * @param num    — zero-padded or plain report number, e.g. "030" or "30"
 */
export async function readReportByNumber(
  userId: string,
  num: string,
): Promise<ReportPayload | null> {
  const client = resolveConfig();
  const padded = num.padStart(3, "0");
  // A listing stops at 1,000 keys, fewer than some people have reports: ask for this number's only.
  const prefix = `Reports/${userId}/${padded}-`;

  try {
    const listRes = await client.send(
      new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefix }),
    );
    const matches = (listRes.Contents ?? []).filter((obj) => obj.Key?.endsWith(".md"));

    if (matches.length === 0) return null;

    matches.sort((a, b) => {
      const timeA = a.LastModified?.getTime() ?? 0;
      const timeB = b.LastModified?.getTime() ?? 0;
      return timeB - timeA;
    });

    const key = matches[0].Key!;

    const getRes = await client.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
    const markdown = await getRes.Body?.transformToString("utf-8");
    if (!markdown) return null;

    return {
      number: padded,
      path: key,
      absolutePath: `MinIO/${key}`,
      markdown,
      ...parseReportSummary(markdown),
    };
  } catch {
    return null;
  }
}
