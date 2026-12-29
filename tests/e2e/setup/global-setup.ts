/**
 * E2E global setup: fail fast (once) with an actionable message if any of the
 * docker-compose services are unreachable, so a missing stack produces a clear
 * error instead of dozens of confusing per-test timeouts.
 */
import "dotenv/config";

export default async function setup(): Promise<void> {
  const problems: string[] = [];

  // ── MinIO ──────────────────────────────────────────────────────────────────
  const minioEndpoint = (process.env.MINIO_ENDPOINT ?? "http://localhost:9000").replace(/\/$/, "");
  try {
    const res = await fetch(`${minioEndpoint}/minio/health/live`);
    if (!res.ok) problems.push(`MinIO health check returned ${res.status} (${minioEndpoint})`);
  } catch {
    problems.push(`MinIO unreachable at ${minioEndpoint}`);
  }

  // ── Postgres ────────────────────────────────────────────────────────────────
  try {
    const { db } = await import("../../../src/lib/db.js");
    await db.userProfile.count();
  } catch {
    problems.push(
      "Postgres unreachable via DATABASE_URL, or its schema is old (run: npm run db:migrate:deploy)",
    );
  }

  if (problems.length > 0) {
    throw new Error(
      "E2E prerequisites not met:\n" +
        problems.map((p) => `  • ${p}`).join("\n") +
        "\n\nStart the stack first:\n" +
        "  docker compose up -d\n" +
        "  npm run db:migrate:deploy\n",
    );
  }
}
