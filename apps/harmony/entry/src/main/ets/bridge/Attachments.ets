import { Want, wantConstant } from '@kit.AbilityKit';
import { uniformTypeDescriptor } from '@kit.ArkData';
import { buffer } from '@kit.ArkTS';
import { BusinessError } from '@kit.BasicServicesKit';
import { fileIo as fs, fileUri, picker } from '@kit.CoreFileKit';
import { systemShare } from '@kit.ShareKit';
import { Shell } from '../shell/Shell';
import { Args } from './Plugin';
import { fileName, Said } from './Server';
import { words } from './Words';

/** The system has no app for the file's type. */
const NO_APP = 16000019;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

class Saved {
  saved?: string;

  constructor(saved?: string) {
    this.saved = saved;
  }
}

/** In the cache, the attachments' files written to be opened or saved (docs/harmonyos.md#附件). */
const attachments = (): string => `${Shell.context.cacheDir}/attachments`;

/** The directory of the attachment `args` names: its id, read as one, a single part of the path
 * whatever the page sends. */
function directory(args: Args): string {
  const id = args['id'] as string;
  if (!UUID.test(id)) {
    throw new Error(`not an attachment id: ${id}`);
  }
  return `${attachments()}/${id}`;
}

/** Its file, under the name the attachment goes by. */
const attachment = (args: Args): string => `${directory(args)}/${fileName(args['name'] as string)}`;

/** The attachments opened in the last run go as the app starts. */
export function forgetAttachments(): void {
  if (fs.accessSync(attachments())) {
    fs.rmdirSync(attachments());
  }
}

/** Writes the `first` piece of an attachment's file, or the next, base64 `data`: the bridge takes no
 * whole file (docs/android.md#附件). Beside the file until the `last`, which puts it in place whole: an
 * app reading the file never gets part of it. */
export function writeAttachment(args: Args): void {
  const file = attachment(args);
  const part = `${directory(args)}.part`;
  const data = buffer.from(args['data'] as string, 'base64').buffer;
  if (args['first'] as boolean) {
    fs.mkdirSync(directory(args), true);
  }
  const out = fs.openSync(part, fs.OpenMode.WRITE_ONLY | fs.OpenMode.CREATE | (args['first'] as boolean ? fs.OpenMode.TRUNC : fs.OpenMode.APPEND));
  try {
    fs.writeSync(out.fd, data);
  } finally {
    fs.closeSync(out);
  }
  if (args['last'] as boolean) {
    fs.renameSync(part, file);
  }
}

/** Hands the file written to an app for its `type`, allowed to read it. */
export async function openAttachment(args: Args): Promise<void> {
  const want: Want = {
    action: 'ohos.want.action.viewData',
    uri: fileUri.getUriFromPath(attachment(args)),
    type: args['type'] as string,
    flags: wantConstant.Flags.FLAG_AUTH_READ_URI_PERMISSION,
  };
  try {
    await Shell.context.startAbility(want);
  } catch (e) {
    if ((e as BusinessError).code === NO_APP) {
      throw new Said(words().getStringSync($r('app.string.no_app_for_file').id));
    }
    throw e as Error;
  }
}

/** Offers what a plugin shares (docs/design/plugins/runtime.md#这台设备), its `text` under its `title` or the files written
 * (`files`, each as `writeAttachment` had it), to the apps that take them, in the system's sheet: ArkWeb has no Web
 * Share. The page sends some text or files, not both: several go in batch mode, which takes files alone. Answers as the
 * sheet goes, shared or not. */
export async function share(args: Args): Promise<void> {
  const files = args['files'] as Args[];
  const records: systemShare.SharedRecord[] = files.length ? files.map((f): systemShare.SharedRecord => ({
    utd: uniformTypeDescriptor.getUniformDataTypeByMIMEType(f['type'] as string),
    uri: fileUri.getUriFromPath(attachment(f)),
  })) : [{ utd: uniformTypeDescriptor.UniformDataType.PLAIN_TEXT, content: args['text'] as string, title: args['title'] as string | undefined }];
  const data = new systemShare.SharedData(records[0]);
  records.slice(1).forEach((r) => data.addRecord(r));
  const controller = new systemShare.ShareController(data);
  const gone = new Promise<void>((resolve) => controller.on('dismiss', () => resolve()));
  await controller.show(Shell.context, { selectionMode: files.length > 1 ? systemShare.SelectionMode.BATCH : systemShare.SelectionMode.SINGLE });
  await gone;
}

/** Asks where to save the file written, offering its name, and copies it there: `saved`, the file's
 * name, or nothing when the user cancelled. */
export async function saveAttachment(args: Args): Promise<Saved> {
  const file = attachment(args);
  const options = new picker.DocumentSaveOptions();
  options.newFileNames = [fileName(args['name'] as string)];
  const picked = await new picker.DocumentViewPicker(Shell.context).save(options);
  if (picked.length === 0) {
    return new Saved();
  }
  const to = picked[0];
  const out = fs.openSync(to, fs.OpenMode.WRITE_ONLY | fs.OpenMode.TRUNC);
  try {
    await fs.copyFile(file, out.fd);
  } finally {
    fs.closeSync(out);
  }
  return new Saved(decodeURIComponent(to.substring(to.lastIndexOf('/') + 1)));
}
