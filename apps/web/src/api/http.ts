// Requests to the server. The web app is served by the server and signs in with an HttpOnly cookie,
// so it handles no token. The Android, iOS and desktop apps talk to the server they were told about and
// sign in with a token, both kept in Capacitor Preferences (`localStorage` outside Capacitor), where
// the native side reads them too. See docs/android.md, docs/ios.md and docs/desktop.md.

import { CapacitorHttp, Preferences, phone, webFetch } from "../capacitor";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import type { ErrorBody } from "./types/ErrorBody";
import { workerFetch } from "../browser/link";
import { UserError, language, tr } from "../i18n";
import { NextTodo, invoke } from "../native";
import { exclusive } from "../sync/locks";

/** The app this runs in, if any. */
export const app = phone ?? ("__TAURI_INTERNALS__" in globalThis ? "desktop" : null);

/** Running in the Android, iOS or HarmonyOS app, whose native side is the same plugin (mobile.ts). */
export const phoneApp = app === "android" || app === "ios" || app === "harmony";

/** This page is Android's quick add card over another app, not the app (docs/android.md#快速添加小窗). */
export const inCard = app === "android" && location.pathname === "/quick-add";

/** Running in an app rather than a browser. */
export const native = app !== null;

/** The app page, local mode in the browser (docs/local/web.md): its server runs in a worker. */
export const webLocal = import.meta.env.MODE === "app";

/** The system the desktop app runs on. */
export const desktopOs = /Windows/.test(navigator.userAgent) ? "Windows" : /Linux/.test(navigator.userAgent) ? "Linux" : "macOS";

/** In the app, where the server is and the session's token; empty in the browser. `local`: the
 * app's own server on this device (docs/local.md), which nothing about is kept. `computer`: the id of the
 * computer the server is, which the phone apps find it again by (docs/local/lan.md#地址变了). */
const server = { url: "", token: undefined as string | undefined, local: false, computer: undefined as string | undefined };

/** The session as the app keeps it for the native parts too, in one entry read and written whole: a server is never
 * read with another's token (docs/android.md#连接服务器). */
type Kept = { server: string; token?: string; computer?: string };

const SESSION = "session";

const kept = async (): Promise<Kept | null> => JSON.parse((await Preferences.get({ key: SESSION })).value ?? "null") as Kept | null;

/** Keeps what `to` makes of the session kept, if anything, one page at a time: the desktop app's windows, the Android
 * app's and its quick-add card. None keeps what it read over what another page kept since. */
const change = (to: (k: Kept | null) => Kept | null) =>
  exclusive("nexttodo.session", async () => {
    const after = to(await kept());
    if (after) await Preferences.set({ key: SESSION, value: JSON.stringify(after) });
  });

/** Changes the session kept, should it still be this page's: a sign-in since, in another window say, kept another. */
const amend = (part: Partial<Kept>) => change((k) => (k && k.token === server.token ? { ...k, ...part } : null));

/** Reads where the app connects to. Call before anything talks to the server. */
export async function loadServer() {
  if (!native) return;
  // Kept as before it was one entry, an entry each, by the desktop app; the phone apps move it as they start
  // (docs/android.md#连接服务器). Not the computer, which may be another session's. The address goes last: what is
  // left of them after an interruption goes next time.
  const [token, url] = await Promise.all(["token", "server"].map(async (key) => (await Preferences.get({ key })).value ?? undefined));
  if (url !== undefined) {
    await change((k) => (k ? null : { server: url, token }));
    for (const key of ["token", "computer", "server"]) await Preferences.remove({ key });
  }
  const k = await kept();
  Object.assign(server, { url: k?.server ?? "", token: k?.token, computer: k?.computer });
}

export const serverUrl = () => server.url;

/** Points the app at a server, as typed on the sign-in page: `todo.example.com` means https, an
 * address on the local network plain HTTP. */
export function setServer(typed: string) {
  const url = typed.trim().replace(/\/+$/, "");
  const scheme = /^https?(?=:\/\/)/i.exec(url)?.[0];
  // In lower case, which the sync connection's address is made from.
  server.url = scheme ? scheme.toLowerCase() + url.slice(scheme.length) : `${onLocalNetwork(url) ? "http" : "https"}://${url}`;
  // A token left from an earlier sign-in is the old server's, and never goes to another.
  server.token = undefined;
  server.local = false;
  server.computer = undefined;
}

/** Whether an address typed without a scheme is on this device or the local network, where servers
 * often have no certificate (docs/design.md#直接用-http). HTTPS is not tried first: a server on the
 * internet would then be reached in the clear whenever someone blocks its HTTPS. */
function onLocalNetwork(typed: string) {
  let host: string;
  try {
    // A name may end in the dot of the DNS root.
    host = new URL(`http://${typed}`).hostname.replace(/\.$/, "");
  } catch {
    // Not an address: the request to it says so.
    return false;
  }
  const v4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    // Loopback, private, link-local, and the shared range Tailscale gives its devices.
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  if (host.startsWith("[")) {
    // Loopback, unique local (fc00::/7) and link-local (fe80::/10), by the first group in full.
    const first = parseInt(host.slice(1).split(":")[0] || "0", 16);
    return host === "[::1]" || (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
  }
  return !host.includes(".") || /\.(local|lan|internal|home\.arpa)$/.test(host);
}

/** Points the app at its own server on this device, for as long as the page is loaded. */
export function connectLocal(url: string, token: string) {
  Object.assign(server, { url, token, local: true, computer: undefined });
}

export const connectedLocally = () => server.local;

/** Settles once the app's own server is known to be at its address still (local.ts): what goes to it,
 * the requests and the sync connection, waits for that. */
let atAddress = Promise.resolve();

/** Holds what goes to the app's own server until `checked` settles, in place of any check before. */
export function holdLocal(checked: Promise<void>) {
  atAddress = checked;
}

/** Settles once the server may be sent to: once the latest check has, not one that a later took the
 * place of while it was waited for. Rejects should `signal` abort first: the check can wait behind a
 * backup in the app, which takes long when it downloads files. */
export async function reachable(signal?: AbortSignal | null) {
  while (server.local) {
    const checked = atAddress;
    await (signal ? Promise.race([checked, aborted(signal)]) : checked);
    if (checked === atAddress) return;
  }
}

/** Rejects once `signal` aborts. */
const aborted = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });

/** Remembers the server and the session after signing in in the app, and the id of the computer the server is when
 * known (docs/local/lan.md#地址变了). */
export async function keepSession(token: string, computer?: string) {
  if (!native) return;
  Object.assign(server, { token, computer });
  const k = { server: server.url, token, computer };
  await change(() => k);
}

export const pairedComputer = () => server.computer;

/** Remembers the id of the computer the server is (docs/local/lan.md#地址变了). */
export async function keepComputer(id: string) {
  server.computer = id;
  await amend({ computer: id });
}

/** Connects to the same server at `url`, where it is now, with the session. */
export async function moveServer(url: string) {
  server.url = url;
  await amend({ server: url });
}

/** Connects to a server the app keeps an account of (docs/design/accounts.md#切换), with its session. */
export async function connectTo({ server: url, token, computer }: { server: string; token: string; computer?: string }) {
  Object.assign(server, { url, token, local: false, computer });
  await change(() => ({ server: url, token, computer }));
}

/** Forgets `token` in the app, the session's this page connects with unless given; the server stays for
 * next time. Kept, should another window of the desktop app have signed in since with one of its own. */
export async function dropSession(token = server.token) {
  if (!native) return;
  if (server.token === token) server.token = undefined;
  await change((k) => (k && k.token === token ? { ...k, token: undefined } : null));
}

/** The session's token the app keeps now, which another window of the desktop app may have changed. */
export const keptToken = async () => (await kept())?.token;

/** The WebSocket address, asking for the interface's language; and the token to say hello with in the app. */
export const syncUrl = () => `${server.url ? server.url.replace(/^http/, "ws") : `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}`}/api/v1/sync?language=${language}`;
export const syncToken = () => server.token;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** The request field the error is about, when there is one. */
    readonly field?: string,
  ) {
    super(message);
  }
}

export const OFFLINE = "offline";

/** The server not answering a request `signal` was for; local mode's is on this device, where the
 * network has nothing to do with it. */
const unreachable = async (signal: AbortSignal) =>
  new ApiError(
    0,
    OFFLINE,
    server.local
      ? webLocal
        ? tr("本机模式无响应，请刷新页面后重试")
        : tr("无法连接 App 内置的服务端，请重试")
      : (await certificateInvalid(signal))
        ? tr("服务器的 HTTPS 证书无效，请检查服务器的证书配置")
        : tr("无法连接服务器，请检查网络后重试"),
  );

/** Whether the app's request, made with `signal`, failed for the certificate the server showed
 * (docs/web.md#出错). The browser tells of it itself, before the page loads. One given up on is not
 * asked about: it may have been slow only; given up on while asking, it is not waited for either. */
async function certificateInvalid(signal: AbortSignal) {
  if (!native || signal.aborted || !server.url.startsWith("https:")) return false;
  const url = server.url;
  const asked = app === "desktop" ? invoke<boolean>("certificate_invalid", { url }) : NextTodo.certificateInvalid({ url }).then((r) => r.invalid);
  return Promise.race([asked, aborted(signal).catch(() => false)]);
}

/** The code of an answer that is not the server's: a proxy's page, or something else at that address. */
export const FOREIGN = "foreign";

/** For the app's own server: straight to it. The HTTP plugin goes through the system's proxy, or
 * the one the environment gives, even to 127.0.0.1, and the proxy would get the token and the data.
 * A proxy given here replaces both, and `noProxy` sends 127.0.0.1 past it; `*` would match domain
 * names only. */
const DIRECT = { proxy: { all: { url: "http://127.0.0.1:9", noProxy: "127.0.0.1" } }, maxRedirections: 0 };

/** How the desktop app's requests go to the server: straight to its own; on Linux through the proxy in
 * the desktop's settings, as the HTTP plugin reads only the environment's there (docs/desktop.md#linux).
 * Looking it up can wait on a proxy script: `signal` aborting stops the wait. */
async function route(signal?: AbortSignal | null) {
  if (server.local) return DIRECT;
  if (desktopOs !== "Linux") return {};
  const lookup = invoke<string | null>("desktop_proxy", { url: server.url });
  const proxy = await (signal ? Promise.race([lookup, aborted(signal)]) : lookup);
  return proxy ? { proxy: { all: proxy } } : {};
}

/** How long a request may take, its answer included: some are made while the other tabs wait to
 * sign in or out. Those that wait for a model give their own. */
export const TIMEOUT_MS = 20_000;

/** Fetches `path` from the server, within `timeoutMs`; `as` a session, with its token, or else the one connected
 * with, taken with the address once the server may be sent to: never another server's. From another origin than the
 * server's: the phone apps' fetch goes through CapacitorHttp, the desktop app's through Tauri's HTTP plugin, so that
 * the server needs no CORS. To the phone apps' own server, the WebView's: CapacitorHttp would go through the system's
 * proxy. */
export async function fetchServer(path: string, sent: Sent, timeoutMs: number, as?: { token?: string }): Promise<Response> {
  await reachable(sent.signal);
  const url = `${server.url}${path}`;
  const token = as && (as.token ?? server.token);
  const init = token ? { ...sent, headers: { ...sent.headers, Authorization: `Bearer ${token}` } } : sent;
  if (app === "desktop") return tauriFetch(url, { ...init, ...(await route(init.signal)) });
  if (server.local) return (webLocal ? workerFetch : webFetch)(url, init);
  const { method = "GET" } = init;
  // In the HarmonyOS app no plugin takes `fetch` over: all go by native HTTP.
  return phoneApp && (method !== "GET" || app === "harmony") ? phoneSend(url, method, init, timeoutMs) : fetch(url, init);
}

/** A request to the server: JSON, if anything, is sent. */
type Sent = { method?: string; headers?: Record<string, string>; body?: string; signal: AbortSignal };

/** A request that sends something, from the phone apps: CapacitorHttp's fetch takes it to the native
 * side without the abort signal and without a timeout, which on Android is none at all. The native
 * request cannot be cancelled and its timeouts count each wait, not the whole: `signal` ends the wait
 * here, and they end a request that is stuck. */
async function phoneSend(url: string, method: string, { headers, body, signal }: Sent, timeoutMs: number): Promise<Response> {
  const sent = CapacitorHttp.request({ url, method, headers, data: body, connectTimeout: timeoutMs, readTimeout: timeoutMs });
  const r = await Promise.race([sent, aborted(signal)]);
  // JSON comes parsed.
  const answer = r.status === 204 ? null : typeof r.data === "string" ? r.data : JSON.stringify(r.data);
  return new Response(answer, { status: r.status, headers: r.headers });
}

/** How long sending or fetching a file may take: 20 MB over a slow line. */
const FILE_TIMEOUT_MS = 10 * 60_000;

/** How long an export may take: an account's files can be many. */
const EXPORT_TIMEOUT_MS = 60 * 60_000;

/** Sends or fetches an attachment's file (docs/web.md#附件): the server's answer. What is put is `blob`,
 * or a copy of attachment `from`'s file, which the server makes. */
export async function fileRequest(method: "GET" | "PUT", id: string, stop: AbortSignal, body?: { blob: Blob; type: string } | { from: string }): Promise<Blob> {
  const path = `/api/v1/files/${id}${body && "from" in body ? `?from=${body.from}` : ""}`;
  return (await bulk(method, path, stop, FILE_TIMEOUT_MS, body && "blob" in body ? body : undefined)).answer;
}

/** The user's own data as a backup (docs/local/backup.md#导出), as of `today` here: the file, and the name
 * the server gives it. */
export async function fetchExport(today: string): Promise<{ name: string; file: Blob }> {
  const { answer, headers } = await bulk("GET", `/api/v1/export?today=${today}`, new AbortController().signal, EXPORT_TIMEOUT_MS);
  const name = headers.get("Content-Disposition")?.split("filename*=UTF-8''")[1];
  if (!name) throw new UserError(tr("服务器回复缺少文件名"));
  return { name: decodeURIComponent(name), file: answer };
}

/** Sends or fetches a file at `path`, the whole of it within `timeoutMs`: the server's answer. The
 * phone apps' goes by the WebView's own fetch, which the server allows across origins: CapacitorHttp
 * would pass the whole file over the bridge. Throws `ApiError`: the server's refusal, or `OFFLINE` when
 * it cannot be reached, the transfer breaks off or takes too long, or `stop` aborts it. */
async function bulk(method: "GET" | "PUT", path: string, stop: AbortSignal, timeoutMs: number, body?: { blob: Blob; type: string }): Promise<{ answer: Blob; headers: Headers }> {
  const headers: Record<string, string> = { "Accept-Language": language, ...(body && { "Content-Type": body.type }) };
  const send = app === "desktop" ? tauriFetch : phoneApp ? webFetch : webLocal ? workerFetch : fetch;
  const abort = new AbortController();
  const stopped = () => abort.abort();
  stop.addEventListener("abort", stopped);
  if (stop.aborted) stopped();
  const timer = setTimeout(stopped, timeoutMs);
  let res: Response;
  let answer: Blob;
  try {
    await reachable(abort.signal);
    // With the address it goes to.
    if (server.token) headers.Authorization = `Bearer ${server.token}`;
    res = await send(`${server.url}${path}`, { method, headers, body: body?.blob, signal: abort.signal, ...(app === "desktop" && (await route(abort.signal))) });
    answer = await res.blob();
  } catch {
    throw await unreachable(abort.signal);
  } finally {
    clearTimeout(timer);
    stop.removeEventListener("abort", stopped);
  }
  if (res.ok) return { answer, headers: res.headers };
  const error = parseError(await answer.text());
  throw new ApiError(res.status, error.code ?? FOREIGN, error.message ?? tr("服务器错误（{{status}}），请稍后重试", { status: res.status }));
}

export async function api<T>(
  method: string,
  path: string,
  body?: unknown,
  timeoutMs = TIMEOUT_MS,
  { token, user }: { token?: string; user?: string } = {},
): Promise<T> {
  const headers: Record<string, string> = { "Accept-Language": language, ...(body !== undefined && { "Content-Type": "application/json" }) };
  // The user the answer is for: once the device signs in as someone else, in another tab say, the server refuses.
  if (user) headers["NextTodo-User"] = user;
  // Not `AbortSignal.timeout`, which Chromium has from 103 only (docs/web.md#浏览器).
  const timeout = new AbortController();
  const init = {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: timeout.signal,
  };
  const timer = setTimeout(() => timeout.abort(), timeoutMs);
  let res: Response;
  let text: string;
  // Only the request itself: a mistake in the code is not the network failing.
  try {
    res = await fetchServer(`/api/v1${path}`, init, timeoutMs, { token });
    text = await res.text();
  } catch {
    throw await unreachable(timeout.signal);
  } finally {
    // Answered, the request is not aborted: the desktop app's HTTP plugin would cancel it again.
    clearTimeout(timer);
  }
  if (res.ok) {
    // 202 and 204 come without a body. Not JSON, it is another program's page: a router's, say.
    try {
      return (text ? JSON.parse(text) : undefined) as T;
    } catch {
      throw new ApiError(res.status, FOREIGN, tr("服务器的回应无法识别（HTTP {{status}}），请检查服务器地址", { status: res.status }));
    }
  }
  const error = parseError(text);
  const field = (error.details as { field?: string } | undefined)?.field;
  throw new ApiError(res.status, error.code ?? FOREIGN, error.message ?? tr("服务器错误（{{status}}），请稍后重试", { status: res.status }), field);
}

/** Fetches `path` and hands back the answer as it arrives, for a reply the page reads as it is
 * written (`docs/ai.md#对话`). No timeout of its own: a model may take its time, and `signal` ends
 * the wait. */
export async function apiStream(path: string, body: unknown, signal: AbortSignal): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (server.token) headers.Authorization = `Bearer ${server.token}`;
  const init = { method: "POST", headers, body: JSON.stringify(body), signal };
  try {
    await reachable(signal);
    const url = `${server.url}/api/v1${path}`;
    if (app === "desktop") return await tauriFetch(url, { ...init, ...(await route(signal)) });
    if (server.local) return await (webLocal ? workerFetch : webFetch)(url, init);
    // The Android app's plain `fetch` goes through CapacitorHttp, which answers whole; its own
    // WebView fetch reads as the answer comes, and the server lets the page's origin read it.
    if (app === "android") return await webFetch(url, init);
    return await fetch(url, init);
  } catch (e) {
    // Closed by the page, not the network's doing.
    if (signal.aborted) throw e;
    throw await unreachable(signal);
  }
}

/** The server's error, or nothing when a proxy in between answers with a page of its own, or another
 * program with JSON of its own, `null` say. */
function parseError(text: string): Partial<ErrorBody> {
  try {
    return JSON.parse(text) ?? {};
  } catch {
    return {};
  }
}

/** How this browser shows up among the user's devices, such as `Chrome · macOS`. */
export function deviceName(): string {
  if (app) return `NextTodo App · ${app === "android" ? "Android" : app === "ios" ? "iOS" : app === "harmony" ? "HarmonyOS" : desktopOs}`;
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : tr("浏览器");
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} · ${os}` : browser;
}
