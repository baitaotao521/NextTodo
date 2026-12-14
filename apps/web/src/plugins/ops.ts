// What a plugin hands `nt.apply` (docs/design/plugins.md#权限), read as the server reads it: by the schema
// made from the Rust types, its text checked as the app checks what is typed. Loaded as a plugin first
// writes.

import type { Schema, Validator } from "@cfworker/json-schema";
import { MAX_OPS } from "../domain/apply";
import { type Checked, checkDate, checkDescription, checkFolderName, checkTag, checkTime, checkTitle } from "../domain/text";
import { tr } from "../i18n";
import type { PluginOp } from "./api";

/** The ops `PluginOp` has. */
const ALLOWED = /^(folder|task|dep|tag)\.|^completion\.update$/;

/** Text the server checks as it reads it, by the type, which the schema names in `format`. */
const TEXT: Record<string, (s: string) => Checked> = {
  Title: checkTitle,
  Name: checkFolderName,
  Description: checkDescription,
  Tag: checkTag,
  Date: checkDate,
  Time: checkTime,
};

type OpSchema = { oneOf: (Schema & { properties: { op: { const: string } } })[]; $defs: Record<string, Schema> };

/** What the validator says of a value whose parts are wrong, before what is wrong with them. */
const LEADING = new Set(["properties", "items", "prefixItems", "$ref", "anyOf", "oneOf", "allOf"]);

export type Read = { ok: true; ops: PluginOp[] } | { ok: false; code: "forbidden" | "invalid"; message: string };

const V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const short = (s: string) => ([...s].length > 40 ? `${[...s].slice(0, 40).join("")}…` : s);

const invalid = (message: string): Read => ({ ok: false, code: "invalid", message });

let reader: Promise<(ops: unknown) => Read> | undefined;

/** `ops`, what a plugin handed in, as ops it may apply, or why not. */
export function readOps(ops: unknown): Promise<Read> {
  reader ??= load();
  return reader.then((read) => read(ops));
}

async function load() {
  const [{ Validator, format }, { default: raw }] = await Promise.all([import("@cfworker/json-schema"), import("../api/types/Op.schema.json?raw")]);
  const { oneOf, $defs }: OpSchema = JSON.parse(raw);
  const schemas = new Map<string, Validator>(oneOf.map((s) => [s.properties.op.const, new Validator({ ...s, $defs }, "2020-12")]));
  // What was wrong with the text last found wrong, as the app says it. Text the server would clean up, a
  // tag given with its `#` say, is turned down for what it is to be: else the server keeps other than
  // this device has, and what the same change goes on to do differs.
  let why = "";
  for (const [type, check] of Object.entries(TEXT))
    format[type] = (s) => {
      const c = check(s);
      if (!c.ok) why = c.error;
      else if (c.value !== s) why = tr("应写作“{{value}}”", { value: short(c.value) });
      return c.ok && c.value === s;
    };
  // The ids, which the schema writes as any UUID: the server takes UUIDv7 only, and this device keeps them as the
  // server writes them, in lower case.
  format.uuid = (s) => {
    if (V7.test(s)) return true;
    why = tr("ID 应为 nt.id() 生成的 UUIDv7");
    return false;
  };
  return (ops: unknown): Read => {
    if (!Array.isArray(ops)) return invalid(tr("应为一组操作"));
    if (ops.length > MAX_OPS) return invalid(tr("每次最多 {{max}} 个操作，本次有 {{count}} 个", { count: ops.length, max: MAX_OPS }));
    const list: unknown[] = ops;
    for (const [i, op] of list.entries()) {
      const name = typeof op === "object" && op !== null && "op" in op && typeof op.op === "string" ? op.op : "";
      const schema = schemas.get(name);
      if (!schema) return invalid(tr("第 {{n}} 个不是操作", { n: i + 1 }));
      if (!ALLOWED.test(name)) return { ok: false, code: "forbidden", message: tr("插件不可提交 {{op}}", { op: name }) };
      why = "";
      const { valid, errors } = schema.validate(op);
      if (valid) continue;
      // Given outermost first, the first not just leading to another.
      const e = errors.find((e) => !LEADING.has(e.keyword)) ?? errors[0];
      const at = e.instanceLocation.slice(2).replaceAll("/", ".");
      return invalid(tr("第 {{n}} 个操作 {{op}} 有误：{{why}}", { n: i + 1, op: name, why: (at ? `${at} ` : "") + (e.keyword === "format" && why ? why : e.error) }));
    }
    // As the schemas have just found them.
    return { ok: true, ops: list as PluginOp[] };
  };
}
