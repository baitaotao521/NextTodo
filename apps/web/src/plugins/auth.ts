// A plugin signing in on another site (docs/design/plugins/runtime.md#登录别的网站): the site's sign-in page opened by way of
// the website's callback page, which takes what the site sends back to the page that asked, by its `state`.

import { app } from "../api/http";
import { AUTH_REDIRECT } from "./api";

/** What a page of the web app hears the result on from its `oauth.html` (apps/web/public/oauth.html). */
const CHANNEL = "nexttodo-oauth";
const WAIT_MS = 10 * 60_000;

/** The sign-ins waited on in this page, by their `state`. */
const waiting = new Map<string, (answer: Record<string, string> | null) => void>();

/** Hands what a site sent back to the sign-in it is for; none waits for one this page didn't start. Whether
 * one did. */
export function signedIn(params: URLSearchParams): boolean {
  const state = params.get("state");
  const done = state && waiting.get(state);
  if (!done) return false;
  params.delete("state");
  done(Object.fromEntries(params));
  return true;
}

// From `oauth.html`: the query the site sent, as a string; told back once taken, for it to say so.
const channel = new BroadcastChannel(CHANNEL);
channel.addEventListener("message", (e: MessageEvent<string>) => {
  const result = new URLSearchParams(e.data);
  const state = result.get("state");
  if (signedIn(result)) channel.postMessage(`got ${state}`);
});

/** A `state` no one can guess; `crypto.randomUUID` is only in secure contexts, which a server over plain HTTP isn't. */
const nonce = () => [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Where the callback page (apps/site/public/oauth/) comes back to: the app, or the web app's `oauth.html`. */
const back = () => (app ? "nexttodo://oauth" : new URL(`${import.meta.env.BASE_URL}oauth.html`, location.origin).href);

/** Opens `url`, a site's authorization address, in the system's browser (a new tab on the web), by way of the
 * callback page, which comes back to this app. What the site sends back, `state` left out; `null` once `stop` is
 * aborted or after 10 minutes. */
export function signIn(url: URL, stop: AbortSignal): Promise<Record<string, string> | null> {
  const state = nonce();
  url.searchParams.set("state", state);
  return new Promise((resolve) => {
    const end = (answer: Record<string, string> | null) => {
      waiting.delete(state);
      clearTimeout(timer);
      stop.removeEventListener("abort", ended);
      resolve(answer);
    };
    const ended = () => end(null);
    const timer = setTimeout(ended, WAIT_MS);
    stop.addEventListener("abort", ended);
    waiting.set(state, end);
    window.open(`${AUTH_REDIRECT}#${new URLSearchParams({ go: url.href, to: back() })}`, "_blank", "noopener");
  });
}
