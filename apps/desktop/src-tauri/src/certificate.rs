//! Whether the server's certificate is what the page's requests to it failed for, for the page to say
//! so rather than that the server can't be reached (docs/web.md#出错).

use std::error::Error;
use std::io;
use std::time::Duration;
use tauri_plugin_http::reqwest;

/// How long finding out may take.
const TIMEOUT: Duration = Duration::from_secs(10);

/// Whether a request to `url`, made as the HTTP plugin makes the page's, fails for the certificate the
/// server shows: one not trusted, out of date or for another name.
#[tauri::command]
pub async fn certificate_invalid(url: String) -> bool {
    let client = reqwest::Client::builder().timeout(TIMEOUT);
    #[cfg(target_os = "linux")]
    let client = match crate::proxy::for_url(url.clone()).await.map(|p| p.map(reqwest::Proxy::all)) {
        Ok(None) => client,
        Ok(Some(Ok(proxy))) => client.proxy(proxy),
        // The page's request got no further.
        Err(_) | Ok(Some(Err(_))) => return false,
    };
    // The page's request got no further, should no client be made: say, none of the system's root
    // certificates could be read.
    let Ok(client) = client.build() else { return false };
    match client.head(url).send().await {
        Ok(_) => false,
        Err(e) => turned_down(&e),
    }
}

/// Whether rustls turned down the certificate, as `e` or what it came of says.
fn turned_down(e: &reqwest::Error) -> bool {
    std::iter::successors(Some(e as &(dyn Error + 'static)), |&e| e.source()).any(|e| {
        // rustls's error comes inside an IO error, whose `source` skips it.
        let e = e.downcast_ref::<io::Error>().and_then(io::Error::get_ref).map_or(e, |inner| inner as _);
        matches!(e.downcast_ref(), Some(rustls::Error::InvalidCertificate(_)))
    })
}
