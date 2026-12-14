// What crates/harmony gives the app, as its `#[napi]` functions are named in JavaScript.
export interface Started {
  kind: 'Started';
  url: string;
  user: string;
  epoch: string;
}
export interface Failed {
  kind: 'Failed';
  error: string;
  locked: boolean;
}
export const start: (dir: string) => Promise<Started | Failed>;
export const session: () => Promise<string>;
export const pull: (waitMs: number) => Promise<void>;
export const backup: (to: string) => Promise<void>;
export const prepare: (dir: string, from: string) => Promise<void>;
export const commit: (dir: string) => void;
export const fileName: (name: string) => string;
export const speak: (language: string) => void;
