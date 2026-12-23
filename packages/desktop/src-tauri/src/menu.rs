//! Fredo's menu, under its icon in the menu bar: a small window that closes
//! when the person clicks anywhere else.

use std::{
    sync::Mutex,
    time::{Duration, Instant},
};

use tauri::{AppHandle, LogicalSize, Manager, PhysicalPosition, PhysicalSize, Rect, WebviewWindow};

/// The panel and the room its shadow needs, as in ui/menu.css.
const WIDTH: f64 = 320.0 + 2.0 * SHADOW;
const SHADOW: f64 = 24.0;
/// The click on the icon that closes the menu must not open it again.
const SAME_CLICK: Duration = Duration::from_millis(300);

#[derive(Default)]
pub struct Menu(Mutex<Inner>);

#[derive(Default)]
struct Inner {
    /// Where the icon is, while the menu is open.
    icon: Option<Rect>,
    closed: Option<Instant>,
}

impl Menu {
    /// Asks the page to draw itself. It answers with `ready`.
    pub fn toggle(&self, app: &AppHandle, icon: Rect) {
        let Some(window) = window(app) else { return };
        let mut inner = self.0.lock().unwrap();
        if inner.icon.is_some() {
            drop(inner);
            return self.close(app);
        }
        if inner.closed.is_some_and(|at| at.elapsed() < SAME_CLICK) {
            return;
        }
        inner.icon = Some(icon);
        let _ = window.eval("opened()");
    }

    /// The page is drawn and this tall. Also when it changes while open.
    pub fn ready(&self, app: &AppHandle, height: f64) -> tauri::Result<()> {
        let (Some(window), Some(icon)) = (window(app), self.0.lock().unwrap().icon) else { return Ok(()) };
        let near = icon.position.to_physical::<f64>(1.0);
        let monitor = app.monitor_from_point(near.x, near.y)?.or(app.primary_monitor()?);
        let scale = monitor.as_ref().map_or(1.0, |m| m.scale_factor());
        let size = LogicalSize::new(WIDTH, height.clamp(100.0, 900.0));
        window.set_size(size)?;
        let screen = monitor.map(|m| (m.position().x as f64, m.size().width as f64));
        window.set_position(under(near, icon.size.to_physical(scale), size.to_physical(scale), screen, SHADOW * scale))?;
        if !window.is_visible()? {
            window.show()?;
            window.set_focus()?;
        }
        Ok(())
    }

    pub fn close(&self, app: &AppHandle) {
        let mut inner = self.0.lock().unwrap();
        if inner.icon.take().is_none() {
            return;
        }
        inner.closed = Some(Instant::now());
        drop(inner);
        if let Some(window) = window(app) {
            let _ = window.eval("closed()");
            let _ = window.hide();
        }
    }
}

fn window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("menu")
}

/// Centered under the icon, with the panel inside the screen. All in pixels.
fn under(
    icon: PhysicalPosition<f64>,
    icon_size: PhysicalSize<f64>,
    size: PhysicalSize<f64>,
    screen: Option<(f64, f64)>,
    shadow: f64,
) -> PhysicalPosition<f64> {
    let mut x = icon.x + icon_size.width / 2.0 - size.width / 2.0;
    if let Some((left, width)) = screen {
        // The shadow may leave the screen, the panel may not: 8 points of air.
        let air = shadow * 2.0 / 3.0;
        x = x.min(left + width - size.width + air).max(left - air);
    }
    PhysicalPosition::new(x, icon.y + icon_size.height)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_under_the_icon_and_inside_the_screen() {
        let at = |x: f64| {
            under(PhysicalPosition::new(x, 0.0), PhysicalSize::new(40.0, 60.0), PhysicalSize::new(700.0, 500.0), Some((0.0, 3000.0)), 48.0)
        };
        assert_eq!(at(1000.0), PhysicalPosition::new(670.0, 60.0));
        assert_eq!(at(2950.0).x, 3000.0 - 700.0 + 32.0);
        assert_eq!(at(0.0).x, -32.0);
    }
}
