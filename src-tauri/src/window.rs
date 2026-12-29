use crate::monitor::Layout;
use std::{sync::atomic::Ordering, thread, time::Duration};
use tauri::{Manager, WebviewWindow};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOOWNERZORDER,
};

pub fn place(win: &WebviewWindow, layout: &Layout) -> Result<(), String> {
    let hwnd = win.hwnd().map_err(|err| err.to_string())?.0;
    // Position in physical pixels, including negative virtual-desktop coordinates.
    let ok = unsafe {
        SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            layout.left,
            layout.top,
            layout.size,
            layout.size,
            SWP_NOACTIVATE | SWP_NOOWNERZORDER,
        )
    };
    if ok == 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok(())
}

pub fn open(win: &WebviewWindow, layout: &Layout, id: u32) -> Result<(), String> {
    place(win, layout)?;
    win.eval(format!("window.tosen.open({id})"))
        .map_err(|err| err.to_string())?;
    win.show().map_err(|err| err.to_string())
}

pub fn close(win: &WebviewWindow, id: u32) {
    let _ = win.hide();
    let _ = win.eval(format!("window.tosen.close({id})"));
}

pub fn dismiss(win: &WebviewWindow, id: u32) {
    let _ = win.eval(format!("window.tosen.close({id})"));
    let win = win.clone();
    // Allow the 110 ms exit transition without delaying launch or a new shortcut.
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(140));
        let app = win.app_handle().clone();
        let _ = app.run_on_main_thread(move || {
            if win
                .state::<crate::Runtime>()
                .counter
                .load(Ordering::Relaxed)
                == id.wrapping_add(1)
            {
                let _ = win.hide();
            }
        });
    });
}
