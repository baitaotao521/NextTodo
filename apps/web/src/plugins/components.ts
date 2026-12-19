// The components NextTodo puts in plugins' frames (docs/design/plugins/theme.md): custom elements
// whose names and attributes are promised, drawn inside by NextTodo, which plugins can't restyle. Runs in
// the frame after client.ts, built into a script of its own (vite.config.ts, `?script`).

import type { Data, Nt } from "./api";
import type { Start, ToFrame } from "./protocol";

declare const nt: Nt;

/** The rules of the components' parts as NextTodo draws its own now (look.ts), in every component: those the frame
 * starts with, then each look sent, as client.ts takes them. */
const parts = new CSSStyleSheet();
const start: Start = JSON.parse(document.querySelector<HTMLScriptElement>("script[data-nt]")!.dataset.nt!);
parts.replaceSync(start.look.parts);
addEventListener("message", (e) => {
  if (e.source !== parent) return;
  const m = e.data as ToFrame;
  if (m.nt === "look") parts.replaceSync(m.look.parts);
});

/** `host`'s closed shadow root, with the parts' rules. */
function shadow(host: HTMLElement, init?: { delegatesFocus: boolean }) {
  const root = host.attachShadow({ mode: "closed", ...init });
  root.adoptedStyleSheets = [parts];
  return root;
}

/** The icons `nt-icon` draws, by name: Lucide's (ISC licence, https://lucide.dev), as of lucide-react
 * 1.66, kept as they are so that plugins' icons don't change as NextTodo's do. */
const ICONS: Record<string, string> = {
  "check": '<path d="M20 6 9 17l-5-5"/>',
  "x": '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  "plus": '<path d="M5 12h14"/><path d="M12 5v14"/>',
  "minus": '<path d="M5 12h14"/>',
  "chevron-right": '<path d="m9 18 6-6-6-6"/>',
  "chevron-left": '<path d="m15 18-6-6 6-6"/>',
  "chevron-down": '<path d="m6 9 6 6 6-6"/>',
  "chevron-up": '<path d="m18 15-6-6-6 6"/>',
  "chevrons-up-down": '<path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/>',
  "calendar": '<path d="M8 2v3"/><path d="M16 2v3"/><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/>',
  "clock": '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  "timer": '<line x1="10" x2="14" y1="2" y2="2"/><line x1="12" x2="15" y1="14" y2="11"/><circle cx="12" cy="14" r="8"/>',
  "play": '<path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"/>',
  "pause": '<rect x="14" y="3" width="5" height="18" rx="1"/><rect x="5" y="3" width="5" height="18" rx="1"/>',
  "square": '<rect width="18" height="18" x="3" y="3" rx="2"/>',
  "rotate-ccw": '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  "refresh-cw": '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  "settings": '<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"/><circle cx="12" cy="12" r="3"/>',
  "trash-2": '<path d="M10 11v6"/><path d="M14 11v6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  "pencil": '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  "star": '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/>',
  "heart": '<path d="M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5"/>',
  "flag": '<path d="M4 22V4a1 1 0 0 1 .4-.8A6 6 0 0 1 8 2c3 0 5 2 7.333 2q2 0 3.067-.8A1 1 0 0 1 20 4v10a1 1 0 0 1-.4.8A6 6 0 0 1 16 16c-3 0-5-2-8-2a6 6 0 0 0-4 1.528"/>',
  "bell": '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
  "list": '<path d="M3 5h.01"/><path d="M3 12h.01"/><path d="M3 19h.01"/><path d="M8 5h13"/><path d="M8 12h13"/><path d="M8 19h13"/>',
  "layout-grid": '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  "chart-column": '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
  "target": '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  "flame": '<path d="M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4"/>',
  "trophy": '<path d="M10 14.66V17a1 1 0 0 1-1 1 2 2 0 0 0-2 2v2"/><path d="M14 14.66V17a1 1 0 0 0 1 1 2 2 0 0 1 2 2v2"/><path d="M17.916 10H19.5A2.5 2.5 0 0 0 22 7.5V5a1 1 0 0 0-1-1h-3"/><path d="M4 22h16"/><path d="M6 9a6 6 0 0 0 12 0V3a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z"/><path d="M6.084 10H4.5A2.5 2.5 0 0 1 2 7.5V5a1 1 0 0 1 1-1h3"/>',
  "coffee": '<path d="M10 2v2"/><path d="M14 2v2"/><path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/><path d="M6 2v2"/>',
  "book-open": '<path d="M12 5v16"/><path d="M20.001 19A2 2 0 0022 17V5a2 2 0 00-1.999-2L16 3.002A5 5 0 0012 5a5 5 0 00-4-2H4a2 2 0 00-2 2v12a2 2 0 001.999 2H8a5 5 0 014 2 5 5 0 014-2z"/>',
  "folder": '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  "tag": '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/>',
  "search": '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>',
  "ellipsis": '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  "info": '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  "triangle-alert": '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  "circle-check": '<circle cx="12" cy="12" r="10"/><path d="m16 9-5.5 5.5L8 12"/>',
  "circle": '<circle cx="12" cy="12" r="10"/>',
  "sun": '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  "moon": '<path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"/>',
  "zap": '<path d="M15.914 4a1.5 1.5 0 00-2.474-1.561l-9 9A1.5 1.5 0 005.5 14h4.002a.5.5 0 01.471.666L8.086 20a1.5 1.5 0 002.475 1.56l9-9A1.5 1.5 0 0018.5 10h-3.997a.5.5 0 01-.472-.667z"/>',
  "link": '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  "external-link": '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  "copy": '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  "download": '<path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/>',
  "upload": '<path d="M12 3v12"/><path d="m17 8-5-5-5 5"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>',
  "funnel": '<path d="M10 20a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341L21.74 4.67A1 1 0 0 0 21 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14z"/>',
  "sparkles": '<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/><path d="M20 2v4"/><path d="M22 4h-4"/><circle cx="4" cy="20" r="2"/>',
  "award": '<path d="m15.477 12.89 1.515 8.526a.5.5 0 0 1-.81.47l-3.58-2.687a1 1 0 0 0-1.197 0l-3.586 2.686a.5.5 0 0 1-.81-.469l1.514-8.526"/><circle cx="12" cy="8" r="6"/>',
  "briefcase": '<path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/><rect width="20" height="14" x="2" y="6" rx="2"/>',
  "graduation-cap": '<path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z"/><path d="M22 10v6"/><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"/>',
  "pen-line": '<path d="M13 21h8"/><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/>',
  "file-text": '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  "laptop": '<path d="M18 5a2 2 0 0 1 2 2v8.526a2 2 0 0 0 .212.897l1.068 2.127a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45l1.068-2.127A2 2 0 0 0 4 15.526V7a2 2 0 0 1 2-2z"/><path d="M20.054 15.987H3.946"/>',
  "code": '<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>',
  "flask-conical": '<path d="M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2"/><path d="M6.453 15h11.094"/><path d="M8.5 2h7"/>',
  "calculator": '<rect width="16" height="20" x="4" y="2" rx="2"/><line x1="8" x2="16" y1="6" y2="6"/><line x1="16" x2="16" y1="14" y2="18"/><path d="M16 10h.01"/><path d="M12 10h.01"/><path d="M8 10h.01"/><path d="M12 14h.01"/><path d="M8 14h.01"/><path d="M12 18h.01"/><path d="M8 18h.01"/>',
  "lightbulb": '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>',
  "house": '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  "shopping-cart": '<path d="m2.05 2.05 1.099-.028a1 1 0 0 1 1.008.815l2.69 14.347A1 1 0 0 0 7.83 18H18"/><path d="M4.563 5h16.435a1 1 0 0 1 .981 1.204l-1.026 6.226A2 2 0 0 1 18.962 14H6.25"/><circle cx="18" cy="20" r="2"/><circle cx="8" cy="20" r="2"/>',
  "utensils": '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
  "shirt": '<path d="M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z"/>',
  "baby": '<path d="M10 16c.5.3 1.2.5 2 .5s1.5-.2 2-.5"/><path d="M15 12h.01"/><path d="M19.38 6.813A9 9 0 0 1 20.8 10.2a2 2 0 0 1 0 3.6 9 9 0 0 1-17.6 0 2 2 0 0 1 0-3.6A9 9 0 0 1 12 3c2 0 3.5 1.1 3.5 2.5s-.9 2.5-2 2.5c-.8 0-1.5-.4-1.5-1"/><path d="M9 12h.01"/>',
  "paw-print": '<circle cx="11" cy="4" r="2"/><circle cx="18" cy="8" r="2"/><circle cx="20" cy="16" r="2"/><path d="M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z"/>',
  "gift": '<path d="M12 7v14"/><path d="M20 11v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8"/><path d="M7.5 7a1 1 0 0 1 0-5A4.8 8 0 0 1 12 7a4.8 8 0 0 1 4.5-5 1 1 0 0 1 0 5"/><rect x="3" y="7" width="18" height="4" rx="1"/>',
  "dumbbell": '<path d="M17.596 12.768a2 2 0 1 0 2.829-2.829l-1.768-1.767a2 2 0 0 0 2.828-2.829l-2.828-2.828a2 2 0 0 0-2.829 2.828l-1.767-1.768a2 2 0 1 0-2.829 2.829z"/><path d="m2.5 21.5 1.4-1.4"/><path d="m20.1 3.9 1.4-1.4"/><path d="M5.343 21.485a2 2 0 1 0 2.829-2.828l1.767 1.768a2 2 0 1 0 2.829-2.829l-6.364-6.364a2 2 0 1 0-2.829 2.829l1.768 1.767a2 2 0 0 0-2.828 2.829z"/><path d="m9.6 14.4 4.8-4.8"/>',
  "bike": '<circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/>',
  "heart-pulse": '<path d="M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5"/><path d="M3.22 13H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27"/>',
  "pill": '<path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/>',
  "wallet": '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  "piggy-bank": '<path d="M11 17h3v2a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1v-3a3.16 3.16 0 0 0 2-2h1a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1h-1a5 5 0 0 0-2-4V3a4 4 0 0 0-3.2 1.6l-.3.4H11a6 6 0 0 0-6 6v1a5 5 0 0 0 2 4v3a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1z"/><path d="M16 10h.01"/><path d="M2 8v1a2 2 0 0 0 2 2h1"/>',
  "plane": '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
  "car": '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/>',
  "map-pin": '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
  "eighth-notes": '<path d="M21 16V3a1 1 0 0 0-1.28-.96l-10 2.917a1 1 0 0 0-.72.96V19"/><circle cx="18" cy="16" r="3"/><circle cx="6" cy="19" r="3"/>',
  "camera": '<path d="M13.997 4a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 1.759-1.048l.489-.904A2 2 0 0 1 10.004 4z"/><circle cx="12" cy="13" r="3"/>',
  "palette": '<path d="M12 22a1 1 0 0 1 0-20 10 9 0 0 1 10 9 5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z"/><circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/>',
  "gamepad-2": '<line x1="6" x2="10" y1="11" y2="11"/><line x1="8" x2="8" y1="9" y2="13"/><line x1="15" x2="15.01" y1="12" y2="12"/><line x1="18" x2="18.01" y1="10" y2="10"/><path d="M17.32 5H6.68a4 4 0 0 0-3.978 3.59c-.006.052-.01.101-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.545-.604-6.584-.685-7.258-.007-.05-.011-.1-.017-.151A4 4 0 0 0 17.32 5z"/>',
  "rocket": '<path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/><path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09"/><path d="M9 12a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.4 22.4 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 .05 5 .05"/>',
  "wrench": '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z"/>',
  "leaf": '<path d="M11 20a10 10 0 0010-10 25.9 25.9 0 00-1.04-7.281 1 1 0 00-1.755-.325C15.833 5.5 13 5.5 9.8 6.1A7 7 0 0011 20"/><path d="M2 21a5 5 0 012.911-4.544C7.613 15.212 8.351 15.24 11 13"/>',
  "users": '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><path d="M16 3.128a4 4 0 0 1 0 7.744"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><circle cx="9" cy="7" r="4"/>',
};

/** In every component. For `hidden` to hide it as any element: each sets its own `display`, which wins over the
 * browser's; not `until-found`, which the browser hides by `content-visibility`, findable. Sizes as NextTodo's
 * own, whose parts they take, have them. Icons in the theme's strokes, but those of a width of their own. */
const COMMON = `:host([hidden]:not([hidden="until-found" i])) { display: none; }
  * { box-sizing: border-box; }
  svg[stroke-width="1.8"] { stroke-width: var(--nt-icon-stroke); }`;

/** The icons folders can have (docs/ui.md#文件夹的颜色和图标), by their code, as `nt-glyph` draws them: of
 * `ICONS`, as NextTodo draws them for folders. */
const GLYPHS: Record<string, string> = {
  briefcase: "briefcase",
  "graduation-cap": "graduation-cap",
  book: "book-open",
  pen: "pen-line",
  file: "file-text",
  laptop: "laptop",
  code: "code",
  flask: "flask-conical",
  calculator: "calculator",
  lightbulb: "lightbulb",
  target: "target",
  house: "house",
  cart: "shopping-cart",
  utensils: "utensils",
  coffee: "coffee",
  shirt: "shirt",
  baby: "baby",
  paw: "paw-print",
  heart: "heart",
  gift: "gift",
  dumbbell: "dumbbell",
  bike: "bike",
  "heart-pulse": "heart-pulse",
  pill: "pill",
  wallet: "wallet",
  "piggy-bank": "piggy-bank",
  plane: "plane",
  car: "car",
  "map-pin": "map-pin",
  music: "eighth-notes",
  camera: "camera",
  palette: "palette",
  gamepad: "gamepad-2",
  star: "star",
  flag: "flag",
  rocket: "rocket",
  trophy: "trophy",
  wrench: "wrench",
  leaf: "leaf",
  users: "users",
};

const svg = (name: string, size: number, stroke = 1.8) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] ?? ""}</svg>`;

/** An element drawn in a closed shadow root from `html`, again as its attributes in `watched` change. */
function define(name: string, watched: string[], draw: (host: HTMLElement) => string, css: string, setUp?: (host: HTMLElement, root: ShadowRoot) => void) {
  const roots = new WeakMap<HTMLElement, ShadowRoot>();
  customElements.define(
    name,
    class extends HTMLElement {
      static observedAttributes = watched;
      connectedCallback() {
        if (roots.has(this)) return;
        const root = shadow(this);
        roots.set(this, root);
        root.innerHTML = `<style>${COMMON} ${css}</style><div class="in"></div>`;
        this.redraw();
        setUp?.(this, root);
      }
      attributeChangedCallback() {
        this.redraw();
      }
      redraw() {
        const inner = roots.get(this)?.querySelector(".in");
        if (inner) inner.innerHTML = draw(this);
      }
    },
  );
}

/** `el`'s attribute `aria-<name>`, none for null: written as one, as Firefox before 119 doesn't make one of
 * `el.ariaLabel` and the like (docs/web.md#浏览器). */
const aria = (el: Element, name: string, value: string | null) => (value === null ? el.removeAttribute(`aria-${name}`) : el.setAttribute(`aria-${name}`, value));

const text = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

define(
  "nt-icon",
  ["name", "size"],
  (h) => svg(h.getAttribute("name") ?? "", Number(h.getAttribute("size")) || 20),
  ":host { display: inline-flex; vertical-align: middle; } .in { display: contents; }",
);

/** A colour folders can have, as `nt-glyph` draws it: a preset as the theme has it, one's own as it is; none for
 * anything else, a preset of a newer version say. */
const glyphColor = (color: string) => (/^#[0-9a-f]{6}$/i.test(color) ? color : /^[a-z]+$/.test(color) ? `var(--nt-color-${color})` : null);

define(
  "nt-glyph",
  ["icon", "color", "size"],
  (h) => {
    const color = glyphColor(h.getAttribute("color") ?? "");
    const code = h.getAttribute("icon") ?? "";
    const icon = svg(Object.hasOwn(GLYPHS, code) ? GLYPHS[code] : "folder", Number(h.getAttribute("size")) || 20);
    return color ? `<span class="tint" style="color: ${color}">${icon}</span>` : icon;
  },
  ":host { display: inline-flex; vertical-align: middle; } .in, .tint { display: contents; }",
);

define(
  "nt-button",
  ["variant", "disabled"],
  (h) => {
    const variant = h.getAttribute("variant");
    const look = variant === "tonal" ? "tonal" : variant === "text" || variant === "danger" ? "" : "filled";
    return `<button class="press ${look}" ${h.hasAttribute("disabled") ? "disabled" : ""}><slot></slot></button>`;
  },
  `:host { display: inline-flex; } .in { display: contents; }
   button { position: relative; flex: auto; min-height: 40px; padding: 0 20px; border: 0; border-radius: var(--nt-radius-button); font: inherit; font-size: 14px; font-weight: 600; white-space: nowrap; cursor: pointer;
     display: inline-flex; align-items: center; justify-content: center; gap: 8px; color: var(--nt-on-primary); background: var(--nt-primary); }
   /* Shaded under the pointer, as NextTodo's buttons; the plain ones as they are pressed too. */
   button::after { content: ""; position: absolute; inset: 0; border-radius: inherit; background: currentColor; opacity: 0; transition: opacity .15s; pointer-events: none; }
   @media (hover: hover) { button:not(:disabled):hover::after { opacity: .08; } }
   :host(:is([variant="text"], [variant="danger"])) button:not(:disabled):active::after { opacity: .12; }
   :host([variant="text"]) button { color: var(--nt-primary); background: none; padding: 0 14px; }
   :host([variant="danger"]) button { color: var(--nt-error); background: none; padding: 0 14px; }
   button:disabled { opacity: .45; cursor: default; }
   button:focus-visible { outline: 2px solid var(--nt-primary); outline-offset: 2px; }`,
);

define(
  "nt-row",
  ["clickable", "chevron"],
  (h) =>
    `<div class="row" ${h.hasAttribute("clickable") ? 'role="button" tabindex="0"' : ""}><div class="main"><slot></slot><div class="sub"><slot name="sub"></slot></div></div><slot name="end"></slot>${h.hasAttribute("chevron") ? svg("chevron-right", 18) : ""}</div>`,
  `:host { display: block; background-color: var(--nt-group); -webkit-backdrop-filter: var(--nt-card-backdrop); backdrop-filter: var(--nt-card-backdrop); }
   :host(:first-of-type) { border-top-left-radius: var(--nt-radius); border-top-right-radius: var(--nt-radius); }
   :host(:last-of-type) { border-bottom-left-radius: var(--nt-radius); border-bottom-right-radius: var(--nt-radius); }
   .row { position: relative; min-height: 52px; padding: 8px var(--nt-space); display: flex; align-items: center; gap: 12px; border-radius: inherit; isolation: isolate; }
   :host(:not(:first-of-type)) .row::before { content: ""; position: absolute; top: 0; left: var(--nt-separator-inset); right: 0; border-top: .5px solid var(--nt-outline-variant); }
   .row::after { content: ""; position: absolute; z-index: -1; inset: 0; border-radius: inherit; background: var(--nt-press); opacity: 0; transition: opacity .15s; pointer-events: none; }
   @media (hover: hover) { :host([clickable]:hover) .row::after { opacity: 1; } }
   :host([clickable]:active) .row::after { opacity: 1; }
   .main { flex: 1; min-width: 0; }
   .sub { font-size: 13px; color: var(--nt-text-variant); }
   .sub:not(:has(*)) { display: none; }
   svg { color: var(--nt-text-variant); flex: none; }
   :host([clickable]) { cursor: pointer; }
   .row:focus-visible { outline: 2px solid var(--nt-primary); outline-offset: -2px; }`,
  (h) =>
    h.addEventListener("keydown", (e) => {
      if (h.hasAttribute("clickable") && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        h.click();
      }
    }),
);

/** A group, as NextTodo's: its `label` over a card of what is in it, rows say, and under it what is in the slot `note`.
 * Apart from one before it, without a label too. Of tasks alone, each its own card where the theme's rows are. */
class NtCard extends HTMLElement {
  static observedAttributes = ["label"];
  #root: ShadowRoot | undefined;
  connectedCallback() {
    if (this.#root) return;
    this.#root = shadow(this);
    this.#root.innerHTML = `<style>
      :host { display: block; margin-inline: var(--nt-card-margin); }
      ${COMMON}
      .label { overflow-wrap: anywhere; }
      .card { overflow: hidden; background: var(--nt-group); border-radius: var(--nt-radius); box-shadow: var(--nt-card-edge);
        -webkit-backdrop-filter: var(--nt-card-backdrop); backdrop-filter: var(--nt-card-backdrop); }
      :host(:first-child) .apart { margin-top: 0; }
      ::slotted(nt-row) { background-color: transparent; border-radius: 0; -webkit-backdrop-filter: none; backdrop-filter: none; }
    </style><div class="label"></div><div class="card"><slot></slot></div><div class="note"><slot name="note"></slot></div>`;
    const note = this.#root.querySelector<HTMLElement>(".note")!;
    const slot = note.querySelector("slot")!;
    const fill = () => (note.hidden = slot.assignedNodes().length === 0);
    slot.addEventListener("slotchange", fill);
    fill();
    const rows = this.#root.querySelector<HTMLSlotElement>(".card > slot")!;
    const tasks = () => {
      const all = rows.assignedNodes();
      const task = (n: Node) => n.nodeName === "NT-TASK";
      rows.parentElement!.classList.toggle("tasks", all.some(task) && all.every((n) => task(n) || (n.nodeType === Node.TEXT_NODE && !n.textContent?.trim())));
    };
    rows.addEventListener("slotchange", tasks);
    tasks();
    this.#draw();
  }
  attributeChangedCallback() {
    this.#draw();
  }
  #draw() {
    const label = this.#root?.querySelector<HTMLElement>(".label");
    if (!label) return;
    label.textContent = this.getAttribute("label");
    label.hidden = !label.textContent;
    label.nextElementSibling!.classList.toggle("apart", label.hidden);
  }
}
customElements.define("nt-card", NtCard);

/** As tasks' tags and plugins' badges on them: tinted or outlined in their colour, its layer under the text drawn by
 * the parts. */
define(
  "nt-badge",
  ["color"],
  (h) => `<span class="badge ${(["error", "warn", "neutral"] as const).find((c) => c === h.getAttribute("color")) ?? "primary"}"><slot></slot></span>`,
  `:host { display: inline-flex; vertical-align: middle; } .in { display: contents; }
   .badge { position: relative; isolation: isolate; display: inline-flex; align-items: center; line-height: 1; white-space: nowrap; }
   .badge::before { position: absolute; inset: 0; z-index: -1; border-radius: inherit; pointer-events: none; }`,
);

/** The colours of `nt-progress` by name, as `nt-badge`'s. */
const TONES: Record<string, string> = { primary: "var(--nt-primary)", error: "var(--nt-error)", warn: "var(--nt-warn)", neutral: "var(--nt-text-variant)" };

/** How far along: `value` of `max`, 1 unless given, on a bar as rounded as NextTodo's buttons, as tall as the plugin
 * makes it. Filled in one of `nt-badge`'s colours by `color`, or a folder's as `nt-glyph` takes them; in the primary
 * colour for any other, a preset of a newer version say. */
class NtProgress extends HTMLElement {
  static observedAttributes = ["value", "max", "color", "aria-label"];
  #bar: HTMLElement | undefined;
  connectedCallback() {
    if (this.#bar) return;
    const root = shadow(this);
    root.innerHTML = `<style>
      :host { display: block; height: 6px; }
      ${COMMON}
      .bar { position: relative; height: 100%; border-radius: var(--nt-radius-button); overflow: hidden; }
      /* The track: a layer of the text's colour, color-mix() being none in Chromium 99 (docs/web.md#浏览器). */
      .bar::before { content: ""; position: absolute; inset: 0; background: var(--nt-text); opacity: .12; }
      .fill { position: relative; height: 100%; border-radius: inherit; background: var(--fill, var(--nt-primary)); transition: width .3s; }
      @media (prefers-reduced-motion: reduce) { .fill { transition: none; } }
    </style><div class="bar" role="progressbar" aria-valuemin="0"><div class="fill"></div></div>`;
    this.#bar = root.querySelector<HTMLElement>(".bar")!;
    this.#draw();
  }
  attributeChangedCallback() {
    this.#draw();
  }
  #draw() {
    if (!this.#bar) return;
    const max = Number(this.getAttribute("max")) > 0 ? Number(this.getAttribute("max")) : 1;
    const value = Math.min(Math.max(Number(this.getAttribute("value")) || 0, 0), max);
    const color = this.getAttribute("color") ?? "";
    this.#bar.setAttribute("aria-valuemax", String(max));
    this.#bar.setAttribute("aria-valuenow", String(value));
    aria(this.#bar, "label", this.getAttribute("aria-label"));
    const fill = this.#bar.querySelector<HTMLElement>(".fill")!;
    fill.style.width = `${(value / max) * 100}%`;
    // A preset this version doesn't have leaves it unset, the bar in the primary colour.
    fill.style.setProperty("--fill", Object.hasOwn(TONES, color) ? TONES[color] : glyphColor(color));
  }
}
customElements.define("nt-progress", NtProgress);

define(
  "nt-empty",
  ["icon"],
  (h) => `${h.hasAttribute("icon") ? svg(h.getAttribute("icon")!, 40) : ""}<div class="title"><slot></slot></div><div class="sub"><slot name="sub"></slot></div>`,
  `:host { display: block; padding: 48px var(--nt-space); text-align: center; color: var(--nt-text-variant); }
   svg { opacity: .6; margin-bottom: 12px; }
   .title { font-size: 17px; color: var(--nt-text); }
   .sub { margin-top: 4px; font-size: 14px; }`,
);

/** A switch, on with `checked`; tells of changes with `change`, its `checked` changed. Its label is what it holds, or
 * `aria-label` where the label is beside it, as in a row. */
class NtSwitch extends HTMLElement {
  static observedAttributes = ["checked", "disabled", "aria-label"];
  #button: HTMLButtonElement | undefined;
  get checked() {
    return this.hasAttribute("checked");
  }
  set checked(on: boolean) {
    this.toggleAttribute("checked", on);
  }
  connectedCallback() {
    if (this.#button) return;
    const root = shadow(this);
    root.innerHTML = `<style>
      :host { display: inline-flex; align-items: center; gap: 12px; cursor: pointer; }
      ${COMMON}
      .switch { position: relative; padding: 0; flex: none; cursor: pointer; }
      .thumb { position: absolute; }
      :host(:empty) #label { display: none; }
      button:disabled { opacity: .45; cursor: default; }
      button:focus-visible { outline: 2px solid var(--nt-primary); outline-offset: 2px; }
    </style><span id="label"><slot></slot></span><button class="switch" role="switch" aria-labelledby="label"><span class="thumb"></span></button>`;
    this.#button = root.querySelector("button")!;
    this.#button.addEventListener("click", () => {
      this.checked = !this.checked;
      this.dispatchEvent(new Event("change", { bubbles: true }));
    });
    this.#draw();
  }
  attributeChangedCallback() {
    this.#draw();
  }
  #draw() {
    if (!this.#button) return;
    this.#button.setAttribute("aria-checked", String(this.checked));
    this.#button.classList.toggle("on", this.checked);
    this.#button.disabled = this.hasAttribute("disabled");
    aria(this.#button, "label", this.getAttribute("aria-label"));
  }
}
customElements.define("nt-switch", NtSwitch);

/** A chip, as those of NextTodo's filters: drawn chosen with `selected`, which the plugin sets as it is tapped, one of
 * a row chosen or several. */
class NtChip extends HTMLElement {
  static observedAttributes = ["selected", "disabled"];
  #button: HTMLButtonElement | undefined;
  get selected() {
    return this.hasAttribute("selected");
  }
  set selected(on: boolean) {
    this.toggleAttribute("selected", on);
  }
  connectedCallback() {
    if (this.#button) return;
    const root = shadow(this);
    root.innerHTML = `<style>
      :host { display: inline-flex; max-width: 100%; vertical-align: middle; }
      ${COMMON}
      .chip { position: relative; flex: auto; max-width: 100%; padding-block: 0; display: inline-flex; align-items: center; justify-content: center; gap: 6px; font: inherit; white-space: nowrap; cursor: pointer; }
      /* Shaded under the pointer, as NextTodo's. */
      .chip::after { content: ""; position: absolute; inset: 0; border-radius: inherit; background: currentColor; opacity: 0; transition: opacity .15s; pointer-events: none; }
      @media (hover: hover) { .chip:not(:disabled):hover::after { opacity: .08; } }
      .chip:disabled { opacity: .45; cursor: default; }
      .chip:focus-visible { outline: 2px solid var(--nt-primary); outline-offset: 2px; }
    </style><button class="chip"><slot></slot></button>`;
    this.#button = root.querySelector("button")!;
    this.#draw();
  }
  attributeChangedCallback() {
    this.#draw();
  }
  #draw() {
    if (!this.#button) return;
    this.#button.classList.toggle("on", this.selected);
    this.#button.setAttribute("aria-pressed", String(this.selected));
    this.#button.disabled = this.hasAttribute("disabled");
  }
}
customElements.define("nt-chip", NtChip);

/** One of its `option`s chosen, by `value`, a mark sliding to it as NextTodo's; tells of changes with `change`. */
class NtSegmented extends HTMLElement {
  static observedAttributes = ["value"];
  #seg: HTMLElement | undefined;
  get value() {
    return this.getAttribute("value") ?? "";
  }
  set value(v: string) {
    this.setAttribute("value", v);
  }
  connectedCallback() {
    if (this.#seg) return;
    const root = shadow(this);
    root.innerHTML = `<style>
      :host { display: inline-flex; }
      ${COMMON}
      .seg { position: relative; flex: 1; display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); }
      .seg::before { content: ""; position: absolute; transform: translateX(calc(var(--i) * 100%)); }
      .seg:not(:has(.on))::before { opacity: 0; }
      button { position: relative; min-width: 0; padding: 0 14px; border: 0; font: inherit; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; background: none; cursor: pointer; }
      button:focus-visible { outline: 2px solid var(--nt-primary); }
    </style><div class="seg"></div>`;
    this.#seg = root.querySelector<HTMLElement>(".seg")!;
    this.#seg.addEventListener("click", (e) => {
      const b = (e.target as Element).closest("button");
      if (!b || b.dataset.value === this.value) return;
      this.value = b.dataset.value!;
      this.dispatchEvent(new Event("change", { bubbles: true }));
    });
    // Its options changing, not its own attributes.
    new MutationObserver((changes) => changes.some((c) => c.type !== "attributes" || c.target !== this) && this.#draw()).observe(this, { childList: true, subtree: true, characterData: true, attributes: true });
    this.#draw();
  }
  attributeChangedCallback() {
    this.#mark();
  }
  #draw() {
    if (!this.#seg) return;
    const options = [...this.querySelectorAll("option")];
    this.#seg.innerHTML = options.map((o) => `<button data-value="${text(o.value)}">${text(o.textContent ?? "")}</button>`).join("");
    this.#seg.style.setProperty("--n", String(options.length));
    this.#mark();
  }
  // The one chosen, the mark sliding to it.
  #mark() {
    const buttons = [...(this.#seg?.querySelectorAll("button") ?? [])];
    for (const b of buttons) {
      const on = b.dataset.value === this.value;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    }
    this.#seg?.style.setProperty("--i", String(Math.max(0, buttons.findIndex((b) => b.dataset.value === this.value))));
  }
}
customElements.define("nt-segmented", NtSegmented);

/** One of its `option`s, by `value`, in a box as NextTodo's dropdowns, chosen from NextTodo's menu
 * (`nt.ui.choose`); tells of changes with `change`. */
class NtSelect extends HTMLElement {
  static observedAttributes = ["value", "disabled", "aria-label"];
  #root: ShadowRoot | undefined;
  get value() {
    return this.getAttribute("value") ?? "";
  }
  set value(v: string) {
    this.setAttribute("value", v);
  }
  connectedCallback() {
    if (this.#root) return;
    // Focused, as after its plugin draws it anew, its button is.
    this.#root = shadow(this, { delegatesFocus: true });
    this.#root.innerHTML = `<style>
      :host { display: inline-flex; min-width: 0; }
      ${COMMON}
      button { flex: 1; min-width: 0; height: 48px; padding: 0 14px; border: 1px solid var(--nt-outline-variant); border-radius: var(--nt-radius-small);
        font: var(--nt-font-weight) var(--nt-font-size) var(--nt-font); color: var(--nt-text); background: var(--nt-group); cursor: pointer; display: flex; align-items: center; justify-content: space-between; gap: 8px; text-align: left; }
      span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      svg { flex: none; color: var(--nt-outline); }
      button:focus-visible { outline: none; border-color: var(--nt-primary); }
      button:disabled { opacity: .45; cursor: default; }
    </style><button role="combobox" aria-expanded="false"><span></span>${svg("chevrons-up-down", 16)}</button>`;
    const button = this.#root.querySelector("button")!;
    // The arrows open it too, as they open NextTodo's dropdowns.
    button.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      button.click();
    });
    button.addEventListener("click", async () => {
      const options = [...this.querySelectorAll("option")].map((o) => ({ value: o.value, label: o.label }));
      button.setAttribute("aria-expanded", "true");
      const chosen = await nt.ui.choose(options, { at: this, value: this.value }).finally(() => button.setAttribute("aria-expanded", "false"));
      // Not once the plugin has taken it away meanwhile, drawing anew: what it would change may be gone.
      if (!this.isConnected) return;
      // Back from NextTodo's menu, where the keyboard was.
      button.focus();
      if (chosen === null || chosen === this.value) return;
      this.value = chosen;
      this.dispatchEvent(new Event("change", { bubbles: true }));
    });
    new MutationObserver(() => this.#draw()).observe(this, { childList: true, subtree: true, characterData: true, attributes: true });
    this.#draw();
  }
  attributeChangedCallback() {
    this.#draw();
  }
  #draw() {
    if (!this.#root) return;
    this.#root.querySelector("span")!.textContent = [...this.querySelectorAll("option")].find((o) => o.value === this.value)?.label ?? "";
    const button = this.#root.querySelector("button")!;
    button.disabled = this.hasAttribute("disabled");
    // Its name, as the plugin gave the element, on what is focused.
    aria(button, "label", this.getAttribute("aria-label"));
  }
}
customElements.define("nt-select", NtSelect);

/** A number from `min` to `max` as NextTodo's steppers: − and + go `step` at a time, or it is typed, one out
 * of range taking the nearest bound; tells of changes with `change`. */
class NtStepper extends HTMLElement {
  static observedAttributes = ["value", "min", "max", "step", "aria-label"];
  #root: ShadowRoot | undefined;
  get value() {
    return this.#number("value", 0);
  }
  set value(v: number) {
    this.setAttribute("value", String(v));
  }
  #number(name: string, otherwise: number) {
    const n = Number(this.getAttribute(name) ?? NaN);
    return Number.isFinite(n) ? n : otherwise;
  }
  connectedCallback() {
    if (this.#root) return;
    this.#root = shadow(this, { delegatesFocus: true });
    const [less, more] = nt.context.language === "en" ? ["Decrease", "Increase"] : ["减少", "增加"];
    this.#root.innerHTML = `<style>
      :host { display: inline-flex; align-items: center; padding: 2px; border-radius: 10px; background: var(--nt-surface-container); }
      ${COMMON}
      button { width: 30px; height: 30px; padding: 0; border: 0; border-radius: 8px; display: grid; place-items: center; color: var(--nt-text); background: none; cursor: pointer; }
      button:disabled { color: var(--nt-outline); opacity: .5; cursor: default; }
      button:not(:disabled):active { background: var(--nt-press); }
      button:focus-visible { outline: 2px solid var(--nt-primary); }
      input { height: 30px; padding: 0; border: 0; outline: none; background: none; text-align: center;
        font: 600 15px var(--nt-font); font-variant-numeric: tabular-nums; color: var(--nt-text); }
    </style><button aria-label="${less}">${svg("minus", 16)}</button><input inputmode="numeric" /><button aria-label="${more}">${svg("plus", 16)}</button>`;
    const [down, up] = this.#root.querySelectorAll("button");
    const input = this.#root.querySelector("input")!;
    const set = (n: number) => {
      const v = Math.min(this.#number("max", Infinity), Math.max(this.#number("min", -Infinity), n));
      if (v === this.value) return;
      this.value = v;
      this.dispatchEvent(new Event("change", { bubbles: true }));
    };
    const step = () => this.#number("step", 1);
    down.addEventListener("click", () => set(this.value - step()));
    up.addEventListener("click", () => set(this.value + step()));
    // While typing, what is typed stays, empty say, but too many is the most there can be at once (too few may
    // be the start of more); left, it shows the value again.
    input.addEventListener("input", () => {
      const max = this.#number("max", Infinity);
      const typed = input.value.replace(/\D/g, "");
      input.value = Number(typed) > max ? String(max) : typed;
      if (input.value) set(Number(input.value));
    });
    input.addEventListener("blur", () => this.#draw());
    this.#draw();
  }
  attributeChangedCallback() {
    this.#draw();
  }
  #draw() {
    if (!this.#root) return;
    const [down, up] = this.#root.querySelectorAll("button");
    const input = this.#root.querySelector("input")!;
    const [min, max, step] = [this.#number("min", -Infinity), this.#number("max", Infinity), this.#number("step", 1)];
    down.disabled = this.value - step < min;
    up.disabled = this.value + step > max;
    input.style.width = `${String(Number.isFinite(max) ? max : this.value).length + 1}ch`;
    aria(input, "label", this.getAttribute("aria-label"));
    if (this.#root.activeElement !== input) input.value = String(this.value);
  }
}
customElements.define("nt-stepper", NtStepper);

/** A time of day by `value`, `HH:MM`, "" for none, which it can come to if `optional`, as the time of a task's dates:
 * picked from NextTodo's time menu (`nt.ui.pickTime`); tells of changes with `change`. */
class NtTime extends HTMLElement {
  static observedAttributes = ["value", "disabled", "aria-label"];
  #root: ShadowRoot | undefined;
  get value() {
    return this.getAttribute("value") ?? "";
  }
  set value(v: string) {
    this.setAttribute("value", v);
  }
  connectedCallback() {
    if (this.#root) return;
    this.#root = shadow(this, { delegatesFocus: true });
    this.#root.innerHTML = `<style>
      :host { display: inline-flex; }
      ${COMMON}
      button { display: inline-flex; align-items: center; gap: 4px; min-height: 36px; padding: 0 6px 0 10px; border: 0; border-radius: var(--nt-radius-small);
        font: var(--nt-font-weight) var(--nt-font-size) var(--nt-font); font-variant-numeric: tabular-nums; color: var(--nt-text-variant); background: none; cursor: pointer; transition: background-color .15s; }
      @media (hover: hover) { button:not(:disabled):hover { background: var(--nt-press); } }
      button:not(:disabled):active { background: var(--nt-press); }
      svg { flex: none; color: var(--nt-outline); }
      button:disabled { opacity: .45; cursor: default; }
      button:focus-visible { outline: 2px solid var(--nt-primary); outline-offset: -2px; }
    </style><button aria-haspopup="dialog" aria-expanded="false"><span></span>${svg("chevrons-up-down", 16)}</button>`;
    const button = this.#root.querySelector("button")!;
    button.addEventListener("click", async () => {
      button.setAttribute("aria-expanded", "true");
      const picked = await nt.ui.pickTime({ at: this, value: this.value, optional: this.hasAttribute("optional") }).finally(() => button.setAttribute("aria-expanded", "false"));
      // As `nt-select`: not once it is taken away meanwhile; back from the menu, where the keyboard was.
      if (!this.isConnected) return;
      button.focus();
      if (picked === null || picked === this.value) return;
      this.value = picked;
      this.dispatchEvent(new Event("change", { bubbles: true }));
    });
    this.#draw();
  }
  attributeChangedCallback() {
    this.#draw();
  }
  #draw() {
    if (!this.#root) return;
    this.#root.querySelector("span")!.textContent = this.value || (nt.context.language === "en" ? "No time" : "不设时间");
    const button = this.#root.querySelector("button")!;
    button.disabled = this.hasAttribute("disabled");
    aria(button, "label", this.getAttribute("aria-label"));
  }
}
customElements.define("nt-time", NtTime);

/** The height of a wheel's row, as NextTodo's (due.tsx's `ROW`). */
const ROW = 40;

/** One of its `option`s, by `value`, on a wheel as those of NextTodo's time menu: the one scrolled into the band across
 * its middle is chosen as it comes to rest, as is one tapped; the arrow keys move it by one. Tells of changes with
 * `change`. */
class NtWheel extends HTMLElement {
  static observedAttributes = ["value", "aria-label"];
  #col: HTMLElement | undefined;
  #settle = 0;
  get value() {
    return this.getAttribute("value") ?? "";
  }
  set value(v: string) {
    this.setAttribute("value", v);
  }
  connectedCallback() {
    if (this.#col) return;
    const root = shadow(this, { delegatesFocus: true });
    root.innerHTML = `<style>
      :host { display: inline-block; position: relative; min-width: 64px; vertical-align: middle; }
      ${COMMON}
      .band { position: absolute; left: 0; right: 0; top: ${2 * ROW}px; height: ${ROW}px; border-radius: 10px; background: var(--nt-primary); opacity: .12; pointer-events: none; }
      .col { height: ${5 * ROW}px; overflow-y: auto; display: flex; flex-direction: column; scroll-snap-type: y mandatory; overscroll-behavior: contain; overflow-anchor: none; scrollbar-width: none;
        -webkit-mask-image: linear-gradient(transparent, #000 30%, #000 70%, transparent); mask-image: linear-gradient(transparent, #000 30%, #000 70%, transparent); }
      .col::-webkit-scrollbar { display: none; }
      .col::before, .col::after { content: ""; flex: none; height: ${2 * ROW}px; }
      button { flex: none; height: ${ROW}px; padding: 0 12px; border: 0; border-radius: 10px; scroll-snap-align: center; font: inherit; font-size: 17px; font-variant-numeric: tabular-nums;
        white-space: nowrap; color: var(--nt-text-variant); background: none; cursor: pointer; outline: none; transition: background-color .15s, color .15s; }
      button.on { color: var(--nt-primary); font-weight: 600; }
      button:focus-visible { box-shadow: inset 0 0 0 2px var(--nt-primary); }
      @media (hover: hover) { button:not(.on):hover { background: var(--nt-press); } }
    </style><div class="band"></div><div class="col" role="group"></div>`;
    const col = (this.#col = root.querySelector<HTMLElement>(".col")!);
    const buttons = () => [...col.querySelectorAll("button")];
    const choose = (b: HTMLButtonElement | undefined) => {
      if (!b || b.dataset.value === this.value) return;
      this.value = b.dataset.value!;
      this.dispatchEvent(new Event("change", { bubbles: true }));
    };
    // Chosen once it comes to rest, snapped to a row: what is in the band as it scrolls is passed by.
    col.addEventListener("scroll", () => {
      clearTimeout(this.#settle);
      // Not hidden meanwhile, its place gone with it.
      this.#settle = window.setTimeout(() => col.clientHeight && choose(buttons()[Math.round(col.scrollTop / ROW)]), 120);
    });
    col.addEventListener("click", (e) => choose((e.target as Element).closest("button") ?? undefined));
    col.addEventListener("keydown", (e) => {
      const all = buttons();
      const to = all[all.findIndex((b) => b.dataset.value === this.value) + (e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : NaN)];
      if (!to) return;
      e.preventDefault();
      choose(to);
      to.focus({ preventScroll: true });
    });
    // Shown only now, as one hidden till then: at the one chosen.
    new ResizeObserver(() => this.#turn(false)).observe(col);
    // Its options changing, not its own attributes.
    new MutationObserver((changes) => changes.some((c) => c.type !== "attributes" || c.target !== this) && this.#draw()).observe(this, { childList: true, subtree: true, characterData: true, attributes: true });
    this.#draw();
  }
  attributeChangedCallback(name: string) {
    if (name === "value") this.#mark(true);
    else this.#draw();
  }
  disconnectedCallback() {
    clearTimeout(this.#settle);
  }
  // Its options drawn anew, at the one chosen at once, the keyboard staying in it.
  #draw() {
    const col = this.#col;
    if (!col) return;
    const focused = this.#focused();
    aria(col, "label", this.getAttribute("aria-label"));
    col.innerHTML = [...this.querySelectorAll("option")].map((o) => `<button data-value="${text(o.value)}">${text(o.label)}</button>`).join("");
    this.#mark(false, focused);
  }
  #focused() {
    return !!this.#col?.contains((this.#col.getRootNode() as ShadowRoot).activeElement);
  }
  // The keyboard on the one chosen, as it was on the one before: Enter then takes this one.
  #mark(gliding: boolean, focused = this.#focused()) {
    const col = this.#col;
    if (!col) return;
    for (const b of col.querySelectorAll("button")) {
      const on = b.dataset.value === this.value;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
      b.tabIndex = on ? 0 : -1;
      if (on && focused) b.focus({ preventScroll: true });
    }
    this.#turn(gliding);
  }
  // To the one chosen, gliding to it, in place of a glide to another one before, but where motion is to be kept down.
  #turn(gliding: boolean) {
    const col = this.#col!;
    const at = [...col.querySelectorAll("button")].findIndex((b) => b.dataset.value === this.value);
    if (at < 0) return;
    col.scrollTo({ top: at * ROW, behavior: gliding && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto" });
  }
}
customElements.define("nt-wheel", NtWheel);

/** The data, shared by the task rows of the frame, read again once it changes. */
let data: Promise<Data> | undefined;
nt.on("data", () => {
  data = undefined;
  for (const row of document.querySelectorAll("nt-task")) void row.draw();
});

/** A task's row, as NextTodo's lists show it: its state, title and deadline; opened in NextTodo when
 * clicked. With `read`. */
class NtTask extends HTMLElement {
  static observedAttributes = ["task"];
  #root: ShadowRoot | undefined;
  connectedCallback() {
    if (this.#root) return;
    this.#root = shadow(this);
    this.addEventListener("click", () => void nt.ui.open(this.getAttribute("task") ?? ""));
    void this.draw();
  }
  attributeChangedCallback() {
    void this.draw();
  }
  async draw() {
    if (!this.#root) return;
    const id = this.getAttribute("task");
    const t = (await (data ??= nt.data())).tasks.find((t) => t.id === id);
    const paused = t?.status === "paused";
    const due = paused ? (nt.context.language === "en" ? "Paused" : "已暂停") : t?.due ? await nt.format.due(t.due) : "";
    this.#root.innerHTML = `<style>
      :host { display: flex; align-items: center; gap: 12px; min-height: 48px; padding: 8px var(--nt-space); cursor: pointer; }
      ${COMMON}
      :host(:active) { background: var(--nt-press); }
      .check { flex: none; display: grid; place-items: center; place-content: center; }
      .paused ~ .title { color: var(--nt-text-variant); }
      .title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .done ~ .title, .dropped ~ .title { color: var(--nt-text-variant); text-decoration: line-through; }
      .due { font-size: 13px; color: var(--nt-text-variant); white-space: nowrap; }
    </style>${
      t
        ? `<span class="check ${t.status}">${paused ? svg("pause", 12, 2.6) : svg(t.status === "dropped" ? "x" : "check", 15, 2.6)}</span><span class="title">${text(t.title)}</span><span class="due">${text(due)}</span>`
        : ""
    }`;
  }
}
customElements.define("nt-task", NtTask);

/** A checklist item's line, as ui/Markdown.tsx ticks it: this frame can't load its code. */
const ITEM = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/;

/** Markdown, a description say, as NextTodo shows it (`nt.format.markdown`): its `text`. Links open with
 * `nt.ui.openUrl`. With `checkable`, a box clicked ticks its item: the element takes the text so changed
 * and says so with a `change` event, `detail.text`, for the plugin to save. */
class NtMarkdown extends HTMLElement {
  static observedAttributes = ["text"];
  #root: ShadowRoot | undefined;
  #asked = 0;
  /** The text what is shown was made of, its items' lines those of this text. */
  #shown = "";
  connectedCallback() {
    if (this.#root) return;
    this.#root = shadow(this);
    this.#root.addEventListener("click", (e) => {
      const at = e.target instanceof Element ? e.target : null;
      const link = at?.closest("a");
      if (link) {
        e.preventDefault();
        return void nt.ui.openUrl(link.getAttribute("href")!);
      }
      const box = at?.closest<HTMLElement>(".box");
      const item = box?.closest<HTMLElement>("li.ck");
      // While another text is on its way, what is shown has the old one's lines.
      if (!box || !item || !this.hasAttribute("checkable") || this.getAttribute("text") !== this.#shown) return;
      const lines = this.#shown.split("\n");
      const n = Number(item.dataset.line) - 1;
      lines[n] = lines[n].replace(ITEM, (_, open: string, mark: string, close: string) => `${open}${mark === " " ? "x" : " "}${close}`);
      // Ticked at once, and ready for the next click before the text comes back drawn.
      box.dataset.checked = String(item.classList.toggle("on"));
      this.#shown = lines.join("\n");
      this.setAttribute("text", this.#shown);
      this.dispatchEvent(new CustomEvent("change", { detail: { text: this.#shown } }));
    });
    void this.draw();
  }
  attributeChangedCallback() {
    void this.draw();
  }
  async draw() {
    if (!this.#root) return;
    const asked = ++this.#asked;
    const text = this.getAttribute("text") ?? "";
    const html = await nt.format.markdown(text);
    // What a later text asked for is on its way.
    if (asked !== this.#asked) return;
    this.#shown = text;
    this.#root.innerHTML = `<style>
      :host { display: block; line-height: 1.65; overflow-wrap: anywhere; }
      ${COMMON}
      * { box-sizing: border-box; }
      .md > :first-child { margin-top: 0; } .md > :last-child { margin-bottom: 0; }
      :is(h1, h2, h3, h4, h5, h6) { margin: 12px 0 4px; font-size: inherit; font-weight: 600; }
      p { margin: 6px 0; }
      :is(ul, ol) { margin: 6px 0; padding-left: 20px; }
      a { color: var(--nt-primary); text-decoration: underline; cursor: pointer; }
      pre { overflow-x: auto; margin: 8px 0; padding: 10px 12px; border-radius: 10px; background: var(--nt-surface-container); }
      code { font: 13px ui-monospace, Menlo, monospace; background: var(--nt-surface-container); padding: 1px 5px; border-radius: 5px; }
      pre code { padding: 0; background: none; }
      hr { border: 0; border-top: .5px solid var(--nt-outline-variant); margin: 12px 0; }
      table { border-collapse: collapse; } :is(th, td) { border: .5px solid var(--nt-outline-variant); padding: 4px 8px; }
      blockquote { margin: 8px 0; padding: 2px 0 2px 12px; border-left: 3px solid var(--nt-primary-container); color: var(--nt-text-variant); }
      ul.contains-task-list { list-style: none; padding-left: 0; }
      li.ck { position: relative; padding-left: 28px; list-style: none; }
      li.ck > .ck-own { padding: 3px 0; }
      li.ck.on > .ck-own { color: var(--nt-outline); text-decoration: line-through; }
      li > :is(ul, ol) { margin: 0; }
      .box { position: absolute; left: 0; top: 7px; width: 18px; height: 18px; border-radius: 5px; border: 1.8px solid var(--nt-outline); display: grid; place-items: center; color: transparent; }
      .box[data-checked="true"] { background: var(--nt-primary); border-color: var(--nt-primary); color: var(--nt-on-primary); }
      :host([checkable]) .box { cursor: pointer; }
      :host([checkable]) .box::before { content: ""; position: absolute; inset: -13px; }
      @media (pointer: fine) { :host([checkable]) .box::before { inset: 0; } }
    </style><div class="md">${html}</div>`;
  }
}
customElements.define("nt-markdown", NtMarkdown);

declare global {
  interface HTMLElementTagNameMap {
    "nt-task": NtTask;
    "nt-markdown": NtMarkdown;
  }
}
