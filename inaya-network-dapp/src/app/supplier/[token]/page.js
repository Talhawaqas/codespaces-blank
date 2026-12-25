// /supplier/{token}: opened from a private link, without an account. The page itself is in components/erpPublic.

import SupplierPage from "../../../components/erpPublic/SupplierPage.js";

export const metadata = { title: "Supplier page", robots: { index: false, follow: false }, referrer: "no-referrer" };
export default async function Page({ params }) { const { token } = await params; return <SupplierPage token={token} />; }
