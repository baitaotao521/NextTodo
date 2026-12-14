// The plugins installed on the account (docs/ui/settings.md#插件): listed below the built-in ones, added from
// the community list, GitHub or a package, each with a page of what it is, what it may do and where it is on.

import { Bell, CalendarCheck, ChartColumn, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, LayoutGrid, type LucideIcon, Palette, Plug, Search, Timer, Wrench } from "lucide-react";
import { Suspense, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useSearchParams } from "wouter";
import { v7 as uuidv7 } from "uuid";
import { api, fileRequest, webLocal } from "../api/http";
import type { Category } from "../api/types/Category";
import type { CheckedPackage } from "../api/types/CheckedPackage";
import type { CommunityList } from "../api/types/CommunityList";
import type { Enabled } from "../api/types/Enabled";
import type { FileId } from "../api/types/FileId";
import type { ListedPlugin } from "../api/types/ListedPlugin";
import type { Localized } from "../api/types/Localized";
import type { Manifest } from "../api/types/Manifest";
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
import { supports, useRunning } from "../plugins/here";
import { useSession, useView } from "../session";
import { Fold, FoldTitle } from "../ui/fold";
import { setGroupClosed, useClosedGroups } from "./closed-groups";
import * as local from "../local";
import { Action, Info, Select } from "../ui/controls";
import { PanelSwitches } from "./PluginPanels";
import { Modal, forUser, useFeedback } from "../ui/feedback";
import { useMedia } from "../ui/hooks";
import { Icon } from "../ui/icons";
import { Description } from "../ui/lazy-markdown";
import type { Base } from "../ui/Markdown";
import { language, tr } from "../i18n";
import { sizeLabel } from "./attachments";
import { PictureViewer } from "./picture-viewer";
import { pluginSettingsUrl, pluginUrl, settingsUrl } from "./nav";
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
        folded={tr("{{count}} 个", { count: installed.length })}
        onToggle={() => setGroupClosed(board.me, "plugins-installed", shown)}
      />
      <Fold open={shown}>
        <div className="group settings">
          {installed.map(({ id, k }) => (
            <PluginRow key={id} id={id} name={installedName(k.manifest)} about={about(k)} blocked={!!k.blocked} />
          ))}
        </div>
      </Fold>
    </>
  );
}

/** Whether plugins can come from GitHub here: not in the browser's local mode, whose server can't download
 * them (docs/design/plugins.md#安装和更新). */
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

/** Who made a listed plugin: the GitHub user whose repository it is, as the list checks. */
function madeBy(p: ListedPlugin) {
  const author = p.id.slice(0, p.id.indexOf("/"));
  return p.screens.length === 1 ? tr("制作者：{{author}} · {{only}}", { author, only: p.screens[0] === "phone" ? tr("仅手机") : tr("仅电脑") }) : tr("制作者：{{author}}", { author });
}

/** The community list: searched, of a category, newest first. */
function Community({ checking, onPick }: { checking(key: string): string | undefined; onPick(id: PluginId): void }) {
  const [, navigate] = useLocation();
  const { board } = useView();
  const [list, setList] = useState<ListedPlugin[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Category | null>(null);
  useEffect(() => {
    let live = true;
    api<CommunityList>("GET", "/plugins/listed").then(
      (l) => live && setList(l.plugins),
      (e) => live && setFailed(forUser(tr("读取社区插件"), e)),
    );
    return () => {
      live = false;
    };
  }, [round]);
  const retry = () => {
    setFailed(null);
    setRound((r) => r + 1);
  };
  const typed = query.trim().toLowerCase();
  const shown = (list ?? [])
    .filter((p) => !category || p.categories.includes(category))
    .filter((p) => !typed || [said(p.name), said(p.description), p.author.name, p.id].some((t) => t.toLowerCase().includes(typed)))
    .sort((a, b) => b.added.localeCompare(a.added));
  const installed = (id: PluginId) => board.snapshot.plugins.some((p) => p.id === id && p.package);
  return (
    <>
      <h2 className="group-title">{tr("社区插件")}</h2>
      <label className="search">
        <Icon of={Search} size={18} />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("搜索插件")} autoComplete="off" />
      </label>
      <div className="filter-chips">
        {[[null, tr("全部")] as const, ...CATEGORIES].map(([c, label]) => (
          <button key={label} className={category === c ? "chip on" : "chip"} onClick={() => setCategory(c)}>
            {label}
          </button>
        ))}
      </div>
      {failed ? (
        <p className="empty">
          {failed}
          <br />
          <button className="text-btn" onClick={retry}>
            {tr("重试")}
          </button>
        </p>
      ) : list === null ? (
        <p className="empty">{tr("正在加载")}</p>
      ) : !shown.length ? (
        <p className="empty">{tr("未找到插件")}</p>
      ) : (
        <div className="group settings">
          {shown.map((p) => (
            <button key={p.id} className="row" onClick={() => (installed(p.id) ? navigate(pluginUrl(p.id)) : onPick(p.id))}>
              <div className="row-inner">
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
                  <span className="folder-sub full">{said(p.description)}</span>
                  <span className="folder-sub full">{madeBy(p)}</span>
                </span>
                <span className="row-value">{installed(p.id) ? tr("已安装") : checking(p.id)}</span>
              </div>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

export function InstalledPage({ id }: { id: PluginId }) {
  const [, navigate] = useLocation();
  const { board } = useView();
  const { store } = useSession();
  const { confirm, choose, snack } = useFeedback();
  const update = useInstall(id);
  const running = useRunning().find((p) => p.id === id);
  const errors = useErrors(id);
  const repository = useRepository(id);
  const [notes, setNotes] = useState(false);
  const k = board.snapshot.plugins.find((p) => p.id === id)?.package;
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
    if (board.snapshot.plugin_data.some((d) => d.plugin === id)) {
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
        {github ? tr("{{author}} · {{version}}", { author: m.author.name, version: m.version }) : tr("{{author}} · {{version}} · 本地", { author: m.author.name, version: m.version })}
      </p>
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
            sub={tr("新版本需要更多权限，确认后才会更新")}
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
      <h2 className="group-title">{tr("关于")}</h2>
      <div className="group">
        <Info label={tr("适配")} value={kinds(m)} />
        {github ? (
          <Link href={`https://github.com/${id}`} label={tr("来源")} value={tr("GitHub · {{repo}}", { repo: id })} />
        ) : (
          <Info label={tr("来源")} value={tr("本地文件")} />
        )}
        {k.release?.published_at !== undefined && <Info label={tr("发布日期")} value={dateOf(new Date(k.release.published_at), now)} />}
        <Info label={tr("安装时间")} value={dateOf(new Date(k.installed_at), now)} />
        {k.updated_at !== k.installed_at && <Info label={tr("更新时间")} value={dateOf(new Date(k.updated_at), now)} />}
        <Info label={tr("大小")} value={sizeLabel(k.size)} />
        {repository && <Info label={tr("星标")} value={String(repository.stars)} />}
        {license && <Info label={tr("许可证")} value={license} />}
      </div>
      <div className="group settings">
        {k.release?.notes && <Action label={tr("更新说明")} onClick={() => setNotes(true)} />}
        {homepage && <Link href={homepage} label={tr("主页")} />}
        {github && <Link href={`https://github.com/${id}/issues`} label={tr("反馈问题")} />}
        {github ? (
          <Action label={tr("检查更新")} value={update.busy ? tr("正在检查") : undefined} onClick={() => update.fromRepo(id, "github")} />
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

/** A row opening `href` in the system's browser. */
function Link({ href, label, value }: { href: string; label: string; value?: string }) {
  return (
    <a className="row" href={href} target="_blank" rel="noreferrer">
      <div className="row-inner">
        <span>{label}</span>
        {value && <span className="row-value">{value}</span>}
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

/** What plugin `m` adds: its pages, views, panels, menu items, settings, running in the background and themes;
 * updating from `before`, running in the background marked new when that didn't, as it asks for more. */
function adds(m: Manifest, before?: Manifest): string[] {
  const named = (what: string, l: { title: Localized }[] | undefined) => (l ?? []).map((p) => tr("{{what}}“{{name}}”", { what, name: said(p.title) }));
  return [
    ...named(tr("页面"), m.pages),
    ...named(tr("文件夹视图"), m.views),
    ...(m.panels ?? []).map((p) => (p.at === "detail" ? tr("事项详情中的面板") : tr("“接下来”上方的面板"))),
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
    ...(m.background ? [tr("手机上 App 转入后台时暂停运行")] : []),
  ];
}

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
  const fromRepo = (repo: string, key: string) => void (busy === null && check(key, () => api<CheckedPackage>("POST", "/plugins/check", { repo }, CHECK_TIMEOUT_MS)));
  const install = (c: CheckedPackage, on: Enabled | undefined) => {
    setChecked(null);
    const updating = !!installed(c.plugin);
    try {
      store.commit([{ op: "plugin.install", plugin: c.plugin, manifest: c.manifest, file: c.file, size: c.size, ...(on && { on }) }]);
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

/** What installing `checked` gives: what the plugin is, adds, may do and runs on, where to turn it on unless it
 * is `installed` already, which an update keeps, marking what it asks for more than that. */
function InstallDialog({ checked, installed, onClose, onInstall }: { checked: CheckedPackage; installed: Manifest | undefined; onClose(): void; onInstall(c: CheckedPackage, on: Enabled | undefined): void }) {
  const { board } = useView();
  const m = checked.manifest;
  const me = thisDevice(board.me);
  const devices = board.snapshot.devices ?? [];
  const [where, setWhere] = useState<Where>(() => (m.one_device ? "here" : defaultOn(m)));
  const name = installedName(m);
  const footer = (
    <>
      <button className="text-btn" onClick={onClose}>
        {tr("取消")}
      </button>
      <button className="filled-btn" onClick={() => onInstall(checked, installed ? undefined : where === "here" ? [me] : where)}>
        {installed ? tr("更新") : tr("安装")}
      </button>
    </>
  );
  return (
    <Modal title={installed ? tr("更新到 {{version}}？", { version: m.version }) : tr("安装“{{name}}”？", { name })} onClose={onClose} footer={footer}>
      <p className="group-note">
        {tr("{{name}} {{version}} · {{author}}", { name, version: m.version, author: m.author.name })}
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
