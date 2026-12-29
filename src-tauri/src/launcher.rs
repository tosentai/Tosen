use crate::language::{t, tr_format};
use std::{
    fs,
    os::windows::ffi::OsStrExt,
    path::{Component, Path, Prefix},
    ptr::{null, null_mut},
};

use windows_sys::Win32::{
    Foundation::RPC_E_CHANGED_MODE,
    System::Com::{
        CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
    },
    UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
};

pub(crate) fn app_path(value: &str) -> Result<&Path, String> {
    let path = Path::new(value);
    let mut components = path.components();
    let regular_prefix = match components.next() {
        Some(Component::Prefix(prefix)) => matches!(
            prefix.kind(),
            Prefix::Disk(_) | Prefix::UNC(..) | Prefix::VerbatimDisk(_) | Prefix::VerbatimUNC(..)
        ),
        _ => false,
    };
    let supported_extension = value
        .rsplit(['\\', '/'])
        .next()
        .and_then(|name| Path::new(name).extension())
        .is_some_and(|extension| {
            extension.eq_ignore_ascii_case("exe") || extension.eq_ignore_ascii_case("lnk")
        });
    let has_invalid_chars = value
        .chars()
        .any(|c| c.is_control() || matches!(c, '"' | '<' | '>' | '|' | '*'))
        || components.any(|component| component.as_os_str().to_string_lossy().contains([':', '?']));
    if path.is_absolute() && regular_prefix && supported_extension && !has_invalid_chars {
        Ok(path)
    } else {
        Err(t("Укажіть абсолютний шлях до файлу .exe або .lnk.", "Enter the full path to an .exe or .lnk file.").into())
    }
}

pub(crate) fn wide_path(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().chain([0]).collect()
}

pub(crate) struct ShellApartment(bool);

impl ShellApartment {
    pub(crate) fn enter() -> Result<Self, String> {
        let flags = (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32;
        let status = unsafe { CoInitializeEx(null(), flags) };
        if status >= 0 {
            return Ok(Self(true));
        }
        if status == RPC_E_CHANGED_MODE {
            return Ok(Self(false));
        }
        Err(tr_format!(
            "Не вдалося ініціалізувати оболонку Windows (0x{:08X}).", "Could not initialize the Windows shell (0x{:08X}).",
            status as u32
        ))
    }
}

impl Drop for ShellApartment {
    fn drop(&mut self) {
        if self.0 {
            unsafe { CoUninitialize() };
        }
    }
}

pub fn launch(value: &str) -> Result<(), String> {
    let path = app_path(value)?;
    let metadata =
        fs::metadata(path).map_err(|error| tr_format!("Не вдалося відкрити «{value}». {error}", "Could not open “{value}”. {error}"))?;
    if !metadata.is_file() {
        return Err(tr_format!("«{value}» не є файлом.", "“{value}” is not a file."));
    }

    let _apartment = ShellApartment::enter()?;
    let file = wide_path(path);
    let directory = path
        .extension()
        .filter(|extension| extension.eq_ignore_ascii_case("exe"))
        .and_then(|_| path.parent())
        .map(wide_path);
    let open = [b'o' as u16, b'p' as u16, b'e' as u16, b'n' as u16, 0];
    // A shortcut supplies its own working directory through its Start in property.
    let code = unsafe {
        ShellExecuteW(
            null_mut(),
            open.as_ptr(),
            file.as_ptr(),
            null(),
            directory.as_ref().map_or(null(), |path| path.as_ptr()),
            SW_SHOWNORMAL,
        )
    } as isize;
    if code <= 32 {
        return Err(tr_format!(
            "Не вдалося запустити «{value}». Код помилки Windows {code}.", "Could not launch “{value}”. Windows error {code}."
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_absolute_executables_and_shortcuts() {
        for path in [
            r"C:\Program Files\App.EXE",
            r"D:\Ярлики\Мій застосунок.LNK",
            r"\\files\apps\App.exe",
            r"\\?\C:\Tools\portable.exe",
        ] {
            assert_eq!(app_path(path).unwrap(), Path::new(path));
        }
    }

    #[test]
    fn rejects_paths_with_arguments_or_unsupported_formats() {
        for path in [
            r"app.exe",
            r"C:app.exe",
            r"\app.exe",
            r#""C:\app.exe""#,
            r"C:\app.exe /flag",
            r"C:\app.exe\",
            r"C:\app.exe\.",
            r"C:\script.cmd",
            r"C:\app.exe:payload.exe",
            r"\\.\C:\app.exe",
            "C:\\bad\0name.exe",
        ] {
            assert!(app_path(path).is_err(), "{path:?}");
        }
    }

    #[test]
    fn missing_files_do_not_reach_shell() {
        let path = std::env::temp_dir().join("tosen-test-nonexistent-launcher-6d533440.exe");
        assert!(!path.exists());
        assert!(launch(path.to_str().unwrap()).is_err());
    }
}
