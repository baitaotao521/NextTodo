interface ImportMetaEnv {
  /** The version of the release the web app is built for: see vite.config.ts. */
  readonly WEB_VERSION: string;
  /** Built otherwise than by deploy/build.sh: its version is package.json's, which says nothing. */
  readonly WEB_DEV: boolean;
}

/** Chromium's client hints, WebView2's on Windows, which the DOM library leaves out. */
interface Navigator {
  readonly userAgentData?: { getHighEntropyValues(hints: ["platformVersion"]): Promise<{ platformVersion: string }> };
}

/** A module as the code of a script of its own (vite.config.ts). */
declare module "*?script" {
  const code: string;
  export default code;
}
