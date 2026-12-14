//! The providers' APIs from a server or an app: over ureq, on a blocking thread.

use std::io::{BufRead, BufReader, ErrorKind, Read};
use std::net::IpAddr;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use nexttodo_core::tr;
use ureq::http::Uri;
use ureq::unversioned::resolver::{DefaultResolver, ResolvedSocketAddrs, Resolver};
use ureq::unversioned::transport::{DefaultConnector, NextTimeout};

#[cfg(test)]
use super::Format;
use super::{
    Api, Calling, Config, Endpoint, Failure, LIST_TIMEOUT, MAX_ERROR, MAX_STREAM, Prompt, Reply, Stream, body, kept, listed, read_whole,
    refused,
};
use crate::rt::Instant;

/// The API at the address the user gives: no redirects, and only so much read back.
#[derive(Clone)]
pub struct Http {
    /// Public addresses over HTTPS only, on a server: several people use it, and none of them is to
    /// reach into the network it runs in. Not where its administrator allows that in its settings, for
    /// a model on that network, which change it meanwhile; nor in local mode, where the device's user
    /// is the only one, and a proxy there may give every name an address of its own (fake-ip, in
    /// `198.18.0.0/15`).
    pub public_only: Arc<AtomicBool>,
}

/// IPv4 blocks not reachable from anywhere, from IANA's special-purpose registry: address and
/// prefix length. Multicast and the reserved 240.0.0.0/4, the broadcast address in it, close it.
const V4_NOT_PUBLIC: [([u8; 4], u32); 15] = [
    ([0, 0, 0, 0], 8),
    ([10, 0, 0, 0], 8),
    ([100, 64, 0, 0], 10),
    ([127, 0, 0, 0], 8),
    ([169, 254, 0, 0], 16),
    ([172, 16, 0, 0], 12),
    ([192, 0, 0, 0], 24),
    ([192, 0, 2, 0], 24),
    ([192, 88, 99, 0], 24),
    ([192, 168, 0, 0], 16),
    ([198, 18, 0, 0], 15),
    ([198, 51, 100, 0], 24),
    ([203, 0, 113, 0], 24),
    ([224, 0, 0, 0], 4),
    ([240, 0, 0, 0], 4),
];

/// Whether `ip` is reachable from anywhere, not only from the server or its network. IPv6 has to
/// be global unicast (`2000::/3`), outside the blocks in it set aside for protocols (`2001::/23`),
/// documentation (`2001:db8::/32`, `3fff::/20`) and 6to4 (`2002::/16`), which may lead to IPv4 ones.
fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let n = u32::from(v4);
            !V4_NOT_PUBLIC.iter().any(|&(block, len)| n >> (32 - len) == u32::from_be_bytes(block) >> (32 - len))
        }
        IpAddr::V6(v6) => match (v6.to_ipv4_mapped(), v6.segments()) {
            (Some(v4), _) => public(v4.into()),
            (None, [a, b, ..]) => {
                a & 0xe000 == 0x2000 && !(a == 0x2001 && (b < 0x200 || b == 0xdb8)) && a != 0x2002 && !(a == 0x3fff && b < 0x1000)
            }
        },
    }
}

fn not_public() -> String {
    tr!("接口地址不是公网地址，服务器不会访问；内网地址须由服务器管理员放行")
}

fn not_https() -> String {
    tr!("服务器仅访问 https:// 的接口地址；内网地址须由服务器管理员放行")
}

/// Resolves names as usual and, told to, keeps only public addresses, whatever a name resolves to.
/// The connection goes to the addresses kept, so a name resolving differently later changes nothing.
#[derive(Debug)]
struct Addresses {
    names: DefaultResolver,
    public_only: bool,
}

impl Resolver for Addresses {
    fn resolve(&self, uri: &Uri, config: &ureq::config::Config, timeout: NextTimeout) -> Result<ResolvedSocketAddrs, ureq::Error> {
        let mut kept = self.empty();
        for addr in self.names.resolve(uri, config, timeout)?.iter().filter(|a| !self.public_only || public(a.ip())) {
            kept.push(*addr);
        }
        if kept.is_empty() {
            return Err(ureq::Error::Io(std::io::Error::new(ErrorKind::PermissionDenied, not_public())));
        }
        Ok(kept)
    }
}

fn agent(timeout: Duration, public_only: bool) -> ureq::Agent {
    let config = ureq::Agent::config_builder()
        .tls_config(crate::tls::ureq())
        .https_only(public_only)
        // It connects itself, so that the addresses are the ones checked.
        .proxy(None)
        .max_redirects(0)
        .http_status_as_error(false)
        .timeout_global(Some(timeout))
        .build();
    ureq::Agent::with_parts(config, DefaultConnector::default(), Addresses { names: DefaultResolver::default(), public_only })
}

/// Why the API could not be reached, in words for the user. The network's own go to the log, where
/// they help: to the user they mean little.
fn transport(e: ureq::Error) -> Failure {
    Failure::new(match e {
        ureq::Error::Timeout(_) => tr!("接口超时，请稍后重试"),
        ureq::Error::BodyExceedsLimit(_) => tr!("接口的回复过长"),
        ureq::Error::Io(e) if e.kind() == ErrorKind::PermissionDenied => not_public(),
        ureq::Error::RequireHttpsOnly(_) => not_https(),
        ureq::Error::HostNotFound => tr!("无法解析接口地址的域名，请检查接口地址"),
        e if crate::tls::certificate(&e) => {
            tracing::warn!("can't reach the API: {e}");
            tr!("接口的 HTTPS 证书无效，请检查接口地址")
        }
        e => {
            tracing::warn!("can't reach the API: {e}");
            tr!("无法连接接口，请检查接口地址和网络")
        }
    })
}

/// The answer cut off as it came, in words for the user as `transport` has them: ureq gives its own errors
/// there, its time limit's too, inside an IO one, which it takes back out.
fn cut_off(e: std::io::Error) -> Failure {
    transport(e.into())
}

/// What a stream of server-sent events adds up to, begun at `began`, and what it took, cut off or not.
#[cfg(test)]
pub(super) fn read_stream(reader: impl BufRead, format: Format, began: Instant) -> Result<Reply, Failure> {
    read_stream_with(reader, Stream::new(format, began))
}

/// The same, as `stream` is set up: with its pieces sent on, say.
fn read_stream_with(reader: impl BufRead, mut stream: Stream) -> Result<Reply, Failure> {
    let ended = reader
        .lines()
        .find_map(|line| match line {
            Ok(line) => stream.read(&line),
            Err(e) => Some(Err(cut_off(e))),
        })
        .unwrap_or_else(|| stream.ended());
    stream.reply(ended)
}

/// `request`, given the time it has, made again once should the connection be dropped before an answer
/// begins, as the APIs' own SDKs do: some networks cut a new connection now and then
/// (docs/ai.md#模型配置). Both within `timeout`.
fn once_more<T>(timeout: Duration, request: impl Fn(Duration) -> Result<T, ureq::Error>) -> Result<T, ureq::Error> {
    let deadline = Instant::now() + timeout;
    let left = || deadline.saturating_duration_since(Instant::now());
    match request(timeout) {
        Err(ureq::Error::Io(e))
            if matches!(
                e.kind(),
                ErrorKind::ConnectionReset | ErrorKind::ConnectionAborted | ErrorKind::UnexpectedEof | ErrorKind::BrokenPipe
            ) =>
        {
            tracing::warn!("the model's API dropped the connection, trying once more: {e}");
            std::thread::sleep(Duration::from_millis(500).min(left()));
            request(left())
        }
        r => r,
    }
}

impl Http {
    /// One that goes by `public_only` and no setting.
    pub fn new(public_only: bool) -> Self {
        Http { public_only: Arc::new(AtomicBool::new(public_only)) }
    }

    fn accepted(res: ureq::http::Response<ureq::Body>) -> Result<ureq::Body, Failure> {
        let status = res.status().as_u16();
        let mut body = res.into_body();
        if (200..300).contains(&status) {
            return Ok(body);
        }
        let text = body.with_config().limit(MAX_ERROR).lossy_utf8(true).read_to_string().unwrap_or_default();
        Err(refused(status, &text))
    }

    fn answer(&self, c: &Config, prompt: &Prompt, json: bool, timeout: Duration) -> Result<Reply, Failure> {
        self.answer_with(c, prompt, json, timeout, None)
    }

    fn answer_stream(
        &self,
        c: &Config,
        prompt: &Prompt,
        json: bool,
        timeout: Duration,
        pieces: tokio::sync::mpsc::UnboundedSender<String>,
    ) -> Result<Reply, Failure> {
        self.answer_with(c, prompt, json, timeout, Some(pieces))
    }

    fn answer_with(
        &self,
        c: &Config,
        prompt: &Prompt,
        json: bool,
        timeout: Duration,
        pieces: Option<tokio::sync::mpsc::UnboundedSender<String>>,
    ) -> Result<Reply, Failure> {
        let p = c.check().map_err(Failure::new)?;
        let began = Instant::now();
        let (url, body) = (c.endpoint().url(c.format.path()), body(c, p, prompt, json).to_string());
        let res = once_more(timeout, |left| {
            agent(left, self.public_only.load(Ordering::Relaxed))
                .post(&url)
                .header("Authorization", format!("Bearer {}", c.api_key))
                .content_type("application/json")
                .send(&body)
        })
        .map_err(transport)?;
        let body = Self::accepted(res)?;
        let streamed = body.mime_type() == Some("text/event-stream");
        let reader = body.into_with_config().limit(MAX_STREAM).reader();
        if streamed {
            let mut stream = Stream::new(c.format, began);
            if let Some(pieces) = pieces {
                stream = stream.to(pieces);
            }
            return kept(read_stream_with(BufReader::new(reader), stream)?);
        }
        let mut text = String::new();
        BufReader::new(reader).read_to_string(&mut text).map_err(cut_off)?;
        let reply = kept(read_whole(&text)?)?;
        if let Some(pieces) = pieces {
            let _ = pieces.send(reply.text.clone());
        }
        Ok(reply)
    }

    fn list(&self, e: Endpoint) -> Result<Vec<String>, Failure> {
        let res = once_more(LIST_TIMEOUT, |left| {
            agent(left, self.public_only.load(Ordering::Relaxed))
                .get(e.url("/models"))
                .header("Authorization", format!("Bearer {}", e.api_key))
                .call()
        })
        .map_err(transport)?;
        listed(&Self::accepted(res)?.with_config().limit(MAX_ERROR * 16).read_to_string().map_err(transport)?)
    }

    /// Posts JSON `body` to `url` with `headers`, a bot's, a Webhook or QQ's (docs/design/push.md), within
    /// `timeout`, once: a message is not to go twice. The status, and the answer, as long as an error's,
    /// or why it was not read; or why the request was not made, for the user.
    #[cfg(feature = "mail")]
    pub(crate) fn post_json(&self, url: &str, headers: &[(&str, &str)], body: &str, timeout: Duration) -> Result<Answered, String> {
        let mut req = agent(timeout, self.public_only.load(Ordering::Relaxed)).post(url).content_type("application/json");
        for &(name, value) in headers {
            req = req.header(name, value);
        }
        Self::read(req.send(body))
    }

    /// As `post_json`, a GET.
    #[cfg(feature = "mail")]
    pub(crate) fn get_json(&self, url: &str, headers: &[(&str, &str)], timeout: Duration) -> Result<Answered, String> {
        let mut req = agent(timeout, self.public_only.load(Ordering::Relaxed)).get(url);
        for &(name, value) in headers {
            req = req.header(name, value);
        }
        Self::read(req.call())
    }

    #[cfg(feature = "mail")]
    fn read(res: Result<ureq::http::Response<ureq::Body>, ureq::Error>) -> Result<Answered, String> {
        let res = res.map_err(|e| transport(e).message)?;
        let status = res.status().as_u16();
        let text = res.into_body().with_config().limit(MAX_ERROR).lossy_utf8(true).read_to_string();
        Ok((status, text.map_err(|e| transport(e).message)))
    }
}

/// What a request was answered: the status, and the answer, or why it was not read.
#[cfg(feature = "mail")]
pub(crate) type Answered = (u16, Result<String, String>);

impl Api for Http {
    fn chat(&self, c: Config, prompt: Prompt, json: bool, timeout: Duration) -> Calling<'_, Reply> {
        let http = self.clone();
        Box::pin(async move {
            crate::spawn_blocking(move || http.answer(&c, &prompt, json, timeout).map_err(|f| f.without(&c.api_key)))
                .await
                .expect("chat task panicked")
        })
    }

    fn chat_stream(
        &self,
        c: Config,
        prompt: Prompt,
        json: bool,
        timeout: Duration,
        pieces: tokio::sync::mpsc::UnboundedSender<String>,
    ) -> Calling<'_, Reply> {
        let http = self.clone();
        Box::pin(async move {
            crate::spawn_blocking(move || http.answer_stream(&c, &prompt, json, timeout, pieces).map_err(|f| f.without(&c.api_key)))
                .await
                .expect("chat task panicked")
        })
    }

    fn models(&self, base_url: String, api_key: String) -> Calling<'_, Vec<String>> {
        let http = self.clone();
        Box::pin(async move {
            crate::spawn_blocking(move || http.list(Endpoint { base_url: &base_url, api_key: &api_key }).map_err(|f| f.without(&api_key)))
                .await
                .expect("models task panicked")
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    #[tokio::test]
    async fn only_public_addresses_are_called() {
        let public_ones =
            ["8.8.8.8", "1.1.1.1", "172.32.0.1", "100.128.0.1", "223.255.255.255", "2606:4700::1111", "2001:4860::8888", "::ffff:1.1.1.1"];
        for ip in public_ones {
            assert!(public(ip.parse().unwrap()), "{ip}");
        }
        let private = [
            "127.0.0.1",
            "10.1.2.3",
            "172.17.0.1",
            "172.31.255.255",
            "192.168.1.1",
            "169.254.169.254",
            "100.100.1.1",
            "0.0.0.0",
            "198.18.0.1",
            "198.19.255.255",
            "192.0.2.1",
            "240.0.0.1",
            "255.255.255.255",
            "224.0.0.1",
            "::",
            "::1",
            "fd00::1",
            "fe80::1",
            "fec0::1",
            "ff02::1",
            "2001:db8::1",
            "2001::1",
            "2002:a00:1::",
            "3fff::1",
            "64:ff9b::a00:1",
            "::ffff:10.0.0.1",
        ];
        for ip in private {
            assert!(!public(ip.parse().unwrap()), "{ip}");
        }
        for url in ["https://127.0.0.1:9/v1", "https://localhost:9/v1", "https://[::1]:9/v1"] {
            assert_eq!(Http::new(true).models(url.into(), "k".into()).await.unwrap_err().message, not_public(), "{url}");
            // In local mode it is called: nothing listens there.
            assert!(Http::new(false).models(url.into(), "k".into()).await.unwrap_err().message.starts_with("无法连接接口"), "{url}");
        }
    }

    /// Plain HTTP, such as a local model's, only where the network is open too.
    #[tokio::test]
    async fn plain_http_only_where_the_network_is_open() {
        let model = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/v1", model.local_addr().unwrap());
        assert_eq!(Http::new(true).models(url.clone(), "k".into()).await.unwrap_err().message, not_https());
        std::thread::spawn(move || {
            let (mut s, _) = model.accept().unwrap();
            let _ = s.read(&mut [0; 4096]);
            let body = r#"{"data":[{"id":"llama3"}]}"#;
            write!(s, "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\n\r\n{body}", body.len()).unwrap();
        });
        assert_eq!(Http::new(false).models(url, "k".into()).await.unwrap(), ["llama3"]);
    }

    /// As a network cutting new connections now and then does: hung up on before any answer.
    #[tokio::test]
    async fn a_connection_dropped_before_any_answer_is_made_once_more() {
        let model = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/v1", model.local_addr().unwrap());
        std::thread::spawn(move || {
            // The first hung up on and the second answered; then two hung up on in a row.
            for (i, s) in model.incoming().take(4).enumerate() {
                let mut s = s.unwrap();
                let _ = s.read(&mut [0; 4096]);
                if i == 1 {
                    let body = r#"{"data":[{"id":"deepseek-chat"}]}"#;
                    write!(s, "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\n\r\n{body}", body.len()).unwrap();
                }
            }
        });
        let http = Http::new(false);
        assert_eq!(http.models(url.clone(), "k".into()).await.unwrap(), ["deepseek-chat"]);
        assert!(http.models(url, "k".into()).await.unwrap_err().message.starts_with("无法连接接口"));
    }

    /// As a model too slow to finish in time: the time limit falls as its answer comes.
    #[test]
    fn an_answer_cut_off_by_the_time_limit_is_a_timeout() {
        struct Slow;
        impl Read for Slow {
            fn read(&mut self, _: &mut [u8]) -> std::io::Result<usize> {
                Err(ureq::Error::Timeout(ureq::Timeout::Global).into_io())
            }
        }
        let f = read_stream(BufReader::new(Slow), Format::Chat, Instant::now()).unwrap_err();
        assert_eq!(f.message, "接口超时，请稍后重试");
    }

    #[test]
    fn the_second_try_has_only_the_time_left() {
        let given = std::cell::RefCell::new(Vec::new());
        let dropped = once_more(Duration::from_millis(800), |left| -> Result<(), _> {
            given.borrow_mut().push(left);
            Err(ureq::Error::Io(ErrorKind::ConnectionReset.into()))
        });
        assert!(dropped.is_err());
        let given = given.into_inner();
        assert_eq!(given[0], Duration::from_millis(800));
        assert!(given[1] <= Duration::from_millis(300), "{given:?}");
    }
}
