//! All GTK objects live on the main thread. Only a native-generated XID crosses
//! into the player. The weak lease expires on failed startup, exit or stop.
use gtk::prelude::*;
use movirune_mpv::Output;
use std::{sync::Arc, time::Duration};
use tauri::WebviewWindow;

fn attach(window: &WebviewWindow) -> Option<Output> {
    let container = window.default_vbox().ok()?;
    let parent = container.window()?;
    if !parent.is::<gdkx11::X11Window>() {
        return None;
    }
    let area = gtk::DrawingArea::new();
    area.set_widget_name("movirune-video");
    area.set_height_request((container.allocated_height() - 260).max(120));
    container.pack_start(&area, false, true, 0);
    container.reorder_child(&area, 0);
    area.show();
    let xid = area
        .window()
        .filter(|w| w.ensure_native() && w != &parent)
        .and_then(|w| w.downcast::<gdkx11::X11Window>().ok())
        .map(|w| w.xid());
    let Some(xid) = xid.filter(|x| *x != 0) else {
        container.remove(&area);
        return None;
    };
    let lease = Arc::new(());
    let alive = Arc::downgrade(&lease);
    gtk::glib::timeout_add_local(Duration::from_millis(200), move || {
        if alive.upgrade().is_none() {
            container.remove(&area);
            return gtk::glib::ControlFlow::Break;
        }
        let h = (container.allocated_height() - 260).max(120);
        if h != area.height_request() {
            area.set_height_request(h)
        }
        gtk::glib::ControlFlow::Continue
    });
    Some(Output::X11 { xid, lease })
}
pub fn output(window: WebviewWindow) -> Output {
    let (tx, rx) = std::sync::mpsc::channel();
    let target = window.clone();
    if window
        .run_on_main_thread(move || {
            let _ = tx.send(attach(&target));
        })
        .is_err()
    {
        return Output::External;
    }
    rx.recv_timeout(Duration::from_secs(2))
        .ok()
        .flatten()
        .unwrap_or(Output::External)
}

pub fn render_mode(window: &WebviewWindow) -> &'static str {
    let parent = window
        .default_vbox()
        .ok()
        .and_then(|container| container.window());
    if parent.as_ref().is_some_and(|w| w.is::<gdkx11::X11Window>()) {
        "native-x11-embedded"
    } else if std::env::var_os("WAYLAND_DISPLAY").is_some() {
        "external-mpv-wayland-fallback"
    } else {
        "external-mpv-window"
    }
}
