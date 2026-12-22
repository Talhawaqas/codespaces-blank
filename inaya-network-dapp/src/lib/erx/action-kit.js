// src/lib/erx/action-kit.js -- the small checks every typed action is described with (see actions.js).
import { sid, nowIso } from "./store.js";

export const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ""));
export const str = (v, max = 200) => typeof v === "string" && v.length > 0 && v.length <= max;
export const optional = (f) => (v) => v === undefined || v === null || f(v);
export const qty = (v) => typeof v === "number" && Number.isFinite(v) && v > 0 && v <= 1e9;
export function shape(spec) {
  return (args) => {
    if (!args || typeof args !== "object" || Array.isArray(args)) return "The action has no details.";
    for (const k of Object.keys(args)) if (!spec[k]) return `"${k}" isn't part of this action.`;
    for (const [k, ok] of Object.entries(spec)) if (!ok(args[k])) return `"${k}" is missing or not valid.`;
    return null;
  };
}
export const receipt = (type, id, number, link, extra = {}) => ({ type, id: sid(id), number, link, createdAt: nowIso(), ...extra });

