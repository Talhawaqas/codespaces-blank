// /f/{token}: opened from a private link, without an account. The page itself is in components/erpPublic.

import FormPage from "../../../components/erpPublic/FormPage.js";

export const metadata = { title: "Form", robots: { index: false, follow: false }, referrer: "no-referrer" };
export default async function Page({ params }) { const { token } = await params; return <FormPage token={token} />; }
