// src/components/business/InayaCodeLevel.js -- says what belongs to Inaya Code Team or DevOps (lib/code/private/levels.js).
// The server decides; this only keeps people from filling in a form that would be refused.
import { muted, panel } from "./inayaCodeStyles";
import { needsText, reaches } from "../../lib/code/private/levels.js";

export const mayStart = (status, need) => reaches(status?.level || "included", need);
export function Needs({ need, manager }) { return <p className="text-sm rounded-lg border border-[var(--inaya-overlay-10)] p-3">{needsText(need, manager)}</p>; }

const NOW = { included: "Included in your package: private storage, history, signed saves and going back to earlier versions.", team: "You have Inaya Code Team: also project access, protected branches, reviews and issues.", devops: "You have Inaya Code DevOps: also project access, reviews, issues, builds, deployments, secrets, scanning and ERX alerts." };
export default function InayaCodeLevel({ status }) {
  if (!status.canManage || !status.reviews) return null; // the dApp version has no levels
  return (
    <section className={panel} id="inaya-code-level"><h2 className="font-semibold">Your package</h2><p className="text-sm">{NOW[status.level] || NOW.included}</p>
      {status.level === "included" && <p className="text-sm"><b>Inaya Code Team</b> adds control over who opens which project, protected branches, reviews and issues.</p>}
      {status.level !== "devops" && status.runners && <p className="text-sm"><b>Inaya Code DevOps</b> adds {status.level === "included" ? "all of that, plus " : ""}builds and tests on your own machines, deployments with approval, secrets, scanning and ERX alerts.</p>}
      {status.level !== "devops" && <p className={muted}>The owner or an admin can add these in Billing &gt; Add-ons.</p>}
    </section>
  );
}
