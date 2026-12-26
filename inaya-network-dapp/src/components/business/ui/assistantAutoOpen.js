// The assistant window may open by itself once per visit, as an offer of help. Never where it would cover something the person
// is working on: ERP mode, ERX (it would sit on top of the approve button), Inaya Code (it covers the backup file step) and a
// demo shown to a customer.
export const assistantMayOpen = ({ erp = false, view = null, demoPresenter = false } = {}) => !erp && !["actionInbox", "inayaCode"].includes(view) && !demoPresenter;
