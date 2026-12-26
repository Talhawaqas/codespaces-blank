// src/lib/freeAddOns.js -- an add-on Inaya gives a company for free until a day (demos, pilots, our own tests). Founder decision 26 Dec 2026.
//
// Kept apart from org.addOns on purpose: that one is what the company pays for, and it fills the order form and the invoice. A free
// one never shows up there. org.freeAddOns = { codeAi: { until: ISO, at, by, reason } }, set in Admin > Licenses. It ends by itself. Pure.

export const FREE_DAYS = [7, 14, 30, 60, 90];
/** Is this add-on free for the company right now? The caller checks that it is sold on the company's package. */
export const freeNow = (org, key, now = new Date()) => { const end = Date.parse(org?.freeAddOns?.[key]?.until || ""); return end > +now; };
