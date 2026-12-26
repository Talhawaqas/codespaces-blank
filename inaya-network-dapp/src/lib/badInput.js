// src/lib/badInput.js -- an answer for a request the server can't read (security test, 24 Dec 2026).
//
// Every API route catches unexpected errors and answers 500 "Something went wrong". A wrong link, a mistyped id or date, or a
// request that arrives cut off isn't a server fault: it gets a 400 that says what to do, and the error log keeps only real
// problems. Used as the first line of a route's catch block:  const bad = badInput(err); if (bad) return bad;
// Anything not recognised here is still a 500.
import { NextResponse } from "next/server";

/** Pure: the message for the caller, or null when this is a real server error. */
export function badInputMessage(err) {
  const name = err?.name || ""; const m = String(err?.message || "");
  if (name === "BSONError" || name === "BSONTypeError" || /must be a 24 character hex string/.test(m)) return "That item wasn't found. Check the link and try again.";
  if (name === "SyntaxError" && /JSON/.test(m)) return "The request was cut off or not readable. Please try again.";
  if (name === "TypeError" && /^Cannot destructure property .* as it is null\.?$/.test(m)) return "The request was empty. Please try again.";
  if (name === "TypeError" && /^(Failed to parse body as FormData|Content-Type was not one of)/.test(m)) return "The upload was cut off or not readable. Please try again.";
  // a list or a number arrived where text belongs (body.name.trim(), body.email.toLowerCase())
  if (name === "TypeError" && /\.(trim|toLowerCase|toUpperCase) is not a function$|^Cannot convert object to primitive value$/.test(m)) return "One of the fields isn't in the right format. Check it and try again.";
  if (name === "RangeError" && /^Invalid time value$/.test(m)) return "That date isn't valid. Check it and try again.";
  if (/cannot contain an embedded null byte|must not contain null bytes/i.test(m)) return "The text has a character that can't be used. Remove it and try again.";
  if (name === "URIError") return "That link isn't valid. Check it and try again.";
  return null;
}
export function badInput(err) { const error = badInputMessage(err); return error ? NextResponse.json({ error, code: "BAD_INPUT" }, { status: 400, headers: { "Cache-Control": "no-store" } }) : null; }
