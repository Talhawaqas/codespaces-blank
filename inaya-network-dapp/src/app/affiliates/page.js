// /affiliates -- public Affiliate & Partner Program page and application form. (/partners is Inaya's internal console.)
import AffiliateLanding from "../../components/salesPortal/AffiliateLanding";
export const metadata = { title: "Affiliate & Partner Program | Inaya Network", description: "Refer businesses to Inaya Business OS and earn up to 20% of the first annual subscription, or up to 15% of the first 10 monthly payments. Free to join, reviewed by hand." };
export default function Page() { return <AffiliateLanding open={String(process.env.AFFILIATE_PROGRAM || "").toLowerCase() === "on"} />; }
