import { Want } from '@kit.AbilityKit';
import { uniformTypeDescriptor } from '@kit.ArkData';
import { BusinessError } from '@kit.BasicServicesKit';
import { fileIo as fs } from '@kit.CoreFileKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { systemShare } from '@kit.ShareKit';
import { Shell } from '../shell/Shell';
import { Args } from './Plugin';
import { words } from './Words';

/** Another app's share (docs/harmonyos.md#分享到-nexttodo), until the page takes it. */
let waiting: Want | undefined;

/** Keeps what another app shares by `want` for the page to take. */
export function keepShared(want: Want): void {
  waiting = want;
}

class SharedFile {
  path?: string;
  name?: string;
  type?: string;
  tooLarge?: boolean;
  error?: string;
}

class Taken {
  text?: string;
  files?: SharedFile[];
}

/** In the cache, the files shared, copied to be read by the page, each in a directory of its own: two
 * may have the same name. */
const sharedFiles = (): string => `${Shell.context.cacheDir}/shared`;

/** What another app shared, as `takeShared` in `apps/web/src/mobile.ts` has it: the text, and the files
 * copied, but for those larger than `max` allows, unless of the type `shrunk`; nothing else, or once taken. */
export async function takeShared(args: Args): Promise<Taken> {
  const want = waiting;
  waiting = undefined;
  if (want === undefined) {
    return new Taken();
  }
  const records = (await systemShare.getSharedData(want)).getRecords();
  const text: string[] = [];
  for (const r of records.filter((r) => r.uri === undefined)) {
    for (const t of [r.title, r.content]) {
      const trimmed = t?.trim() ?? '';
      if (trimmed !== '' && !text.includes(trimmed)) {
        text.push(trimmed);
      }
    }
  }
  if (fs.accessSync(sharedFiles())) {
    fs.rmdirSync(sharedFiles());
  }
  const files: SharedFile[] = [];
  const shared = records.filter((r) => r.uri !== undefined);
  for (let i = 0; i < shared.length; i++) {
    // Another app's file, gone or not to be read: the rest, and the text, still come.
    try {
      files.push(await copy(shared[i].uri as string, shared[i].utd, `${sharedFiles()}/${i}`, args['max'] as number, args['shrunk'] as string | undefined));
    } catch (e) {
      const cause = e as BusinessError;
      hilog.error(0, 'NextTodo', '%{public}d %{public}s', cause.code, cause.message);
      const say = words();
      const error = new SharedFile();
      error.error = say.getStringSync($r('app.string.failed_retry').id, say.getStringSync($r('app.string.reading_shared_file').id, i + 1));
      files.push(error);
    }
  }
  const taken = new Taken();
  taken.text = text.join('\n');
  taken.files = files;
  return taken;
}

/** Copies the file at `uri` into `dir`, up to `max` bytes unless it is of the type `shrunk`. */
async function copy(uri: string, utd: string, dir: string, max: number, shrunk?: string): Promise<SharedFile> {
  const name = decodeURIComponent(uri.substring(uri.lastIndexOf('/') + 1));
  const type = uniformTypeDescriptor.getTypeDescriptor(utd)?.mimeTypes[0] ?? '';
  const file = new SharedFile();
  file.name = name;
  const from = fs.openSync(uri, fs.OpenMode.READ_ONLY);
  try {
    if (type !== shrunk && fs.statSync(from.fd).size > max) {
      file.tooLarge = true;
      return file;
    }
    fs.mkdirSync(dir, true);
    file.path = `${dir}/${name}`;
    await fs.copyFile(from.fd, file.path);
  } finally {
    fs.closeSync(from);
  }
  file.type = type;
  return file;
}
