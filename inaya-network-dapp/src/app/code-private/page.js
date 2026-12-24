// app/code-private/page.js -- the only page at Inaya Code's own address (middleware.js shows it at "/" there and nowhere else).
import { headers } from "next/headers"; import { notFound } from "next/navigation";
import { CODE_HOST } from "../../lib/code/private/host.js";
import PrivateClient from "./PrivateClient";
export const dynamic = "force-dynamic"; // each view gets its own script mark
export const metadata = { title: "Inaya Code", description: "Your code, encrypted on your own device.", robots: { index: false }, openGraph: null, twitter: null };
export default async function Page() { if (!CODE_HOST || (await headers()).get("x-inaya-code") !== "1") notFound(); return <PrivateClient />; }
