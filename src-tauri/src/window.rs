use crate::monitor::Layout;
use tauri::WebviewWindow;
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
