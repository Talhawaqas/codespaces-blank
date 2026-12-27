"use client";

// The "Buy now" Payoneer links for the package cards, by currency ({ USD, EUR, GBP }), saved on /admin/billing.
// Empty until loaded or when a currency has no link: the card then keeps "Request activation".
import { useEffect, useState } from "react";

export function useBuyLinks() {
  const [links, setLinks] = useState({});
  useEffect(() => {
    let live = true;
    fetch("/api/billing/buy-links").then((r) => (r.ok ? r.json() : {})).then((d) => { if (live) setLinks(d || {}); }).catch(() => {});
    return () => { live = false; };
  }, []);
  return links;
}
