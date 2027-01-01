// src/lib/demoTour.js -- the practice shop behind /business/tour. Pure and in the browser only: no account, no database, nothing
// saved. Each step does what the real screen does: a sale takes stock, low stock asks for a reorder, an unpaid invoice is money
// owed, and profit is sales minus what the sold goods cost.

const SHOP = {
  USD: { currency: "USD", products: [["beans", "Coffee beans 1 kg", 20, 12, 6, 4], ["mug", "Travel mug", 15, 7, 12, 3], ["filter", "Paper filters", 4, 1.5, 30, 10]], invoice: 180 },
  PKR: { currency: "PKR", products: [["beans", "Coffee beans 1 kg", 5500, 3400, 6, 4], ["mug", "Travel mug", 2800, 1400, 12, 3], ["filter", "Paper filters", 900, 400, 30, 10]], invoice: 48000 },
};

export function newShop(currency = "USD") {
  const s = SHOP[currency] || SHOP.USD;
  return {
    currency: s.currency, name: "Noor Coffee", cart: {}, sales: [], reorder: null,
    products: s.products.map(([id, name, price, cost, stock, warnAt]) => ({ id, name, price, cost, stock, warnAt })),
    invoice: { number: "INV-0007", customer: "Sara's Café", amount: s.invoice, status: "DRAFT" },
  };
}
const round = (n) => Math.round(n * 100) / 100;
export const money = (n, currency) => new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: Number.isInteger(round(n)) ? 0 : 2, maximumFractionDigits: 2 }).format(round(n)).replace("PKR", "Rs").replace(/Rs\s?/, "Rs ");

/** Puts one more of a product in the sale; never more than there is in stock. */
export function addToCart(shop, id, by = 1) {
  const p = shop.products.find((x) => x.id === id); if (!p) return shop;
  const n = Math.max(0, Math.min(p.stock, (shop.cart[id] || 0) + by)); const cart = { ...shop.cart, [id]: n }; if (!n) delete cart[id];
  return { ...shop, cart };
}
export const cartTotal = (shop) => round(shop.products.reduce((t, p) => t + p.price * (shop.cart[p.id] || 0), 0));

/** Takes the payment: the sale is recorded, its cost with it, and the stock goes down. */
export function takePayment(shop) {
  const lines = shop.products.filter((p) => shop.cart[p.id]).map((p) => ({ id: p.id, name: p.name, quantity: shop.cart[p.id], total: round(p.price * shop.cart[p.id]), cost: round(p.cost * shop.cart[p.id]), before: p.stock, after: p.stock - shop.cart[p.id] }));
  if (!lines.length) return shop;
  return { ...shop, cart: {}, sales: [...shop.sales, { lines, total: round(lines.reduce((t, l) => t + l.total, 0)), cost: round(lines.reduce((t, l) => t + l.cost, 0)) }], products: shop.products.map((p) => ({ ...p, stock: p.stock - (shop.cart[p.id] || 0) })) };
}
export const runningLow = (shop) => shop.products.filter((p) => p.stock <= p.warnAt);
/** The product the tour reorders: the one that is lowest against its own warning level. */
export function reorderPick(shop) { return [...shop.products].sort((a, b) => a.stock / a.warnAt - b.stock / b.warnAt)[0]; }
export const sendInvoice = (shop) => ({ ...shop, invoice: { ...shop.invoice, status: "SENT" } });
export function today(shop) {
  const sales = round(shop.sales.reduce((t, s) => t + s.total, 0)); const cost = round(shop.sales.reduce((t, s) => t + s.cost, 0));
  return { sales, cost, profit: round(sales - cost), owed: shop.invoice.status === "SENT" ? shop.invoice.amount : 0 };
}
