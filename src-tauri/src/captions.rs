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
        use std::ffi::{c_char, CStr, CString};
        use tokio::sync::oneshot;
        type Sender = oneshot::Sender<String>;
        extern "C" {
            fn ani_translate(
                json: *const c_char,
                id: usize,
                callback: extern "C" fn(usize, *const c_char),
            );
        }
        extern "C" fn complete(id: usize, json: *const c_char) {
            // Swift owns exactly one completion and its CString lives through this call.
            let tx = unsafe { Box::from_raw(id as *mut Sender) };
            let body = unsafe { CStr::from_ptr(json) }
                .to_string_lossy()
                .into_owned();
            let _ = tx.send(body);
        }
        let payload =
            CString::new(serde_json::json!({"from":from,"to":to,"lines":lines}).to_string())
                .map_err(|e| e.to_string())?;
        let (tx, rx) = oneshot::channel::<String>();
        // The bridge copies the input before returning.
        unsafe {
            ani_translate(
                payload.as_ptr(),
                Box::into_raw(Box::new(tx)) as usize,
                complete,
            )
        };
        let result = tokio::time::timeout(std::time::Duration::from_secs(50), rx)
            .await
            .map_err(|_| "Translation timed out")?
            .map_err(|_| "Translation interrupted")?;
        #[derive(serde::Deserialize)]
        struct Reply {
            lines: Vec<String>,
            error: Option<String>,
        }
        let reply: Reply = serde_json::from_str(&result).map_err(|e| e.to_string())?;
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
