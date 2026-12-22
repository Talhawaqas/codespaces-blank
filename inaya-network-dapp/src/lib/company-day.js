// src/lib/company-day.js -- the company's own time zone (shop settings), "UTC" when none is set. Server only; see calendar-day.js.
export async function companyTimeZone(orgId) {
  try { const { getSettings } = await import("./commerce/store.js"); return (await getSettings(orgId)).timezone || "UTC"; } catch { return "UTC"; }
}
