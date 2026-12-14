//! The roots outgoing HTTPS trusts (docs/design.md#对外请求的证书): Mozilla's, which the server carries
//! for where the system has none, as in its image; and those the system trusts, among them a CA of the
//! user's own, but on the phones. Read once, as the first request goes out: reading the system's takes a
//! while (75 ms on a Mac).

use std::sync::{Arc, LazyLock};

use rustls_pki_types::CertificateDer;

/// Not those Mozilla limits to some names (TUBITAK's to `.tr`), the system's copies included: ureq and
/// lettre take roots as plain certificates, which can't carry the limit, so they would be trusted for
/// any name. And not those rustls can't take as roots: lettre adds them one by one, and fails on the
/// first.
pub(crate) static ROOTS: LazyLock<Vec<CertificateDer<'static>>> = LazyLock::new(|| {
    let limited: Vec<_> =
        webpki_roots::TLS_SERVER_ROOTS.iter().filter(|a| a.name_constraints.is_some()).map(|a| a.subject.as_ref()).collect();
    let usable = |cert: &CertificateDer<'_>| match webpki::anchor_from_trusted_cert(cert) {
        Ok(anchor) => !limited.contains(&anchor.subject.as_ref()),
        Err(e) => {
            tracing::warn!("a root certificate the system trusts can't be used: {e}");
            false
        }
    };
    webpki_root_certs::TLS_SERVER_ROOT_CERTS.iter().cloned().chain(system()).filter(|c| usable(c)).collect()
});

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn system() -> Vec<CertificateDer<'static>> {
    let system = rustls_native_certs::load_native_certs();
    // The rest are trusted all the same: Mozilla's at least.
    for e in &system.errors {
        tracing::warn!("reading the system's root certificates: {e}");
    }
    system.certs
}

/// None: an app there has no file of them to read, and the system's own checks are not rustls's.
#[cfg(any(target_os = "android", target_os = "ios"))]
fn system() -> Vec<CertificateDer<'static>> {
    Vec::new()
}

/// For ureq.
pub(crate) fn ureq() -> ureq::tls::TlsConfig {
    static ROOT_CERTS: LazyLock<ureq::tls::RootCerts> = LazyLock::new(|| {
        ureq::tls::RootCerts::Specific(Arc::new(ROOTS.iter().map(|c| ureq::tls::Certificate::from_der(c).to_owned()).collect()))
    });
    ureq::tls::TlsConfig::builder().root_certs(ROOT_CERTS.clone()).build()
}

/// Whether ureq could not send for the certificate it was shown, which rustls tells of in the
/// connection's IO; or its TLS could not be set up.
pub(crate) fn certificate(e: &ureq::Error) -> bool {
    match e {
        ureq::Error::Tls(_) | ureq::Error::Rustls(_) => true,
        ureq::Error::Io(e) => {
            e.get_ref().and_then(|e| e.downcast_ref::<rustls::Error>()).is_some_and(|e| matches!(e, rustls::Error::InvalidCertificate(_)))
        }
        _ => false,
    }
}

/// For QQ's gateway.
#[cfg(feature = "mail")]
pub(crate) fn rustls() -> Arc<rustls::ClientConfig> {
    let mut roots = rustls::RootCertStore::empty();
    roots.add_parsable_certificates(ROOTS.iter().cloned());
    let config = rustls::ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
        .with_safe_default_protocol_versions()
        .expect("ring has them")
        .with_root_certificates(roots)
        .with_no_client_auth();
    Arc::new(config)
}

/// For the mail server.
#[cfg(feature = "mail")]
pub(crate) fn lettre(host: &str) -> Result<lettre::transport::smtp::client::TlsParameters, lettre::transport::smtp::Error> {
    use lettre::transport::smtp::client::{Certificate, CertificateStore, TlsParameters};
    let mut tls = TlsParameters::builder(host.to_owned()).certificate_store(CertificateStore::None);
    for root in ROOTS.iter() {
        tls = tls.add_root_certificate(Certificate::from_der(root.to_vec())?);
    }
    tls.build_rustls()
}

#[cfg(test)]
mod tests {
    use std::net::TcpListener;
    use std::sync::Arc;
    use std::time::Duration;

    /// Every one of Mozilla's but those it limits to some names, which no plain certificate can say: not
    /// even as the system's.
    #[test]
    fn mozilla_s_but_those_limited_to_some_names() {
        let limited: Vec<_> =
            webpki_roots::TLS_SERVER_ROOTS.iter().filter(|a| a.name_constraints.is_some()).map(|a| a.subject.as_ref()).collect();
        assert!(!limited.is_empty());
        let subject = |c| webpki::anchor_from_trusted_cert(c).unwrap().subject;
        for cert in webpki_root_certs::TLS_SERVER_ROOT_CERTS {
            assert_eq!(super::ROOTS.contains(cert), !limited.contains(&subject(cert).as_ref()), "{:?}", subject(cert));
        }
        assert!(super::ROOTS.iter().all(|c| !limited.contains(&subject(c).as_ref())));
    }

    /// Told of as such, not as the API or the drive being unreachable.
    #[test]
    fn a_certificate_no_one_trusts() {
        let key = rcgen::KeyPair::generate().unwrap();
        let cert = rcgen::CertificateParams::new(vec!["127.0.0.1".to_owned()]).unwrap().self_signed(&key).unwrap();
        let config = rustls::ServerConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_no_client_auth()
            .with_single_cert(vec![cert.der().clone()], rustls_pki_types::PrivateKeyDer::Pkcs8(key.serialize_der().into()))
            .unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let (mut tcp, _) = listener.accept().unwrap();
            // The client gives up halfway: whatever this side makes of it.
            let _ = rustls::ServerConnection::new(Arc::new(config)).unwrap().complete_io(&mut tcp);
        });
        let config = ureq::Agent::config_builder().tls_config(super::ureq()).proxy(None).timeout_global(Some(Duration::from_secs(10)));
        let agent: ureq::Agent = config.build().into();
        let e = agent.get(format!("https://127.0.0.1:{port}/")).call().unwrap_err();
        assert!(super::certificate(&e), "{e}");
    }
}
