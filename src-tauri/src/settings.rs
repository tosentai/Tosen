use crate::language::{t, tr_format};
use crate::{
    config::{self, Config, Item},
    hotkey, icons, language::{self, Language}, launcher, log, Runtime,
};
use serde_json::{json, Value};
use std::{path::PathBuf, sync::atomic::Ordering};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_global_shortcut::GlobalShortcutExt;
use windows_sys::Win32::UI::Controls::Dialogs::*;

fn title() -> &'static str {
    t("Tosen · Налаштування", "Tosen · Settings")
}

pub fn show_settings(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("settings") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        return;
    }
    let app = app.clone();
    // WebView2 creation must not block a synchronous UI callback on Windows.
    std::thread::spawn(move || {
        let result =
            WebviewWindowBuilder::new(&app, "settings", WebviewUrl::App("settings.html".into()))
                .title(title())
                .visible(!crate::checking())
                .focused(!crate::checking())
                .theme(Some(tauri::Theme::Dark))
                .background_color(tauri::window::Color(30, 31, 34, 255))
                .inner_size(820., 680.)
                .min_inner_size(660., 520.)
                .center()
                .build();
        if let Err(e) = result {
            log(&format!("settings: {e}"));
            if app.get_webview_window("settings").is_none() {
                crate::message(t("Не вдалося відкрити налаштування.", "Could not open settings."));
            }
        }
    });
}
fn ensure_settings(win: &WebviewWindow) -> Result<(), String> {
    if win.label() == "settings" {
        Ok(())
    } else {
        Err(t("Невідоме вікно.", "Unknown window.").into())
    }
}

fn with_icons(items: &[Item]) -> Vec<Value> {
    items
        .iter()
        .map(|item| {
            json!({
                "name":item.name,
                "englishName":item.english_name(),
                "path":item.path,
                "icon":item.path.as_deref().and_then(icons::icon),
                "children":with_icons(&item.children)
            })
        })
        .collect()
}

pub fn configure(app: &AppHandle, items: &[Value]) {
    if let Some(win) = app.get_webview_window("radial") {
        let payload = serde_json::to_string(items).expect("JSON values");
        if let Err(err) = win.eval(format!("window.tosen.configure({payload}, '{}')", language::code())) {
            log(&format!("Cannot update wheel: {err}"));
        }
    }
}
pub fn prepare(app: &AppHandle, cfg: &Config) {
    let items = with_icons(&cfg.items);
    configure(app, &items);
}
fn enabled(app: &AppHandle) -> Result<bool, String> {
    app.autolaunch()
        .is_enabled()
        .map_err(|e| tr_format!("Не вдалося прочитати стан автозапуску. {e}", "Could not read the startup preference. {e}"))
}
fn set_auto(app: &AppHandle, value: bool) -> Result<(), String> {
    let auto = app.autolaunch();
    if value { auto.enable() } else { auto.disable() }
        .map_err(|e| tr_format!("Не вдалося змінити автозапуск. {e}", "Could not change the startup preference. {e}"))
}

#[tauri::command]
pub async fn settings_state(window: WebviewWindow, app: AppHandle) -> Result<Value, String> {
    ensure_settings(&window)?;
    log("settings IPC ready");
    let cfg = app.state::<Runtime>().config.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let items = with_icons(&cfg.items);
        let autostart = enabled(&app).unwrap_or_else(|e| {
            log(&e);
            false
        });
        json!({"language":cfg.language,"config":{"shortcut":cfg.shortcut,"items":items},"autostart":autostart})
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn file_icon(window: WebviewWindow, path: String) -> Result<Option<String>, String> {
    ensure_settings(&window)?;
    launcher::app_path(&path)?;
    tauri::async_runtime::spawn_blocking(move || icons::icon(&path))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_language(
    window: WebviewWindow,
    app: AppHandle,
    language: Language,
) -> Result<(), String> {
    ensure_settings(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Runtime>();
        let _gate = state.saving.try_lock().map_err(|_| {
            t("Збереження вже триває.", "A save is already in progress.")
        })?;
        let mut saved = state.config.lock().unwrap().clone();
        saved.language = language;
        config::save(&state.dir, &saved)?;
        *state.config.lock().unwrap() = saved;
        language.activate();

        if let Err(err) = crate::tray::refresh(&app) {
            log(&format!("tray language: {err}"));
        }
        let _ = window.set_title(title());
        if let Some(radial) = app.get_webview_window("radial") {
            let _ = radial.eval(format!("window.tosen.setLanguage('{}')", language::code()));
        }
        Ok::<(), String>(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn save_settings(
    window: WebviewWindow,
    app: AppHandle,
    config: Config,
    autostart: bool,
) -> Result<Value, String> {
    ensure_settings(&window)?;
    config::validate(&config)?;
    tauri::async_runtime::spawn_blocking(move || commit(&app, config, autostart))
        .await
        .map_err(|e| e.to_string())?
}

fn commit(app: &AppHandle, mut cfg: Config, autostart: bool) -> Result<Value, String> {
    let state = app.state::<Runtime>();
    let _gate = state
        .saving
        .try_lock()
        .map_err(|_| t("Збереження вже триває.", "A save is already in progress."))?;
    let old = state.config.lock().unwrap().clone();
    // Only set_language can change this independently saved preference.
    cfg.language = old.language;
    let previous = hotkey::parse(&old.shortcut)?;
    let next = hotkey::parse(&cfg.shortcut)?;
    // A Windows policy may protect the Run key. In that case edits to
    // unrelated settings must still work without touching the registry.
    let old_auto = match enabled(app) {
        Ok(value) => value,
        Err(error) if autostart => return Err(error),
        Err(error) => {
            log(&error);
            false
        }
    };
    let items = with_icons(&cfg.items);
    if state.active.load(Ordering::Acquire) {
        return Err(t("Спочатку закрий радіальне меню.", "Close the radial menu first.").into());
    }
    let shortcuts = app.global_shortcut();
    let changed = previous != next || !shortcuts.is_registered(next);
    if changed {
        shortcuts
            .register(next)
            .map_err(|e| tr_format!("Комбінація недоступна. Вибери іншу. {e}", "Shortcut unavailable. Choose another one. {e}"))?;
    }
    let result = (|| {
        if old_auto != autostart {
            set_auto(app, autostart)?;
        }
        if let Err(err) = config::save(&state.dir, &cfg) {
            if old_auto != autostart {
                if let Err(e) = set_auto(app, old_auto) {
                    log(&e);
                }
            }
            return Err(err);
        }
        Ok(())
    })();
    if let Err(e) = result {
        if changed {
            let _ = shortcuts.unregister(next);
        }
        return Err(e);
    }
    *state.config.lock().unwrap() = cfg.clone();
    if previous != next && shortcuts.is_registered(previous) {
        if let Err(err) = shortcuts.unregister(previous) {
            log(&format!("unregister: {err}"));
        }
    }
    configure(app, &items);
    Ok(json!({"language":cfg.language,"config":{"shortcut":cfg.shortcut,"items":items},"autostart":autostart}))
}

#[tauri::command]
pub async fn pick_files(window: WebviewWindow) -> Result<Vec<String>, String> {
    ensure_settings(&window)?;
    let owner = window.hwnd().map_err(|e| e.to_string())?.0 as usize;
    tauri::async_runtime::spawn_blocking(move || choose(owner))
        .await
        .map_err(|e| e.to_string())?
}
fn choose(owner: usize) -> Result<Vec<String>, String> {
    let _com = launcher::ShellApartment::enter()?;
    let mut buf = vec![0u16; 65536];
    let filter: Vec<_> = t("Програми та ярлики\0*.exe;*.lnk\0\0", "Apps and shortcuts\0*.exe;*.lnk\0\0")
        .encode_utf16()
        .collect();
    let mut dlg = OPENFILENAMEW {
        lStructSize: std::mem::size_of::<OPENFILENAMEW>() as u32,
        hwndOwner: owner as _,
        lpstrFilter: filter.as_ptr(),
        lpstrFile: buf.as_mut_ptr(),
        nMaxFile: buf.len() as u32,
        nFilterIndex: 1,
        Flags: OFN_FILEMUSTEXIST
            | OFN_EXPLORER
            | OFN_ALLOWMULTISELECT
            | OFN_NOCHANGEDIR
            | OFN_DONTADDTORECENT
            | OFN_NODEREFERENCELINKS,
        ..Default::default()
    };
    if unsafe { GetOpenFileNameW(&mut dlg) } == 0 {
        let code = unsafe { CommDlgExtendedError() };
        return if code == 0 {
            Ok(vec![])
        } else {
            Err(tr_format!("Помилка діалогу Windows ({code}).", "Windows dialog error ({code})."))
        };
    }
    Ok(selection(&buf))
}

fn selection(buf: &[u16]) -> Vec<String> {
    let mut parts = buf
        .split(|c| *c == 0)
        .take_while(|s| !s.is_empty())
        .map(String::from_utf16_lossy);
    let Some(first) = parts.next() else {
        return vec![];
    };
    let others: Vec<_> = parts
        .map(|p| PathBuf::from(&first).join(p).to_string_lossy().into_owned())
        .collect();
    if others.is_empty() {
        vec![first]
    } else {
        others
    }
}
#[test]
fn windows_dialog_paths() {
    let parse = |s: &str| selection(&s.encode_utf16().collect::<Vec<_>>());
    assert_eq!(
        parse("D:\\Мій софт\\тест.lnk\0\0"),
        [r"D:\Мій софт\тест.lnk"]
    );
    assert_eq!(
        parse("C:\\Dir\0a.exe\0b.lnk\0\0"),
        [r"C:\Dir\a.exe", r"C:\Dir\b.lnk"]
    );
}
