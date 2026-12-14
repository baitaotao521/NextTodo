import { beforeEach, expect, test, vi } from "vitest";

/** What the server answers, by path; anything else is not there. */
const answers = new Map<string, unknown>();
let offline = false;

vi.mock("./api/http", () => ({
  app: "android",
  serverUrl: () => "http://192.168.1.5:7878",
  fetchServer: (path: string) =>
    offline ? Promise.reject(new TypeError("Failed to fetch")) : Promise.resolve(answers.has(path) ? Response.json(answers.get(path)) : new Response(null, { status: 404 })),
  api: vi.fn(),
}));

// The phone app's page.
vi.stubGlobal("location", { pathname: "/" });
const { MIN_SERVER, checkServer, tooOld } = await import("./server-update");

beforeEach(() => {
  answers.clear();
  offline = false;
});

test("a computer's version is the one it tells, and one too old keeps its data unopened", async () => {
  answers.set("/api/v1/version", { version: "0.1.600" });
  await checkServer({ now: true, latest: false });
  expect(tooOld()).toBe("0.1.600");
  answers.set("/api/v1/version", { version: MIN_SERVER });
  await checkServer({ now: true, latest: false });
  expect(tooOld()).toBeNull();
});

test("a server from before it told its version has the one of the desktop updates it serves", async () => {
  answers.set("/app/desktop.json", { version: "0.1.473" });
  await checkServer({ now: true, latest: false });
  expect(tooOld()).toBe("0.1.473");
});

test("offline, the version heard before still holds", async () => {
  answers.set("/api/v1/version", { version: "0.1.600" });
  await checkServer({ now: true, latest: false });
  offline = true;
  await checkServer({ now: true, latest: false });
  expect(tooOld()).toBe("0.1.600");
});
