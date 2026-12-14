// The components NextTodo puts in plugins' frames (docs/design/plugins.md#主题变量和组件): custom elements
// whose names and attributes are promised, drawn inside by NextTodo, which plugins can't restyle. Runs in
// the frame after client.ts, built into a script of its own (vite.config.ts, `?script`).

import type { Data, Nt } from "./api";

declare const nt: Nt;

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
};

/** For `hidden` to hide a component as any element: each sets its own `display`, which wins over the browser's.
 * Not `until-found`, which the browser hides by `content-visibility`, findable. */
const HIDDEN = ':host([hidden]:not([hidden="until-found" i])) { display: none; }';

const svg = (name: string, size: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] ?? ""}</svg>`;

/** An element drawn in a closed shadow root from `html`, again as its attributes in `watched` change. */
function define(name: string, watched: string[], draw: (host: HTMLElement) => string, css: string, setUp?: (host: HTMLElement, root: ShadowRoot) => void) {
  const roots = new WeakMap<HTMLElement, ShadowRoot>();
  customElements.define(
    name,
    class extends HTMLElement {
      static observedAttributes = watched;
      connectedCallback() {
        if (roots.has(this)) return;
        const root = this.attachShadow({ mode: "closed" });
        roots.set(this, root);
        root.innerHTML = `<style>${HIDDEN} ${css}</style><div class="in"></div>`;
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

const text = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

define(
  "nt-icon",
  ["name", "size"],
  (h) => svg(h.getAttribute("name") ?? "", Number(h.getAttribute("size")) || 20),
  ":host { display: inline-flex; vertical-align: middle; } .in { display: contents; }",
);

define(
  "nt-button",
  ["variant", "disabled"],
  (h) => `<button ${h.hasAttribute("disabled") ? "disabled" : ""}><slot></slot></button>`,
  `:host { display: inline-flex; } .in { display: contents; }
   button { min-height: 40px; padding: 0 20px; border: 0; border-radius: 20px; font: inherit; font-size: 14px; font-weight: 600; white-space: nowrap; cursor: pointer;
     display: inline-flex; align-items: center; justify-content: center; gap: 8px; color: var(--nt-on-primary); background: var(--nt-primary); }
   :host([variant="tonal"]) button { color: var(--nt-on-primary-container); background: var(--nt-primary-container); }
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
  `:host { display: block; background: var(--nt-group); }
   :host(:first-child) { border-top-left-radius: var(--nt-radius); border-top-right-radius: var(--nt-radius); }
   :host(:last-child) { border-bottom-left-radius: var(--nt-radius); border-bottom-right-radius: var(--nt-radius); }
   :host(:not(:last-child)) .row { border-bottom: .5px solid var(--nt-outline-variant); }
   .row { min-height: 52px; margin-left: var(--nt-space); padding: 8px var(--nt-space) 8px 0; display: flex; align-items: center; gap: 12px; }
   .main { flex: 1; min-width: 0; }
   .sub { font-size: 13px; color: var(--nt-text-variant); }
   .sub:not(:has(*)) { display: none; }
   svg { color: var(--nt-text-variant); flex: none; }
   :host([clickable]) { cursor: pointer; }
   :host([clickable]:active) { background: linear-gradient(var(--nt-press), var(--nt-press)) var(--nt-group); }
   .row:focus-visible { outline: 2px solid var(--nt-primary); }`,
  (h) =>
    h.addEventListener("keydown", (e) => {
      if (h.hasAttribute("clickable") && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        h.click();
      }
    }),
);

define(
  "nt-badge",
  ["color"],
  () => "<slot></slot>",
  `:host { display: inline-flex; align-items: center; height: 20px; padding: 0 6px; border-radius: 6px; font-size: 12px; font-weight: 500;
     color: var(--nt-on-primary-container); background: var(--nt-primary-container); white-space: nowrap; }
   :host([color="error"]) { color: var(--nt-error); background: var(--nt-error-container); }
   :host([color="warn"]) { color: var(--nt-on-warn); background: var(--nt-warn); }
   :host([color="neutral"]) { color: var(--nt-text-variant); background: var(--nt-surface-container); }
   .in { display: contents; }`,
);

define(
  "nt-empty",
  ["icon"],
  (h) => `${h.hasAttribute("icon") ? svg(h.getAttribute("icon")!, 40) : ""}<div class="title"><slot></slot></div><div class="sub"><slot name="sub"></slot></div>`,
  `:host { display: block; padding: 48px var(--nt-space); text-align: center; color: var(--nt-text-variant); }
   svg { opacity: .6; margin-bottom: 12px; }
   .title { font-size: 17px; color: var(--nt-text); }
   .sub { margin-top: 4px; font-size: 14px; }`,
);

/** A switch, on with `checked`; tells of changes with `change`, its `checked` changed. */
class NtSwitch extends HTMLElement {
  static observedAttributes = ["checked", "disabled"];
  #button: HTMLButtonElement | undefined;
  get checked() {
    return this.hasAttribute("checked");
  }
  set checked(on: boolean) {
    this.toggleAttribute("checked", on);
  }
  connectedCallback() {
    if (this.#button) return;
    const root = this.attachShadow({ mode: "closed" });
    root.innerHTML = `<style>
      :host { display: inline-flex; align-items: center; gap: 12px; cursor: pointer; }
      ${HIDDEN}
      button { width: 52px; height: 32px; padding: 0; border: 2px solid var(--nt-outline); border-radius: 16px; background: var(--nt-surface-container); position: relative; cursor: pointer; flex: none; }
      button::after { content: ""; position: absolute; top: 6px; left: 6px; width: 16px; height: 16px; border-radius: 50%; background: var(--nt-outline); transition: transform .2s, width .2s, height .2s, top .2s; }
      button[aria-checked="true"] { border-color: var(--nt-primary); background: var(--nt-primary); }
      button[aria-checked="true"]::after { top: 2px; width: 24px; height: 24px; transform: translateX(18px); background: var(--nt-on-primary); }
      button:disabled { opacity: .45; cursor: default; }
      button:focus-visible { outline: 2px solid var(--nt-primary); outline-offset: 2px; }
    </style><slot></slot><button role="switch"></button>`;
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
    this.#button.disabled = this.hasAttribute("disabled");
    this.#button.setAttribute("aria-label", this.textContent?.trim() ?? "");
  }
}
customElements.define("nt-switch", NtSwitch);

/** One of its `option`s chosen, by `value`; tells of changes with `change`. */
class NtSegmented extends HTMLElement {
  static observedAttributes = ["value"];
  #root: ShadowRoot | undefined;
  get value() {
    return this.getAttribute("value") ?? "";
  }
  set value(v: string) {
    this.setAttribute("value", v);
  }
  connectedCallback() {
    if (this.#root) return;
    this.#root = this.attachShadow({ mode: "closed" });
    new MutationObserver(() => this.#draw()).observe(this, { childList: true, subtree: true, characterData: true, attributes: true });
    this.#draw();
  }
  attributeChangedCallback() {
    this.#draw();
  }
  #draw() {
    if (!this.#root) return;
    const options = [...this.querySelectorAll("option")];
    this.#root.innerHTML = `<style>
      :host { display: inline-flex; padding: 2px; border-radius: 10px; background: var(--nt-surface-container); }
      ${HIDDEN}
      button { min-height: 32px; padding: 0 14px; border: 0; border-radius: 8px; font: inherit; font-size: 14px; color: var(--nt-text-variant); background: none; cursor: pointer; }
      button[aria-pressed="true"] { color: var(--nt-text); background: var(--nt-group); font-weight: 500; }
      button:focus-visible { outline: 2px solid var(--nt-primary); }
    </style>${options.map((o) => `<button aria-pressed="${o.value === this.value}" data-value="${text(o.value)}">${text(o.textContent ?? "")}</button>`).join("")}`;
    for (const b of this.#root.querySelectorAll("button"))
      b.addEventListener("click", () => {
        if (b.dataset.value === this.value) return;
        this.value = b.dataset.value!;
        this.dispatchEvent(new Event("change", { bubbles: true }));
      });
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
    this.#root = this.attachShadow({ mode: "closed", delegatesFocus: true });
    this.#root.innerHTML = `<style>
      :host { display: inline-flex; min-width: 0; }
      ${HIDDEN}
      button { flex: 1; min-width: 0; height: 48px; padding: 0 14px; border: 1px solid var(--nt-outline-variant); border-radius: 12px;
        font: 400 var(--nt-font-size) var(--nt-font); color: var(--nt-text); background: var(--nt-group); cursor: pointer; display: flex; align-items: center; justify-content: space-between; gap: 8px; text-align: left; }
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
      button.ariaExpanded = "true";
      const chosen = await nt.ui.choose(options, { at: this, value: this.value }).finally(() => (button.ariaExpanded = "false"));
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
    button.ariaLabel = this.getAttribute("aria-label");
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
    this.#root = this.attachShadow({ mode: "closed", delegatesFocus: true });
    const [less, more] = nt.context.language === "en" ? ["Decrease", "Increase"] : ["减少", "增加"];
    this.#root.innerHTML = `<style>
      :host { display: inline-flex; align-items: center; padding: 2px; border-radius: 10px; background: var(--nt-surface-container); }
      ${HIDDEN}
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
    input.ariaLabel = this.getAttribute("aria-label");
    if (this.#root.activeElement !== input) input.value = String(this.value);
  }
}
customElements.define("nt-stepper", NtStepper);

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
    this.#root = this.attachShadow({ mode: "closed" });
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
      ${HIDDEN}
      :host(:active) { background: var(--nt-press); }
      .dot { width: 20px; height: 20px; border-radius: 50%; border: 2px solid var(--nt-outline); flex: none; display: grid; place-items: center; }
      .dot.ready { border-color: var(--nt-primary); }
      .dot.done { border-color: var(--nt-primary); background: var(--nt-primary); color: var(--nt-on-primary); }
      .dot.waiting { border-style: dashed; }
      .dot.paused { color: var(--nt-text-variant); }
      .paused ~ .title { color: var(--nt-text-variant); }
      .title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .done ~ .title, .dropped ~ .title { color: var(--nt-text-variant); text-decoration: line-through; }
      .due { font-size: 13px; color: var(--nt-text-variant); white-space: nowrap; }
    </style>${
      t
        ? `<span class="dot ${t.status}">${t.status === "done" ? svg("check", 14) : paused ? svg("pause", 10) : ""}</span><span class="title">${text(t.title)}</span><span class="due">${text(due)}</span>`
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
    this.#root = this.attachShadow({ mode: "closed" });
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
      ${HIDDEN}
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
