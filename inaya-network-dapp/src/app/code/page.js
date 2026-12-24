// app/code/page.js -- Inaya Code on the dApp: private code storage for one person or a small team, on IPFS.
// Off until released (NEXT_PUBLIC_INAYA_CODE_DAPP=on). Companies use it inside Business OS instead.
import { notFound } from "next/navigation";
import CodeClient from "./CodeClient";
export const metadata = { title: "Inaya Code", description: "Private storage for your code, encrypted on your own device and stored on IPFS." };
export default function Page() { if (process.env.NEXT_PUBLIC_INAYA_CODE_DAPP !== "on") notFound(); return <CodeClient />; }
