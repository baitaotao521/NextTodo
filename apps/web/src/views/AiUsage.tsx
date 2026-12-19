// What the calls to the user's models took (docs/ai.md#用量): the last 30 days' sum on the AI settings
// page, and a plugin's own on its page; and the calls themselves, by time, kind, plugin and model, in a
// dialog.

import { ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api/http";
import type { AiCall } from "../api/types/AiCall";
import type { AiUsage } from "../api/types/AiUsage";
import type { AiUsageKind } from "../api/types/AiUsageKind";
import type { AiUsageTotal } from "../api/types/AiUsageTotal";
import type { PluginId } from "../api/types/PluginId";
import { formatMoment } from "../domain/dates";
import { Seg, Select } from "../ui/controls";
import { Modal, forUser, useFeedback } from "../ui/feedback";
import { useNow } from "../ui/hooks";
import { Icon } from "../ui/icons";
import { language, tr } from "../i18n";
import { useView } from "../session";
import { said } from "./plugin-switches";

const KINDS: [AiUsageKind, string][] = [
  ["organize", tr("AI 添加")],
  ["tidy", tr("AI 整理事项")],
  ["test", tr("测试")],
  ["plugin", tr("插件")],
];
const kindName = (k: AiUsageKind) => KINDS.find(([v]) => v === k)![1];

/** A count of tokens as read in Chinese, `9500`, `31.2 万`, `1.5 亿`; in other languages as CLDR has it,
 * `9.5K`, `1.5B`. */
function tokens(n: number | null): string {
  if (n === null) return "—";
  if (language !== "zh") return new Intl.NumberFormat(language, { notation: "compact", maximumFractionDigits: 1 }).format(n);
  if (n < 10_000) return String(n);
  const [unit, of] = n < 100_000_000 ? [10_000, "万"] : [100_000_000, "亿"];
  return `${(n / unit).toFixed(1).replace(/\.0$/, "")} ${of}`;
}

const secs = (ms: number) => tr("{{v1}} 秒", { v1: (ms / 1000).toFixed(1) });

type Days = "7" | "30" | "90";
/** Which calls: of the last few days; of a kind, a plugin and a model, or all. */
type Filter = { days: Days; kind: AiUsageKind | ""; plugin: PluginId | ""; model: string };
const ALL: Filter = { days: "30", kind: "", plugin: "", model: "" };

const usage = (f: Filter, before?: number) => {
  const q = new URLSearchParams({ days: f.days });
  if (f.kind) q.set("kind", f.kind);
  if (f.plugin) q.set("plugin", f.plugin);
  if (f.model) q.set("model", f.model);
  if (before !== undefined) q.set("before", String(before));
  return api<AiUsage>("GET", `/ai/usage?${q}`);
};

/** The group on the AI settings page; `here` when syncing through a drive, which each device keeps
 * its own of. `idle` once nothing on the page is being edited: what a test there took shows then. */
export function AiUsageGroup({ here, idle }: { here: boolean; idle: boolean }) {
  return (
    <>
      <h2 className="group-title">{tr("用量")}</h2>
      <div className="group settings">
        <UsageRow label={tr("调用记录")} of={ALL} idle={idle} />
      </div>
      {here && <p className="group-note">{tr("仅列出这台设备上的调用。")}</p>}
    </>
  );
}

/** On plugin `plugin`'s page, which may call the model. */
export function PluginAiUsage({ plugin }: { plugin: PluginId }) {
  return (
    <div className="group settings">
      <UsageRow label={tr("AI 调用记录")} of={{ ...ALL, kind: "plugin", plugin }} idle />
    </div>
  );
}

/** The last 30 days' sum of the calls `of` asks for, read once `idle`, opened for the calls. */
function UsageRow({ label, of, idle }: { label: string; of: Filter; idle: boolean }) {
  const { snack } = useFeedback();
  const [total, setTotal] = useState<AiUsageTotal>();
  const [open, setOpen] = useState(false);
  const { kind, plugin } = of;
  useEffect(() => {
    if (open || !idle) return;
    let live = true;
    usage({ ...ALL, kind, plugin }).then(
      (u) => live && setTotal(u.total),
      (e) => live && snack(forUser(tr("读取用量"), e)),
    );
    return () => {
      live = false;
    };
  }, [open, idle, kind, plugin, snack]);
  return (
    <>
      <button className="row" onClick={() => setOpen(true)}>
        <div className="row-inner">
          <span className="folder-main">
            <span>{label}</span>
            {total && <span className="folder-sub">{total.calls ? tr("近 30 天 {{count}} 次 · 输入 {{v1}} · 输出 {{v2}}", { count: total.calls, v1: tokens(total.input_tokens), v2: tokens(total.output_tokens) }) : tr("近 30 天暂无调用")}</span>}
          </span>
          <span className="chev">
            <Icon of={ChevronRight} size={18} />
          </span>
        </div>
      </button>
      {open && <Calls of={of} onClose={() => setOpen(false)} />}
    </>
  );
}

/** The calls, latest first, a page at a time, each opened for all it took; at first those `of` asks for. */
function Calls({ of, onClose }: { of: Filter; onClose(): void }) {
  const { snack } = useFeedback();
  const now = useNow();
  const { board } = useView();
  const [filter, setFilter] = useState<Filter>(of);
  /** The calls of the filter `of`: the last answer, kept while another filter's is asked for, so that the
   * dialog doesn't empty meanwhile. */
  const [shown, setShown] = useState<{ of: Filter; usage: AiUsage } | null>(null);
  const [loading, setLoading] = useState(false);
  const [opened, setOpened] = useState<number | null>(null);
  /** The filter's, until another is picked or the dialog closes: answers to what was asked for it are
   * dropped then. */
  const asking = useRef({ live: false });
  useEffect(() => {
    const now = { live: true };
    asking.current = now;
    usage(filter).then(
      (u) => now.live && setShown({ of: filter, usage: u }),
      (e) => {
        if (!now.live) return;
        // Not the last filter's calls under this one.
        setShown(null);
        snack(forUser(tr("读取调用记录"), e));
      },
    );
    return () => void (now.live = false);
  }, [filter, snack]);
  const more = (from: AiUsage) => {
    const now = asking.current;
    setLoading(true);
    usage(filter, from.calls.at(-1)!.id)
      .then(
        (u) => now.live && setShown({ of: filter, usage: { ...u, calls: [...from.calls, ...u.calls] } }),
        (e) => now.live && snack(forUser(tr("读取调用记录"), e)),
      )
      .finally(() => now.live && setLoading(false));
  };
  const set = (f: Partial<Filter>) => {
    setLoading(false);
    setFilter((was) => ({ ...was, ...f }));
  };
  // The one picked stays a choice in days it was not used.
  const u = shown?.usage;
  const models = [...new Set([...(u?.models ?? []), ...(filter.model ? [filter.model] : [])])].sort();
  const named = new Map(board.snapshot.plugins.flatMap((p) => (p.package?.manifest.permissions?.includes("ai") ? [[p.id, said(p.package.manifest.name)] as const] : [])));
  const pluginName = (id: PluginId) => named.get(id) ?? id;
  const plugins = [...new Set([...named.keys(), ...(filter.plugin ? [filter.plugin] : [])])].map((id): [PluginId, string] => [id, pluginName(id)]);
  const t = u?.total;
  return (
    <Modal title={tr("调用记录")} onClose={onClose} wide>
      <div className="usage-filter">
        <Seg<Days>
          label={tr("时间")}
          items={[
            ["7", tr("近 7 天")],
            ["30", tr("近 30 天")],
            ["90", tr("近 90 天")],
          ]}
          value={filter.days}
          onChange={(days) => set({ days })}
        />
      </div>
      <div className="group">
        <Select<AiUsageKind | ""> look="row" label={tr("种类")} items={[["", tr("全部")], ...KINDS]} value={filter.kind} onChange={(kind) => set({ kind, plugin: "" })} />
        {filter.kind === "plugin" && <Select<PluginId | ""> look="row" label={tr("插件")} items={[["", tr("全部")], ...plugins]} value={filter.plugin} onChange={(plugin) => set({ plugin })} />}
        <Select look="row" label={tr("模型")} items={[["", tr("全部")], ...models.map((m): [string, string] => [m, m])]} value={filter.model} onChange={(model) => set({ model })} />
      </div>
      {t && (
        <p className="usage-total">
          {t.calls ? tr("{{count}} 次{{v1}} · 输入 {{v2}} · 输出 {{v3}}", { count: t.calls, v1: t.failed ? tr("（失败 {{failed}}）", { failed: t.failed }) : "", v2: tokens(t.input_tokens), v3: tokens(t.output_tokens) }) : tr("暂无调用")}
        </p>
      )}
      {u && u.calls.length > 0 && (
        <div className="group">
          {u.calls.map((c) => (
            <div key={c.id} className="row usage-call">
              <button className="row-inner" aria-expanded={opened === c.id} onClick={() => setOpened(opened === c.id ? null : c.id)}>
                <span className="folder-main">
                  <span>
                    {c.plugin ? tr("插件“{{name}}”", { name: pluginName(c.plugin) }) : kindName(c.kind)} · {c.model}
                  </span>
                  <span className="folder-sub">
                    {formatMoment(c.at, now)}
                    {c.error !== null && <span className="failed"> {tr("· 失败")}</span>}
                  </span>
                </span>
                <span className="row-value usage-numbers">
                  <span>
                    {tokens(c.input_tokens)} / {tokens(c.output_tokens)}
                  </span>
                  {c.tps !== null && <span>{c.tps} TPS</span>}
                </span>
              </button>
              {opened === c.id && <CallDetail call={c} />}
            </div>
          ))}
        </div>
      )}
      {u?.more && (
        <button className="text-btn log-more" disabled={loading || shown?.of !== filter} onClick={() => more(u)}>
          {tr("加载更多")}
        </button>
      )}
    </Modal>
  );
}

function CallDetail({ call: c }: { call: AiCall }) {
  const of = (n: number | null, part: number | null, which: string) => (n === null ? "—" : `${n}${part ? tr("（{{which}} {{part}}）", { which, part }) : ""}`);
  const rows: [string, string][] = [
    [tr("结果"), c.error === null ? tr("成功") : tr("失败：{{error}}", { error: c.error })],
    [tr("输入 token"), of(c.input_tokens, c.cached_tokens, tr("命中缓存"))],
    [tr("输出 token"), of(c.output_tokens, c.reasoning_tokens, tr("思考"))],
    [tr("首字用时"), c.first_ms === null ? "—" : secs(c.first_ms)],
    [tr("总用时"), secs(c.total_ms)],
    [tr("输出速度"), c.tps === null ? "—" : `${c.tps} TPS`],
  ];
  return (
    <dl className="usage-detail">
      {rows.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd className={name === tr("结果") && c.error !== null ? "failed" : undefined}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
