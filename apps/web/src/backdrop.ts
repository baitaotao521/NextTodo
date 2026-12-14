// The picture behind the glass theme (docs/ui/themes.md#玻璃), kept on this device alone: in a database of
// its own, apart from the accounts' copies (sync/persist.ts).

import { type DBSchema, openDB } from "idb";
import { UserError, tr } from "./i18n";

interface Look extends DBSchema {
  pictures: { key: "glass"; value: Blob };
}

const db = () => openDB<Look>("nexttodo-look", 1, { upgrade: (d) => void d.createObjectStore("pictures") });

/** The longest side it is kept at: enough for a large screen, and light to draw and blur. */
const SIDE = 2560;

/** Keeps `file` as the picture, no larger than it needs to be, unless `wanted` says, once it is ready, that
 * something else was chosen since. Fails, saying so, where this device can't show it. */
export async function keepPicture(file: Blob, wanted: () => boolean): Promise<void> {
  const image = await createImageBitmap(file).catch((e: unknown) => {
    if (e instanceof DOMException) throw new UserError(tr("这台设备无法显示该图片，请更换一张"));
    throw e;
  });
  const scale = Math.min(1, SIDE / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  const drawing = canvas.getContext("2d");
  if (!drawing) throw new Error("no 2d context for a new canvas");
  drawing.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const picture = await new Promise<Blob>((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error("the picture was not encoded"))), "image/jpeg", 0.9));
  const kept = await db();
  if (wanted()) await kept.put("pictures", picture, "glass");
}

/** The picture kept, if any. */
export const keptPicture = async () => (await db()).get("pictures", "glass");
