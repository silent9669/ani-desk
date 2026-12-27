//! Shared media handling for the Tauri loopback proxy and the hosted server.
//! Subtitle conversion adapted from ani-tui 5.4.0 (docs/ani-tui-LICENSE).
use anyhow::{ensure, Result};
use url::Url;

pub fn stream_kind(url: &str, mime: &str) -> &'static str {
    let mime = mime.to_ascii_lowercase();
    let path = url
        .split(['?', '#'])
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    if mime.contains("mpegurl") || path.ends_with(".m3u8") || path.ends_with(".m3u") {
        "hls"
    } else if mime.contains("dash+xml") || path.ends_with(".mpd") {
        "dash"
    } else {
        "native"
    }
}

/// Map both standalone resources and URI attributes (audio, captions, maps, parts).
pub fn rewrite_hls(base: &Url, playlist: &str, mut register: impl FnMut(&Url) -> String) -> String {
    let mut resource = |value: &str| {
        base.join(value)
            .ok()
            .filter(|u| matches!(u.scheme(), "http" | "https"))
            .map(|url| register(&url))
            .unwrap_or_else(|| value.to_owned())
    };
    let mut output = String::new();
    for line in playlist
        .trim_start_matches('\u{feff}')
        .lines()
        .map(str::trim)
    {
        if line.starts_with('#') {
            if let Some((prefix, tail)) = line.split_once("URI=\"") {
                if let Some((uri, rest)) = tail.split_once('"') {
                    output.push_str(&format!("{prefix}URI=\"{}\"{rest}\n", resource(uri)));
                    continue;
                }
            }
            output.push_str(line);
        } else if !line.is_empty() {
            output.push_str(&resource(line));
        }
        output.push('\n');
    }
    output
}

pub fn is_wrapped_segment(url: &Url, mime: &str) -> bool {
    url.path().to_ascii_lowercase().ends_with(".png")
        || mime.to_ascii_lowercase().starts_with("image/png")
}

/// A sync marker in three consecutive MPEG-TS packets distinguishes a wrapped
/// transport stream from an ordinary image. Each segment can have a different offset.
pub fn segment_payload(data: &[u8]) -> Result<&[u8]> {
    if !data.starts_with(b"\x89PNG") {
        return Ok(data);
    }
    let offset = (0..data.len().saturating_sub(376).min(65536))
        .find(|&i| data[i] == 0x47 && data[i + 188] == 0x47 && data[i + 376] == 0x47);
    let Some(offset) = offset else {
        anyhow::bail!("Segment contains no MPEG-TS packets")
    };
    Ok(&data[offset..])
}

pub async fn read_limited(mut response: reqwest::Response, limit: usize) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        ensure!(
            chunk.len() <= limit - bytes.len(),
            "Media resource too large"
        );
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

pub async fn subtitle_body(response: reqwest::Response) -> Result<String> {
    let data = read_limited(response.error_for_status()?, 8 * 1024 * 1024).await?;
    Ok(to_vtt(std::str::from_utf8(&data)?))
}
pub async fn segment_body(response: reqwest::Response) -> Result<Vec<u8>> {
    let mut data = read_limited(response.error_for_status()?, 32 * 1024 * 1024).await?;
    let prefix = data.len() - segment_payload(&data)?.len();
    data.drain(..prefix);
    Ok(data)
}
/// Browsers read only WebVTT. SRT differs in its header and decimal
/// commas; ASS, which several sources use, is a different format.
fn to_vtt(text: &str) -> String {
    let text = text.trim_start_matches('\u{feff}');
    if text.trim_start().starts_with("WEBVTT") {
        return text.to_string();
    }
    if text.trim_start().starts_with("[Script Info]") {
        return ass_to_vtt(text);
    }
    let mut out = String::from("WEBVTT\n\n");
    for line in text.lines() {
        if line.contains("-->") {
            out.push_str(&line.replace(',', "."));
        } else {
            out.push_str(line);
        }
        out.push('\n');
    }
    out
}

fn ass_to_vtt(text: &str) -> String {
    let mut out = String::from("WEBVTT\n\n");
    let mut fields: Vec<String> = Vec::new();
    for line in text.lines() {
        if let Some(format) = line.strip_prefix("Format:") {
            fields = format.split(',').map(|f| f.trim().to_lowercase()).collect();
            continue;
        }
        let Some(dialogue) = line.strip_prefix("Dialogue:") else {
            continue;
        };
        let at = |name: &str| fields.iter().position(|f| f == name);
        let (Some(start), Some(end), Some(text_at)) = (at("start"), at("end"), at("text")) else {
            continue;
        };
        // The text is last and may itself hold commas.
        let parts: Vec<&str> = dialogue.splitn(fields.len(), ',').map(str::trim).collect();
        let (Some(from), Some(to), Some(words)) =
            (parts.get(start), parts.get(end), parts.get(text_at))
        else {
            continue;
        };
        let words = ass_text(words);
        if words.is_empty() {
            continue;
        }
        out.push_str(&format!(
            "{} --> {}\n{words}\n\n",
            ass_time(from),
            ass_time(to)
        ));
    }
    out
}

/// `0:01:02.34` as `00:01:02.340`.
fn ass_time(time: &str) -> String {
    let (clock, hundredths) = time.split_once('.').unwrap_or((time, "0"));
    let mut parts = clock.split(':').map(|p| p.parse::<u32>().unwrap_or(0));
    let (h, m, s) = (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    );
    let digits: String = hundredths
        .chars()
        .take_while(char::is_ascii_digit)
        .take(3)
        .collect();
    let millis = format!("{digits:0<3}");
    format!("{h:02}:{m:02}:{s:02}.{}", &millis[..3])
}

/// Dialogue without styling: `{...}` overrides go, `\N` breaks lines. A
/// drawing (`\p1`) is a shape, not words.
fn ass_text(text: &str) -> String {
    if text.contains("\\p1") {
        return String::new();
    }
    let mut out = String::new();
    let mut depth = 0;
    for c in text.chars() {
        match c {
            '{' => depth += 1,
            '}' => depth = (depth - 1).max(0),
            _ if depth == 0 => out.push(c),
            _ => {}
        }
    }
    out.replace("\\N", "\n")
        .replace("\\n", "\n")
        .replace("\\h", " ")
        .trim()
        .to_string()
}
pub fn rewrite_dash(
    manifest_url: &Url,
    manifest: &str,
    mut register: impl FnMut(&Url) -> String,
) -> String {
    let mut output = String::with_capacity(manifest.len() + 128);
    let mut remaining = manifest;
    let mut found_base = false;
    while let Some(start) = remaining.find("<BaseURL") {
        let Some(open_end_relative) = remaining[start..].find('>') else {
            break;
        };
        let open_end = start + open_end_relative + 1;
        let Some(close_relative) = remaining[open_end..].find("</BaseURL>") else {
            break;
        };
        let close = open_end + close_relative;
        output.push_str(&remaining[..open_end]);
        let original = remaining[open_end..close].trim();
        let absolute = manifest_url
            .join(&original.replace("&amp;", "&"))
            .unwrap_or_else(|_| manifest_url.clone());
        output.push_str(&register(&absolute));
        output.push_str("</BaseURL>");
        remaining = &remaining[close + "</BaseURL>".len()..];
        found_base = true;
    }
    output.push_str(remaining);
    if found_base {
        return output;
    }
    if let Some(mpd_start) = output.find("<MPD") {
        if let Some(relative_end) = output[mpd_start..].find('>') {
            let insert_at = mpd_start + relative_end + 1;
            let parent = manifest_url
                .join(".")
                .unwrap_or_else(|_| manifest_url.clone());
            output.insert_str(
                insert_at,
                &format!("<BaseURL>{}</BaseURL>", register(&parent)),
            );
        }
    }
    output
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn maps_nested_media() {
        let manifest="#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,URI=\"audio/1.m3u8\"\n#EXT-X-MAP:URI=\"../init.mp4\"\n1.ts?x=2";
        let out = rewrite_hls(
            &Url::parse("https://cdn/show/master.m3u8").unwrap(),
            manifest,
            |u| format!("proxy{}", u.path()),
        );
        assert!(out.contains("URI=\"proxy/show/audio/1.m3u8\""));
        assert!(out.contains("URI=\"proxy/init.mp4\""));
        assert!(out.ends_with("proxy/show/1.ts\n"));
        assert_eq!(
            stream_kind("https://cdn/part.ts?parent=master.m3u8", ""),
            "native"
        );
        assert_eq!(
            stream_kind("https://cdn/play", "Application/X-MPEGURL"),
            "hls"
        );
    }
    #[test]
    fn segment_is_checked_before_stripping() {
        let mut data = vec![0; 640];
        data[..4].copy_from_slice(b"\x89PNG");
        assert!(segment_payload(&data).is_err());
        for i in [19, 207, 395] {
            data[i] = 0x47;
        }
        assert_eq!(segment_payload(&data).unwrap(), &data[19..]);
        assert_eq!(segment_payload(b"normal").unwrap(), b"normal");
    }
    #[test]
    fn srt_becomes_webvtt() {
        let srt = "1\n00:00:01,000 --> 00:00:02,500\nHello, there\n";
        assert_eq!(
            to_vtt(srt),
            "WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.500\nHello, there\n"
        );
        assert_eq!(to_vtt("WEBVTT\n\nx"), "WEBVTT\n\nx");
        let ass = "[Script Info]\nTitle: x\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:01:02.34,0:01:04.50,Main,,0,0,0,,{\\i1}Hello,{\\i0} you\\Nthere\nDialogue: 0,0:01:05.00,0:01:06.00,Sign,,0,0,0,,{\\p1}m 0 0 l 10 10\n";
        assert_eq!(
            to_vtt(ass),
            "WEBVTT\n\n00:01:02.340 --> 00:01:04.500\nHello, you\nthere\n\n"
        );
    }
}
