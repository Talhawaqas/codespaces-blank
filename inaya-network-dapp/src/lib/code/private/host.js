// src/lib/code/private/host.js -- Inaya Code's own web address (NEXT_PUBLIC_INAYA_CODE_HOST, for example code.inayanetwork.com).
//
// A browser keeps stored keys per web address. While Inaya Code shares the address of the whole website, a script fault on any
// page there could use them. At its own address: only Inaya Code's page and requests answer, the page runs only our own
// scripts (each marked for that one page view), no visitor statistics, and it can talk only to us and to the file storage.
// Not set = nothing changes. Used by middleware.js too, so nothing here may need Node.
export const CODE_HOST = String(process.env.NEXT_PUBLIC_INAYA_CODE_HOST || "").toLowerCase().trim();
export const codeSite = () => (CODE_HOST ? `${/^localhost(:|$)|\.localhost(:|$)/.test(CODE_HOST) ? "http" : "https"}://${CODE_HOST}` : "");
export const isCodeHost = (req) => !!CODE_HOST && (req.headers.get("host") || "").toLowerCase() === CODE_HOST;
/** What the address answers. Everything else on the site doesn't exist there. */
export const allowedThere = (p) => p === "/" || p.startsWith("/_next/") || ["/api/orgs/code/private", "/api/orgs/code/private/blob", "/api/orgs/code/enter", "/api/orgs/step-up", "/api/code", "/favicon.ico", "/inaya-logo.png"].includes(p);
const origin = (u) => { try { return new URL(u).origin; } catch { return ""; } };
export function strictPolicy(nonce, env = process.env) {
  const dev = env.NODE_ENV === "development"; const stores = [...new Set([env.INAYA_CODE_S3_ENDPOINT || "https://s3.filebase.io", env.INAYA_CODE_IPFS_ENDPOINT || "https://s3.filebase.io"].map(origin).filter(Boolean))];
  return [`default-src 'none'`, `script-src 'self' 'nonce-${nonce}'${dev ? " 'unsafe-eval'" : ""}`, `style-src 'self' 'unsafe-inline'`, `img-src 'self' data: blob:`, `font-src 'self'`, `connect-src 'self' ${stores.join(" ")}${dev ? " ws:" : ""}`, `worker-src 'self' blob:`, `manifest-src 'none'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'self'`, `frame-ancestors 'none'`, ...(env.VERCEL ? ["upgrade-insecure-requests"] : [])].join("; ");
}
