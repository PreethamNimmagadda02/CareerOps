/** Object storage for the résumés people upload, and for reading their tailored PDFs. */

import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";

import { resolveConfig } from "../../src/lib/minio";

const BUCKET = process.env.MINIO_BUCKET ?? "careerops";
// Kept under API Gateway's 10 MB request cap (the multipart envelope adds to
// the file size) so an oversized file gets this app's error, not the gateway's.
const MAX_RESUME_BYTES = 8 * 1024 * 1024; // 8 MB

export const RESUME_MAX_BYTES = MAX_RESUME_BYTES;

/** Derive the MinIO key for a user's resume. */
export function resumeObjectKey(userId: string, ext = "pdf"): string {
  return `Resumes/${userId}/resume.${ext}`;
}

/**
 * Upload a resume buffer to MinIO.
 * Returns the object key used.
 */
export async function uploadResume(
  userId: string,
  buffer: Buffer,
  contentType: string,
  ext: string,
): Promise<string> {
  const client = resolveConfig();
  const key = resumeObjectKey(userId, ext);

  await client.send(
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: buffer,
      ContentType: contentType,
      ContentLength: buffer.length,
    }),
  );

  return key;
}

/**
 * Download a resume from MinIO.
 * Returns { buffer, contentType } or null if not found.
 */
export async function downloadResume(
  key: string,
): Promise<{ buffer: Buffer; contentType: string } | null> {
  const client = resolveConfig();

  try {
    const res = await client.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
    if (!res.Body) return null;
    const bytes = await res.Body.transformToByteArray();
    return {
      buffer: Buffer.from(bytes),
      contentType: res.ContentType ?? "application/octet-stream",
    };
  } catch {
    return null;
  }
}

/**
 * Open a stored tailored résumé PDF as a web stream, so a route can pass it
 * straight to the browser without holding the whole file in memory.
 * Returns null if the object is missing, unreadable or has no body.
 */
export async function openCvPdf(
  key: string,
): Promise<{ stream: ReadableStream<Uint8Array>; size: number | null } | null> {
  try {
    const client = resolveConfig();
    const res = await client.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
    if (!res.Body) return null;
    return { stream: res.Body.transformToWebStream(), size: res.ContentLength ?? null };
  } catch (err) {
    // A missing PDF is an ordinary answer; anything else is worth a line in the logs.
    const name = err instanceof Error ? err.name : "unknown";
    if (name !== "NoSuchKey") console.error(`[storage] openCvPdf failed: ${name}`);
    return null;
  }
}

/** Delete a resume object from MinIO. */
export async function deleteResume(key: string): Promise<void> {
  const client = resolveConfig();
  await client.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
}

/** Derive the file extension from a MIME type. Falls back to "pdf". */
export function extFromMime(mime: string): string {
  const map: Record<string, string> = {
    "application/pdf": "pdf",
    "application/msword": "doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  };
  return map[mime] ?? "pdf";
}
