// /affiliates -- public Affiliate & Partner Program page and application form. (/partners is Inaya's internal console.)
import AffiliateLanding from "../../components/salesPortal/AffiliateLanding";
export const metadata = { title: "Affiliate & Partner Program | Inaya Network", description: "Refer businesses to Inaya Business OS and earn a one-time commission of up to 20% on annual subscriptions. Free to join, reviewed by hand." };
export default function Page() { return <AffiliateLanding open={String(process.env.AFFILIATE_PROGRAM || "").toLowerCase() === "on"} />; }
