// src/lib/invoiceNumber.js -- the number an invoice gets when nobody typed one. It was only the clock, so two invoices made in
// the same millisecond (a batch, two people) carried the same number. Four random characters now follow the time.
import { randomInt } from "node:crypto";
const AZ = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const autoInvoiceNumber = () => `INV-${Date.now().toString(36).toUpperCase()}-${Array.from({ length: 4 }, () => AZ[randomInt(AZ.length)]).join("")}`;
