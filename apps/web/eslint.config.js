import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import * as lucide from "lucide-react";
import { readFileSync } from "node:fs";
import tseslint from "typescript-eslint";

/** Methods Chromium 99 lacks that type checking lets through: those ES2023 adds to arrays, and the
 * DOM's (docs/web.md#浏览器). */
const missing = [
  ...["toSorted", "toReversed", "toSpliced", "with", "showPopover", "hidePopover", "togglePopover", "checkVisibility"].map((property) => ({ property })),
  { property: "throwIfAborted" },
  { object: "AbortSignal", property: "timeout" },
  { object: "AbortSignal", property: "any" },
  { object: "URL", property: "canParse" },
  { object: "URL", property: "parse" },
];

/** What browsers give secure pages only, which a page on plain HTTP lacks (docs/web.md#经-http-打开). */
const secureOnly = [
  { object: "crypto", property: "randomUUID", message: "A page on plain HTTP lacks it: use `uuid` (docs/web.md#经-http-打开)." },
  { object: "navigator", property: "locks", message: "A page on plain HTTP lacks them: use `webLocks` of sync/locks.ts (docs/web.md#经-http-打开)." },
];

/** The icons a plugin's theme can draw its own of that keep Lucide's name, as ui/icons.tsx gives them
 * (docs/design/plugins/theme.md), under every name Lucide has for them, and its object of all. */
const themedIcons = new Set(
  [...readFileSync(new URL("src/ui/icons.tsx", import.meta.url), "utf8").matchAll(/export const (\w+) = themed\("[\w-]+", lucide\.\1\)/g)].map(([, name]) => lucide[name]),
);
const themed = [...Object.keys(lucide).filter((name) => themedIcons.has(lucide[name])), "icons"];

/** Ways of swallowing a failure: doing nothing with it, or only putting it in the console. A failure
 * goes on up to where it is handled, or to the one place that tells the user (docs/web.md#出错). */
const logging = "CallExpression[callee.object.name='console']";
/** A statement that does nothing with the failure: one that only logs, or returns nothing. */
const idle = `:matches(ExpressionStatement[expression.callee.object.name='console'], ReturnStatement:not([argument]), ReturnStatement[argument.callee.object.name='console'], ReturnStatement[argument.type='Identifier'][argument.name='undefined'])`;
/** What a promise calls on failing: `catch`'s callback, and `then`'s second. */
const onFailure = ["CallExpression[callee.property.name='catch'] > .arguments:first-child", "CallExpression[callee.property.name='then'] > .arguments:nth-child(2)"];
const swallowing = [
  `CatchClause > BlockStatement:not(:has(> :not(${idle})))`,
  ...onFailure.flatMap((f) => [
    `${f}:function > BlockStatement.body:not(:has(> :not(${idle})))`,
    `${f}ArrowFunctionExpression > :matches(${logging}, Identifier[name='undefined']).body`,
    `${f}MemberExpression[object.name='console']`,
  ]),
];

export default defineConfig([
  globalIgnores(["dist", "dist-app", "dev-dist", "src/api/types", "src/browser/wasm"]),
  {
    files: ["**/*.{ts,tsx,js}"],
    extends: [js.configs.recommended, tseslint.configs.recommended, reactHooks.configs.flat["recommended-latest"]],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: { "@typescript-eslint/no-unused-vars": ["error", { ignoreRestSiblings: true }] },
  },
  {
    // What runs in the browser; the tests run in Node.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/**/*.test.ts", "src/test-setup.ts"],
    rules: { "no-restricted-properties": ["error", ...missing.map((m) => ({ ...m, message: "Chromium 99 lacks it (docs/web.md#浏览器)." })), ...secureOnly] },
  },
  {
    // Not folders' own icons: a theme doesn't draw those.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/ui/icons.tsx", "src/views/folder-look.tsx"],
    rules: {
      "no-restricted-imports": ["error", { paths: [{ name: "lucide-react", importNames: themed, message: "A plugin's theme can draw its own: take it from ui/icons.tsx (docs/design/plugins/theme.md)." }] }],
    },
  },
  {
    // A promise is awaited, handled, or `void`: what fails then goes to the one place that tells the
    // user (docs/web.md#出错).
    files: ["src/**/*.{ts,tsx}"],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "no-restricted-syntax": [
        "error",
        ...swallowing.map((selector) => ({ selector, message: "Handle the failure, or let it go on up (docs/web.md#出错)." })),
        // Here, not in a block of its own: a later block's no-restricted-syntax replaces these instead of adding to them.
        { selector: "MemberExpression:matches([computed=false][property.name=/^aria[A-Z]/], [property.value=/^aria[A-Z]/])", message: "Firefox before 119 makes no attribute of it: setAttribute(\"aria-…\") (docs/web.md#浏览器)." },
      ],
    },
  },
]);
