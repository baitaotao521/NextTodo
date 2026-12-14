// Lucide icons drawn the way the design asks (24 grid, 1.8 stroke), plus the few Lucide lacks.

import { Calendar, type LucideIcon, createLucideIcon } from "lucide-react";
import { forwardRef } from "react";
import { language } from "../i18n";

export function Icon({ of: I, size = 20, width = 1.8 }: { of: LucideIcon; size?: number; width?: number }) {
  return <I size={size} strokeWidth={width} aria-hidden />;
}

/** 今天: a calendar with 今 written in it; in English, the day of the month, as a calendar's page shows. */
export const Today: LucideIcon = forwardRef((props, ref) => (
  <Calendar ref={ref} {...props}>
    <text x="12" y="19.2" textAnchor="middle" fontSize={language === "zh" ? 11 : 10} fontWeight={600} fill="currentColor" stroke="none">
      {language === "zh" ? "今" : new Date().getDate()}
    </text>
  </Calendar>
));

/** Waits for others. */
export const Inbound = createLucideIcon("inbound", [
  ["path", { d: "M19 5v6a4 4 0 0 1-4 4H5", key: "line" }],
  ["path", { d: "M8.5 11.5L5 15l3.5 3.5", key: "head" }],
]);

/** Others wait for it. */
export const Outbound = createLucideIcon("outbound", [
  ["path", { d: "M5 5v6a4 4 0 0 0 4 4h10", key: "line" }],
  ["path", { d: "M15.5 11.5L19 15l-3.5 3.5", key: "head" }],
]);
