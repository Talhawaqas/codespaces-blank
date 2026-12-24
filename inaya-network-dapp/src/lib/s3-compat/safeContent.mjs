// src/lib/s3-compat/safeContent.mjs -- a customer's stored file must never run as a page of ours (security test, 24 Dec 2026).
// The storage addresses are on the same site as the app, and a signed link opens in any browser. A stored web page would have
// run there with the visitor's own Inaya sign-in. Web pages, SVG, XML and scripts are therefore always handed over as a
// download; everything else opens as before. The bytes, type and checksum are unchanged, so S3 and Azure tools see no
// difference. next.config.mjs adds a sandbox policy to the same paths as a second lock.
const ACTIVE = /html|xml|svg|javascript|ecmascript|x-shockwave|multipart|xsl/i;
export const FILE_POLICY = "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'";
export function storedFileHeaders(contentType) {
  // a type with odd characters could be read differently by a browser: treat it as unknown
  const t = String(contentType || "application/octet-stream"); const type = /^[\w.+-]+\/[\w.+-]+(\s*;\s*[\w-]+=("[^"\r\n]*"|[\w.:+-]+))*$/.test(t) ? t : "application/octet-stream";
  return { "Content-Type": type, "X-Content-Type-Options": "nosniff", "Content-Security-Policy": FILE_POLICY, ...(ACTIVE.test(type) ? { "Content-Disposition": "attachment" } : {}) };
}
