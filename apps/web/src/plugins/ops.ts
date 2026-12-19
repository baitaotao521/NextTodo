// What a plugin hands `nt.apply` (docs/design/plugins/permissions.md), read as the server reads it: by the schema
// made from the Rust types, its text checked as the app checks what is typed. Loaded as a plugin first
// writes.

import type { Schema, Validator } from "@cfworker/json-schema";
import type { Permission } from "../api/types/Permission";
import { MAX_OPS } from "../domain/apply";
import { type Checked, checkDate, checkDescription, checkFolderName, checkTag, checkTime, checkTitle } from "../domain/text";
import { tr } from "../i18n";
import type { PluginOp } from "./api";

/** What the ops a plugin may hand in need. */
export type Needed = Extract<Permission, "write" | "attach" | "settings" | "share" | "ai">;

/** The permission each op a plugin may hand in needs: `write` but in its own folders (docs/design/plugins/permissions.md). */
export const NEEDS: Record<PluginOp["op"], Needed> = {
  "folder.create": "write",
  "folder.update": "write",
  "folder.delete": "write",
  "task.create": "write",
  "task.update": "write",
  "task.drop": "write",
  "task.delete": "write",
  "dep.add": "write",
  "dep.remove": "write",
  "tag.rename": "write",
  "tag.delete": "write",
  "completion.update": "write",
  "completion.delete": "write",
  "completion.restore": "write",
  "completion.undo": "write",
  "attachment.update": "attach",
  "attachment.delete": "attach",
  "prefs.set": "settings",
  "share.add": "share",
  "share.remove": "share",
  "share.role": "share",
  "ai_job.create": "ai",
  "ai_job.retry": "ai",
  "ai_job.delete": "ai",
};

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

type Readers = { ops(ops: unknown): Read; value(type: string, v: unknown): ReadValue<unknown> };

export type ReadValue<T> = { ok: true; value: T } | { ok: false; message: string };

let readers: Promise<Readers> | undefined;

/** `ops`, what a plugin handed in, as ops it may apply, or why not. */
export function readOps(ops: unknown): Promise<Read> {
  readers ??= load();
  return readers.then((r) => r.ops(ops));
}

/** `v`, what a plugin handed in, as a value of `type` of the ops' schema (`Due`, `Repeat`), or why not. */
export function readValue<T>(type: "Due" | "Repeat", v: unknown): Promise<ReadValue<T>> {
  readers ??= load();
  return readers.then((r) => r.value(type, v) as ReadValue<T>);
}

async function load(): Promise<Readers> {
  const [{ Validator, format }, { default: raw }] = await Promise.all([import("@cfworker/json-schema"), import("../api/types/Op.schema.json?raw")]);
  const { oneOf, $defs }: OpSchema = JSON.parse(raw);
  const schemas = new Map<string, Validator>(oneOf.map((s) => [s.properties.op.const, new Validator({ ...s, $defs }, "2020-12")]));
  // What was wrong with the text last found wrong, as the app says it. Text the server would clean up, a
  // tag given with its `#` say, is turned down for what it is to be: else the server keeps other than
  // this device has, and what the same change goes on to do differs.
  let why = "";
  const ours: Record<string, (s: string) => boolean> = {};
  for (const [type, check] of Object.entries(TEXT))
    ours[type] = (s) => {
      const c = check(s);
      if (!c.ok) why = c.error;
      else if (c.value !== s) why = tr("应写作“{{value}}”", { value: short(c.value) });
      return c.ok && c.value === s;
    };
  // The ids, which the schema writes as any UUID: the server takes UUIDv7 only, and this device keeps them as the
  // server writes them, in lower case.
  ours.uuid = (s) => {
    if (V7.test(s)) return true;
    why = tr("ID 应为 nt.id() 生成的 UUIDv7");
    return false;
  };
  // With the app's formats only while an op is checked: the same library checks the params of plugins' actions by
  // the standard ones (actions.ts).
  const validate = (schema: Validator, op: unknown) => {
    const standard = { ...format };
    Object.assign(format, ours);
    try {
      return schema.validate(op);
    } finally {
      for (const name of Object.keys(ours)) delete format[name];
      Object.assign(format, standard);
    }
  };
  /** What `errors` say is wrong, at the first that is not just leading to another, of those given outermost first. */
  const wrong = (errors: { keyword: string; instanceLocation: string; error: string }[]) => {
    const e = errors.find((e) => !LEADING.has(e.keyword)) ?? errors[0];
    const at = e.instanceLocation.slice(2).replaceAll("/", ".");
    return (at ? `${at} ` : "") + (e.keyword === "format" && why ? why : e.error);
  };
  const values = new Map<string, Validator>();
  const value = (type: string, v: unknown): ReadValue<unknown> => {
    let schema = values.get(type);
    if (!schema) values.set(type, (schema = new Validator({ $ref: `#/$defs/${type}`, $defs }, "2020-12")));
    why = "";
    const { valid, errors } = validate(schema, v);
    return valid ? { ok: true, value: v } : { ok: false, message: wrong(errors) };
  };
  const ops = (ops: unknown): Read => {
    if (!Array.isArray(ops)) return invalid(tr("应为一组操作"));
    if (ops.length > MAX_OPS) return invalid(tr("每次最多 {{max}} 个操作，本次有 {{count}} 个", { count: ops.length, max: MAX_OPS }));
    const list: unknown[] = ops;
    for (const [i, op] of list.entries()) {
      const name = typeof op === "object" && op !== null && "op" in op && typeof op.op === "string" ? op.op : "";
      const schema = schemas.get(name);
      if (!schema) return invalid(tr("第 {{n}} 个不是操作", { n: i + 1 }));
      if (!(name in NEEDS)) return { ok: false, code: "forbidden", message: tr("插件不可提交 {{op}}", { op: name }) };
      why = "";
      const { valid, errors } = validate(schema, op);
      if (!valid) return invalid(tr("第 {{n}} 个操作 {{op}} 有误：{{why}}", { n: i + 1, op: name, why: wrong(errors) }));
    }
    // As the schemas have just found them.
    return { ok: true, ops: list as PluginOp[] };
  };
  return { ops, value };
}
