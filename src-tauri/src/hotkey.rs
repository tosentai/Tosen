use crate::language::t;
use crate::{
    launcher, log,
    monitor::{self, Layout, Target},
    window, Runtime,
};
use std::{
    sync::atomic::Ordering,
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_global_shortcut::{Code, Modifiers, Shortcut};
use windows_sys::Win32::UI::{
    Input::KeyboardAndMouse::*, WindowsAndMessaging::GetForegroundWindow,
};

pub fn parse(text: &str) -> Result<Shortcut, String> {
    let shortcut: Shortcut = text.parse().map_err(|_| t("Неправильна комбінація клавіш.", "Invalid keyboard shortcut."))?;
    if shortcut.mods.is_empty() || virtual_key(shortcut.key).is_none() {
        return Err(t("Вибери Ctrl, Alt, Shift або Win та одну підтримувану клавішу.", "Combine Ctrl, Alt, Shift or Win with a supported key.").into());
    }
    Ok(shortcut)
}

fn virtual_key(code: Code) -> Option<u16> {
    Some(match code {
        Code::Space => VK_SPACE,
        Code::Tab => VK_TAB,
        Code::Enter => VK_RETURN,
        Code::Backspace => VK_BACK,
        Code::ArrowUp => VK_UP,
        Code::ArrowDown => VK_DOWN,
        Code::ArrowLeft => VK_LEFT,
        Code::ArrowRight => VK_RIGHT,
        Code::Delete => VK_DELETE,
        Code::Home => VK_HOME,
        Code::End => VK_END,
        Code::Insert => VK_INSERT,
        Code::PageUp => VK_PRIOR,
        Code::PageDown => VK_NEXT,
        _ => {
            let s = code.to_string();
            match s.as_bytes() {
                [b'K', b'e', b'y', c @ b'A'..=b'Z']
                | [b'D', b'i', b'g', b'i', b't', c @ b'0'..=b'9'] => *c as u16,
                _ => {
                    VK_F1
                        + s.strip_prefix('F')?
                            .parse::<u16>()
                            .ok()
                            .filter(|n| (1..=24).contains(n))?
                        - 1
                }
            }
        }
    })
}

fn held(mods: Modifiers) -> bool {
    (!mods.contains(Modifiers::ALT) || down(VK_MENU))
        && (!mods.contains(Modifiers::CONTROL) || down(VK_CONTROL))
        && (!mods.contains(Modifiers::SHIFT) || down(VK_SHIFT))
        && (!mods.contains(Modifiers::SUPER) || down(VK_LWIN) || down(VK_RWIN))
}

fn down(key: u16) -> bool {
    unsafe { GetAsyncKeyState(key as i32) < 0 }
}

pub fn pressed(app: &AppHandle, check: bool) {
    let start = Instant::now();
    let state = app.state::<Runtime>();
    if !state.ready.load(Ordering::Acquire) || state.active.swap(true, Ordering::AcqRel) {
        return;
    }
    let Some(win) = app.get_webview_window("radial") else {
        state.active.store(false, Ordering::Release);
        return;
    };
    let Some(layout) = Layout::current() else {
        log("Cannot get cursor or monitor");
        state.active.store(false, Ordering::Release);
        return;
    };
    let id = state.counter.fetch_add(1, Ordering::Relaxed);
    let config = state.config.lock().unwrap().clone();
    *state.clock.lock().unwrap() = Some((id, start));
    let before = unsafe { GetForegroundWindow() } as usize;
    let click = Click::new(down(VK_LBUTTON));
    if let Err(err) = window::open(&win, &layout, id) {
        log(&format!("open error: {err}"));
        window::close(&win, id);
        state.active.store(false, Ordering::Release);
        return;
    }
    let shown = start.elapsed().as_secs_f64() * 1000.;
    thread::spawn(move || {
        log(&format!(
            "id={id} show_ms={shown:.2} size={} at={},{}",
            layout.size, layout.left, layout.top
        ));
        let selected = if check {
            thread::sleep(Duration::from_millis(180));
            let same = before == unsafe { GetForegroundWindow() } as usize;
            log(&format!(
                "visible={:?} focus_preserved={same}",
                win.is_visible()
            ));
            for i in 0..3 {
                update(&win, id, Some(i));
                thread::sleep(Duration::from_millis(120));
            }
            None
        } else {
            track(&win, layout, id, before, &config, click)
        };
        let handle = win.app_handle().clone();
        let _ = handle.run_on_main_thread(move || {
            if check {
                window::close(&win, id);
            } else {
                window::dismiss(&win, id);
            }
            let state = win.state::<Runtime>();
            state.active.store(false, Ordering::Release);
            log(&format!(
                "id={id} launch={}",
                matches!(selected, Some(Action::Launch(_)))
            ));
            match selected {
                Some(Action::Settings) => crate::show_settings(win.app_handle()),
                Some(Action::Launch(path)) => {
                    if let Err(err) = launcher::launch(&path) {
                        log(&format!("launch failed: {err}"));
                        crate::message(
                            t("Не вдалося відкрити програму. Перевір її наявність у Windows.", "Could not open the app. Check that it is still installed in Windows."),
                        );
                    }
                }
                None => {}
            }
            if check {
                log(&format!("hidden={:?}", win.is_visible().map(|v| !v)));
                if id < 3 {
                    let handle = win.app_handle().clone();
                    thread::spawn(move || {
                        thread::sleep(Duration::from_millis(150));
                        let app = handle.clone();
                        let _ = handle.run_on_main_thread(move || pressed(&app, true));
                    });
                } else {
                    win.app_handle().exit(0);
                }
            }
        });
    });
}

fn update(win: &WebviewWindow, id: u32, index: Option<usize>) {
    let value = index.map_or(-1, |i| i as i32);
    let _ = win.eval(format!("window.tosen.select({id},{value})"));
}

#[derive(Debug, PartialEq)]
enum Gesture {
    Cancel,
    Hold,
    Release,
}

fn gesture(escape: bool, same_focus: bool, keys: [bool; 2]) -> Gesture {
    if escape || !same_focus {
        Gesture::Cancel
    } else if keys.iter().all(|k| *k) {
        Gesture::Hold
    } else {
        Gesture::Release
    }
}

enum Action {
    Settings,
    Launch(String),
}

struct Click {
    held: bool,
    start: Option<Target>,
}

impl Click {
    fn new(held: bool) -> Self {
        Self { held, start: None }
    }

    fn sample(&mut self, held: bool, target: Option<Target>) -> Option<Target> {
        if held == self.held {
            return None;
        }
        self.held = held;
        if held {
            self.start = target;
            return None;
        }
        self.start.take().filter(|start| Some(*start) == target)
    }
}

fn track(
    win: &WebviewWindow,
    mut layout: Layout,
    id: u32,
    foreground: usize,
    config: &crate::config::Config,
    mut click: Click,
) -> Option<Action> {
    let shortcut = parse(&config.shortcut).ok()?;
    let vk = virtual_key(shortcut.key)?;
    let mut items = &config.items;
    let mut trail: Vec<usize> = vec![];
    let mut last = None;
    // Sample only during a gesture. The plugin emits key-up with a polling delay
    // on Windows, and doesn't detect lifting a modifier before Space.
    loop {
        let cursor = monitor::cursor()?;
        let choice = layout.pick(cursor, items.len());
        let keys = [held(shortcut.mods), down(vk)];
        let same_focus = unsafe { GetForegroundWindow() } as usize == foreground;
        match gesture(down(VK_ESCAPE), same_focus, keys) {
            Gesture::Cancel => return None,
            Gesture::Release => return items.get(choice?)?.path.clone().map(Action::Launch),
            Gesture::Hold => {}
        }
        if choice != last {
            update(win, id, choice);
            last = choice;
        }
        match click.sample(down(VK_LBUTTON), layout.target(cursor, items.len())) {
            Some(Target::Hub) => return Some(Action::Settings),
            Some(Target::Sector(index)) if items[index].path.is_none() => {
                trail.push(index);
                items = &items[index].children;
                layout = Layout::current()?;
                window::place(win, &layout).ok()?;
                win.eval(format!("window.tosen.enter({id},{trail:?})"))
                    .ok()?;
                last = None;
            }
            _ => {}
        }
        thread::sleep(Duration::from_millis(4));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_fresh_click_on_the_same_target_counts() {
        let folder = Some(Target::Sector(2));
        let hub = Some(Target::Hub);
        let mut click = Click::new(true);
        assert_eq!(click.sample(false, folder), None);
        for _ in 0..200 {
            assert_eq!(click.sample(false, folder), None);
        }
        assert_eq!(click.sample(true, folder), None);
        assert_eq!(click.sample(true, folder), None);
        assert_eq!(click.sample(false, folder), folder);
        assert_eq!(click.sample(false, hub), None);
        for other in [folder, None, Some(Target::Sector(0))] {
            assert_eq!(click.sample(true, other), None);
            assert_eq!(click.sample(false, hub), None);
        }
        assert_eq!(click.sample(true, hub), None);
        assert_eq!(click.sample(false, hub), hub);
    }

    #[test]
    fn release_any_key() {
        assert_eq!(gesture(false, true, [true; 2]), Gesture::Hold);
        for i in 0..2 {
            let mut keys = [true; 2];
            keys[i] = false;
            assert_eq!(gesture(false, true, keys), Gesture::Release);
        }
    }
    #[test]
    fn escape_or_focus_change_takes_priority() {
        for keys in [[true; 2], [false; 2]] {
            assert_eq!(gesture(true, true, keys), Gesture::Cancel);
            assert_eq!(gesture(false, false, keys), Gesture::Cancel);
        }
    }
    #[test]
    fn supported_combinations() {
        for (s, vk) in [
            ("Ctrl+Alt+Space", VK_SPACE),
            ("Super+Digit2", VK_2),
            ("Ctrl+KeyQ", VK_Q),
            ("Alt+F9", VK_F9),
            ("Shift+ArrowUp", VK_UP),
        ] {
            assert_eq!(virtual_key(parse(s).unwrap().key), Some(vk));
        }
        for s in ["Space", "Ctrl+Escape", "Alt+", "Ctrl+unsupported"] {
            assert!(parse(s).is_err());
        }
    }
}
