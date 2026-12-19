import { expect, test } from "vitest";
import { ApiError } from "../api/http";
import type { Session } from "../session";
import { readPackage } from "./package";

/** A session offline, its package requests answered by hand, and how to have it reach the server again. */
function offline() {
  const requests: { resolve(b: Blob): void; reject(e: unknown): void }[] = [];
  const watchers = new Set<() => void>();
  const session = {
    connection: "offline",
    files: { blob: () => new Promise<Blob>((resolve, reject) => requests.push({ resolve, reject })) },
    watchConnection: (w: () => void) => (watchers.add(w), () => watchers.delete(w)),
  };
  const online = () => {
    session.connection = "online";
    for (const w of watchers) w();
  };
  return { session: session as unknown as Session, requests, watchers, online };
}

const settled = () => new Promise((r) => setTimeout(r));
const failed = new ApiError(0, "offline", "offline");

test("a package read failing once the server is reached again, started before, is read again for each that waits on it, and once read, no more", async () => {
  const { session, requests, watchers, online } = offline();
  const got: string[] = [];
  readPackage(session, "019a4b2c-0000-7000-8000-000000000091", "sound.wav", () => got.push("sound"));
  online();
  readPackage(session, "019a4b2c-0000-7000-8000-000000000091", "README.md", () => got.push("readme"));
  requests[0].reject(failed);
  await settled();
  expect(requests).toHaveLength(2);
  requests[1].resolve(new Blob([]));
  await settled();
  expect(got.sort()).toEqual(["readme", "sound"]);
  expect(watchers.size).toBe(0);
});

/** A zip of `files` stored as they are, as the server packs them. */
function zip(files: Record<string, string>) {
  const parts = Object.entries(files).flatMap(([name, text]) => {
    const [path, data] = [new TextEncoder().encode(name), new TextEncoder().encode(text)];
    const header = new DataView(new ArrayBuffer(30));
    header.setUint32(0, 0x04034b50, true);
    header.setUint32(18, data.length, true);
    header.setUint16(26, path.length, true);
    return [new Uint8Array(header.buffer), path, data];
  });
  return new Blob(parts);
}

test("a file read from a package holds that file alone, for a frame it is posted to to see no other", async () => {
  const { session, requests } = offline();
  let font: Uint8Array | undefined;
  readPackage(session, "019a4b2c-0000-7000-8000-000000000093", "font.woff2", (bytes) => (font = bytes));
  requests[0].resolve(zip({ "plugin.json": "{}", "font.woff2": "wOF2 font", "private.jpg": "a picture of their own" }));
  await settled();
  expect(new TextDecoder().decode(font)).toBe("wOF2 font");
  expect(font!.buffer.byteLength).toBe(9);
});

test("a file whose name starts with a byte order mark is a file of its own, not the one named without it", async () => {
  const { session, requests } = offline();
  let page: Uint8Array | undefined;
  readPackage(session, "019a4b2c-0000-7000-8000-000000000094", "page.html", (bytes) => (page = bytes));
  requests[0].resolve(zip({ "page.html": "the page checked", "\uFEFFpage.html": "another file" }));
  await settled();
  expect(new TextDecoder().decode(page)).toBe("the page checked");
});

test("a package read given up on is not tried again", async () => {
  const { session, requests, online } = offline();
  const stop = readPackage(session, "019a4b2c-0000-7000-8000-000000000092", "sound.wav", () => {});
  online();
  stop();
  requests[0].reject(failed);
  await settled();
  expect(requests).toHaveLength(1);
});
