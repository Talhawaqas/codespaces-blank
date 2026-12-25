// In-memory stand-ins for a cloud bucket and for Inaya, used only by the
// automated desktop UI test (INAYA_MIGRATE_FAKE=1). Not shipped.
import { Readable } from "node:stream";

const MB = 1024 * 1024;
const objects = {
  "invoices/2025/jan.pdf": Buffer.alloc(300 * 1024, 1),
  "invoices/2025/feb.pdf": Buffer.alloc(420 * 1024, 2),
  "photos/warehouse.jpg": Buffer.alloc(2 * MB, 3),
  "backups/archive-2024.zip": Buffer.alloc(14 * MB + 123, 4),
};
const stored = new Map();
const uploads = new Map();
let n = 0;
let dropOnce = true; // the "network" drops once mid-way through the big file
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export function pair() {
  const source = {
    kind: "aws",
    async assertReachable() {},
    async *listObjects({ prefix = "" } = {}) {
      for (const [key, buf] of Object.entries(objects)) if (key.startsWith(prefix)) yield { key, sizeBytes: buf.length, etag: "e" + buf.length };
    },
    async getObject({ key, range }) {
      await wait(120);
      const buf = objects[key];
      const slice = range ? buf.subarray(range.start, range.end + 1) : buf;
      return { body: Readable.from([slice]), contentType: "application/octet-stream", sizeBytes: slice.length };
    },
  };
  const destination = {
    async ensureBucket() {},
    async putObject({ key, body }) {
      const chunks = [];
      for await (const c of body) chunks.push(c);
      stored.set(key, Buffer.concat(chunks));
    },
    async createMultipartUpload() {
      const id = "u" + ++n;
      uploads.set(id, new Map());
      return id;
    },
    async uploadPart({ uploadId, partNumber, body }) {
      await wait(250);
      if (dropOnce && partNumber === 3) {
        dropOnce = false;
        throw new Error("connection reset");
      }
      uploads.get(uploadId).set(partNumber, Buffer.from(body));
      return "p" + partNumber;
    },
    async completeMultipartUpload({ key, uploadId, parts }) {
      const up = uploads.get(uploadId);
      stored.set(key, Buffer.concat(parts.map((p) => up.get(p.partNumber))));
    },
    async abortMultipartUpload() {},
    async headObject({ key }) {
      const b = stored.get(key);
      return b ? { sizeBytes: b.length } : null;
    },
  };
  return { source, destination };
}
