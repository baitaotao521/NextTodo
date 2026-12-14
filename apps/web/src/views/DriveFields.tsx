// A drive's settings as filled in: to sync local mode through (docs/local/drive.md#开启), or for a server
// to upload its backups to (docs/deploy.md#上传到网盘).

import { type ReactNode, useState } from "react";
import type { DriveConfig } from "../api/types/DriveConfig";
import type { DriveConfigView } from "../api/types/DriveConfigView";
import { Password, Seg } from "../ui/controls";
import { tr } from "../i18n";

type Kind = DriveConfig["kind"];

/** What the server said was wrong, and in which field. */
export type FieldError = { message: string; field?: string };

const JIANGUOYUN = "https://dav.jianguoyun.com/dav/";

/** The drive's host, or its bucket. */
export const driveHost = (d: DriveConfigView) => (d.kind === "webdav" ? new URL(d.url).host : d.bucket);

/** The fields, from `shown`, the settings the drive has, its password or key to be given again; or
 * blank, in `folder`. `error` marks its field, and typing clears it with `clear`. `kinds` picks WebDAV
 * or S3. */
export function useDriveFields(
  shown: DriveConfigView | undefined,
  folder: string,
  error: FieldError | null,
  clear: () => void,
): { config: DriveConfig; kinds: ReactNode; fields: ReactNode } {
  const [kind, setKind] = useState<Kind>(shown?.kind ?? "webdav");
  const [dav, setDav] = useState(shown?.kind === "webdav" ? { url: shown.url, user: shown.user, password: "" } : { url: JIANGUOYUN, user: "", password: "" });
  const [s3, setS3] = useState(
    shown?.kind === "s3"
      ? { endpoint: shown.endpoint, region: shown.region, bucket: shown.bucket, access_key: shown.access_key, secret_key: "", path_style: shown.path_style }
      : { endpoint: "", region: "", bucket: "", access_key: "", secret_key: "", path_style: false },
  );
  const [at, setAt] = useState(shown?.folder ?? folder);
  const field = (name: string, label: string, value: string, set: (v: string) => void, hint?: string, secret = false) => (
    <label className={`field${error?.field === name ? " error" : ""}`}>
      <span>
        {label} {hint && <span className="hint">{hint}</span>}
      </span>
      {secret ? (
        <Password autoComplete="off" value={value} onChange={(e) => (set(e.target.value), clear())} aria-invalid={error?.field === name} />
      ) : (
        <input
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          value={value}
          onChange={(e) => (set(e.target.value), clear())}
          aria-invalid={error?.field === name}
        />
      )}
    </label>
  );
  const kinds = (
    <div style={{ margin: "0 16px 14px" }}>
      <Seg<Kind>
        label={tr("网盘")}
        items={[
          ["webdav", "WebDAV"],
          ["s3", "S3"],
        ]}
        value={kind}
        onChange={setKind}
      />
    </div>
  );
  const fields = (
    <>
      {kind === "webdav" ? (
        <>
          {field("url", tr("地址"), dav.url, (url) => setDav({ ...dav, url }), tr("坚果云无需修改"))}
          {field("user", tr("用户名"), dav.user, (user) => setDav({ ...dav, user }))}
          {field("password", tr("密码"), dav.password, (password) => setDav({ ...dav, password }), tr("坚果云须使用应用密码"), true)}
        </>
      ) : (
        <>
          {field("endpoint", tr("接口地址"), s3.endpoint, (endpoint) => setS3({ ...s3, endpoint }), tr("如 https://s3.example.com"))}
          {field("region", tr("区域"), s3.region, (region) => setS3({ ...s3, region }), tr("不填为 us-east-1"))}
          {field("bucket", tr("存储桶"), s3.bucket, (bucket) => setS3({ ...s3, bucket }))}
          {field("access_key", "Access Key ID", s3.access_key, (access_key) => setS3({ ...s3, access_key }))}
          {field("secret_key", "Secret Access Key", s3.secret_key, (secret_key) => setS3({ ...s3, secret_key }), undefined, true)}
          <div className="field">
            <span>
              {tr("地址风格")} <span className="hint">{tr("MinIO 这类自建的选路径")}</span>
            </span>
            <Seg<"host" | "path">
              label={tr("地址风格")}
              items={[
                ["host", tr("虚拟主机")],
                ["path", tr("路径")],
              ]}
              value={s3.path_style ? "path" : "host"}
              onChange={(style) => setS3({ ...s3, path_style: style === "path" })}
            />
          </div>
        </>
      )}
      {field("folder", tr("文件夹", { context: "single" }), at, setAt, shown ? undefined : tr("不存在时新建"))}
    </>
  );
  const config: DriveConfig = kind === "webdav" ? { kind, ...dav, folder: at } : { kind, ...s3, folder: at };
  return { config, kinds, fields };
}
