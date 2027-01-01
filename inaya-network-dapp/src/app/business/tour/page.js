// app/business/tour/page.js -- "See Inaya in five minutes": a practice shop anyone can click through, without an account.
// Everything happens in the visitor's browser (src/lib/demoTour.js). Visitors from Pakistan see rupees.
import { headers } from "next/headers";
import Tour from "./Tour";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "See Inaya Business OS in five minutes | Inaya Network",
  description: "Run a practice shop yourself: make a sale, watch the stock change, send an invoice and see the profit. No sign-up.",
  alternates: { canonical: "/business/tour" },
  openGraph: { title: "See Inaya Business OS in five minutes", description: "Run a practice shop yourself. No sign-up.", url: "https://www.inayanetwork.com/business/tour" },
};

export default async function TourPage() {
  const pk = String((await headers()).get("x-vercel-ip-country") || "").toUpperCase() === "PK";
  return <Tour currency={pk ? "PKR" : "USD"} />;
}
