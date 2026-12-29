#![windows_subsystem = "windows"]
mod config;
mod language;
mod icons;
mod settings;
mod tray;
use crate::language::tr_format;
use settings::show_settings;
mod hotkey;
mod launcher;
mod monitor;
mod window;

use std::{
    fs::OpenOptions,
    io::Write,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        Mutex, OnceLock,
    },
    time::{Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONINFORMATION, MB_OK};

struct Runtime {
    config: Mutex<config::Config>,
    dir: PathBuf,
    saving: Mutex<()>,
    ready: AtomicBool,
    active: AtomicBool,
    counter: AtomicU32,
    clock: Mutex<Option<(u32, Instant)>>,
}

static LOG: OnceLock<PathBuf> = OnceLock::new();

fn log(text: &str) {
    if let Some(path) = LOG.get() {
        if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
            let time = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis();
            let _ = writeln!(file, "{time} {text}");
        }
    }
}

fn message(body: &str) {
    let body: Vec<u16> = body.encode_utf16().chain([0]).collect();
    let title: Vec<u16> = "Tosen".encode_utf16().chain([0]).collect();
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            body.as_ptr(),
            title.as_ptr(),
            MB_OK | MB_ICONINFORMATION,
        );
    }
}

fn checking() -> bool {
    std::env::args_os().any(|arg| arg == "--check")
}

#[tauri::command]
async fn ready(app: AppHandle, window: tauri::WebviewWindow) {
    if window.label() != "radial" {
        return;
    }
    let cfg = app.state::<Runtime>().config.lock().unwrap().clone();
    let handle = app.clone();
    let _ = tauri::async_runtime::spawn_blocking(move || settings::prepare(&handle, &cfg)).await;
    let state = app.state::<Runtime>();
    state.ready.store(true, Ordering::Release);
    log("webview ready");
    if checking() {
        show_settings(&app);
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || hotkey::pressed(&handle, true));
    }
}

#[tauri::command]
fn frame(id: u32, ordinal: u8, state: tauri::State<'_, Runtime>) {
    let mut clock = state.clock.lock().unwrap();
    if let Some((current, start)) = *clock {
        if current == id && (ordinal == 1 || ordinal == 2) {
            let elapsed = start.elapsed().as_secs_f64() * 1000.;
            if ordinal == 2 {
                *clock = None;
            }
            drop(clock);
            log(&format!("id={id} raf{ordinal}_ms={elapsed:.2}"));
        }
    }
}

fn main() {
    let folder = if checking() {
        std::env::current_dir().ok()
    } else {
        std::env::var_os("APPDATA").map(|p| PathBuf::from(p).join("app.tosen.launcher"))
    };
    let folder = folder.expect("Windows application data folder");
    {
        let dir = &folder;
        let _ = std::fs::create_dir_all(dir);
        let _ = LOG.set(dir.join(if checking() { "check.log" } else { "tosen.log" }));
    }
    log("startup");
    std::panic::set_hook(Box::new(|info| {
        log(&format!("panic: {info}"));
        if !checking() {
            message(&tr_format!("Помилка Tosen\n{info}", "Tosen error\n{info}"));
        }
    }));
    let result=tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app,_,_|{
            if !checking(){show_settings(app);}
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().with_handler(|app,shortcut,event|{
            if event.state()==ShortcutState::Pressed && !checking() {
                let state=app.state::<Runtime>();
                if let Ok(_guard)=state.saving.try_lock(){
                    let active=hotkey::parse(&state.config.lock().unwrap().shortcut).ok();
                    if active.as_ref()==Some(shortcut){hotkey::pressed(app,false);}
                };
            }
        }).build())
        .plugin(tauri_plugin_autostart::Builder::new().app_name("Tosen").build())
        .invoke_handler(tauri::generate_handler![ready,frame,settings::settings_state,settings::set_language,settings::save_settings,settings::pick_files,settings::file_icon])
        .setup(move|app|{
            let cfg=config::load(&folder).unwrap_or_else(|err|{
                log(&err);
                if !checking(){message(&err);}
                config::Config::default()
            });
            cfg.language.activate();
            let shortcut=hotkey::parse(&cfg.shortcut)?;
            app.manage(Runtime{config:Mutex::new(cfg),dir:folder,saving:Mutex::new(()),
                ready:AtomicBool::new(false),active:AtomicBool::new(false),
                counter:AtomicU32::new(1),clock:Mutex::new(None)});
            tray::install(app)?;
            match app.global_shortcut().register(shortcut) {
                Ok(_) => log("registered shortcut"),
                Err(error) => {
                    log(&format!("hotkey error: {error}"));
                    if !checking(){
                        let app=app.handle().clone();
                        std::thread::spawn(move||{
                            message(&tr_format!("Не вдалося зареєструвати {shortcut}. Вибери іншу комбінацію в налаштуваннях.\n{error}", "Could not register {shortcut}. Choose another shortcut in Settings.\n{error}"));
                            show_settings(&app);
                        });
                    }
                }
            }
            if !checking() && std::env::args_os().any(|a|a=="--settings"){show_settings(app.handle());}
            Ok(())
        }).run(tauri::generate_context!());
    if let Err(err) = result {
        log(&format!("error: {err}"));
        if !checking() {
            message(&tr_format!("Не вдалося запустити Tosen.\n{err}", "Could not start Tosen.\n{err}"));
        }
        std::process::exit(1);
    }
}
