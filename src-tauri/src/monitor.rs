use windows_sys::Win32::{
    Foundation::{POINT, RECT},
    Graphics::Gdi::{GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST},
    UI::{
        HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI},
        WindowsAndMessaging::GetCursorPos,
    },
};

pub fn cursor() -> Option<POINT> {
    let mut p = POINT::default();
    (unsafe { GetCursorPos(&mut p) } != 0).then_some(p)
}

pub struct Layout {
    pub left: i32,
    pub top: i32,
    pub size: i32,
    origin: POINT,
    entered: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Target {
    Hub,
    Sector(usize),
}

impl Layout {
    pub fn current() -> Option<Self> {
        let p = cursor()?;
        let monitor = unsafe { MonitorFromPoint(p, MONITOR_DEFAULTTONEAREST) };
        let mut info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if monitor.is_null() || unsafe { GetMonitorInfoW(monitor, &mut info) } == 0 {
            return None;
        }
        let (mut x, mut y) = (96, 96);
        if unsafe { GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut x, &mut y) } < 0 {
            x = 96;
        }
        Some(Self::new(p, info.rcWork, x))
    }

    fn new(p: POINT, work: RECT, dpi: u32) -> Self {
        let size = ((328.0 * dpi as f64 / 96.0).round() as i32)
            .min(work.right - work.left)
            .min(work.bottom - work.top);
        let left = (p.x - size / 2).clamp(work.left, work.right - size);
        let top = (p.y - size / 2).clamp(work.top, work.bottom - size);
        Self {
            left,
            top,
            size,
            origin: p,
            entered: false,
        }
    }

    fn relative(&self, p: POINT) -> (f64, f64) {
        let scale = self.size as f64 / 328.0;
        let x = (p.x - self.left - self.size / 2) as f64 / scale;
        let y = (p.y - self.top - self.size / 2) as f64 / scale;
        (x, y)
    }

    // A directional release can overshoot the wheel. A click must land on it.
    pub fn target(&self, p: POINT, count: usize) -> Option<Target> {
        let (x, y) = self.relative(p);
        match x.hypot(y) {
            r if r < 61.0 => Some(Target::Hub),
            r if r <= 150.0 => Self::sector(x, y, count).map(Target::Sector),
            _ => None,
        }
    }

    pub fn pick(&mut self, p: POINT, count: usize) -> Option<usize> {
        let scale = self.size as f64 / 328.0;
        let (x, y) = self.relative(p);
        let r = x.hypot(y);
        // A clamped menu can open over an icon. Never select just because of that.
        let movement = ((p.x - self.origin.x) as f64).hypot((p.y - self.origin.y) as f64);
        if movement < 5.0 * scale {
            return None;
        }
        self.entered |= r <= 150.0;
        if r < 61.0 || !self.entered && self.offset() > 150.0 * scale {
            return None;
        }
        Self::sector(x, y, count)
    }

    fn sector(x: f64, y: f64, count: usize) -> Option<usize> {
        if !(1..=8).contains(&count) {
            return None;
        }
        let degrees = x.atan2(-y).to_degrees();
        let width = 360.0 / count as f64;
        Some(((degrees + width / 2.).rem_euclid(360.0) / width) as usize % count)
    }

    fn offset(&self) -> f64 {
        ((self.origin.x - self.left - self.size / 2) as f64)
            .hypot((self.origin.y - self.top - self.size / 2) as f64)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn p(x: i32, y: i32) -> POINT {
        POINT { x, y }
    }
    const WORK: RECT = RECT {
        left: -1920,
        top: -90,
        right: 0,
        bottom: 950,
    };

    #[test]
    fn clicks_stay_inside_the_visible_wheel() {
        for dpi in [96, 120, 144, 192] {
            let menu = Layout::new(p(-1920, -90), WORK, dpi);
            let x = menu.left + menu.size / 2;
            let y = menu.top + menu.size / 2;
            let at = |radius: i32| p(x + radius * dpi as i32 / 96, y);
            assert_eq!(menu.target(at(0), 0), Some(Target::Hub));
            assert_eq!(menu.target(at(60), 4), Some(Target::Hub));
            assert_eq!(menu.target(at(105), 4), Some(Target::Sector(1)));
            assert_eq!(menu.target(at(105), 0), None);
            assert_eq!(menu.target(at(151), 4), None);
        }
    }

    #[test]
    fn directions_and_dead_zone() {
        for dpi in [96, 120, 144] {
            let mut menu = Layout::new(p(-900, 400), WORK, dpi);
            assert_eq!(menu.pick(p(-900, 400), 3), None);
            assert_eq!(menu.pick(p(-880, 420), 3), None);
            assert_eq!(menu.pick(p(-900, 200), 3), Some(0));
            assert_eq!(menu.pick(p(-780, 480), 3), Some(1));
            assert_eq!(menu.pick(p(-1020, 480), 3), Some(2));
            assert_eq!(menu.pick(p(-900, 400), 3), None);
        }
    }

    #[test]
    fn edges_do_not_launch_on_open() {
        for dpi in [96, 120, 144] {
            for origin in [
                p(-1920, -90),
                p(-1, -90),
                p(-1, 949),
                p(-1920, 949),
                p(-45, 500),
            ] {
                let mut menu = Layout::new(origin, WORK, dpi);
                assert!(menu.left >= WORK.left && menu.top >= WORK.top);
                assert!(menu.left + menu.size <= WORK.right && menu.top + menu.size <= WORK.bottom);
                assert_eq!(menu.pick(origin, 3), None);
                let center = p(menu.left + menu.size / 2, menu.top + menu.size / 2);
                assert_eq!(menu.pick(center, 3), None);
                assert_eq!(menu.pick(p(center.x, center.y - 101), 3), Some(0));
            }
        }
    }
    #[test]
    fn every_sector_center_matches_clockwise_svg() {
        let mut menu = Layout::new(p(-900, 400), WORK, 144);
        assert_eq!(menu.pick(p(-900, 100), 0), None);
        for n in 1..=8 {
            for i in 0..n {
                let a = std::f64::consts::TAU * i as f64 / n as f64;
                let cursor = p(
                    -900 + (150. * a.sin()).round() as i32,
                    400 - (150. * a.cos()).round() as i32,
                );
                assert_eq!(menu.pick(cursor, n), Some(i));
            }
        }
    }
}
