/**
 * MinIO S3 integration — multi-tenant.
 *
 * Key layout (inside the "careerops" bucket):
 *   Reports/<userId>/<filename>   ← evaluation reports (per-user namespace)
 *   Resumes/<userId>/resume.<ext> ← resumes (handled in web/lib/storage.ts)
 *   cv/<userId>/<applicationId>.pdf ← tailored résumé PDFs
 *
 * Uploads report markdown files to a MinIO bucket using the AWS S3 SDK
 * (MinIO is S3-compatible). Reads connection details from environment variables:
 *   MINIO_ENDPOINT       — e.g. http://minio:9000  (no trailing slash)
 *   MINIO_ACCESS_KEY     — MinIO root user / access key
 *   MINIO_SECRET_KEY     — MinIO root password / secret key
 *   MINIO_BUCKET         — bucket name (default: "careerops")
 *   MINIO_PUBLIC_ENDPOINT— browser-reachable endpoint for public URLs
 */

import {
  CopyObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  ListObjectVersionsCommand,
  PutObjectCommand,
  S3Client,
  type ObjectIdentifier,
} from "@aws-sdk/client-s3";

const BUCKET = process.env.MINIO_BUCKET ?? "careerops";

/** Build the MinIO object key for a user's report. */
export function reportObjectKey(userId: string, filename: string): string {
  return `Reports/${userId}/${filename}`;
}

/**
 * Build the public URL for a report stored in MinIO.
 *
 * @param userId   — the owner's user id
 * @param filename — e.g. "001-acme-2026-06-22.md"
 */
export function reportObjectUrl(userId: string, filename: string): string {
  const endpoint = (process.env.MINIO_PUBLIC_ENDPOINT ?? process.env.MINIO_ENDPOINT ?? "").replace(
    /\/$/,
    "",
  );

  if (!endpoint) {
    // If no endpoint is configured, assume native AWS S3
    const region = process.env.AWS_REGION || "us-east-1";
    return `https://${BUCKET}.s3.${region}.amazonaws.com/${reportObjectKey(userId, filename)}`;
  }

  return `${endpoint}/${BUCKET}/${reportObjectKey(userId, filename)}`;
}

/** Build the MinIO object key for a tailored résumé PDF. */
export function cvPdfObjectKey(userId: string, applicationId: string): string {
  return `cv/${userId}/${applicationId}.pdf`;
}

export function resolveConfig(): S3Client {
  const endpoint = (process.env.MINIO_ENDPOINT ?? "").replace(/\/$/, "");
  const accessKeyId = process.env.MINIO_ACCESS_KEY ?? "";
  const secretAccessKey = process.env.MINIO_SECRET_KEY ?? "";

  // Fall back to native AWS SDK credentials (IAM Task Role) if no explicit keys/endpoint are provided
  if (!endpoint && !accessKeyId && !secretAccessKey) {
    if (process.env.AWS_REGION || process.env.AWS_EXECUTION_ENV) {
      return new S3Client({
        region: process.env.AWS_REGION || "us-east-1",
      });
    }
  }

  if (!endpoint || !accessKeyId || !secretAccessKey) {
    throw new Error(
      "MinIO not configured. Set MINIO_ENDPOINT, MINIO_ACCESS_KEY, and MINIO_SECRET_KEY in .env",
    );
  }

  return new S3Client({
    endpoint,
    region: "us-east-1", // required by SDK, MinIO ignores it
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: true, // required for MinIO path-style access
  });
}

/**
 * Upload a report markdown file to MinIO, scoped under the user's prefix.
 *
 * @param userId   — the owner's user id
 * @param filename — e.g. "001-acme-2026-06-22.md"
 * @param content  — full markdown text of the report
 * @returns the full S3 object key of the uploaded file
 */
export async function uploadReport(
  userId: string,
  filename: string,
  content: string,
): Promise<string> {
  const client = resolveConfig();
  const key = reportObjectKey(userId, filename);

  await client.send(
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: content,
      ContentType: "text/markdown; charset=utf-8",
    }),
  );

  return filename; // callers store only the filename; userId is implicit
}

/**
 * Upload a tailored résumé PDF to MinIO, scoped under the user's prefix.
 *
 * @param userId        — the owner's user id
 * @param applicationId — the job the résumé was tailored for
 * @param pdf           — the rendered PDF bytes
 * @returns the full S3 object key of the uploaded file
 */
export async function uploadCvPdf(
  userId: string,
  applicationId: string,
  pdf: Buffer,
): Promise<string> {
  const client = resolveConfig();
  const key = cvPdfObjectKey(userId, applicationId);

  await client.send(
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: pdf,
      ContentType: "application/pdf",
      ContentLength: pdf.length,
    }),
  );

  return key;
}

/**
 * Download a report markdown file from MinIO by its filename.
 *
 * @param userId   — the owner's user id
 * @param filename — e.g. "001-acme-2026-06-22.md"
 * @returns the markdown text, or null if not found
 */
export async function downloadReport(userId: string, filename: string): Promise<string | null> {
  const client = resolveConfig();
  const key = reportObjectKey(userId, filename);

  try {
    const res = await client.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
    return (await res.Body?.transformToString("utf-8")) ?? null;
  } catch {
    return null;
  }
}

/**
 * List all report filenames for a specific user.
 *
 * @param userId — the owner's user id
 * @returns array of filenames (not full keys), e.g. ["001-acme.md", …]
 */
export async function listReports(userId: string): Promise<string[]> {
  const client = resolveConfig();
  const prefix = `Reports/${userId}/`;

  const res = await client.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefix }));

  return (res.Contents ?? [])
    .map((obj) => obj.Key ?? "")
    .filter(Boolean)
    .map((key) => key.slice(prefix.length)); // strip prefix → just the filename
}

/**
 * Copy a flat-key report (legacy) to the user-scoped prefix.
 * Used by the migration script only.
 *
 * @param userId   — destination user id
 * @param filename — e.g. "001-acme-2026-06-22.md" (flat key in the bucket)
 */
export async function migrateReportKey(userId: string, filename: string): Promise<void> {
  const client = resolveConfig();
  const srcKey = filename;
  const dstKey = reportObjectKey(userId, filename);

  await client.send(
    new CopyObjectCommand({
      Bucket: BUCKET,
      CopySource: `${BUCKET}/${srcKey}`,
      Key: dstKey,
    }),
  );

  await client.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: srcKey }));
}

// ─── One user's files ─────────────────────────────────────────────────────────

/** DeleteObjects accepts at most this many keys per request. */
const DELETE_BATCH_SIZE = 1000;

/**
 * The three folders that hold everything the app stores for one user:
 * `["Reports/<id>/", "Resumes/<id>/", "cv/<id>/"]`.
 *
 * Throws `Error("Unsafe user id")` unless the id is only letters, digits, `_` and `-`,
 * so an odd id can't make a listing or a delete reach another user's files.
 */
export function userObjectPrefixes(userId: string): string[] {
  if (!/^[A-Za-z0-9_-]+$/.test(userId)) throw new Error("Unsafe user id");
  return [`Reports/${userId}/`, `Resumes/${userId}/`, `cv/${userId}/`];
}

/** Keys of the user's current objects (not old versions) in all three folders, sorted. */
export async function listUserObjects(userId: string): Promise<string[]> {
  const prefixes = userObjectPrefixes(userId);
  const client = resolveConfig();
  const keys: string[] = [];

  for (const prefix of prefixes) {
    let token: string | undefined;
    do {
      const res = await client.send(
        new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefix, ContinuationToken: token }),
      );
      for (const obj of res.Contents ?? []) if (obj.Key) keys.push(obj.Key);
      token = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (token);
  }

  return keys.sort();
}

/**
 * Delete every version and delete marker in the user's three folders, so nothing is
 * left behind in a bucket that keeps old versions. Returns how many it deleted.
 *
 * Deleting a key without its version id would only add a delete marker, so each
 * object goes by the version id it was listed with (`"null"` for one stored while
 * versioning was off). Throws if the store reports that it couldn't delete any.
 */
export async function deleteUserObjects(userId: string): Promise<number> {
  const prefixes = userObjectPrefixes(userId);
  const client = resolveConfig();

  // Pass 1: collect every version and delete marker.
  const objects: ObjectIdentifier[] = [];
  for (const prefix of prefixes) {
    let keyMarker: string | undefined;
    let versionIdMarker: string | undefined;
    let more = false;
    do {
      const res = await client.send(
        new ListObjectVersionsCommand({
          Bucket: BUCKET,
          Prefix: prefix,
          KeyMarker: keyMarker,
          VersionIdMarker: versionIdMarker,
        }),
      );
      for (const item of [...(res.Versions ?? []), ...(res.DeleteMarkers ?? [])]) {
        if (item.Key) objects.push({ Key: item.Key, VersionId: item.VersionId });
      }
      more = res.IsTruncated === true;
      keyMarker = res.NextKeyMarker;
      versionIdMarker = res.NextVersionIdMarker;
    } while (more);
  }

  // Pass 2: delete them, at most 1,000 to a request.
  for (let i = 0; i < objects.length; i += DELETE_BATCH_SIZE) {
    const res = await client.send(
      new DeleteObjectsCommand({
        Bucket: BUCKET,
        Delete: { Objects: objects.slice(i, i + DELETE_BATCH_SIZE), Quiet: true },
      }),
    );
    const errors = res.Errors ?? [];
    if (errors.length > 0) throw new Error(`Couldn't delete ${errors.length} stored file(s)`);
  }

  return objects.length;
}
