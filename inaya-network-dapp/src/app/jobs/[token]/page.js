// /jobs/{token}: opened from a private link, without an account. The page itself is in components/erpPublic.

import JobPage from "../../../components/erpPublic/JobPage.js";

export const metadata = { title: "Open position", robots: { index: false, follow: false }, referrer: "no-referrer" };
export default async function Page({ params }) { const { token } = await params; return <JobPage token={token} />; }
