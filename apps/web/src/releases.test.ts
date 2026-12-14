import { beforeEach, expect, test, vi } from "vitest";
import { latestFile, latestVersion, mirrors } from "./releases";

const GITHUB_LATEST = "https://api.github.com/repos/JunieXD/NextTodo/releases/latest";
const ATOMGIT_LATEST = "https://api.atomgit.com/api/v5/repos/JunieXD/NextTodo/releases/latest";
const GITHUB_FILE = "https://github.com/JunieXD/NextTodo/releases/latest/download/android.json";
const ATOMGIT_FILE = "https://atomgit.com/JunieXD/NextTodo/releases/download/v0.1.700/android.json";

/** What each address answers, as JSON; `never` for one that never does. Others are out of reach. */
const answers = new Map<string, unknown>();
const asked: string[] = [];
vi.stubGlobal("fetch", (url: string) => {
  asked.push(url);
  if (answers.get(url) === "never") return new Promise(() => {});
  return answers.has(url) ? Promise.resolve(Response.json(answers.get(url))) : Promise.reject(new TypeError("Failed to fetch"));
});

const read = async (url: string) => (await fetch(url)).json();

beforeEach(() => {
  answers.clear();
  asked.length = 0;
  localStorage.clear();
});

test("GitHub out of reach, the latest release comes from AtomGit, which is asked first from then on", async () => {
  answers.set(ATOMGIT_LATEST, { tag_name: "v0.1.700" });
  answers.set(ATOMGIT_FILE, { versionName: "0.1.700" });
  expect(await latestFile("android.json", read)).toEqual({ versionName: "0.1.700" });
  expect(asked).toEqual([GITHUB_FILE, ATOMGIT_LATEST, ATOMGIT_FILE]);
  expect(mirrors()).toEqual(["atomgit", "github"]);

  // AtomGit gone, GitHub back: GitHub again, and first after.
  answers.clear();
  answers.set(GITHUB_FILE, { versionName: "0.1.701" });
  asked.length = 0;
  expect(await latestFile("android.json", read)).toEqual({ versionName: "0.1.701" });
  expect(asked).toEqual([ATOMGIT_LATEST, GITHUB_FILE]);
  expect(mirrors()).toEqual(["github", "atomgit"]);
});

test("a place that takes over 10 s gives way to the other", async () => {
  vi.useFakeTimers();
  answers.set(GITHUB_LATEST, "never");
  answers.set(ATOMGIT_LATEST, { tag_name: "v0.1.700" });
  const version = latestVersion();
  await vi.advanceTimersByTimeAsync(9_999);
  expect(asked).toEqual([GITHUB_LATEST]);
  await vi.advanceTimersByTimeAsync(1);
  expect(await version).toBe("0.1.700");
  vi.useRealTimers();
});

test("neither answering, it fails, and GitHub stays first", async () => {
  await expect(latestVersion()).rejects.toThrow();
  expect(asked).toEqual([GITHUB_LATEST, ATOMGIT_LATEST]);
  expect(mirrors()).toEqual(["github", "atomgit"]);
});
