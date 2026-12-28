//! Desktop-only requests from the user's library. Never expose the reader as a hosted proxy.
use ani_desk_core::providers::StreamInfo;
use anyhow::{ensure, Context, Result};
use std::net::IpAddr;
use url::Url;

fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            !(v.is_private()
                || v.is_loopback()
                || v.is_link_local()
                || v.is_multicast()
                || v.is_broadcast()
                || v.is_documentation()
                || v.octets()[0] == 0
                || v.octets()[0] >= 240
                || (v.octets()[0] == 100 && (64..128).contains(&v.octets()[1])))
        }
        IpAddr::V6(v) => v.to_ipv4_mapped().map_or_else(
            || (v.segments()[0] & 0xe000) == 0x2000,
            |a| public(a.into()),
        ),
    }
}
async fn endpoint(raw: &str) -> Result<(Url, reader_http::Client)> {
    let url = Url::parse(raw)?;
    ensure!(
        url.scheme() == "https"
            && url.username().is_empty()
            && url.password().is_none()
            && url.port().is_none(),
        "Use a public HTTPS URL without credentials"
    );
    let host = url.host_str().context("Missing host")?;
    let addresses = tokio::net::lookup_host((host, 443))
        .await?
        .filter(|s| public(s.ip()))
        .collect::<Vec<_>>();
    ensure!(!addresses.is_empty(), "No public address for this host");
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = reader_http::Client::builder()
        .user_agent("ani-desk/1.0 (desktop reader)")
        .timeout(std::time::Duration::from_secs(18))
        .redirect(reader_http::redirect::Policy::none())
        .resolve_to_addrs(host, &addresses)
        .build()?;
    Ok((url, client))
}
pub async fn direct(raw: &str) -> Result<StreamInfo> {
    let (url, _) = endpoint(raw).await?;
    Ok(StreamInfo {
        video_url: url.to_string(),
        subtitles: vec![],
        qualities: vec![],
        headers: Default::default(),
    })
}
async fn reader_bytes(response: &mut reader_http::Response) -> Result<Vec<u8>> {
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        ensure!(
            chunk.len() <= 8 * 1024 * 1024 - data.len(),
            "Feed is too large"
        );
        data.extend_from_slice(&chunk);
    }
    Ok(data)
}
#[tauri::command]
pub async fn read_feed(url: String) -> Result<String, String> {
    async fn read(raw: &str) -> Result<String> {
        let (url, client) = endpoint(raw).await?;
        let mut response = client.get(url).send().await?;
        ensure!(
            response.status().is_success(),
            "Source returned HTTP {}",
            response.status().as_u16()
        );
        Ok(String::from_utf8(reader_bytes(&mut response).await?)?)
    }
    read(&url).await.map_err(|e| e.to_string())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    #[ignore = "requires MangaDex"]
    async fn manga_catalog_and_chapter_pages() -> Result<()> {
        async fn get(path: &str) -> Result<serde_json::Value> {
            let text = read_feed(format!("https://api.mangadex.org/{path}"))
                .await
                .map_err(anyhow::Error::msg)?;
            Ok(serde_json::from_str(&text)?)
        }
        let result=get("manga?title=kage%20no%20jitsuryokusha&limit=5&includes[]=cover_art&contentRating[]=safe&availableTranslatedLanguage[]=en&order[relevance]=desc").await?;
        let id = result["data"][0]["id"].as_str().context("no title")?;
        let chapters = get(&format!(
            "manga/{id}/feed?translatedLanguage[]=en&order[chapter]=asc&limit=30"
        ))
        .await?;
        let entry = chapters["data"]
            .as_array()
            .context("no feed")?
            .iter()
            .find(|v| {
                v["attributes"]["pages"].as_i64().unwrap_or_default() > 0
                    && v["attributes"]["externalUrl"].is_null()
            })
            .context("no chapter")?;
        let chapter = entry["id"].as_str().unwrap();
        let pages = get(&format!("at-home/server/{chapter}")).await?;
        let count = pages["chapter"]["data"]
            .as_array()
            .context("no pages")?
            .len();
        eprintln!("MangaDex returned {count} page links");
        assert!(count > 0);
        Ok(())
    }

    #[test]
    fn refuses_local_addresses() {
        for v in [
            "127.0.0.1",
            "10.0.0.3",
            "169.254.169.254",
            "::1",
            "::ffff:127.0.0.1",
            "fe80::1",
        ] {
            assert!(!public(v.parse().unwrap()));
        }
    }
}
