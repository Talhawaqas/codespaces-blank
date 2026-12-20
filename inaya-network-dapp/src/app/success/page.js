// /success -- Inaya Customer Success portal (Customer Success Managers: onboarding of assigned customers). Signed-in only.
import SuccessPortal from "../../components/salesPortal/SuccessPortal";
export const metadata = { title: "Inaya Customer Success", robots: { index: false, follow: false } };
export default function Page() { return <SuccessPortal />; }
