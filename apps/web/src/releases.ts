// The latest release, for what takes its updates from it rather than from a server (docs/design/updates.md#下载源):
// from GitHub, or from its mirror on AtomGit when GitHub is slow or out of reach. The place that last
// answered is asked first.

/** A release's files on GitHub, as the manifests name them. */
export const GITHUB = "https://github.com/JunieXD/NextTodo/releases";
/** The same files on AtomGit, under the same paths. */
const ATOMGIT = "https://atomgit.com/JunieXD/NextTodo/releases";
/** The latest release's tag, from APIs that allow any origin. AtomGit has no address for the latest
 * release's files, and answers a page where there is no file. */
const LATEST = { github: "https://api.github.com/repos/JunieXD/NextTodo/releases/latest", atomgit: "https://api.atomgit.com/api/v5/repos/JunieXD/NextTodo/releases/latest" };

export type Mirror = keyof typeof LATEST;

const KEPT = "nexttodo.releasesFrom";

/** Where to ask, the place that answered last first. */
export const mirrors = (): Mirror[] => (localStorage.getItem(KEPT) === "atomgit" ? ["atomgit", "github"] : ["github", "atomgit"]);

/** Notes that `m` answered, to ask it first next time. */
export const keep = (m: Mirror) => localStorage.setItem(KEPT, m);

/** `url`, a file of a release on GitHub, on `m`. */
export const on = (url: string, m: Mirror) => (m === "atomgit" ? url.replace(GITHUB, ATOMGIT) : url);

/** How long a place may take to answer before the other is asked. */
const PATIENCE_MS = 10_000;

/** The first answer of `ask` from either place, each given `PATIENCE_MS`; the other's failure when
 * neither answers. */
async function first<T>(ask: (m: Mirror) => Promise<T>): Promise<T> {
  const [m, other] = mirrors();
  try {
    return await answered(m, ask);
  } catch (e) {
    console.warn(`the latest release not had from ${m}`, e);
    return answered(other, ask);
  }
}

async function answered<T>(m: Mirror, ask: (m: Mirror) => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // A promise rather than a signal: the apps' `fetch` (CapacitorHttp) does not take one.
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`${m} took over ${PATIENCE_MS} ms`)), PATIENCE_MS)));
  try {
    const value = await Promise.race([ask(m), late]);
    keep(m);
    return value;
  } finally {
    clearTimeout(timer);
  }
}

async function tag(m: Mirror): Promise<string> {
  const r = await fetch(LATEST[m]);
  if (!r.ok) throw new Error(`${r.url}：${r.status}`);
  return ((await r.json()) as { tag_name: string }).tag_name;
}

/** The latest release's version: `0.1.212`. */
export const latestVersion = () => first(async (m) => (await tag(m)).replace(/^v/, ""));

/** The file `name` of the latest release, as `read` reads it from its address: GitHub's takes it
 * there, AtomGit's is under the latest release's tag. */
export const latestFile = <T>(name: string, read: (url: string) => Promise<T>) =>
  first(async (m) => read(m === "github" ? `${GITHUB}/latest/download/${name}` : `${ATOMGIT}/download/${await tag(m)}/${name}`));
