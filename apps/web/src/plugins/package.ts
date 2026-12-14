// A plugin's package as NextTodo keeps it: a zip whose files are stored as they are, the server having
// checked and packed it again so (docs/design/plugins.md#安装和更新). Read without unpacking anything.

/** The files in `zip`, by their paths. */
export function files(zip: Uint8Array<ArrayBuffer>): Map<string, Uint8Array<ArrayBuffer>> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const names = new TextDecoder();
  const out = new Map<string, Uint8Array<ArrayBuffer>>();
  // Each file's local header, then the file: up to the central directory, which says nothing more.
  for (let at = 0; at + 30 <= zip.length && view.getUint32(at, true) === 0x04034b50; ) {
    const size = view.getUint32(at + 18, true);
    const nameLength = view.getUint16(at + 26, true);
    const start = at + 30 + nameLength + view.getUint16(at + 28, true);
    out.set(names.decode(zip.subarray(at + 30, at + 30 + nameLength)), zip.subarray(start, start + size));
    at = start + size;
  }
  return out;
}
