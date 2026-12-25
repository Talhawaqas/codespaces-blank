// /track/{token}: opened from a private link, without an account. The page itself is in components/erpPublic.

import TrackPage from "../../../components/erpPublic/TrackPage.js";

export const metadata = { title: "Track your delivery", robots: { index: false, follow: false }, referrer: "no-referrer" };
export default async function Page({ params }) { const { token } = await params; return <TrackPage token={token} />; }
