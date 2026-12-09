import DocsShell from "../../components/docs/DocsShell.js";

export const metadata = {
  title: { default: "Inaya Developer Documentation", template: "%s | Inaya Developer Docs" },
  description: "Official Inaya Network developer documentation — product guides, API reference, SDK reference, and CLI reference.",
};

export default function DocsLayout({ children }) {
  return <DocsShell>{children}</DocsShell>;
}
