#[cfg(apple_translation)]
mod apple {
    use std::ffi::{c_char, CStr, CString};
    use tokio::sync::oneshot;
    type Complete = extern "C" fn(usize, *const c_char);
    type Bridge = unsafe extern "C" fn(*const c_char, usize, Complete);
    extern "C" {
        pub fn ani_translate(json: *const c_char, id: usize, callback: Complete);
        pub fn ani_read_page(json: *const c_char, id: usize, callback: Complete);
    }
    extern "C" fn complete(id: usize, json: *const c_char) {
        // Swift owns exactly one completion and its CString lives through this call.
        let tx = unsafe { Box::from_raw(id as *mut oneshot::Sender<String>) };
        let body = unsafe { CStr::from_ptr(json) }
            .to_string_lossy()
            .into_owned();
        let _ = tx.send(body);
    }
    pub async fn call<T: serde::de::DeserializeOwned>(
        bridge: Bridge,
        request: serde_json::Value,
    ) -> Result<T, String> {
        let payload = CString::new(request.to_string()).map_err(|e| e.to_string())?;
        let (tx, rx) = oneshot::channel::<String>();
        // The bridge copies the input before returning.
        unsafe {
            bridge(
                payload.as_ptr(),
                Box::into_raw(Box::new(tx)) as usize,
                complete,
            )
        };
        let result = tokio::time::timeout(std::time::Duration::from_secs(50), rx)
            .await
            .map_err(|_| "Translation timed out")?
            .map_err(|_| "Translation interrupted")?;
        serde_json::from_str(&result).map_err(|e| e.to_string())
    }
}

#[derive(serde::Serialize, serde::Deserialize)]
pub struct Bubble {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    text: String,
}

#[derive(serde::Serialize, serde::Deserialize)]
pub struct PageText {
    bubbles: Vec<Bubble>,
    source: String,
}

/// Find the text on one manga page on this device. `page` is an HTTPS address
/// or, for imported books, a base64 image.
#[tauri::command]
pub async fn read_page(page: String) -> Result<PageText, String> {
    #[cfg(apple_translation)]
    {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let image = if page.starts_with("https://") {
            STANDARD.encode(
                crate::library::fetch(&page)
                    .await
                    .map_err(|e| e.to_string())?,
            )
        } else {
            page
        };
        #[derive(serde::Deserialize)]
        struct Reply {
            #[serde(flatten)]
            text: PageText,
            error: Option<String>,
        }
        let reply: Reply =
            apple::call(apple::ani_read_page, serde_json::json!({ "image": image })).await?;
        reply.error.map_or(Ok(reply.text), Err)
    }
    #[cfg(not(apple_translation))]
    {
        let _ = page;
        Err("Reading pages requires a Mac".into())
    }
}

#[tauri::command]
pub async fn translate_captions(
    from: String,
    to: String,
    lines: Vec<String>,
) -> Result<Vec<String>, String> {
    let valid = |s: &str| {
        (2..=12).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_alphabetic() || c == b'-')
    };
    if !valid(&from)
        || !valid(&to)
        || lines.is_empty()
        || lines.len() > 32
        || lines.iter().map(String::len).sum::<usize>() > 32768
    {
        return Err("Invalid caption batch".into());
    }
    if from == to {
        return Ok(lines);
    }
    #[cfg(apple_translation)]
    {
        #[derive(serde::Deserialize)]
        struct Reply {
            lines: Vec<String>,
            error: Option<String>,
        }
        let reply: Reply = apple::call(
            apple::ani_translate,
            serde_json::json!({"from":from,"to":to,"lines":lines}),
        )
        .await?;
        if let Some(error) = reply.error {
            return Err(error);
        }
        if reply.lines.len() != lines.len() {
            return Err("Incomplete translation".into());
        }
        Ok(reply.lines)
    }
    #[cfg(not(apple_translation))]
    Err("Use a translation server on this platform".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn validates_and_preserves_cue_order() {
        let lines = vec!["A".into(), "B".into()];
        assert_eq!(
            translate_captions("en".into(), "en".into(), lines.clone())
                .await
                .unwrap(),
            lines
        );
        assert!(
            translate_captions("en".into(), "vi".into(), vec!["".into(); 33])
                .await
                .is_err()
        );
    }
}
