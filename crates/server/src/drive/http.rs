//! What the WebDAV and S3 clients share: the HTTP client, and what a failed request means.

use std::io::ErrorKind;
use std::time::Duration;

use nexttodo_core::tr;
use quick_xml::events::BytesRef;
use ureq::Timeout;
use ureq::http::Response;

use super::remote::Failed;

/// The largest file read from a drive: a snapshot of a large database, gzipped.
const MAX_READ: u64 = 512 * 1024 * 1024;

/// How long a drive may take to answer a request, in seconds.
const ANSWER: u64 = 60;

/// A connection that broke off: the network, a proxy, or a gateway before the drive.
const CUT: [ErrorKind; 4] = [ErrorKind::ConnectionReset, ErrorKind::ConnectionAborted, ErrorKind::BrokenPipe, ErrorKind::UnexpectedEof];

pub(crate) fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .tls_config(crate::tls::ureq())
        .http_status_as_error(false)
        // WebDAV's MOVE, MKCOL and PROPFIND.
        .allow_non_standard_methods(true)
        // Every request goes to the drive the user gave, and nowhere it sends it on to.
        .max_redirects(0)
        // The commits read at once, each on a connection of its own.
        .max_idle_connections_per_host(super::AHEAD)
        .timeout_connect(Some(Duration::from_secs(15)))
        .timeout_recv_response(Some(Duration::from_secs(ANSWER)))
        .timeout_global(Some(Duration::from_secs(600)))
        .build()
        .into()
}

/// A request that got no answer. Only one that never reached the drive is known not to have done
/// anything.
pub(crate) fn transport(e: ureq::Error) -> Failed {
    tracing::warn!("drive request failed: {e}");
    match e {
        ureq::Error::HostNotFound => Failed::Unsent(tr!("无法解析网盘的地址，请检查地址")),
        ureq::Error::ConnectionFailed | ureq::Error::ConnectProxyFailed(_) | ureq::Error::Timeout(Timeout::Resolve | Timeout::Connect) => {
            Failed::Unsent(tr!("无法连接网盘"))
        }
        e if crate::tls::certificate(&e) => Failed::Unsent(tr!("网盘的 HTTPS 证书无效，请检查地址")),
        ureq::Error::BadUri(_) | ureq::Error::Http(_) | ureq::Error::RequireHttpsOnly(_) => Failed::Unsent(tr!("网盘的地址无效")),
        // Sent, and so maybe done, from here on.
        ureq::Error::Timeout(Timeout::RecvResponse) => Failed::Unknown(tr!("网盘 {{seconds}} 秒没有回应", seconds = ANSWER)),
        ureq::Error::Timeout(_) => Failed::Unknown(tr!("和网盘传输超时")),
        ureq::Error::Io(e) if CUT.contains(&e.kind()) => {
            Failed::Unknown(tr!("和网盘的连接断了，请检查网络和代理；网盘前面有网关或内网穿透的，看看它的日志"))
        }
        _ => Failed::Unknown(tr!("网盘无响应")),
    }
}

/// A request the drive answered with `status`, which is not what it should have: refused, so not
/// done, or failed on the drive's side, and maybe done.
pub(crate) fn refused(status: u16) -> Failed {
    match status {
        401 => Failed::Unsent(tr!("网盘身份验证失败（HTTP 401），请检查用户名、密码或密钥；坚果云须填写应用密码，而非登录密码")),
        // S3 says so of a wrong key too, Jianguoyun once the month's upload allowance is used up, and Qiniu
        // of most files from an account not yet verified.
        403 => Failed::Unsent(tr!(
            "网盘拒绝访问（HTTP 403），请检查密钥和账号对该文件夹的权限；也可能是网盘的流量或请求次数超出限额，或账号尚未实名认证"
        )),
        429 => Failed::Unsent(tr!("网盘暂时限制了请求")),
        // Jianguoyun says so of requests coming too often, and a proxy or tunnel of what is behind it
        // being down.
        503 => Failed::Unsent(tr!("网盘暂时不可用（HTTP 503）：可能是请求过于频繁，也可能是网盘或中间的代理、内网穿透出现问题")),
        // A gateway's: what is behind it may have done the request.
        502 | 504 => Failed::Unknown(tr!("网盘或中间的代理、内网穿透暂时出错（HTTP {{status}}）", status = status)),
        500.. => Failed::Unknown(tr!("网盘出错（HTTP {{status}}）", status = status)),
        _ => Failed::Unsent(tr!("网盘拒绝了请求（HTTP {{status}}）", status = status)),
    }
}

/// Folder `dir` as a path, ending in `/`; the drive's folder itself when empty.
pub(crate) fn folder(dir: &str) -> String {
    if dir.is_empty() { String::new() } else { format!("{dir}/") }
}

/// The whole body of `res`.
pub(crate) fn body(res: Response<ureq::Body>) -> Result<Vec<u8>, Failed> {
    res.into_body().with_config().limit(MAX_READ).read_to_vec().map_err(transport)
}

/// What a reference in XML text stands for: `&amp;` and the like, or a character by number. The text
/// around it comes apart from it, and is put together with it.
pub(crate) fn referred(r: &BytesRef) -> Result<String, Failed> {
    let unreadable = || Failed::Unknown(tr!("网盘的回复无法读取：XML 中有无法识别的引用"));
    if let Some(c) = r.resolve_char_ref().map_err(|_| unreadable())? {
        return Ok(c.to_string());
    }
    quick_xml::escape::resolve_predefined_entity(r).map(str::to_owned).ok_or_else(unreadable)
}

/// `s` as a part of a path or a query's value: all but the unreserved characters percent-encoded.
pub(crate) fn encode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => char::from(b).to_string(),
            b => format!("%{b:02X}"),
        })
        .collect()
}
