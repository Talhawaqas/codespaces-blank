"use client";
// src/components/SiteStats.js -- visitor statistics, everywhere except Inaya Code's own address (lib/code/private/host.js).
import { useEffect, useState } from "react";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { CODE_HOST } from "../lib/code/private/host.js";
export default function SiteStats() { const [on, setOn] = useState(!CODE_HOST); useEffect(() => { if (CODE_HOST) setOn(window.location.host !== CODE_HOST); }, []); return on ? <><Analytics /><SpeedInsights /></> : null; }
