# Partner onboarding workflow

Status: implemented and automated-tested on the test database (test/sales-portal.test.mjs, 6 groups). Not yet live-tested or released; production release needs the live acceptance tests and the founder's explicit approval.

1. Management invites the partner (Partner Console > Sales Partners > Invite). Status: invited; an invitation email links to /sales.
2. The partner signs in at /sales with that email (one-time link). Completing any step moves the status to onboarding.
3. Checklist (partner steps): profile with country and time zone; acknowledge the commission plan, sales conduct rules and lead policy in the Sales Library; product, pricing and demo training.
4. Checklist (management steps): agreement issued; signed agreement recorded (date, e-signature reference, secure link); communication channels explained.
5. Management activates the partner. Activation is refused while any step is open. Only active partners can register leads or create opportunities.
6. Suspend (with reason) revokes sessions at once; reinstate by activating again. Offboard records how the engagement ended (resigned, without cause, for cause) and the end date, which drives commission after termination.

A checkbox is never treated as a signature: the agreement is signed outside the portal and recorded by management.
