// The phone layout: one page at a time with a tab bar, details in a bottom sheet.

import { CalendarDays, ChevronLeft, CircleCheck, Folder as FolderIcon, History, MessageSquare, Puzzle, Search } from "lucide-react";
import { type ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Redirect, useLocation, useSearchParams } from "wouter";
import type { FolderId } from "../api/types/FolderId";
import { formatToday } from "../domain/dates";
import { useBuiltIn, useConnection, useSession, useView } from "../session";
import { useBack } from "../ui/back";
import { useKeyboardUp } from "../ui/keyboard";
import { RootContext, Tip } from "../ui/feedback";
import { useNow } from "../ui/hooks";
import { Icon } from "../ui/icons";
import { lens } from "../ui/lens";
import { Sheet } from "../ui/Sheet";
import { app } from "../api/http";
import { NextTodo } from "../mobile";
import { BackgroundTip } from "./Background";
import { BatchBar, BatchButton, BatchHead, useBatch } from "./batch";
import { CalendarBody, useCalendarPick, useCalendarView, useMonthTitles } from "./calendar";
import { Detail } from "./Detail";
import { FolderMenu } from "./FolderMenu";
import { FolderGlyph, styled } from "./folder-look";
import { SharedWith, sharer } from "./share";
import { ByFolderButton, DoneBody, FolderBody, FolderGraph, FolderViewSeg, NextBatchButton, NextBody, SearchResults, useShownView } from "./lists";
import { FilterButton } from "./filter";
import { QuickAdd } from "./quick-add";
import { readyIn, useFilter } from "../next-filter";
import { PLUGIN_PAGES_URL, addedAt, attachmentsAt, folderUrl, settingsUrl, useRevealRequest, useSelection } from "./nav";
import { type SettingsAt, SettingsPage, settingsHead, useSettingsAt } from "./Settings";
import { ConnectionNote } from "./status";
import { SyncLine } from "./DriveSync";
import * as local from "../local";
import { tr } from "../i18n";
import { PluginIcon, PluginPageBody, PluginPageList, PluginSettingsButton, PluginViewBody, usePluginPageAt, usePluginsTab } from "./PluginPages";
import { said } from "./plugin-switches";
import { FolderDescription } from "./folder-description";
import { type AttachmentKind, AttachmentsBody, KindSeg } from "./folder-attachments";
import { AddedBody } from "./added";
import { AiChat } from "./Chat";

/** The tabs, in the order of the tab bar. */
const TABS = ["next", "calendar", "folders", "ai", "plugins", "settings"];

export function Phone({ onSignOut }: { onSignOut(): void }) {
  const [location, navigate] = useLocation();
  const { board } = useView();
  const { user } = useSession();
  const { selected, close } = useSelection();
  const batch = useBatch();
  const now = useNow();
  const keyboard = useKeyboardUp();
  const [searching, setSearching] = useState(false);
  const folder = location.match(/^\/folders\/([^/]+)$/)?.[1] ?? null;
  // The AI chat page: `/chat` for the root, `/chat/<id>` for a folder; `undefined` when not on it.
  const chatFolder = location === "/chat" ? null : (location.match(/^\/chat\/([^/]+)$/)?.[1] ?? undefined);
  const listing = attachmentsAt(location);
  const attaching = useBuiltIn("attachments");
  const settings = useSettingsAt(location);
  const calendar = useBuiltIn("calendar");
  const plugins = usePluginsTab();
  const pluginPage = usePluginPageAt(location);
  const added = addedAt(location);
  const tabs = TABS.filter((t) => (t !== "calendar" || calendar) && (t !== "plugins" || plugins));
  const tab = chatFolder !== undefined
    ? "ai"
    : location.startsWith("/folders") || listing !== undefined
    ? "folders"
    : location.startsWith("/settings")
      ? "settings"
      : location === "/calendar" && calendar
        ? "calendar"
        : (location === PLUGIN_PAGES_URL || pluginPage !== undefined) && plugins
          ? "plugins"
          : "next";
  // Going deeper in a tab (into a folder, to what is done, to a section of the settings) slides the
  // new page in from the right; going back, the other way.
  const depth =
    tab === "ai" ? 0 :
    tab === "next" ? Number(location === "/done" || added !== undefined) : tab === "plugins" ? Number(location !== PLUGIN_PAGES_URL && plugins?.to === PLUGIN_PAGES_URL) : tab === "settings" ? (settings?.channel || settings?.plugin ? 2 : Number(!!settings?.section)) : listing !== undefined ? board.depth(listing && board.folder(listing) ? listing : null) + 1 : folder && board.folder(folder) ? board.depth(folder) : 0;
  const [page, setPage] = useState({ tab, depth, anim: "" });
  if (page.tab !== tab || page.depth !== depth) {
    const anim = tab === page.tab ? (depth > page.depth ? " anim-push" : " anim-pop") : "";
    setPage({ tab, depth, anim });
  }
  const anim = page.anim;

  let screen: ReactNode;
  if (location === "/done") screen = <DoneScreen key="done" anim={anim} now={now} />;
  else if (added !== undefined) {
    screen = (
      <Screen key={location} title={tr("新添加的事项")} nav={<Back to="/" label={tr("接下来")} />} anim={anim}>
        <div className="hero">
          <h1 className="large-title">{tr("新添加的事项")}</h1>
        </div>
        <AddedBody change={added} now={now} />
      </Screen>
    );
  }
  else if (tab === "calendar") screen = <CalendarScreen key="calendar" anim={anim} now={now} />;
  else if (tab === "plugins") {
    // Turned off here or removed meanwhile, say.
    screen =
      location === PLUGIN_PAGES_URL ? (
        <Screen key="plugins" title={tr("插件")} anim={anim}>
          <div className="hero">
            <h1 className="large-title">{tr("插件")}</h1>
          </div>
          <PluginPageList />
        </Screen>
      ) : pluginPage ? (
        <Screen
          key={location}
          title={said(pluginPage.page.title)}
          nav={plugins?.to === PLUGIN_PAGES_URL ? <Back to={PLUGIN_PAGES_URL} label={tr("插件")} /> : undefined}
          anim={anim}
          fill
        >
          <div className="hero">
            <h1 className="large-title">{said(pluginPage.page.title)}</h1>
            <span className="hero-actions">
              <PluginSettingsButton of={pluginPage} />
            </span>
          </div>
          <PluginPageBody of={pluginPage} />
        </Screen>
      ) : (
        <Redirect to={plugins!.to} replace />
      );
  }
  else if (tab === "settings") {
    screen =
      settings === undefined ? (
        <Redirect to={settingsUrl()} replace />
      ) : (
        <SettingsScreen key={settings.channel ?? settings.plugin?.id ?? settings.section ?? "home"} at={settings} anim={anim} onSignOut={onSignOut} />
      );
  } else if (tab === "next") screen = <NextScreen key="next" anim={anim} now={now} />;
  else if (tab === "ai") {
    const cf = chatFolder ?? null;
    screen = cf && !board.folder(cf) ? <Redirect to="/chat" replace /> : <ChatScreen key={cf ?? "root"} anim={anim} folder={cf} />;
  }
  // Gone meanwhile, or the plugin turned off here.
  else if (listing && !board.folder(listing)) screen = <Redirect to="/folders" replace />;
  else if (listing !== undefined && !attaching) screen = <Redirect to={folderUrl(listing)} replace />;
  else if (listing !== undefined) screen = <AttachmentsScreen key={`attachments ${listing}`} anim={anim} folder={listing} />;
  else if (folder && !board.folder(folder)) screen = <Redirect to="/folders" replace />;
  else screen = <FolderScreen key={folder ?? "root"} anim={anim} folder={folder} now={now} onSearching={setSearching} />;

  const tabButton = (id: string, label: string, icon: typeof FolderIcon, to: string) => (
    <button className={`tab${tab === id ? " on" : ""}`} onClick={() => navigate(to)}>
      <span className="tab-ic">
        <Icon of={icon} size={22} />
      </span>
      <span className="tab-label">{label}</span>
    </button>
  );
  // The keyboard up, or a search going on, has the bottom of the page to itself: what sat on the tab bar,
  // the snackbar too, goes down to it.
  const away = !batch.on && (keyboard || searching);
  const root = useContext(RootContext);
  useLayoutEffect(() => {
    if (!root || !away) return;
    root.style.setProperty("--tabbar-h", "var(--safe-bottom)");
    return () => void root.style.removeProperty("--tabbar-h");
  }, [root, away]);
  return (
    <>
      {screen}
      {batch.on ? (
        <BatchBar />
      ) : away ? null : (
        <nav className="tabbar" ref={lens} style={{ "--n": tabs.length, "--i": tabs.indexOf(tab) }}>
          {tabButton("next", tr("接下来"), CircleCheck, "/")}
          {calendar && tabButton("calendar", tr("日历"), CalendarDays, "/calendar")}
          {tabButton("folders", tr("文件夹"), FolderIcon, "/folders")}
          {tabButton("ai", tr("AI"), MessageSquare, "/chat")}
          {plugins && (
            <button className={`tab${tab === "plugins" ? " on" : ""}`} onClick={() => navigate(plugins.to)}>
              <span className="tab-ic">{plugins.icon ? <PluginIcon k={plugins.icon[0]} path={plugins.icon[1]} size={22} /> : <Icon of={Puzzle} size={22} />}</span>
              <span className="tab-label">{plugins.title || tr("插件")}</span>
            </button>
          )}
          <button className={`tab${tab === "settings" ? " on" : ""}`} onClick={() => navigate(settingsUrl())}>
            <span className="tab-ic">
              <span className="avatar">{[...user.display_name][0]}</span>
            </span>
            <span className="tab-label">{tr("设置")}</span>
          </button>
        </nav>
      )}
      {selected && board.task(selected) && (
        <Sheet label={tr("事项详情")} onClose={close}>
          <Detail key={selected} id={selected} now={now} onClose={close} />
        </Sheet>
      )}
    </>
  );
}

/** A page with a large title that gives way to a small one in a frosted bar once scrolled past.
 * With `fill`, the page doesn't scroll and its last child takes the height left, as the graph does.
 * With `pinned`, the large title stays at the top, and the bar stays empty. With `choosing`, its
 * tasks are being chosen, and the bar is for that. A page with no way back has a lower bar. */
function Screen(p: {
  title: string;
  nav?: ReactNode;
  anim?: string;
  fill?: boolean;
  pinned?: boolean;
  choosing?: boolean;
  children: ReactNode;
  after?: ReactNode;
}) {
  const { title, nav, anim = "", fill, pinned, choosing, children, after } = p;
  const [scrolled, setScrolled] = useState(false);
  return (
    <section className={`screen${nav ? "" : " top"}${scrolled && !pinned ? " scrolled" : ""}${pinned ? " pinned" : ""}${choosing ? " choosing" : ""}${anim}`}>
      <header className="nav" data-tauri-drag-region="deep">
        {choosing ? (
          <BatchHead />
        ) : (
          <>
            {nav ?? <span />}
            <span className="nav-title">{title}</span>
            <span />
          </>
        )}
      </header>
      <div className={`scroll${fill ? " fill" : ""}`} onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 36)}>
        {children}
      </div>
      {after}
    </section>
  );
}

/** The top bar's way back to the page above, which Android's back button takes too. */
function Back({ to, label }: { to: string; label: string }) {
  const [, navigate] = useLocation();
  const up = () => navigate(to);
  useBack("page", up);
  return (
    <button className="back-btn" onClick={up}>
      <Icon of={ChevronLeft} size={22} />
      <span>{label}</span>
    </button>
  );
}

function NextScreen({ anim, now }: { anim: string; now: Date }) {
  const { board } = useView();
  const listed = useFilter(board, "next");
  const connection = useConnection();
  const [, navigate] = useLocation();
  const batch = useBatch();
  return (
    <Screen title={tr("接下来")} anim={anim} choosing={batch.on} after={!batch.on && <QuickAdd floats />}>
      <div className="hero">
        <h1 className="large-title">{tr("接下来")}</h1>
        {!batch.on && <span className="hero-actions">
          <Tip label={tr("搜索")}>
            <button className="icon-btn" onClick={() => navigate("/folders?search")}>
              <Icon of={Search} />
            </button>
          </Tip>
          <FilterButton page="next" />
          <ByFolderButton />
          <NextBatchButton />
          <Tip label={tr("已完成")}>
            <button className="icon-btn" onClick={() => navigate("/done")}>
              <Icon of={History} />
            </button>
          </Tip>
        </span>}
      </div>
      <p className="subtitle">
        {tr("{{v1}}，{{count}} 项可做", { v1: formatToday(now), count: readyIn(board, listed).length })}
      </p>
      {local.inLocalMode() && <SyncLine />}
      <ConnectionNote connection={connection} />
      {app === "android" && <BackgroundTip />}
      <NextBody now={now} />
    </Screen>
  );
}

function CalendarScreen({ anim, now }: { anim: string; now: Date }) {
  const [view, setView] = useCalendarView();
  const [titled] = useMonthTitles();
  const pick = useCalendarPick(now, view);
  return (
    <Screen title={tr("日历")} anim={anim} pinned={view === "time" || (view === "month" && titled)} after={<QuickAdd key="calendar" on={pick.picked} at={pick.at} writing={pick.writing} hide={view === "year"} floats onDay={pick.pick} />}>
      <CalendarBody now={now} view={view} onView={setView} pick={pick} hero />
    </Screen>
  );
}

/** A page of the settings. */
function SettingsScreen({ at, anim, onSignOut }: { at: SettingsAt; anim: string; onSignOut(): void }) {
  const { title, up } = settingsHead(at);
  return (
    <Screen title={title} nav={up && <Back to={up[0]} label={up[1]} />} anim={anim}>
      <div className="hero">
        <h1 className="large-title">{title}</h1>
      </div>
      <SettingsPage at={at} onSignOut={onSignOut} />
    </Screen>
  );
}

function DoneScreen({ anim, now }: { anim: string; now: Date }) {
  const { board } = useView();
  const batch = useBatch();
  const any = board.snapshot.tasks.some((t) => t.done_at !== null && board.mine(t));
  return (
    <Screen title={tr("已完成")} nav={<Back to="/" label={tr("接下来")} />} anim={anim} choosing={batch.on}>
      <div className="hero">
        <h1 className="large-title">{tr("已完成")}</h1>
        {any && !batch.on && <BatchButton />}
      </div>
      <DoneBody now={now} />
    </Screen>
  );
}

/** The attachments of a folder, or the root's (docs/ui/attachments.md#附件页). */
function AttachmentsScreen({ folder, anim }: { folder: FolderId | null; anim: string }) {
  const { board } = useView();
  const [kind, setKind] = useState<AttachmentKind>("all");
  const title = tr("附件");
  return (
    <Screen title={title} nav={<Back to={folderUrl(folder)} label={folder ? board.folderName(folder) : tr("文件夹")} />} anim={anim}>
      <div className="hero">
        <h1 className="large-title">{title}</h1>
      </div>
      <div className="view-seg">
        <KindSeg kind={kind} onChange={setKind} />
      </div>
      <AttachmentsBody folder={folder} kind={kind} />
    </Screen>
  );
}

/** The AI chat about `folder` (`null` for the root), a tab of its own; the folder switches inside. */
function ChatScreen({ folder, anim }: { folder: FolderId | null; anim: string }) {
  return (
    <Screen title={tr("AI 对话")} anim={anim} fill>
      <AiChat folder={folder} />
    </Screen>
  );
}

/** A folder, or the root (`null`). The list and the graph share the page, so switching between them
 * changes only what is under the switch. The root is where the folders are reached from, so it is
 * always a list, with the search over all tasks. */
function FolderScreen({ folder, anim, now, onSearching }: { folder: FolderId | null; anim: string; now: Date; onSearching(on: boolean): void }) {
  const { board } = useView();
  const view = useShownView(folder);
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const searching = folder === null && (focused || query !== "");
  useEffect(() => {
    onSearching(searching);
    return () => onSearching(false);
  }, [searching, onSearching]);
  // From the search button of “接下来”: on Android with the keyboard up, which focusing alone does not bring.
  const field = useRef<HTMLInputElement>(null);
  const [params] = useSearchParams();
  const [location, navigate] = useLocation();
  const toSearch = params.has("search");
  useEffect(() => {
    if (!toSearch) return;
    field.current?.focus();
    if (app === "android") void NextTodo.showKeyboard();
    navigate(location, { replace: true });
  }, [toSearch, location, navigate]);
  // A task to show is on the root's list, which the search covers: ended each time it is asked, a
  // search made while it waits staying.
  const request = useRevealRequest();
  const [asked, setAsked] = useState(request);
  if (request !== asked) {
    setAsked(request);
    if (request) setQuery("");
  }
  const f = folder ? board.folder(folder)! : null;
  const title = f ? f.name : tr("文件夹");
  const nav = f && <Back to={folderUrl(f.parent_id)} label={f.parent_id ? board.folderName(f.parent_id) : tr("文件夹")} />;
  const batch = useBatch();
  const graph = f !== null && view === "graph";
  const plugin = typeof view === "string" ? null : view;
  // Only to view: said over its subfolders' titles too (docs/ui/sharing.md).
  const viewing = !board.editable(folder);
  const by = f && (sharer(board, f.id) ?? (viewing ? board.ownerOf(f.id) : null));
  return (
    <Screen title={title} nav={nav} anim={anim} fill={graph || !!plugin} choosing={batch.on} after={!graph && !batch.on && !viewing && !searching && <QuickAdd folder={folder} floats />}>
      {by && (
        <p className="over-title">
          {tr("{{v1}} 共享", { v1: board.name(by) })}{viewing && tr(" · 只读")}
        </p>
      )}
      <div className="hero">
        <h1 className="large-title">
          {styled(board, folder) && <FolderGlyph board={board} id={folder} size={28} className="title-ic" />}
          {title}
        </h1>
        {!batch.on && (
          <span className="hero-actions">
            <SharedWith folder={folder} />
            <FolderMenu folder={folder} />
          </span>
        )}
      </div>
      {f && !batch.on && <FolderDescription key={f.id} folder={f} />}
      {batch.on ? null : f ? (
        <div className="view-seg">
          <FolderViewSeg folder={folder} />
        </div>
      ) : (
        <div className="search-row">
          <label className="search">
            <Icon of={Search} size={18} />
            <input
              ref={field}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              placeholder={tr("搜索全部事项")}
              autoComplete="off"
            />
          </label>
          {searching && (
            <button
              className="text-btn"
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => {
                setQuery("");
                field.current?.blur();
              }}
            >
              {tr("取消")}
            </button>
          )}
        </div>
      )}
      {graph ? (
        <FolderGraph folder={f.id} across={false} now={now} />
      ) : plugin && f ? (
        <PluginViewBody of={plugin} folder={f.id} />
      ) : query.trim() && !batch.on ? (
        <SearchResults query={query} now={now} />
      ) : (
        <FolderBody folder={folder} now={now} />
      )}
    </Screen>
  );
}
