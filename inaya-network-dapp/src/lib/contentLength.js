// src/lib/contentLength.js -- S3 and Azure tools (rclone, AzCopy, aws, DirectSync) read a file's size from Content-Length, above all on
// HEAD, and treat a missing one as 0 bytes: "corrupted on transfer". Next.js 15.5.29 drops that header from every route's answer
// (next/dist/server/send-response.js, FORBIDDEN_HEADERS). A route that needs it spreads sizeHeader(n); the size then travels under
// another name and is put back just before the headers go out. Compressed answers are left alone: their size is a different one.
import http from "node:http";
const CARRIER = "x-inaya-content-length";
export const sizeHeader = (bytes) => ({ "Content-Length": String(bytes), [CARRIER]: String(bytes) });

const DONE = Symbol.for("inaya.contentLength");
if (!http.ServerResponse.prototype[DONE]) {
  const writeHead = http.ServerResponse.prototype.writeHead;
  http.ServerResponse.prototype.writeHead = function (...args) {
    const size = this.getHeader(CARRIER);
    if (size !== undefined) {
      this.removeHeader(CARRIER);
      if (/^\d+$/.test(String(size)) && !this.hasHeader("content-encoding")) { this.removeHeader("transfer-encoding"); this.setHeader("Content-Length", String(size)); }
    }
    return writeHead.apply(this, args);
  };
  http.ServerResponse.prototype[DONE] = true;
}
