use std::{
    collections::HashMap,
    ffi::c_void,
    fs,
    mem::size_of,
    path::Path,
    ptr::null_mut,
    slice,
    sync::{Mutex, OnceLock},
    time::SystemTime,
};

use base64::{engine::general_purpose::STANDARD, Engine as _};
use windows_sys::Win32::{
    Graphics::Gdi::{
        CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GdiFlush, SelectObject,
        BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP, HDC, HGDIOBJ,
    },
    UI::{
        Shell::{SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON},
        WindowsAndMessaging::{DestroyIcon, DrawIconEx, DI_NORMAL, HICON},
    },
};

use crate::launcher::{app_path, wide_path, ShellApartment};

const SIZE: i32 = 32;
const PIXEL_COUNT: usize = (SIZE * SIZE) as usize;
const CACHE_ENTRIES: usize = 256;
static CACHE: OnceLock<Mutex<HashMap<String, CachedIcon>>> = OnceLock::new();

#[derive(Eq, PartialEq)]
struct FileStamp {
    modified: Option<SystemTime>,
    len: u64,
}

struct CachedIcon {
    stamp: FileStamp,
    uri: String,
}

pub fn icon(value: &str) -> Option<String> {
    let path = app_path(value).ok()?;
    let metadata = fs::metadata(path).ok()?;
    if !metadata.is_file() {
        return None;
    }
    let stamp = FileStamp {
        modified: metadata.modified().ok(),
        len: metadata.len(),
    };
    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    {
        let cache = cache.lock().unwrap_or_else(|error| error.into_inner());
        if let Some(entry) = cache.get(value).filter(|entry| entry.stamp == stamp) {
            return Some(entry.uri.clone());
        }
    }

    let uri = extract(path)?;
    let mut cache = cache.lock().unwrap_or_else(|error| error.into_inner());
    if cache.len() >= CACHE_ENTRIES && !cache.contains_key(value) {
        if let Some(key) = cache.keys().next().cloned() {
            cache.remove(&key);
        }
    }
    cache.insert(
        value.into(),
        CachedIcon {
            stamp,
            uri: uri.clone(),
        },
    );
    Some(uri)
}

struct ShellIcon(HICON);

impl Drop for ShellIcon {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe { DestroyIcon(self.0) };
        }
    }
}

struct IconCanvas {
    dc: HDC,
    bitmap: HBITMAP,
    previous: HGDIOBJ,
    bits: *mut c_void,
}

impl IconCanvas {
    fn new() -> Option<Self> {
        let mut info = BITMAPINFO::default();
        info.bmiHeader.biSize = size_of::<BITMAPINFOHEADER>() as u32;
        info.bmiHeader.biWidth = SIZE;
        info.bmiHeader.biHeight = -SIZE;
        info.bmiHeader.biPlanes = 1;
        info.bmiHeader.biBitCount = 32;
        info.bmiHeader.biCompression = BI_RGB;
        let dc = unsafe { CreateCompatibleDC(null_mut()) };
        if dc.is_null() {
            return None;
        }
        let mut canvas = Self {
            dc,
            bitmap: null_mut(),
            previous: null_mut(),
            bits: null_mut(),
        };
        canvas.bitmap =
            unsafe { CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut canvas.bits, null_mut(), 0) };
        if canvas.bitmap.is_null() || canvas.bits.is_null() {
            return None;
        }
        canvas.previous = unsafe { SelectObject(dc, canvas.bitmap) };
        if canvas.previous.is_null() {
            return None;
        }
        Some(canvas)
    }

    fn draw(&mut self, icon: &ShellIcon, background: u8) -> Option<Vec<[u8; 4]>> {
        // The selected 32-bit DIB owns exactly SIZE × SIZE tightly packed pixels.
        let pixels = self.bits.cast::<[u8; 4]>();
        unsafe { slice::from_raw_parts_mut(pixels, PIXEL_COUNT) }.fill([background; 4]);
        let drawn =
            unsafe { DrawIconEx(self.dc, 0, 0, icon.0, SIZE, SIZE, 0, null_mut(), DI_NORMAL) };
        let flushed = unsafe { GdiFlush() };
        if drawn == 0 || flushed == 0 {
            return None;
        }
        Some(unsafe { slice::from_raw_parts(pixels, PIXEL_COUNT) }.to_vec())
    }
}

impl Drop for IconCanvas {
    fn drop(&mut self) {
        unsafe {
            if !self.previous.is_null() {
                SelectObject(self.dc, self.previous);
            }
            if !self.bitmap.is_null() {
                DeleteObject(self.bitmap);
            }
            DeleteDC(self.dc);
        }
    }
}

fn extract(path: &Path) -> Option<String> {
    let _apartment = ShellApartment::enter().ok()?;
    let file = wide_path(path);
    let mut info = SHFILEINFOW::default();
    let received = unsafe {
        SHGetFileInfoW(
            file.as_ptr(),
            0,
            &mut info,
            size_of::<SHFILEINFOW>() as u32,
            SHGFI_ICON | SHGFI_LARGEICON,
        )
    };
    let icon = ShellIcon(info.hIcon);
    if received == 0 || icon.0.is_null() {
        return None;
    }
    let mut canvas = IconCanvas::new()?;

    // Matting against black and white recovers alpha for both modern icons and AND masks.
    let black = canvas.draw(&icon, 0)?;
    let white = canvas.draw(&icon, 255)?;
    let mut rgba = Vec::with_capacity(PIXEL_COUNT * 4);
    for (black, white) in black.iter().zip(&white) {
        rgba.extend_from_slice(&straight_rgba(black, white));
    }

    let mut png = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut png, SIZE as u32, SIZE as u32);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().ok()?;
        writer.write_image_data(&rgba).ok()?;
        writer.finish().ok()?;
    }
    Some(format!("data:image/png;base64,{}", STANDARD.encode(png)))
}

fn straight_rgba(black: &[u8; 4], white: &[u8; 4]) -> [u8; 4] {
    let alpha = 255 - white[1].saturating_sub(black[1]);
    if alpha == 0 {
        return [0, 0, 0, 0];
    }
    let alpha = u16::from(alpha);
    let straight = |channel| ((u16::from(channel) * 255 + alpha / 2) / alpha).min(255) as u8;
    [
        straight(black[2]),
        straight(black[1]),
        straight(black[0]),
        alpha as u8,
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recovers_transparent_and_opaque_pixels() {
        assert_eq!(
            straight_rgba(&[0, 0, 0, 0], &[255, 255, 255, 255]),
            [0, 0, 0, 0]
        );
        assert_eq!(
            straight_rgba(&[15, 25, 35, 0], &[15, 25, 35, 0]),
            [35, 25, 15, 255]
        );
    }

    #[test]
    fn recovers_straight_color_from_translucent_pixels() {
        assert_eq!(
            straight_rgba(&[32, 64, 128, 0], &[159, 191, 255, 255]),
            [255, 128, 64, 128]
        );
    }

    #[test]
    fn shell_icon_is_a_transparent_png() {
        let defaults = crate::config::Config::default();
        let notepad = defaults.items[0].path.as_deref().unwrap();
        let uri = icon(notepad).expect("Windows should provide a Notepad icon");
        let base64 = uri.strip_prefix("data:image/png;base64,").unwrap();
        let bytes = STANDARD.decode(base64).unwrap();
        let mut decoder = png::Decoder::new(std::io::Cursor::new(bytes))
            .read_info()
            .unwrap();
        let mut pixels = vec![0; decoder.output_buffer_size().unwrap()];
        let output = decoder.next_frame(&mut pixels).unwrap();
        assert_eq!((output.width, output.height), (SIZE as u32, SIZE as u32));
        assert_eq!(output.color_type, png::ColorType::Rgba);
        let mut alpha = pixels[..output.buffer_size()].iter().skip(3).step_by(4);
        assert!(alpha.clone().any(|&value| value < 255));
        assert!(alpha.any(|&value| value > 0));
        assert_eq!(icon(notepad).as_deref(), Some(uri.as_str()));
    }
}
