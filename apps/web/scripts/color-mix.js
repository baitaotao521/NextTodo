// Fails on a faint tint written with color-mix(): a colour mixed with transparent, less than half of it.
// The build gives Chromium 99, which has no color-mix(), the unmixed colour instead (docs/web.md#浏览器):
// a solid block where a faint one was meant, as dark as the text on it. Such a tint goes in an
// `@supports (color: color-mix(…))` block, which the build leaves alone, after what older ones show.
import { readFileSync, readdirSync } from "node:fs";

/** The arguments of the call whose `(` is at `open`, split at its own commas. */
function args(css, open) {
  const parts = [""];
  for (let i = open + 1, depth = 0; i < css.length; i++) {
    const c = css[i];
    if (c === ")" && depth === 0) break;
    if (c === "," && depth === 0) parts.push("");
    else parts[parts.length - 1] += c;
    if (c === "(") depth++;
    if (c === ")") depth--;
  }
  return parts.map((p) => p.trim());
}

/** How much of `color-mix(in …, a, b)` is the colour mixed with transparent, in percent; null if neither is transparent. */
function share([, a, b]) {
  const clear = (s = "") => /^(\d+(\.\d+)?%\s+)?transparent\b/i.test(s);
  if (!clear(a) && !clear(b)) return null;
  const [color, none] = clear(a) ? [b, a] : [a, b];
  // Its own, before or after it: not one inside it, as in `hsl(210 80% 40%)`.
  const percent = (s) => Number(/^(\d+(?:\.\d+)?)%\s|\s(\d+(?:\.\d+)?)%$/.exec(s)?.slice(1).find(Boolean) ?? NaN);
  const own = percent(color);
  if (!Number.isNaN(own)) return own;
  const other = percent(none);
  return Number.isNaN(other) ? 50 : 100 - other;
}

let failed = false;
for (const file of readdirSync("src", { recursive: true }).filter((f) => f.endsWith(".css"))) {
  // Comments blanked out, the lines kept.
  const css = readFileSync(`src/${file}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
  const blocks = [];
  let start = 0;
  for (let i = 0; i < css.length; i++) {
    if (css[i] === "{") blocks.push(css.slice(start, i).trim());
    if (css[i] === "}") blocks.pop();
    if ("{};".includes(css[i])) start = i + 1;
    // Not in an at-rule's condition, which only tests for it.
    if (!css.startsWith("color-mix(", i) || css.slice(start, i).trimStart().startsWith("@")) continue;
    const part = share(args(css, i + "color-mix".length));
    if (part === null || part >= 50 || blocks.some((b) => b.startsWith("@supports") && b.includes("color-mix("))) continue;
    console.error(`src/${file}:${css.slice(0, i).split("\n").length}：淡色的 color-mix() 在 Chromium 99 上是实心的一块，写在 @supports (color: color-mix(…)) 里，见 docs/web.md#浏览器`);
    failed = true;
  }
}
if (failed) process.exit(1);
