// The assistant window may open by itself once per visit, as an offer of help. Only on Home, where nobody is filling in a form
// yet: on any other screen it would cover what the person is working on (an approve button, a backup step, settings). Never in
// ERP mode, in a demo shown to a customer, or on a phone, where the window fills the whole screen.
export const assistantMayOpen = ({ erp = false, view = null, demoPresenter = false } = {}) => !erp && view === "home" && !demoPresenter && !(typeof window !== "undefined" && window.matchMedia?.("(max-width: 639px)")?.matches);
