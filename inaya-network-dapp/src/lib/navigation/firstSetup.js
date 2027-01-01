// src/lib/navigation/firstSetup.js
//
// A new company has no department and no warehouse yet, and a product or a customer needs one. Nobody should have to learn that
// first: when there is none, one called "Main" is made the moment it is needed (the same names the switch-over tool uses).
// `call(path, options)` is the screen's own fetch helper; it throws an Error with the server's message.

/** A product code from a name, for someone who has none: "Coffee beans 1kg" -> "COFFEE-BEANS-7K2P". */
export function codeFromName(name, random = Math.random) {
  const words = String(name || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 14).replace(/-+$/, "");
  const tail = Array.from({ length: 4 }, () => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[Math.floor(random() * 31)]).join("");
  return `${words || "ITEM"}-${tail}`;
}

/** The department to save into: the chosen one, the only one, or a new "Main". */
export async function departmentFor({ orgId, chosen, call }) {
  if (chosen) return chosen;
  const list = async () => (await call(`/api/orgs/departments?orgId=${orgId}`)).departments || [];
  const have = await list();
  if (have.length === 1) return have[0].id;
  if (have.length > 1) throw new Error("Choose a department first.");
  try {
    await call("/api/orgs/departments", { method: "POST", body: JSON.stringify({ orgId, name: "Main" }) });
  } catch (err) {
    const now = await list(); if (now.length) return now[0].id; // someone else made it a moment ago
    throw new Error(`Your company has no department yet. Ask the owner or an admin to add one. (${err.message})`);
  }
  const made = await list();
  if (!made.length) throw new Error("The first department could not be created. Please try again.");
  return made[0].id;
}

/** The warehouse of a department: the chosen one, the only one, or a new "Main warehouse". */
export async function warehouseFor({ orgId, departmentId, chosen, call }) {
  if (chosen) return chosen;
  const list = async () => (await call(`/api/orgs/inventory/warehouses?orgId=${orgId}&departmentId=${departmentId}`)).warehouses || [];
  const have = await list();
  if (have.length === 1) return have[0].id;
  if (have.length > 1) throw new Error("Choose a location first.");
  await call("/api/orgs/inventory/warehouses", { method: "POST", body: JSON.stringify({ orgId, departmentId, name: "Main warehouse" }) });
  const made = await list();
  if (!made.length) throw new Error("The first warehouse could not be created. Please try again.");
  return made[0].id;
}
