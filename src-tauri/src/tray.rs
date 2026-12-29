use tauri::{
    image::Image,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    App,
};

pub fn install(app: &App) -> tauri::Result<()> {
    let settings = MenuItem::with_id(app, "tosen-settings", "Налаштування", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "tosen-quit", "Вийти з Tosen", true, None::<&str>)?;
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
    crate::log("tray ready");
    Ok(())
}
