// A plugin's package as NextTodo keeps it: a zip whose files are stored as they are, the server having
// checked and packed it again so (docs/design/plugins/install.md). Read without unpacking anything.

import { ApiError } from "../api/http";
import type { FileId } from "../api/types/FileId";
import type { Session } from "../session";
import type { Files } from "../sync/files";

/** The files in `zip`, by their paths, each on its own: one handed to a frame takes nothing else along. */
function unpack(zip: Uint8Array<ArrayBuffer>): Map<string, Uint8Array<ArrayBuffer>> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  // As the server wrote them: a name starting with a byte order mark is another name.
  const names = new TextDecoder("utf-8", { ignoreBOM: true });
  const out = new Map<string, Uint8Array<ArrayBuffer>>();
  // Each file's local header, then the file: up to the central directory, which says nothing more.
  for (let at = 0; at + 30 <= zip.length && view.getUint32(at, true) === 0x04034b50; ) {
    const size = view.getUint32(at + 18, true);
    const nameLength = view.getUint16(at + 26, true);
    const start = at + 30 + nameLength + view.getUint16(at + 28, true);
    out.set(names.decode(zip.subarray(at + 30, at + 30 + nameLength)), zip.slice(start, start + size));
    at = start + size;
  }
  return out;
}

/** Each package's files, read once for all its frames; read again after failing, offline say. */
const unpacked = new Map<FileId, Promise<Map<string, Uint8Array<ArrayBuffer>>>>();
export function packageFiles(files: Files, file: FileId) {
  let found = unpacked.get(file);
  if (!found) {
    found = files.blob({ file, type: "application/zip" }).then(async (b) => unpack(new Uint8Array(await b.arrayBuffer())));
    found.catch(() => unpacked.delete(file));
    unpacked.set(file, found);
  }
  return found;
}

/** Hands `path` in package `file` to `got` once it is read, none when the package has no such file; read again
 * as the server can be reached again, should the package not have been kept here then. Until what it gives is
 * called. */
export function readPackage(session: Session, file: FileId, path: string, got: (bytes: Uint8Array<ArrayBuffer> | undefined) => void) {
  let live = true;
  let reading = false;
  // Once each time the server is reached: a read failing then, started before say, is tried once more.
  let retried = false;
  const read = () => {
    if (reading) return;
    reading = true;
    void packageFiles(session.files, file).then(
      (all) => {
        unwatch();
        if (live) got(all.get(path));
      },
      (e: unknown) => {
        reading = false;
        if (!(e instanceof ApiError)) throw e;
        if (live && session.connection === "online" && !retried) {
          retried = true;
          read();
        }
      },
    );
  };
  const unwatch = session.watchConnection(() => {
    if (session.connection !== "online") return;
    retried = false;
    read();
  });
  read();
  return () => {
    live = false;
    unwatch();
  };
}
