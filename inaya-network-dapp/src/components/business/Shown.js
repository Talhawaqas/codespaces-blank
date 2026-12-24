"use client";
// A long list, drawn 100 lines at a time (company with years of records, 25 Dec 2026). Search, filters and totals still work
// on the whole list: only the drawing is shortened, and the button says how many more there are, so nothing is hidden.
//   <Shown rows={invoices}>{(inv) => <Row key={inv.id} … />}</Shown>      inside a table: <Shown table rows=…>
import { useContext, useState } from "react";
import { ErpNavContext } from "./erp/ErpNavContext";

export const STEP = 100;
/** Pure: the rows to draw. A record that a link points at is drawn first when it would otherwise be further down. */
export function rowsToDraw(rows, count, { record = null, find = null } = {}) {
  const head = rows.slice(0, count); if (rows.length <= count || (!record && !find)) return head;
  const is = (r) => (record && r?.id === record) || (find && JSON.stringify(r ?? null).includes(find));
  if (head.some(is)) return head;
  const hit = rows.find(is); return hit ? [hit, ...head] : head;
}

export default function Shown({ rows, table = false, step = STEP, children }) {
  const [count, setCount] = useState(step); const { record, find } = useContext(ErpNavContext);
  const drawn = rowsToDraw(rows, count, { record, find }); const left = rows.length - count;
  const more = left > 0 && (
    <button type="button" onClick={() => setCount(count + step * 2)} className="w-full text-center text-xs font-semibold py-2.5 rounded-lg border border-[var(--inaya-overlay-10)] text-[var(--inaya-text-primary)] hover:bg-[var(--inaya-overlay-5)]">
      Show more ({left.toLocaleString("en-US")} more of {rows.length.toLocaleString("en-US")})
    </button>
  );
  return <>{drawn.map(children)}{more && (table ? <tr><td colSpan={99} className="pt-2">{more}</td></tr> : more)}</>;
}
