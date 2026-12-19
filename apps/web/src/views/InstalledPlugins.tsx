// The plugins installed on the account (docs/ui/settings.md#插件): listed below the built-in ones, added from
// the community list, GitHub or a package, each with a page of what it is, what it may do and where it is on.

import { CalendarCheck, ChartColumn, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Download, ExternalLink, Gamepad2, LayoutGrid, LoaderCircle, type LucideIcon, Palette, Plug, Shapes, Star, Timer, Wrench } from "lucide-react";
import { type ReactNode, Suspense, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useSearchParams } from "wouter";
import { v7 as uuidv7 } from "uuid";
import { api, desktopOs, fileRequest, serverUrl, webLocal } from "../api/http";
import type { Category } from "../api/types/Category";
import type { CheckedPackage } from "../api/types/CheckedPackage";
import type { CommunityList } from "../api/types/CommunityList";
import type { Counted } from "../api/types/Counted";
import type { Enabled } from "../api/types/Enabled";
import type { FileId } from "../api/types/FileId";
import type { FolderId } from "../api/types/FolderId";
import type { ListedPlugin } from "../api/types/ListedPlugin";
import type { Localized } from "../api/types/Localized";
import type { Manifest } from "../api/types/Manifest";
import type { PanelAt } from "../api/types/PanelAt";
import type { Package } from "../api/types/Package";
import type { PluginId } from "../api/types/PluginId";
import type { PluginRepository } from "../api/types/PluginRepository";
import type { Previous } from "../api/types/Previous";
import { thisDevice, thisKind } from "../devices";
import { Rejected } from "../domain/apply";
import { dateOf, formatEnded } from "../domain/dates";
import { defaultOn } from "../domain/plugins";
import { useErrors } from "../plugins/errors";
import { usePackageImage, usePackageText } from "../plugins/host";
import { introductionOf } from "../plugins/readme";
import { useRunning } from "../plugins/here";
import { supports } from "../plugins/on-device";
import { useSession, useView } from "../session";
import { Fold, FoldTitle } from "../ui/fold";
import { useReveal } from "../ui/reveal";
import { setGroupClosed, useClosedGroups } from "./closed-groups";
import * as local from "../local";
import { Action, Info, Select, Switch } from "../ui/controls";
import { useUpdateNextTodo } from "./About";
import { PluginAiUsage } from "./AiUsage";
import { PanelSwitches } from "./PluginPanels";
import { Modal, Tip, forUser, useFeedback } from "../ui/feedback";
import { useMedia } from "../ui/hooks";
import { Bell, Icon, Puzzle, Search, X } from "../ui/icons";
import { Description } from "../ui/lazy-markdown";
import type { Base } from "../ui/Markdown";
import { language, tr } from "../i18n";
import { sizeLabel } from "./attachments";
import { FolderGlyph } from "./folder-look";
import { PictureViewer } from "./picture-viewer";
import { pluginSettingsUrl, pluginUrl, settingsUrl } from "./nav";
import { FolderPicker } from "./pickers";
import { PluginIcon } from "./PluginPages";
import { EnableGroup, PluginRow, added, allows, caution, installedName, said } from "./plugin-switches";

const kinds = (m: Manifest) => m.screens.map((k) => (k === "phone" ? tr("手机") : tr("电脑"))).join(tr("、"));

export function InstalledGroup() {
  const { board } = useView();
  const installed = board.snapshot.plugins.flatMap((p) => (p.package ? [{ id: p.id, k: p.package }] : []));
  const shown = !useClosedGroups(board.me).has("plugins-installed");
  if (!installed.length) return null;
  const about = (k: Package) => {
    if (k.blocked) return tr("已停用：在停用名单上");
    if (!supports(k.manifest.api)) return tr("须更新 NextTodo 后使用");
    if (k.pending) return tr("有新版本 {{version}}，须确认后更新", { version: k.pending.manifest.version });
    return said(k.manifest.description);
  };
  return (
    <>
      <FoldTitle
        label={tr("已安装")}
        open={shown}
        count={tr("{{count}} 个", { count: installed.length, context: "plugins" })}
        onToggle={() => setGroupClosed(board.me, "plugins-installed", shown)}
      />
      <Fold open={shown}>
        <div className="group settings">
          {installed.map(({ id, k }) => (
            <PluginRow key={id} id={id} name={installedName(k.manifest)} about={about(k)} icon={<PluginIcon k={k} path={k.manifest.icon} size={24} />} blocked={!!k.blocked} />
          ))}
        </div>
      </Fold>
    </>
  );
}

/** Whether plugins can come from GitHub here: not in the browser's local mode, whose server can't download
 * them (docs/design/plugins/install.md). */
const fromGitHub = () => !(webLocal && local.inLocalMode());

const CATEGORIES: [Category, string, LucideIcon][] = [
  ["view", tr("视图"), LayoutGrid],
  ["focus", tr("专注"), Timer],
  ["habit", tr("习惯"), CalendarCheck],
  ["stats", tr("统计"), ChartColumn],
  ["reminder", tr("提醒"), Bell],
  ["integration", tr("集成"), Plug],
  ["theme", tr("主题"), Palette],
  ["tool", tr("工具"), Wrench],
  ["entertainment", tr("娱乐"), Gamepad2],
  ["other", tr("其他"), Shapes],
];

export function AddPluginPage() {
  const install = useInstall();
  const { prompt } = useFeedback();
  const [location, navigate] = useLocation();
  const [params] = useSearchParams();
  const github = fromGitHub();
  // Opened by a link to install it (`/plugins/add?repo=`): once, as it asks.
  const linked = params.get("repo");
  const follow = useEffectEvent((repo: string) => {
    navigate(location, { replace: true });
    if (github) install.fromRepo(repo, "github");
  });
  // Each link once, though an effect may run twice (React's StrictMode).
  const followed = useRef<string | null>(null);
  useEffect(() => {
    if (linked === followed.current) return;
    followed.current = linked;
    if (linked !== null) follow(linked);
  }, [linked]);
  const ask = async () => {
    const repo = await prompt({
      title: tr("从 GitHub 安装"),
      label: tr("仓库地址"),
      placeholder: tr("https://github.com/所有者/仓库名"),
      ok: tr("安装"),
      check: (s) => (s.trim() ? { ok: true, value: s.trim() } : { ok: false, error: tr("请输入仓库地址") }),
    });
    if (repo !== null) install.fromRepo(repo, "github");
  };
  const checking = (key: string) => (install.busy === key ? tr("正在检查") : undefined);
  return (
    <>
      <div className="group settings">
        {github && <Action label={tr("从 GitHub 安装")} value={checking("github")} onClick={() => void ask()} />}
        <Action label={tr("从文件安装")} value={checking("file")} onClick={() => install.pick()} />
      </div>
      <p className="group-note">
        {tr("社区插件未经审核，请仅安装可信作者的插件。")}
        {!github && (
          <>
            <br />
            {tr("网页的本机模式仅可从文件安装插件。")}
          </>
        )}
      </p>
      {github && <Community checking={checking} onPick={(id) => install.fromRepo(id, id)} />}
      {install.element}
    </>
  );
}

/** A line of small print: its parts, those there are, ` · ` between them. */
const dotted = (parts: ReactNode[]) => parts.filter((p) => p != null && p !== false).flatMap((p, i) => (i ? [" · ", p] : [p]));

/** A count by its icon, `⤓ 1,234`: in short, `1.2万`, once large. */
function Count({ of, n, said }: { of: LucideIcon; n: number; said: string }) {
  return (
    <span className="count" role="img" aria-label={said}>
      <Icon of={of} size={12} />
      {new Intl.NumberFormat(language, { notation: "compact" }).format(n)}
    </span>
  );
}

const downloadsOf = (n: number) => <Count key="downloads" of={Download} n={n} said={tr("下载 {{count}} 次", { count: n })} />;
const starsOf = (n: number) => <Count key="stars" of={Star} n={n} said={tr("{{count}} 个星标", { count: n })} />;
/** `12月10日`, `added` a `YYYY-MM-DD` day. */
const addedOn = (added: string) => dateOf(new Date(`${added}T12:00`), new Date());

/** Who made `p`: the GitHub user whose repository it is, as the list checks, the name as GitHub writes it once
 * counted; the devices it is only for, what the server counted of it, and a day: when it joined the list, sorted by
 * that or not counted yet; else when it came out last. */
function about(p: ListedPlugin, order: Order) {
  const only = p.screens.length === 1 && (p.screens[0] === "phone" ? tr("仅手机") : tr("仅电脑"));
  const day = order === "added" || !p.stats ? tr("{{date}}加入", { date: addedOn(p.added) }) : tr("{{date}}更新", { date: dateOf(new Date(p.stats.released), new Date()) });
  return dotted([(p.repository ?? p.id).split("/")[0], only, p.stats && downloadsOf(p.stats.downloads), p.stats && starsOf(p.stats.stars), day]);
}

/** What the community list is sorted by: the most first, the newest of the same first; those not counted yet
 * last. */
type Order = keyof Counted | "added";
const ORDERS: [Order, string][] = [
  ["downloads", tr("下载最多")],
  ["stars", tr("星标最多")],
  ["released", tr("最近更新")],
  ["added", tr("最新加入")],
];

const byOrder = (order: Order) => (a: ListedPlugin, b: ListedPlugin) =>
  (order === "added" ? 0 : (b.stats?.[order] ?? -1) - (a.stats?.[order] ?? -1)) || b.added.localeCompare(a.added);

/** The community list as last read while the app runs, and from which server: shown at once when the page is
 * opened again on that server, while it is read anew. */
let lastListed: { server: string; plugins: ListedPlugin[] } | null = null;

/** How many of the community list show at first, and more each time. */
const AT_ONCE = 20;

/** The community list: searched, of a category, sorted as picked. */
function Community({ checking, onPick }: { checking(key: string): string | undefined; onPick(id: PluginId): void }) {
  const [, navigate] = useLocation();
  const { board } = useView();
  const [list, setList] = useState(() => (lastListed?.server === serverUrl() ? lastListed.plugins : null));
  const [failed, setFailed] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const [round, setRound] = useState(0);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Category | null>(null);
  const [order, setOrder] = useState<Order>("downloads");
  // How many show: from the first again as what is searched and picked changes.
  const [count, setCount] = useState(AT_ONCE);
  useEffect(() => {
    let live = true;
    // A list that comes within this shows without a spinner flashing before it.
    const slowly = setTimeout(() => setSlow(true), 300);
    const server = serverUrl();
    api<CommunityList>("GET", "/plugins/listed")
      .then(
        (l) => {
          lastListed = { server, plugins: l.plugins };
          if (live) setList(l.plugins);
        },
        (e) => live && setFailed(forUser(tr("读取社区插件"), e)),
      )
      .finally(() => clearTimeout(slowly));
    return () => {
      live = false;
      clearTimeout(slowly);
    };
  }, [round]);
  const retry = () => {
    setFailed(null);
    setSlow(false);
    setRound((r) => r + 1);
  };
  const typed = query.trim().toLowerCase();
  const found = (list ?? []).filter((p) => !typed || [said(p.name), said(p.description), p.author.name, p.id].some((t) => t.toLowerCase().includes(typed)));
  const shown = found.filter((p) => !category || p.categories.includes(category)).sort(byOrder(order));
  // Each with how many of those searched for it has.
  const categories: [Category | "all", string, string][] = [
    ["all", tr("全部"), String(found.length)],
    ...CATEGORIES.map(([c, label]): [Category, string, string] => [c, label, String(found.filter((p) => p.categories.includes(c)).length)]),
  ];
  const installed = (id: PluginId) => board.snapshot.plugins.some((p) => p.id === id && p.package);
  return (
    <>
      <h2 className="group-title">{tr("社区插件")}</h2>
      <div className="search-row plugin-search">
        <label className="search">
          <Icon of={Search} size={18} />
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setCount(AT_ONCE);
            }}
            placeholder={tr("搜索插件")}
            autoComplete="off"
          />
        </label>
        <Select<Category | "all">
          label={tr("分类")}
          items={categories}
          value={category ?? "all"}
          onChange={(c) => {
            setCategory(c === "all" ? null : c);
            setCount(AT_ONCE);
          }}
        />
      </div>
      {/* One read before stays shown when reading it anew fails: an older list does better than none. */}
      {list === null ? (
        failed ? (
          <p className="empty">
            {failed}
            <br />
            <button className="text-btn" onClick={retry}>
              {tr("重试")}
            </button>
          </p>
        ) : (
          slow && (
            <p className="empty spin">
              <Icon of={LoaderCircle} size={16} /> {tr("正在加载")}
            </p>
          )
        )
      ) : !shown.length ? (
        <p className="empty">{tr("未找到插件")}</p>
      ) : (
        <div className="group settings">
          <Select<Order>
            look="row"
            label={tr("排序方式")}
            items={ORDERS}
            value={order}
            onChange={(o) => {
              setOrder(o);
              setCount(AT_ONCE);
            }}
          />
          {shown.slice(0, count).map((p) => (
            <button key={p.id} className="row" onClick={() => (installed(p.id) ? navigate(pluginUrl(p.id)) : onPick(p.id))}>
              <div className="row-inner">
                {/* Drawn as installed ones' are: the shape alone, in the text's colour. */}
                {p.icon ? (
                  <span className="plugin-icon" style={{ "--size": "24px", "--icon": `url("data:image/svg+xml,${encodeURIComponent(p.icon)}")` }} />
                ) : (
                  <Icon of={Puzzle} size={24} />
                )}
                <span className="folder-main">
                  <span className="plugin-title">
                    <span>{said(p.name)}</span>
                    {CATEGORIES.filter(([c]) => p.categories.includes(c)).map(([c, label, icon]) => (
                      <span key={c} className="m-tag">
                        <Icon of={icon} size={12} />
                        {label}
                      </span>
                    ))}
                  </span>
                  <span className="folder-sub two-lines">{said(p.description)}</span>
                  <span className="folder-sub full">{about(p, order)}</span>
                </span>
                <span className="row-value">{installed(p.id) ? tr("已安装") : checking(p.id)}</span>
              </div>
            </button>
          ))}
        </div>
      )}
      {shown.length > count && (
        <button className="text-btn log-more" onClick={() => setCount(count + AT_ONCE)}>
          {tr("加载更多")}
        </button>
      )}
    </>
  );
}

export function InstalledPage({ id }: { id: PluginId }) {
  const [, navigate] = useLocation();
  const { board, all } = useView();
  const { store } = useSession();
  const { confirm, choose, snack } = useFeedback();
  const update = useInstall(id);
  const updateNextTodo = useUpdateNextTodo();
  const running = useRunning().find((p) => p.id === id);
  const errors = useErrors(id);
  const repository = useRepository(id);
  const counted = useCounted(id);
  const [notes, setNotes] = useState(false);
  const installed = board.snapshot.plugins.find((p) => p.id === id);
  const k = installed?.package;
  if (!k) return null;
  const m = k.manifest;
  const github = !id.startsWith("file/");
  const repo = github ? `https://github.com/${id}` : undefined;
  const homepage = m.homepage ?? repository?.homepage;
  const license = m.license ?? repository?.license;
  const now = new Date();
  const remove = async () => {
    const name = installedName(m);
    let keep = false;
    if (all.plugin_data.some((d) => d.plugin === id) || all.folders.some((f) => f.plugin?.id === id && f.plugin.access === "hidden")) {
      const body = tr("各设备上的“{{name}}”随之停用和删除。如保留数据，重新安装后可继续使用。", { name });
      const chosen = await choose({ title: tr("删除插件？"), body, options: [tr("连同数据一并删除"), tr("删除，保留数据")] });
      if (chosen === null) return;
      keep = chosen === 1;
    } else if (!(await confirm({ title: tr("删除插件？"), body: tr("各设备上的“{{name}}”随之停用和删除。", { name }), ok: tr("删除"), danger: true }))) {
      return;
    }
    store.commit([{ op: "plugin.remove", plugin: id, ...(keep && { keep_data: true }) }]);
    navigate(settingsUrl("plugins"), { replace: true });
  };
  const rollback = async (previous: Previous) => {
    const name = installedName(m);
    const body = tr("“{{name}}”的数据将恢复到更新前，使用新版本后记录的数据将丢失。", { name }) + (github ? tr("之后不再自动更新到 {{version}}。", { version: m.version }) : "");
    if (!(await confirm({ title: tr("退回到 {{version}}？", { version: previous.manifest.version }), body, ok: tr("退回"), danger: true }))) return;
    try {
      store.commit([{ op: "plugin.rollback", plugin: id, generation: uuidv7() }]);
    } catch (e) {
      if (!(e instanceof Rejected)) throw e;
      return snack(e.message);
    }
    snack(tr("“{{name}}”已退回到 {{version}}", { name, version: previous.manifest.version }));
  };
  return (
    <>
      <p className="group-note">
        {said(m.description)}
        <br />
        {dotted([m.author.name, m.version, !github && tr("本地"), counted && downloadsOf(counted.downloads), repository && starsOf(repository.stars)])}
      </p>
      {!supports(m.api) && (
        <div className="group settings">
          <Action label={tr("更新 NextTodo")} sub={tr("这台设备上的 NextTodo 较旧，更新后才能使用这个插件")} onClick={updateNextTodo} />
        </div>
      )}
      <EnableGroup id={id} />
      {k.blocked && (
        <p className="group-note error-text">
          {tr("已停用：{{why}}", { why: said(k.blocked) })}
          <br />
          {tr("作者发布新版本后，可更新后再启用。")}
        </p>
      )}
      {k.pending && (
        <div className="group settings">
          <Action
            label={tr("更新到 {{version}}", { version: k.pending.manifest.version })}
            sub={installed.auto_update === false ? tr("已关闭自动更新，确认后才会更新") : tr("有新版本，确认后才会更新")}
            onClick={() => update.offer({ plugin: id, ...k.pending! })}
          />
        </div>
      )}
      {running && <PanelSwitches plugin={running} />}
      {m.settings && running && (
        <div className="group settings">
          <Action label={tr("设置")} onClick={() => navigate(pluginSettingsUrl(id))} />
        </div>
      )}
      {!m.screens.includes(thisKind) && <p className="group-note">{thisKind === "phone" ? tr("作者未适配手机，在这台设备上可能无法正常使用") : tr("作者未适配电脑，在这台设备上可能无法正常使用")}</p>}
      <Introduction file={k.file} m={m} repo={repo} />
      <Listed title={tr("权限")} items={allows(m)} />
      {m.network_reason && <p className="group-note">{said(m.network_reason)}</p>}
      {m.permissions?.includes("ai") && <PluginAiUsage plugin={id} />}
      <ScopeGroup m={m} folders={installed.scope ?? null} onChange={(folders) => store.commit([{ op: "plugin.scope", plugin: id, folders }])} />
      <h2 className="group-title">{tr("关于")}</h2>
      <div className="group">
        <Info label={tr("适配")} value={kinds(m)} />
        {github ? (
          <Link href={`https://github.com/${id}`} label={tr("来源")} value={tr("GitHub · {{repo}}", { repo: repository?.name ?? id })} />
        ) : (
          <Info label={tr("来源")} value={tr("本地文件")} />
        )}
        {k.release?.published_at !== undefined && <Info label={tr("发布日期")} value={dateOf(new Date(k.release.published_at), now)} />}
        <Info label={tr("安装时间")} value={dateOf(new Date(k.installed_at), now)} />
        {k.updated_at !== k.installed_at && <Info label={tr("更新时间")} value={dateOf(new Date(k.updated_at), now)} />}
        <Info label={tr("大小")} value={sizeLabel(k.size)} />
        {license && <Info label={tr("许可证")} value={license} />}
      </div>
      <div className="group settings">
        {k.release?.notes && <Action label={tr("更新说明")} onClick={() => setNotes(true)} />}
        {homepage && <Link href={homepage} label={tr("主页")} />}
        {github && <Link href={`https://github.com/${id}/issues`} label={tr("反馈问题")} />}
        {github ? (
          <>
            <Action label={tr("检查更新")} value={update.busy ? tr("正在检查") : undefined} onClick={() => update.fromRepo(id, "github")} />
            <Switch label={tr("自动更新")} on={installed.auto_update !== false} onChange={(on) => store.commit([{ op: "plugin.auto_update", plugin: id, on }])} />
          </>
        ) : (
          <Action label={tr("从文件更新")} value={update.busy ? tr("正在检查") : undefined} onClick={() => update.pick()} />
        )}
        {k.previous && <Action label={tr("退回 {{version}}", { version: k.previous.manifest.version })} onClick={() => void rollback(k.previous!)} />}
        <button className="row danger" onClick={() => void remove()}>
          <div className="row-inner">{tr("删除插件")}</div>
        </button>
      </div>
      {errors.length > 0 && (
        <>
          <h2 className="group-title">{tr("出错记录")}</h2>
          <div className="group">
            {errors.map((e, n) => (
              <div key={n} className="row">
                <div className="row-inner">
                  <span className="folder-main">
                    <span>{e.message}</span>
                    <span className="folder-sub">{formatEnded(e.at, now)}</span>
                  </span>
                </div>
              </div>
            ))}
          </div>
          <p className="group-note">{tr("插件在后台的出错记录仅保存在这台设备上")}</p>
        </>
      )}
      {update.element}
      {notes && k.release && (
        <Modal title={tr("更新说明")} onClose={() => setNotes(false)}>
          <Notes source={k.release.notes} base={repo ? within(repo, "") : undefined} />
        </Modal>
      )}
    </>
  );
}

/** Which tasks plugin `m` may read and change when it asks to: all, with no `folders`, or those in them, picked one by
 * one; folders deleted since left out. */
function ScopeGroup({ m, folders, onChange }: { m: Manifest; folders: FolderId[] | null; onChange(folders: FolderId[] | null): void }) {
  const { board } = useView();
  const [picking, setPicking] = useState(false);
  const [group, reveal] = useReveal<HTMLDivElement>();
  // One that read before, now only backing up, keeps the range it had, which stops its backups: it can be lifted here.
  if (!m.permissions?.some((p) => p === "read" || p === "write") && folders === null) return null;
  return (
    <>
      <div ref={group} className="group settings">
        <Select<"all" | "folders">
          look="row"
          label={tr("可读写")}
          items={[
            ["all", tr("所有事项")],
            ["folders", tr("指定文件夹")],
          ]}
          value={folders ? "folders" : "all"}
          onChange={(w) => (w === "all" ? onChange(null) : setPicking(true))}
        />
        {folders
          ?.filter((f) => board.folder(f))
          .map((f) => (
            <div key={f} className="row">
              <div className="row-inner">
                <FolderGlyph board={board} id={f} size={22} />
                <span className="folder-main">{board.place(f)}</span>
                <span className="row-value">
                  <Tip label={tr("移除")}>
                    <button type="button" className="icon-btn sm" onClick={() => onChange(folders.filter((x) => x !== f))}>
                      <Icon of={X} size={18} />
                    </button>
                  </Tip>
                </span>
              </div>
            </div>
          ))}
        {folders && <Action label={tr("添加文件夹")} onClick={() => setPicking(true)} />}
      </div>
      {folders && <p className="group-note">{tr("插件只能读取和修改这些文件夹（含子文件夹）和它自己的文件夹中的事项")}</p>}
      {picking && (
        <FolderPicker
          mode="plugin"
          onPick={(f) => {
            if (!f) return;
            onChange([...(folders ?? []).filter((x) => x !== f), f]);
            reveal();
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  );
}

/** A row opening `href` in the system's browser, as its arrow out says. */
function Link({ href, label, value }: { href: string; label: string; value?: string }) {
  return (
    <a className="row" href={href} target="_blank" rel="noreferrer">
      <div className="row-inner">
        <span className="row-name">{label}</span>
        <span className="row-value long">{value}</span>
        <span className="chev">
          <Icon of={ExternalLink} size={16} />
        </span>
      </div>
    </a>
  );
}

/** A release's notes or a README, Markdown as a task's description is; links and pictures written without an
 * address relative to `base`. */
function Notes({ source, base }: { source: string; base?: Base }) {
  const { snack } = useFeedback();
  return (
    <div className="md">
      <Suspense>
        <Description source={source} base={base} onPath={() => snack(tr("这是电脑上的路径，请在桌面 App 中打开"))} />
      </Suspense>
    </div>
  );
}

/** What a release's notes, or README `file`, written in GitHub repository `repo`, are read against: the files
 * there as GitHub shows them. */
const within = (repo: string, file: string): Base => ({ links: `${repo}/blob/HEAD/${file}`, pictures: `${repo}/raw/HEAD/` });

/** The screenshots and README in package `file`, as `m` has them, the English README in English when there is one;
 * from GitHub repository `repo`, which links and pictures without an address are in. */
function Introduction({ file, m, repo }: { file: FileId; m: Manifest; repo?: string }) {
  const zh = usePackageText(file, "README.md");
  const en = usePackageText(file, "README.en.md");
  const english = language === "en" && en !== undefined;
  const readme = english ? en : zh;
  const text = readme && introductionOf(readme);
  const base = repo ? within(repo, english ? "README.en.md" : "README.md") : undefined;
  const shots = m.screenshots ?? [];
  if (!text && !shots.length) return null;
  return (
    <>
      <h2 className="group-title">{tr("介绍")}</h2>
      {shots.length > 0 && <Screenshots file={file} paths={shots} name={installedName(m)} />}
      {text && <Readme source={text} base={base} />}
    </>
  );
}

/** Screenshots in a row, each opening them full screen. A mouse's wheel doesn't scroll it sideways:
 * there arrows page through it, at the ends with more to see. */
function Screenshots({ file, paths, name }: { file: FileId; paths: string[]; name: string }) {
  const [viewing, setViewing] = useState<number | null>(null);
  const row = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ back: false, on: false });
  const mouse = !useMedia("(pointer: coarse)");
  const measure = () => setMore(beyond(row.current!));
  useLayoutEffect(() => {
    const el = row.current!;
    const resized = new ResizeObserver(() => setMore(beyond(el)));
    resized.observe(el);
    return () => resized.disconnect();
  }, []);
  const page = (by: 1 | -1) => row.current!.scrollBy({ left: by * row.current!.clientWidth * 0.8, behavior: "smooth" });
  return (
    <>
      <div className="plugin-shots">
        <div ref={row} onScroll={measure}>
          {paths.map((path, n) => (
            <Screenshot key={path} file={file} path={path} onLoad={measure} onOpen={() => setViewing(n)} />
          ))}
        </div>
        {mouse && more.back && (
          <button type="button" className="shots-step prev" aria-label={tr("向左滚动")} onClick={() => page(-1)}>
            <Icon of={ChevronLeft} />
          </button>
        )}
        {mouse && more.on && (
          <button type="button" className="shots-step next" aria-label={tr("向右滚动")} onClick={() => page(1)}>
            <Icon of={ChevronRight} />
          </button>
        )}
      </div>
      {viewing !== null && <ScreenshotViewer file={file} paths={paths} name={name} start={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}

/** Whether `row` has more to either side than it shows. Zoomed, its widths are rounded apart from where it
 * scrolls to: scrolled to the end, as much as 1.3 px seemed left. */
const beyond = (row: HTMLElement) => ({ back: row.scrollLeft > 2, on: row.scrollWidth - row.scrollLeft - row.clientWidth > 2 });

function Screenshot({ file, path, onLoad, onOpen }: { file: FileId; path: string; onLoad(): void; onOpen(): void }) {
  const url = usePackageImage(file, path, "screenshot");
  return url ? (
    <button type="button" onClick={onOpen}>
      <img src={url} alt="" onLoad={onLoad} />
    </button>
  ) : null;
}

function ScreenshotViewer({ file, paths, name, start, onClose }: { file: FileId; paths: string[]; name: string; start: number; onClose(): void }) {
  const [at, setAt] = useState(start);
  const url = usePackageImage(file, paths[at], "screenshot");
  return <PictureViewer count={paths.length} at={at} onGo={setAt} shown={{ key: paths[at], name, url }} bar={[]} onClose={onClose} />;
}

/** A README, its first 4 lines till unfolded; not kept unfolded. */
function Readme({ source, base }: { source: string; base?: Base }) {
  const box = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  // Measured cut short as it is drawn now: once its Markdown has come, and as wide as the page is.
  useLayoutEffect(() => {
    if (open) return;
    const md = box.current!.firstElementChild!;
    const measure = () => setLong(md.scrollHeight > md.clientHeight);
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(md);
    return () => resized.disconnect();
  }, [source, open]);
  return (
    <div className="group plugin-readme">
      <div ref={box} className={open ? undefined : long ? "folded cut" : "folded"}>
        <Notes source={source} base={base} />
      </div>
      {long && (
        <button type="button" className="desc-fold" onClick={() => setOpen(!open)}>
          {open ? tr("收起") : tr("展开")}
          <Icon of={open ? ChevronUp : ChevronDown} size={16} />
        </button>
      )}
    </div>
  );
}

/** What GitHub says of the repository plugin `id` was installed from: shown when it answers, the page going
 * without offline or while GitHub turns the server away. */
function useRepository(id: PluginId): PluginRepository | null {
  const github = !id.startsWith("file/") && fromGitHub();
  const [repository, setRepository] = useState<{ id: PluginId; r: PluginRepository } | null>(null);
  useEffect(() => {
    if (!github) return;
    let live = true;
    api<PluginRepository>("GET", `/plugins/repository?${new URLSearchParams({ plugin: id })}`).then(
      (r) => live && setRepository({ id, r }),
      // eslint-disable-next-line no-restricted-syntax -- shown when GitHub answers: offline, the page goes without
      (e) => console.warn("repository not read", e),
    );
    return () => {
      live = false;
    };
  }, [id, github]);
  return repository?.id === id ? repository.r : null;
}

/** What the server counted of plugin `id`, from the list as read while the app runs or read now: none for one
 * not on it or not counted yet. */
function useCounted(id: PluginId): Counted | undefined {
  const github = !id.startsWith("file/") && fromGitHub();
  const [listed, setListed] = useState(() => (lastListed?.server === serverUrl() ? lastListed.plugins : null));
  useEffect(() => {
    if (!github || listed) return;
    let live = true;
    const server = serverUrl();
    api<CommunityList>("GET", "/plugins/listed").then(
      (l) => {
        lastListed = { server, plugins: l.plugins };
        if (live) setListed(l.plugins);
      },
      // eslint-disable-next-line no-restricted-syntax -- shown when GitHub answers: offline, the page goes without
      (e) => console.warn("community list not read", e),
    );
    return () => {
      live = false;
    };
  }, [github, listed]);
  return listed?.find((p) => p.id === id)?.stats;
}

/** A group of what plugin is or does, a row each, under `title`; none without any. */
function Listed({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <>
      <h2 className="group-title">{title}</h2>
      <div className="group">
        {items.map((i) => (
          <div key={i} className="row">
            <div className="row-inner">{i}</div>
          </div>
        ))}
      </div>
    </>
  );
}

const PANEL_PLACES: Record<PanelAt, () => string> = {
  detail: () => tr("事项详情中的面板"),
  next: () => tr("“接下来”上方的面板"),
  tray: () => (desktopOs === "macOS" ? tr("菜单栏小窗中的面板") : tr("托盘小窗中的面板")),
};

/** What plugin `m` adds: its pages, views, panels, menu items, settings, running in the background and themes;
 * updating from `before`, running in the background marked new when that didn't, as it asks for more. */
function adds(m: Manifest, before?: Manifest): string[] {
  const named = (what: string, l: { title: Localized }[] | undefined) => (l ?? []).map((p) => tr("{{what}}“{{name}}”", { what, name: said(p.title) }));
  return [
    ...named(tr("页面"), m.pages),
    ...named(tr("文件夹视图"), m.views),
    ...(m.panels ?? []).map((p) => PANEL_PLACES[p.at]()),
    ...named(tr("菜单项"), m.menus),
    ...(m.settings ? [tr("设置页")] : []),
    ...(m.background ? [tr("在后台运行") + added(!before || !!before.background)] : []),
    ...(m.themes ?? []).map((t) => tr("主题“{{name}}”", { name: said(t.name) })),
  ];
}

/** What the devices it runs on cannot do for plugin `m`, as NextTodo knows them (docs/design/plugins.md#适配的设备). */
function limits(m: Manifest): string[] {
  return [
    ...(m.permissions?.includes("notify") ? [tr("网页上无法发送通知"), tr("桌面 App 退出后不发送通知，再次打开时补发"), tr("鸿蒙上点按通知时打开系统日历")] : []),
    ...(m.permissions?.includes("clipboard") ? [tr("鸿蒙和 Linux 上无法读取剪贴板")] : []),
    ...(m.permissions?.includes("backup") ? [tr("本机模式中无法读取备份")] : []),
    ...(m.permissions?.includes("location") ? [tr("桌面 App 上无法获取位置")] : []),
    ...(m.background ? [tr("手机上 App 转入后台时暂停运行")] : []),
  ];
}

/** Packages checked from GitHub to install while the app runs, by server, account and repository: one opened again
 * soon after shows at once, not downloaded and checked once more. Not for a plugin installed, whose check wants a
 * release just published. */
const recentlyChecked = new Map<string, { at: number; checked: CheckedPackage }>();
const RECENTLY_MS = 10 * 60_000;

/** Installing from a package the user picks or from GitHub: `pick` opens the picker, `fromRepo` downloads a
 * repository's latest release, `offer` asks to install one checked already; `element`, the picker and the
 * dialog to confirm; `busy`, the key of what is being checked meanwhile. With `id`, an update of that plugin
 * alone. */
function useInstall(id?: PluginId) {
  const [, navigate] = useLocation();
  const { board } = useView();
  const { store } = useSession();
  const { snack } = useFeedback();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [checked, setChecked] = useState<CheckedPackage | null>(null);
  const installed = (plugin: PluginId) => board.snapshot.plugins.find((p) => p.id === plugin)?.package;
  const check = async (key: string, asked: () => Promise<CheckedPackage>) => {
    setBusy(key);
    try {
      const c = await asked();
      const had = installed(c.plugin);
      if (id && c.plugin !== id) return snack(tr("这不是“{{name}}”的插件包", { name: installedName(installed(id)!.manifest) }));
      if (had && !c.plugin.startsWith("file/") && had.manifest.version === c.manifest.version) return snack(tr("已是最新版本"));
      setChecked(c);
    } catch (e) {
      snack(forUser(tr("检查插件包"), e));
    } finally {
      setBusy(null);
    }
  };
  const chosen = (zip: File) =>
    check("file", async () => {
      const uploaded = uuidv7();
      await fileRequest("PUT", uploaded, new AbortController().signal, { blob: zip, type: "application/zip" });
      return api<CheckedPackage>("POST", "/plugins/check", { file: uploaded }, CHECK_TIMEOUT_MS);
    });
  const fromRepo = (repo: string, key: string) =>
    void (
      busy === null &&
      check(key, async () => {
        const at = `${serverUrl()} ${board.me} ${repo}`;
        const kept = recentlyChecked.get(at);
        if (!id && kept && !installed(kept.checked.plugin) && Date.now() - kept.at < RECENTLY_MS) return kept.checked;
        const c = await api<CheckedPackage>("POST", "/plugins/check", { repo }, CHECK_TIMEOUT_MS);
        if (!id && !installed(c.plugin)) recentlyChecked.set(at, { at: Date.now(), checked: c });
        return c;
      })
    );
  const install = (c: CheckedPackage, on: Enabled | undefined, scope: FolderId[] | null) => {
    setChecked(null);
    // Installed, its package is the plugin's: those checked under another address too.
    for (const [at, kept] of recentlyChecked) if (kept.checked.plugin === c.plugin) recentlyChecked.delete(at);
    const updating = !!installed(c.plugin);
    try {
      store.commit([
        { op: "plugin.install", plugin: c.plugin, manifest: c.manifest, file: c.file, size: c.size, ...(on && { on }) },
        ...(scope ? [{ op: "plugin.scope" as const, plugin: c.plugin, folders: scope }] : []),
      ]);
    } catch (e) {
      if (!(e instanceof Rejected)) throw e;
      return snack(e.message);
    }
    snack(updating ? tr("“{{name}}”已更新到 {{version}}", { name: installedName(c.manifest), version: c.manifest.version }) : tr("已安装“{{name}}”", { name: installedName(c.manifest) }));
    if (!id) navigate(pluginUrl(c.plugin), { replace: true });
  };
  const element = (
    <>
      <input
        ref={input}
        type="file"
        accept=".zip,application/zip"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Choosing the same file again is a change too.
          e.target.value = "";
          if (file) void chosen(file);
        }}
      />
      {checked && <InstallDialog checked={checked} installed={installed(checked.plugin)?.manifest} onClose={() => setChecked(null)} onInstall={install} />}
    </>
  );
  return { pick: () => busy === null && input.current!.click(), fromRepo, offer: setChecked, busy, element };
}

/** Checking a package unpacks and packs it again: 20 MB on a slow server. */
const CHECK_TIMEOUT_MS = 2 * 60_000;

type Where = "here" | "all" | "phones" | "computers" | "none";

/** What `checked` is: its name, version and author, what it does, the repository it is from. */
function PackageNote({ checked }: { checked: CheckedPackage }) {
  const m = checked.manifest;
  return (
    <p className="group-note">
      {tr("{{name}} {{version}} · {{author}}", { name: installedName(m), version: m.version, author: m.author.name })}
      <br />
      {said(m.description)}
      {checked.release && (
        <>
          <br />
          <a href={`https://github.com/${checked.plugin}`} target="_blank" rel="noreferrer">
            {tr("来自 GitHub：{{repo}}", { repo: checked.plugin })}
          </a>
        </>
      )}
    </p>
  );
}

/** `checked` asking for a version of the API this NextTodo hasn't: not installed, NextTodo updated first
 * (docs/design/plugins/package.md#接口和版本). */
function TooOld({ checked, onClose }: { checked: CheckedPackage; onClose(): void }) {
  const updateNextTodo = useUpdateNextTodo();
  const footer = (
    <>
      <button className="text-btn" onClick={onClose}>
        {tr("取消")}
      </button>
      <button className="filled-btn" onClick={() => (onClose(), updateNextTodo())}>
        {tr("更新 NextTodo")}
      </button>
    </>
  );
  return (
    <Modal title={tr("须先更新 NextTodo")} onClose={onClose} footer={footer}>
      <PackageNote checked={checked} />
      <p className="group-note">{tr("这台设备上的 NextTodo 较旧，更新后才能使用这个插件")}</p>
    </Modal>
  );
}

/** What installing `checked` gives: what the plugin is, adds, may do and runs on, where to turn it on unless it
 * is `installed` already, which an update keeps, marking what it asks for more than that. */
function InstallDialog({
  checked,
  installed,
  onClose,
  onInstall,
}: {
  checked: CheckedPackage;
  installed: Manifest | undefined;
  onClose(): void;
  onInstall(c: CheckedPackage, on: Enabled | undefined, scope: FolderId[] | null): void;
}) {
  const { board } = useView();
  const m = checked.manifest;
  const me = thisDevice(board.me);
  const devices = board.snapshot.devices ?? [];
  const [where, setWhere] = useState<Where>(() => (m.one_device ? "here" : defaultOn(m)));
  const [scope, setScope] = useState<FolderId[] | null>(null);
  const name = installedName(m);
  if (!supports(m.api)) return <TooOld checked={checked} onClose={onClose} />;
  const footer = (
    <>
      <button className="text-btn" onClick={onClose}>
        {tr("取消")}
      </button>
      <button className="filled-btn" onClick={() => (installed ? onInstall(checked, undefined, null) : onInstall(checked, where === "here" ? [me] : where, scope))}>
        {installed ? tr("更新") : tr("安装")}
      </button>
    </>
  );
  return (
    <Modal title={installed ? tr("更新到 {{version}}？", { version: m.version }) : tr("安装“{{name}}”？", { name })} onClose={onClose} footer={footer}>
      <PackageNote checked={checked} />
      {!installed && <Introduction file={checked.file} m={m} repo={checked.release && `https://github.com/${checked.plugin}`} />}
      {installed && checked.release?.notes && (
        <>
          <h2 className="group-title">{tr("更新说明")}</h2>
          <div className="group">
            <Notes source={checked.release.notes} />
          </div>
        </>
      )}
      <Listed title={tr("加入", { context: "plugin" })} items={adds(m, installed)} />
      <Listed title={tr("权限")} items={allows(m, installed)} />
      {m.network_reason && <p className="group-note">{said(m.network_reason)}</p>}
      <p className="group-note">{caution(m)}</p>
      {!installed && <ScopeGroup m={m} folders={scope} onChange={setScope} />}
      <Listed title={tr("适配")} items={[kinds(m), ...limits(m)]} />
      {!installed && devices.length > 1 && (
        <div className="group settings">
          <Select<Where>
            look="row"
            label={tr("启用于")}
            items={[
              ["here", tr("这台设备")],
              ["all", tr("所有设备")],
              ["phones", tr("所有手机")],
              ["computers", tr("所有电脑")],
              ["none", tr("不启用")],
            ]}
            value={where}
            onChange={setWhere}
          />
        </div>
      )}
      {!installed && m.one_device && <p className="group-note">{tr("该插件应仅在一台设备上运行，否则多台设备将重复执行")}</p>}
    </Modal>
  );
}
