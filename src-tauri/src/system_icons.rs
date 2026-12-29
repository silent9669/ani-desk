use std::collections::HashMap;

/// Symbolic icons from the user's own Linux theme, as PNG data URLs keyed by
/// the web icon they replace. A theme may lack some of them.
// GTK is limited to the main thread, where Tauri runs non-async commands.
#[tauri::command]
pub fn system_icons() -> HashMap<&'static str, String> {
    #[cfg(target_os = "linux")]
    {
        use base64::{engine::general_purpose::STANDARD, Engine};
        use gtk::prelude::*;
        const ICONS: &[(&str, &str)] = &[
            ("house", "go-home-symbolic"),
            ("layout-grid", "view-grid-symbolic"),
            ("bookmark", "user-bookmarks-symbolic"),
            ("star", "non-starred-symbolic"),
            ("download", "folder-download-symbolic"),
            ("search", "system-search-symbolic"),
            ("settings", "preferences-system-symbolic"),
            ("play", "media-playback-start-symbolic"),
            ("pause", "media-playback-pause-symbolic"),
            ("arrow-left", "go-previous-symbolic"),
            ("arrow-right", "go-next-symbolic"),
            ("chevron-left", "go-previous-symbolic"),
            ("chevron-right", "go-next-symbolic"),
            ("x", "window-close-symbolic"),
            ("check", "object-select-symbolic"),
            ("plus", "list-add-symbolic"),
            ("trash-2", "user-trash-symbolic"),
            ("volume-2", "audio-volume-high-symbolic"),
            ("volume-x", "audio-volume-muted-symbolic"),
            ("maximize-2", "view-fullscreen-symbolic"),
            ("skip-forward", "media-skip-forward-symbolic"),
            ("film", "video-x-generic-symbolic"),
            ("folder-open", "folder-open-symbolic"),
            ("clock", "document-open-recent-symbolic"),
            ("copy", "edit-copy-symbolic"),
            ("alert-triangle", "dialog-warning-symbolic"),
            ("users", "system-users-symbolic"),
            ("user-plus", "contact-new-symbolic"),
            ("log-out", "system-log-out-symbolic"),
            ("hard-drive", "drive-harddisk-symbolic"),
        ];
        let Some(theme) = gtk::IconTheme::default() else {
            return HashMap::new();
        };
        ICONS
            .iter()
            .filter_map(|(name, icon)| {
                let image = theme
                    .load_icon(icon, 48, gtk::IconLookupFlags::FORCE_SIZE)
                    .ok()??;
                let png = image.save_to_bufferv("png", &[]).ok()?;
                Some((
                    *name,
                    format!("data:image/png;base64,{}", STANDARD.encode(png)),
                ))
            })
            .collect()
    }
    #[cfg(not(target_os = "linux"))]
    HashMap::new()
}
