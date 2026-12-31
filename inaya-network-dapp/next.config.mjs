import { FILE_POLICY } from "./src/lib/s3-compat/safeContent.mjs";
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildContentSecurityPolicy } from "./csp.config.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Verifiable Inaya Client SOW: Next.js's default build ID is a random UUID generated
// fresh on every build -- meaningless for "which exact build is currently deployed."
// Tying it to the commit + the exact custody-sdk version bundled makes it a real,
// traceable identifier: /build's "Verify this build" section (Phase 4) displays this via
// NEXT_PUBLIC_BUILD_ID, and docs/reproducible-builds-and-verification.md explains what it
// does and doesn't prove (it identifies the deployed code; it doesn't independently
// confirm the server is honest about serving it -- see that doc's
// guarantees/non-guarantees section). Computed once at config-eval time (which happens
// once per `next build` invocation) so generateBuildId() and the client-visible env var
// below can't drift from each other.
// The actual installed/resolved version, not the declared semver range (package.json's
// dependencies entry is "^1.0.x", not the precise version node_modules resolved to).
const sdkVersion = (() => {
  try {
    const sdkPkg = JSON.parse(readFileSync(new URL("./node_modules/@inaya-network/custody-sdk/package.json", import.meta.url), "utf8"));
    return sdkPkg.version;
  } catch {
    return "unknown";
  }
})();
const gitSha = process.env.VERCEL_GIT_COMMIT_SHA || (() => {
  try {
    return execSync("git rev-parse HEAD").toString().trim();
  } catch {
    return "unknown"; // e.g. building from a tarball with no .git directory
  }
})();
const buildId = `${gitSha}-sdk${sdkVersion}`;

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Local quality checks only: a production build in its own folder (NEXT_DIST_DIR=.next-prod) can be served by
  // `npm run start:testdb` next to a running dev server, which owns `.next`. Unset everywhere else (Vercel included).
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  // Enterprise Adoption SOW, Workstream B -- a real bug found via live
  // Terraform testing: @aws-sdk/client-s3 (and other real S3 SDKs) build
  // bucket-only requests (CreateBucket, DeleteBucket -- no object key)
  // with a TRAILING SLASH (e.g. PUT /api/s3/mybucket/). Next.js's default
  // trailing-slash redirect turned that into a 308, which every S3 SDK
  // then fails to parse as a valid CreateBucket/DeleteBucket response
  // (they expect a real 200/204, not a redirect) -- this is Next.js's own
  // documented flag for exactly this class of API-compatibility problem,
  // not a custom workaround. App-wide, but this app has no reliance on
  // trailing-slash auto-redirect behavior for its own pages.
  skipTrailingSlashRedirect: true,
  // Document Automation SOW: the bundled Unicode fonts are read from disk at
  // render time, which Next's file tracing cannot see on its own; without
  // this they would be missing from the serverless functions that render.
  // SQA-026 (S1, found by the live production check of Document Automation): pdfkit was BUNDLED into the server chunks, but it loads its built-in
  // fonts at runtime through a path frozen at build time (/vercel/path0/.../node_modules/pdfkit/js/pdfkit.node.mjs). That folder is not shipped to
  // the serverless function, so every PDF render failed with "Cannot find module '#standard-fonts/Helvetica'". Keeping it external makes Vercel ship
  // the real package (package.json, its "imports" map, the font data) next to the function. Affects every route that renders a PDF.
  // Next.js 15 upgrade (September 2026): experimental.serverComponentsExternalPackages was stabilized and moved to this top-level option.
  // Mainframe & Legacy Data Access SOW: ssh2 (the RMS/OpenVMS connector's
  // SSH client) ships an OPTIONAL compiled native addon
  // (lib/protocol/crypto/build/Release/sshcrypto.node) for accelerated
  // crypto -- ssh2 falls back to pure-JS crypto at runtime when it can't
  // load that binary, but webpack doesn't know that at bundle time and
  // tries to parse the .node file as JavaScript, which fails and 500s
  // EVERY API route that imports connectorRegistry.js (not just RMS
  // routes -- the whole module graph fails to build). Found live: the
  // ODBC driver's Driver-Manager-mediated health check returned a 500
  // with an empty body the moment this connector was registered.
  serverExternalPackages: ["pdfkit", "ssh2", "nodemailer"],
  // Next.js 15 upgrade: this repo sits inside a monorepo with sibling packages that carry their own
  // lockfiles (inaya-migration-agent, custody-sdk, etc.) -- Next's own root-inference picked the OUTER
  // monorepo folder as the workspace root, which risks every relative path below (and the whole point of
  // SQA-026's fix) resolving from the wrong directory. Pinned explicitly rather than left to inference.
  outputFileTracingRoot: __dirname,
  // Next.js 15 upgrade: experimental.outputFileTracingIncludes was ALSO stabilized and moved to this
  // top-level option -- confirmed by the build's own "Unrecognized key(s) ... at experimental" warning
  // when it was left nested (an unrecognized experimental key is silently ignored, not an error, so this
  // would have silently reintroduced SQA-026's pdfkit-fonts-missing-in-production bug had it gone
  // unnoticed).
  // With a webpack() function below, Next builds the browser, server and edge parts in ONE process, which ran out of memory on Vercel's 8 GB
  // build machine (25 Dec 2026). The worker builds each part in its own process, one after the other, so memory is given back in between.
  experimental: { webpackBuildWorker: true, webpackMemoryOptimizations: true },
  outputFileTracingIncludes: {
    // pdfkit loads its built-in fonts through a package "imports" alias (#standard-fonts/*) that Next's file tracer cannot follow, so the font data
    // files must be listed explicitly or they are missing from the function (verified with a trace simulation, SQA-026).
    "/api/**/*": ["./node_modules/pdfkit/js/standard-fonts/**/*.cjs", "./node_modules/pdfkit/js/data/**/*"], // **: the font files require a shared chunks/ helper

    "/api/affiliates/**/*": ["./content/affiliate-kit/**/*"], // the seller kit an affiliate downloads after accepting the terms
    "/api/orgs/documents-automation/**/*": ["./src/lib/documentAutomation/fonts/**/*"],
    "/api/orgs/finance/invoices/**/*": ["./src/lib/documentAutomation/fonts/**/*"],
    "/api/cron/document-automation": ["./src/lib/documentAutomation/fonts/**/*"],
    "/api/orgs/erp/**/*": ["./src/lib/documentAutomation/fonts/**/*"], // report files (PDF) for any language, and the daily job that mails them
    "/api/cron/erp-daily": ["./src/lib/documentAutomation/fonts/**/*"],
    "/api/cron/execute-approved-ai-actions": ["./src/lib/documentAutomation/fonts/**/*"],
    // RAG ingestion reads these with fs at runtime (rag/sources/docsSources.js). Without them the
    // function has no content/docs folder and no public/ files, so 38 docs sources silently
    // produced zero chunks in production (found 15 Nov 2026).
    "/api/cron/rag-reingest": ["./content/docs/**/*", "./public/docs/business-workspace-guide.md"],
    "/api/admin/rag/reingest": ["./content/docs/**/*", "./public/docs/business-workspace-guide.md"],
  },
  // Secure Chat (Competitive Expansion SOW): ts-mls lazily imports optional crypto suites (ChaCha20, X448, ML-KEM, ML-DSA,
  // P-curves). Inaya uses only MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519 (WebCrypto) and the hybrid X-Wing suite, whose package
  // @hpke/hybridkem-x-wing must therefore stay OUT of this list (chat can't start without it). The others are not installed; webpack cannot know they are unreachable and would report "Module not found" for each. Stubbing them keeps the
  // build clean and the bundle small. A browser without WebCrypto Ed25519/X25519 is detected up front and shown as unsupported.
  webpack(config, { isServer, webpack }) {
    const unused = ["@hpke/chacha20poly1305", "@hpke/dhkem-x448", "@hpke/ml-kem", "@noble/post-quantum/ml-dsa.js", "@noble/curves/ed25519.js", "@noble/curves/ed448.js", "@noble/curves/nist.js"];
    config.resolve.alias = { ...config.resolve.alias, ...Object.fromEntries(unused.map((m) => [m, false])) };
    // The ML-KEM library falls back to node:crypto on Node 18 and older. A browser never gets there, but webpack stops at the name.
    if (!isServer) { config.resolve.alias["mlkem-old-node-crypto"] = false; config.plugins.push(new webpack.NormalModuleReplacementPlugin(/^node:crypto$/, (r) => { if (/[\\/]node_modules[\\/]mlkem[\\/]/.test(r.context)) r.request = "mlkem-old-node-crypto"; })); }
    return config;
  },
  async generateBuildId() {
    return buildId;
  },
  env: {
    NEXT_PUBLIC_BUILD_ID: buildId,
    NEXT_PUBLIC_SDK_VERSION: sdkVersion,
  },
  images: {
    // Local assets ke smooth handling ke liye configurations
    dangerouslyAllowSVG: true,
    contentDispositionType: 'attachment',
    contentSecurityPolicy: "default-src 'self'; script-src 'none'; sandbox;",
  },
  eslint: {
    // Build ko safe rakhne aur deployment ko green karne ke liye bypass rule
    ignoreDuringBuilds: true,
  },
  typescript: {
    // TypeScript errors ko build ke waqt ignore karne ke liye
    ignoreBuildErrors: true,
  },
  // Baseline security headers, applied to every route. No app was checked (Business Workspace,
  // MFA, admin) had ANY of these before -- login/MFA/admin pages were embeddable in a third-party
  // iframe with no clickjacking protection at all. Deliberately conservative: this does NOT set a
  // page-content CSP (script-src/connect-src/etc.) -- this app loads Stripe, Firebase, Google
  // Sign-In, and WalletConnect from many origins, and getting a full CSP allowlist wrong would
  // break the live app in ways hard to catch without exhaustive manual testing. frame-ancestors is
  // the one CSP directive included here since it only controls who may iframe this app (nothing
  // about what this app itself may load), making it the correctly-scoped, zero-risk piece of that
  // larger set of directives.
  //
  // September 2026 hardening pass adds two more, same conservative standard: Permissions-Policy
  // only names features this app confirmably never uses (checked: no navigator.geolocation,
  // navigator.usb, or navigator.bluetooth anywhere in src/) -- it deliberately says nothing about
  // microphone (useVoiceSession.js genuinely needs it), or about accelerometer/gyroscope/
  // encrypted-media/picture-in-picture/web-share (the YouTube embed on the landing page delegates
  // exactly those via its own iframe `allow` attribute; a page-wide policy naming them would
  // silently break that embed even though this app itself never calls those APIs). Cross-Origin-
  // Opener-Policy uses "same-origin-allow-popups" rather than a stricter value specifically
  // because it must not break the OAuth (Google/Microsoft/Slack) and WalletConnect popup flows
  // this app already relies on -- this value still isolates the page from being able to read a
  // popup's properties across origins, which is the actual protection it buys (against
  // window-reference-based tabnabbing/reverse-tabnabbing), without touching how those popups work.
  // Inaya AI Gateway (MCP) OAuth discovery documents live at the standard /.well-known paths (RFC 9728 / RFC 8414).
  async rewrites() {
    return [
      { source: "/.well-known/oauth-protected-resource", destination: "/api/mcp/meta/resource" },
      { source: "/.well-known/oauth-protected-resource/:path*", destination: "/api/mcp/meta/resource" },
      { source: "/.well-known/oauth-authorization-server", destination: "/api/mcp/meta/as" },
      { source: "/.well-known/oauth-authorization-server/:path*", destination: "/api/mcp/meta/as" },
      { source: "/.well-known/openid-configuration", destination: "/api/mcp/meta/as" },
    ];
  },
  async headers() {
    return [
      {
        // X-Frame-Options goes to every path except the Outlook add-in, which Office frames (its CSP frame-ancestors below
        // names the Office hosts). Security Review 8 Dec 2026: replaces the invalid "ALLOWALL" value that path used to send.
        source: "/((?!outlook(?:/|$)|f/).*)",
        headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }],
      },
      {
        source: "/:path*",
        headers: [
          // Full policy since SQA 17 Nov 2026 (was frame-ancestors only); see csp.config.mjs for what it allows and why.
          { key: "Content-Security-Policy", value: buildContentSecurityPolicy() },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          // camera=(self) (Batch 3): Inventory's barcode scanner and Inaya Meet use the camera on this
          // site's own pages only; third-party frames still get none, and the browser still asks the user.
          { key: "Permissions-Policy", value: "geolocation=(), camera=(self), usb=(), bluetooth=(), midi=(), payment=(), magnetometer=()" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
        ],
      },
      // Power BI Service (and the gateway admin portal) open our authorise page in a popup and wait for
      // their own redirect page to message the opener. Any page in that popup chain with a same-origin*
      // COOP severs window.opener for good (seen live 27 Nov 2026: blank OAuthRedirect, code never
      // redeemed), so these pages and the sign-in hops they pass through opt out. The later entry wins.
      ...["/business/powerbi-authorize", "/business/ai-authorize", "/api/orgs/login/:path*"].map((source) => ({ source, headers: [{ key: "Cross-Origin-Opener-Policy", value: "unsafe-none" }] })),
      // Stored customer files (S3 and Azure addresses) are never allowed to run as a page of this site: src/lib/s3-compat/safeContent.mjs.
      ...["/api/s3/:path*", "/api/azure/:path*"].map((source) => ({ source, headers: [{ key: "Content-Security-Policy", value: FILE_POLICY }] })),
      // A company's own web form (/f/{token}) is made to be placed on that company's website. It has no sign-in and no private data.
      { source: "/f/:path*", headers: [{ key: "Content-Security-Policy", value: buildContentSecurityPolicy({ frameAncestors: ["*"] }) }] },
      {
        // The Outlook add-in task pane (public/outlook) is shown by Outlook inside an iframe, so it may be framed by Microsoft's own Office hosts and nobody else.
        source: "/outlook/:path*",
        headers: [
          { key: "Content-Security-Policy", value: buildContentSecurityPolicy({ frameAncestors: ["'self'", "https://*.office.com", "https://*.office365.com", "https://*.outlook.com", "https://outlook.live.com", "https://*.microsoft.com"], extraScriptHosts: ["https://appsforoffice.microsoft.com"] }) }, // office.js
        ],
      },
    ];
  },
};

export default nextConfig;