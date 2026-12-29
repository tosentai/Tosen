use tauri::{
    image::Image,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    App, AppHandle, Manager, Wry,
};

use crate::language::t;

struct Labels {
    settings: MenuItem<Wry>,
    quit: MenuItem<Wry>,
}

fn settings_label() -> &'static str {
    t("Налаштування", "Settings")
}

fn quit_label() -> &'static str {
    t("Вийти з Tosen", "Quit Tosen")
}

pub fn refresh(app: &AppHandle) -> tauri::Result<()> {
    let labels = app.state::<Labels>();
    labels.settings.set_text(settings_label())?;
    labels.quit.set_text(quit_label())
}

pub fn install(app: &App) -> tauri::Result<()> {
    let settings = MenuItem::with_id(app, "tosen-settings", settings_label(), true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "tosen-quit", quit_label(), true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&settings, &quit])?;

    TrayIconBuilder::with_id("tosen-tray")
        .icon(Image::from_bytes(include_bytes!("../icons/tray.png"))?)
        .tooltip("Tosen")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tosen-settings" => {
                crate::show_settings(app);
            }
            "tosen-quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|icon, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                crate::show_settings(icon.app_handle());
            }
        })
        .build(app)?;
    app.manage(Labels { settings, quit });
    crate::log("tray ready");
    Ok(())
}
