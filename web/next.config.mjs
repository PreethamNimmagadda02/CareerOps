import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Routes whose answers are worth compressing: the job list is a ninth of the size. Next does it only
 * when it knows the type before the route answers, and it takes away a route's own Content-Encoding.
 */
const LONG_ANSWERS = [
  "/api/applications",
  "/api/applications/:id/report",
  "/api/pipeline/jobs/:id",
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // No other site may show the app in a frame, over which it could trick someone into a
          // click. The second is for browsers that don't know the first.
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          // Job sites aren't told which page of the app a click came from.
          { key: "Referrer-Policy", value: "same-origin" },
        ],
      },
      ...LONG_ANSWERS.map((source) => ({
        source,
        headers: [{ key: "Content-Type", value: "application/json" }],
      })),
    ];
  },
  // The repo root (parent of web/): route handlers import the shared code in ../src.
  outputFileTracingRoot: join(__dirname, ".."),
  // Keep these node-oriented libs out of the webpack bundle — they're loaded at
  // runtime by route handlers (resume extraction).
  serverExternalPackages: ["unpdf", "mammoth"],
  experimental: {
    // How long a profile fetched ahead (`components/page-link.tsx`) may wait for its click: the
    // shortest Next takes. In its usual five minutes another tab could change the profile.
    staleTimes: { static: 30 },
    serverActions: {
      bodySizeLimit: "9mb", // cover resume uploads up to 8 MB
    },
  },
  webpack(config) {
    // src/lib files use TypeScript ESM convention: `import './foo.js'` which
    // resolves to `./foo.ts` at compile time.  Webpack doesn't know this by
    // default, so we teach it to try .ts/.tsx before falling back to .js.
    config.resolve.extensionAlias = {
      ".js": [".ts", ".tsx", ".js", ".jsx"],
      ".mjs": [".mts", ".mjs"],
    };
    return config;
  },
};

export default nextConfig;
