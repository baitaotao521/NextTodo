import { common } from '@kit.AbilityKit';
import { fileIo as fs } from '@kit.CoreFileKit';

/** Which process runs this: the app's, or the widgets' extension's (docs/harmonyos.md#实现). Each writes its
 * own files only. */
export type Owner = 'app' | 'card';

/** What the widgets keep, the files of `widgets/` in the app's files, shared by the app's process and the
 * extension's, which nothing else connects. */
export class Files {
  static context: common.Context;
  static owner: Owner;

  /** Set up for the process: its context, and whose files it writes. */
  static use(context: common.Context, owner: Owner): void {
    Files.context = context;
    Files.owner = owner;
  }

  static dir(): string {
    return `${Files.context.filesDir}/widgets`;
  }
}

const path = (name: string): string => `${Files.dir()}/${name}.json`;

/** The file `name` as it was last written whole, if there is one. */
export function read<T>(name: string): T | undefined {
  return fs.accessSync(path(name)) ? JSON.parse(fs.readTextSync(path(name))) as T : undefined;
}

/** Writes the file `name`: first apart, then in its place, so that the other process reads it whole. */
export function write(name: string, value: Object): void {
  if (!fs.accessSync(Files.dir())) {
    fs.mkdirSync(Files.dir());
  }
  const temp = `${Files.dir()}/${name}.${Files.owner}.tmp`;
  const file = fs.openSync(temp, fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.TRUNC);
  try {
    fs.writeSync(file.fd, JSON.stringify(value));
  } finally {
    fs.closeSync(file);
  }
  fs.renameSync(temp, path(name));
}

export function remove(name: string): void {
  if (fs.accessSync(path(name))) {
    fs.unlinkSync(path(name));
  }
}

/** The names of the files starting with `prefix`, without it. */
export function named(prefix: string): string[] {
  if (!fs.accessSync(Files.dir())) {
    return [];
  }
  return fs.listFileSync(Files.dir()).filter((f) => f.startsWith(prefix) && f.endsWith('.json'))
    .map((f) => f.slice(prefix.length, -'.json'.length));
}
