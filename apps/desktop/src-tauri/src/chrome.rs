//! Native GTK player chrome. Rendering the video in a GtkGLArea below an
//! opaque WebKit layer is unreliable on NVIDIA Wayland/X11 because transparent
//! WebKit surfaces can retain stale frames. During embedded playback the web
//! view is hidden and these native controls are shown above the GLArea instead.
use crate::player::{self, ChromeMeta, Snapshot, Track};
use glib::{ControlFlow, Propagation};
use gtk::gdk::keys::constants as keys;
use gtk::{
    Align, Box as GtkBox, Button, EventBox, Label, Orientation, Overlay, Popover, Scale,
    ScrolledWindow, glib, pango, prelude::*,
};
use movirune_mpv::Action;
use std::{
    cell::{Cell, RefCell},
    rc::Rc,
    time::{Duration, Instant},
};
use tauri::Emitter;

fn cancel_source(id: glib::SourceId) {
    unsafe {
        let _ = glib::ffi::g_source_remove(id.as_raw());
    }
}

fn load_thumbnail_async(image: &gtk::Image, url: String, width: i32, height: i32) {
    let (tx, rx) = std::sync::mpsc::channel::<Vec<u8>>();
    let image = image.clone();
    glib::timeout_add_local(Duration::from_millis(50), move || match rx.try_recv() {
        Ok(bytes) => {
            let loader = gtk::gdk_pixbuf::PixbufLoader::new();
            if loader.write(&bytes).is_ok()
                && loader.close().is_ok()
                && let Some(pixbuf) = loader.pixbuf()
            {
                let scaled = pixbuf
                    .scale_simple(width, height, gtk::gdk_pixbuf::InterpType::Bilinear)
                    .unwrap_or(pixbuf);
                image.set_from_pixbuf(Some(&scaled));
            }
            glib::ControlFlow::Break
        }
        Err(std::sync::mpsc::TryRecvError::Empty) => glib::ControlFlow::Continue,
        Err(std::sync::mpsc::TryRecvError::Disconnected) => glib::ControlFlow::Break,
    });
    std::thread::spawn(move || {
        let bytes = (|| -> Option<Vec<u8>> {
            let response = reqwest::blocking::get(&url).ok()?;
            if !response.status().is_success() {
                return None;
            }
            let bytes = response.bytes().ok()?;
            Some(bytes.to_vec())
        })();
        if let Some(bytes) = bytes {
            let _ = tx.send(bytes);
        }
    });
}

const CSS: &str = r#"
.mv-native-top { padding: 10px 20px 12px; background-color: #090912; border-bottom: 1px solid #211f31; }
.mv-native-bottom { padding: 12px 20px 14px; background-color: #090912; border-top: 1px solid #211f31; }
.mv-native-bottom.mv-compact { padding: 10px 12px 12px; }
.mv-native-btn.mv-icon.mv-compact { min-width: 36px; min-height: 36px; }
.mv-native-btn.mv-icon.mv-primary.mv-compact { min-width: 42px; min-height: 42px; }
.mv-native-btn.mv-text.mv-compact { padding: 6px 10px; font-size: 10px; }
.mv-native-btn.mv-icon.mv-tight { min-width: 32px; min-height: 32px; }
.mv-native-btn.mv-icon.mv-primary.mv-tight { min-width: 38px; min-height: 38px; }
.mv-native-btn.mv-text.mv-tight { padding: 5px 8px; font-size: 10px; }
.mv-native-top.mv-idle, .mv-native-bottom.mv-idle { opacity: 0; }
.mv-native-title { color: #f7f5ff; font-size: 17px; font-weight: 700; }
.mv-native-sub { color: #c8c2db; font-size: 12px; }
.mv-native-eyebrow { color: #b8a7ff; font-size: 10px; font-weight: 700; letter-spacing: 1px; }
.mv-native-chip { color: #ebe7fa; background-color: rgba(15,14,28,0.78); border: 1px solid rgba(255,255,255,0.13); border-radius: 999px; padding: 5px 11px; font-size: 11px; }
.mv-native-live { color: #fff; background-color: #d92d3a; border-radius: 999px; padding: 3px 9px; font-size: 10px; font-weight: 800; letter-spacing: 1px; }
.mv-native-btn { color: #f2effc; background-color: rgba(255,255,255,0.08); background-image: none; border: 1px solid rgba(255,255,255,0.14); border-radius: 999px; padding: 7px 12px; min-height: 22px; box-shadow: none; text-shadow: none; }
.mv-native-btn:hover { background-color: rgba(255,255,255,0.16); }
.mv-native-btn:active { background-color: rgba(139,108,246,0.45); }
.mv-native-btn:focus { border-color: #c4b5fd; background-color: rgba(255,255,255,0.18); }
.mv-native-btn.mv-primary:focus { border-color: #8b6cf6; }
.mv-native-btn:disabled { color: rgba(242,239,252,0.36); background-color: rgba(255,255,255,0.04); }
.mv-native-btn.mv-primary { color: #17112d; background-color: #f6f3ff; border-color: transparent; min-width: 46px; min-height: 46px; padding: 0; font-size: 16px; font-weight: 800; }
.mv-native-btn.mv-primary:hover { background-color: #fff; color: #0f0b22; }
.mv-native-btn.mv-primary:disabled { opacity: 0.42; }
.mv-native-btn.mv-active { color: #fff; background-color: rgba(109,75,216,0.68); border-color: rgba(183,164,255,0.6); }
.mv-native-btn.mv-option { border-radius: 10px; padding: 7px 10px; }
.mv-native-btn.mv-option.mv-selected { background-color: rgba(109,75,216,0.45); border-color: rgba(183,164,255,0.55); }
.mv-native-time { color: #efecfa; font-size: 12px; min-width: 46px; }
.mv-native-status { color: #c7c1dc; font-size: 11px; }
.mv-native-scale trough { background-color: rgba(255,255,255,0.18); min-height: 4px; border-radius: 999px; border: none; }
.mv-native-scale highlight { background-color: #c4b5fd; border-radius: 999px; min-height: 4px; }
.mv-native-scale slider { background-color: #f6f3ff; border: none; min-width: 12px; min-height: 12px; border-radius: 999px; box-shadow: none; }
progressbar.mv-buffer-bar trough { background-color: rgba(255,255,255,0.08); min-height: 3px; border: none; border-radius: 999px; }
progressbar.mv-buffer-bar progress { background-color: rgba(196,181,253,0.55); min-height: 3px; border: none; border-radius: 999px; }
.mv-native-chip-label { color: #f3efff; background-color: rgba(9,9,18,0.84); border: 1px solid rgba(255,255,255,0.14); border-radius: 999px; padding: 9px 16px; font-size: 12px; }
.mv-native-buffer { color: #d8d2ea; background-color: rgba(9,9,18,0.78); border-radius: 999px; padding: 8px 14px; font-size: 12px; }
popover.mv-popover.background { background-color: rgba(12,11,23,0.96); border: 1px solid rgba(255,255,255,0.16); border-radius: 14px; color: #f2effc; }
.mv-popover-box { padding: 10px; min-width: 300px; }
.mv-popover-title { color: #f7f5ff; font-size: 14px; font-weight: 700; margin-bottom: 4px; }
.mv-popover-section { color: #b9b3cf; font-size: 10px; font-weight: 700; letter-spacing: 1px; margin-top: 8px; }
.mv-popover-note { color: #a7a3bb; font-size: 11px; }
.mv-diagnostic-text { font-family: monospace; font-size: 10px; color: #e9e5f8; }
.mv-popover-combo { min-height: 30px; border-radius: 8px; background-color: #151424; color: #f2effc; }
.mv-chip-row { padding: 2px 0 6px 0; }
.mv-episode-card-btn { padding: 0; border: none; background: transparent; }
.mv-episode-row { padding: 6px; border-radius: 12px; background-color: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.06); }
.mv-episode-row.mv-selected { background-color: rgba(109,75,216,0.28); border-color: rgba(183,164,255,0.45); }
.mv-episode-thumb { background-color: #1a1728; border-radius: 8px; border: 1px solid rgba(255,255,255,0.08); min-width: 120px; min-height: 68px; }
.mv-episode-badge { color: #efeaff; background-color: rgba(12,10,20,0.82); border: 1px solid rgba(255,255,255,0.14); border-radius: 999px; padding: 2px 7px; font-size: 9px; font-weight: 700; margin: 4px; }
.mv-episode-badge.mv-upcoming { color: #ffdca8; background-color: rgba(58,42,26,0.75); border-color: rgba(243,201,138,0.35); }

/* Alpha 76 premium native player chrome */
.mv-native-top { padding: 12px 20px 46px; background-color: transparent; background-image: linear-gradient(to bottom, rgba(3,3,8,0.86), rgba(3,3,8,0.32) 55%, rgba(3,3,8,0)); border-bottom: none; }
.mv-native-bottom { padding: 46px 20px 16px; background-color: transparent; background-image: linear-gradient(to top, rgba(3,3,8,0.94), rgba(3,3,8,0.62) 55%, rgba(3,3,8,0)); border-top: none; }
.mv-native-btn.mv-icon { min-width: 42px; min-height: 42px; padding: 0; border-radius: 999px; background-color: rgba(255,255,255,0.10); border-color: rgba(255,255,255,0.15); }
.mv-native-btn.mv-icon:hover { background-color: rgba(255,255,255,0.20); }
.mv-native-btn.mv-icon.mv-primary { min-width: 48px; min-height: 48px; background-color: #f6f3ff; color: #17112d; }
.mv-native-btn.mv-icon.mv-primary:hover { background-color: #fff; color: #0f0b22; }
.mv-native-btn.mv-icon:disabled { opacity: 0.38; }
.mv-native-btn.mv-text { border-radius: 999px; padding: 8px 14px; font-size: 11px; font-weight: 700; }
.mv-native-timeline-scale trough { background-color: transparent; min-height: 4px; border: none; }
.mv-native-timeline-scale highlight { background-color: #c4b5fd; min-height: 4px; border-radius: 999px; }
.mv-native-timeline-scale slider { background-color: #f6f3ff; border: none; min-width: 13px; min-height: 13px; border-radius: 999px; box-shadow: none; }
progressbar.mv-buffer-bar trough { background-color: rgba(255,255,255,0.20); min-height: 4px; border: none; border-radius: 999px; }
progressbar.mv-buffer-bar progress { background-color: rgba(196,181,253,0.55); min-height: 4px; border: none; border-radius: 999px; }
.mv-native-top .mv-native-btn.mv-icon { background-color: rgba(8,8,16,0.42); }
.mv-native-top .mv-native-btn.mv-icon:hover { background-color: rgba(255,255,255,0.22); }
.mv-native-title { font-size: 18px; font-weight: 700; }
.mv-native-sub { color: #d2cce2; font-size: 12px; }
"#;

fn install_css() {
    use std::sync::Once;
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        if let Some(screen) = gtk::gdk::Screen::default() {
            let provider = gtk::CssProvider::new();
            let _ = provider.load_from_data(CSS.as_bytes());
            gtk::StyleContext::add_provider_for_screen(
                &screen,
                &provider,
                gtk::STYLE_PROVIDER_PRIORITY_APPLICATION,
            );
        }
    });
}

fn add_class(widget: &impl IsA<gtk::Widget>, class: &str) {
    widget.style_context().add_class(class);
}
fn add_classes(widget: &impl IsA<gtk::Widget>, classes: &str) {
    for class in classes.split_whitespace() {
        widget.style_context().add_class(class);
    }
}
fn remove_class(widget: &impl IsA<gtk::Widget>, class: &str) {
    widget.style_context().remove_class(class);
}
fn label(text: &str, class: &str) -> Label {
    let widget = Label::new(Some(text));
    widget.set_selectable(false);
    add_class(&widget, class);
    widget
}
fn button(text: &str, class: &str) -> Button {
    let widget = Button::new();
    let caption = Label::new(Some(text));
    caption.set_halign(Align::Center);
    caption.set_valign(Align::Center);
    widget.add(&caption);
    widget.set_can_focus(true);
    add_classes(&widget, class);
    widget
}
fn icon_button(icon: &str, tooltip: &str, class: &str) -> Button {
    let widget = Button::new();
    let image = gtk::Image::from_icon_name(Some(icon), gtk::IconSize::Button);
    image.set_pixel_size(20);
    image.set_halign(Align::Center);
    image.set_valign(Align::Center);
    widget.add(&image);
    widget.set_can_focus(true);
    widget.set_tooltip_text(Some(tooltip));
    widget.set_halign(Align::Center);
    widget.set_valign(Align::Center);
    add_classes(&widget, class);
    widget
}
fn set_button_icon(widget: &Button, icon: &str) {
    if let Some(image) = widget
        .children()
        .first()
        .and_then(|child| child.downcast_ref::<gtk::Image>())
    {
        image.set_from_icon_name(Some(icon), gtk::IconSize::Button);
        image.set_pixel_size(20);
    }
}
fn icon_text_button(text: &str, class: &str) -> Button {
    button(text, class)
}
fn clear(container: &GtkBox) {
    for child in container.children() {
        container.remove(&child);
    }
}
fn section(container: &GtkBox, text: &str) {
    container.pack_start(&label(text, "mv-popover-section"), false, false, 0);
}
fn show_popover_content(content: &GtkBox) {
    content.show_all();
    if let Some(parent) = content.parent() {
        // Parent is the GtkScrolledWindow.
        parent.show_all();
        if let Some(grand) = parent.parent() {
            grand.show_all();
        }
    }
}

fn popover(button: &Button) -> (Popover, GtkBox) {
    let popover = Popover::new(Some(button));
    popover.set_position(gtk::PositionType::Top);
    popover.set_modal(false);
    popover.set_constrain_to(gtk::PopoverConstraint::Window);
    popover.style_context().add_class("mv-popover");
    let scroller = ScrolledWindow::new(None::<&gtk::Adjustment>, None::<&gtk::Adjustment>);
    scroller.set_policy(gtk::PolicyType::Never, gtk::PolicyType::Automatic);
    scroller.set_max_content_height(420);
    scroller.set_propagate_natural_height(true);
    scroller.set_propagate_natural_width(true);
    let content = GtkBox::new(Orientation::Vertical, 6);
    content.style_context().add_class("mv-popover-box");
    scroller.add(&content);
    scroller.show_all();
    popover.add(&scroller);
    popover.connect_show(|popover| popover.set_position(gtk::PositionType::Top));
    (popover, content)
}
fn emit(window: &tauri::WebviewWindow, command: &str) {
    let _ = window.emit("movirune-player-command", command.to_string());
}
fn toggle_fullscreen(window: &tauri::WebviewWindow) {
    let _ = crate::window_state::toggle_player_fullscreen(window);
}
fn label_hms(seconds: Option<f64>) -> String {
    let Some(seconds) = seconds.filter(|value| value.is_finite() && *value >= 0.0) else {
        return "–".to_string();
    };
    let total = seconds.floor() as u64;
    format!("{}:{:02}", total / 60, total % 60)
}
fn state_label(snapshot: &Snapshot) -> &'static str {
    if snapshot.rebuffering && matches!(snapshot.state, movirune_mpv::PlaybackState::Buffering) {
        return "Rebuffering";
    }
    match snapshot.state {
        movirune_mpv::PlaybackState::Connecting => "Connecting",
        movirune_mpv::PlaybackState::Buffering => "Buffering",
        movirune_mpv::PlaybackState::Initializing => "Initializing video",
        movirune_mpv::PlaybackState::Ready => "Preparing video",
        movirune_mpv::PlaybackState::Playing => "Playing",
        movirune_mpv::PlaybackState::Paused => "Paused",
        movirune_mpv::PlaybackState::Seeking => "Seeking",
        movirune_mpv::PlaybackState::Stalled => "Stalled",
        movirune_mpv::PlaybackState::Reconnecting => "Reconnecting",
        movirune_mpv::PlaybackState::Ended => "Ended",
        movirune_mpv::PlaybackState::Failed => "Failed",
        movirune_mpv::PlaybackState::Cancelled => "Stopped",
        movirune_mpv::PlaybackState::Disposed => "Stopped",
        _ => "Playing",
    }
}
fn latest_snapshot(latest: &Rc<RefCell<Option<Box<Snapshot>>>>) -> Option<Box<Snapshot>> {
    latest.borrow().clone()
}
fn control(session: Rc<Cell<u64>>, action: Action) {
    let id = session.get();
    if id == 0 {
        return;
    }
    // Never block GTK main loop on mpv commands; a stuck command freezes all controls.
    std::thread::spawn(move || {
        let _ = player::chrome_control(id, &action);
    });
}
fn add_action_button(
    container: &GtkBox,
    text: &str,
    selected: bool,
    session: Rc<Cell<u64>>,
    action: Action,
) {
    let widget = button(
        text,
        if selected {
            "mv-native-btn mv-option mv-selected"
        } else {
            "mv-native-btn mv-option"
        },
    );
    widget.connect_clicked(move |_| control(session.clone(), action.clone()));
    container.pack_start(&widget, false, false, 0);
}

pub struct Chrome {
    shell: EventBox,
    top: GtkBox,
    bottom: GtkBox,
    title: Label,
    subtitle: Label,
    live_badge: Label,
    state_chip: Label,
    fullscreen: Button,
    timeline_row: GtkBox,
    timeline: Scale,
    timeline_adj: gtk::Adjustment,
    buffered_bar: gtk::ProgressBar,
    current: Label,
    remaining: Label,
    status_row: GtkBox,
    status_left: Label,
    status_right: Label,
    buffer_chip: Label,
    prev_episode: Button,
    back10: Button,
    play_pause: Button,
    forward10: Button,
    next_episode: Button,
    go_live: Button,
    mute: Button,
    volume: Scale,
    volume_adj: gtk::Adjustment,
    audio_button: Button,
    subtitles_button: Button,
    episodes_button: Button,
    source_button: Button,
    settings_button: Button,
    audio_popover: Popover,
    subtitles_popover: Popover,
    episodes_popover: Popover,
    settings_popover: Popover,
    diagnostics_popover: Popover,
    session: Rc<Cell<u64>>,
    window: tauri::WebviewWindow,
    active: Rc<Cell<bool>>,
    updating: Rc<Cell<bool>>,
    latest: Rc<RefCell<Option<Box<Snapshot>>>>,
    meta: Rc<RefCell<ChromeMeta>>,
    last_activity: Rc<Cell<Instant>>,
    idle: Rc<Cell<bool>>,
    seek_timer: Rc<RefCell<Option<glib::SourceId>>>,
    volume_timer: Rc<RefCell<Option<glib::SourceId>>>,
}

impl Chrome {
    pub fn new(window: tauri::WebviewWindow) -> Self {
        install_css();
        let session = Rc::new(Cell::new(0u64));
        let active = Rc::new(Cell::new(false));
        let updating = Rc::new(Cell::new(false));
        let latest: Rc<RefCell<Option<Box<Snapshot>>>> = Rc::new(RefCell::new(None));
        let meta = Rc::new(RefCell::new(ChromeMeta::default()));
        let last_activity = Rc::new(Cell::new(Instant::now()));
        let idle = Rc::new(Cell::new(false));
        let seek_timer: Rc<RefCell<Option<glib::SourceId>>> = Rc::new(RefCell::new(None));
        let volume_timer: Rc<RefCell<Option<glib::SourceId>>> = Rc::new(RefCell::new(None));
        let root = Overlay::new();
        root.set_hexpand(true);
        root.set_vexpand(true);
        root.set_halign(Align::Fill);
        root.set_valign(Align::Fill);
        let column = GtkBox::new(Orientation::Vertical, 0);
        column.set_hexpand(true);
        column.set_vexpand(true);
        root.add(&column);
        let top = GtkBox::new(Orientation::Horizontal, 10);
        top.set_hexpand(true);
        top.style_context().add_class("mv-native-top");
        let bottom = GtkBox::new(Orientation::Vertical, 8);
        bottom.set_hexpand(true);
        bottom.style_context().add_class("mv-native-bottom");
        let spacer = GtkBox::new(Orientation::Vertical, 0);
        spacer.set_vexpand(true);
        spacer.set_can_focus(false);
        // Top/bottom bars own GDK windows so visible controls receive clicks.
        // Spacer has no window and passes events through to GLArea for mouse-move reveal.
        let top_shell = EventBox::new();
        top_shell.set_visible_window(true);
        top_shell.set_above_child(false);
        top_shell.set_hexpand(true);
        top_shell.add(&top);
        let bottom_shell = EventBox::new();
        bottom_shell.set_visible_window(true);
        bottom_shell.set_above_child(false);
        bottom_shell.set_hexpand(true);
        bottom_shell.add(&bottom);
        column.pack_start(&top_shell, false, false, 0);
        column.pack_start(&spacer, true, true, 0);
        column.pack_start(&bottom_shell, false, false, 0);
        let shell = EventBox::new();
        shell.set_visible_window(false);
        shell.set_above_child(false);
        shell.set_hexpand(true);
        shell.set_vexpand(true);
        shell.set_halign(Align::Fill);
        shell.set_valign(Align::Fill);
        shell.set_no_show_all(true);
        shell.add(&root);
        for bar in [&top_shell, &bottom_shell] {
            bar.add_events(
                gtk::gdk::EventMask::POINTER_MOTION_MASK
                    | gtk::gdk::EventMask::ENTER_NOTIFY_MASK
                    | gtk::gdk::EventMask::BUTTON_PRESS_MASK,
            );
        }
        let shell_motion = shell.clone();
        for bar in [top_shell.clone(), bottom_shell.clone()] {
            let top_a = top.clone();
            let bottom_a = bottom.clone();
            let last_activity_a = last_activity.clone();
            let idle_a = idle.clone();
            let active_a = active.clone();
            let shell_a = shell_motion.clone();
            bar.connect_motion_notify_event(move |_, _| {
                if !active_a.get() {
                    return Propagation::Proceed;
                }
                last_activity_a.set(Instant::now());
                if idle_a.replace(false) {
                    remove_class(&top_a, "mv-idle");
                    remove_class(&bottom_a, "mv-idle");
                }
                top_a.set_visible(true);
                bottom_a.set_visible(true);
                shell_a.show();
                Propagation::Proceed
            });
            let top_b = top.clone();
            let bottom_b = bottom.clone();
            let last_activity_b = last_activity.clone();
            let idle_b = idle.clone();
            let active_b = active.clone();
            let shell_b = shell_motion.clone();
            bar.connect_enter_notify_event(move |_, _| {
                if !active_b.get() {
                    return Propagation::Proceed;
                }
                last_activity_b.set(Instant::now());
                if idle_b.replace(false) {
                    remove_class(&top_b, "mv-idle");
                    remove_class(&bottom_b, "mv-idle");
                }
                top_b.set_visible(true);
                bottom_b.set_visible(true);
                shell_b.show();
                Propagation::Proceed
            });
            let top_c = top.clone();
            let bottom_c = bottom.clone();
            let last_activity_c = last_activity.clone();
            let idle_c = idle.clone();
            let active_c = active.clone();
            let shell_c = shell_motion.clone();
            bar.connect_button_press_event(move |_, _| {
                if !active_c.get() {
                    return Propagation::Proceed;
                }
                last_activity_c.set(Instant::now());
                if idle_c.replace(false) {
                    remove_class(&top_c, "mv-idle");
                    remove_class(&bottom_c, "mv-idle");
                }
                top_c.set_visible(true);
                bottom_c.set_visible(true);
                shell_c.show();
                Propagation::Proceed
            });
        }

        let back = icon_button("go-previous-symbolic", "Back", "mv-native-btn mv-icon");
        {
            let window = window.clone();
            let bump = last_activity.clone();
            back.connect_clicked(move |_| {
                bump.set(Instant::now());
                emit(&window, "close");
            });
        }
        top.pack_start(&back, false, false, 0);
        let heading = GtkBox::new(Orientation::Vertical, 2);
        heading.set_hexpand(true);
        let title = label("Playing", "mv-native-title");
        let subtitle = label("", "mv-native-sub");
        for text_label in [&title, &subtitle] {
            text_label.set_halign(Align::Fill);
            text_label.set_hexpand(true);
            text_label.set_xalign(0.0);
            text_label.set_ellipsize(pango::EllipsizeMode::End);
        }
        heading.pack_start(&title, false, false, 0);
        heading.pack_start(&subtitle, false, false, 0);
        top.pack_start(&heading, true, true, 0);
        let live_badge = label("LIVE", "mv-native-live");
        top.pack_start(&live_badge, false, false, 0);
        let state_chip = label("", "mv-native-chip");
        state_chip.set_visible(false);

        let timeline_row = GtkBox::new(Orientation::Horizontal, 10);
        timeline_row.set_hexpand(true);
        let current = label("0:00", "mv-native-time");
        let timeline_adj = gtk::Adjustment::new(0.0, 0.0, 100.0, 1.0, 10.0, 0.0);
        let timeline = Scale::new(Orientation::Horizontal, Some(&timeline_adj));
        timeline.set_draw_value(false);
        timeline.set_hexpand(true);
        let timeline_wrap = Overlay::new();
        timeline_wrap.set_hexpand(true);
        timeline_wrap.set_valign(Align::Center);
        let buffered_bar = gtk::ProgressBar::new();
        buffered_bar.set_show_text(false);
        buffered_bar.set_hexpand(true);
        buffered_bar.set_valign(Align::Center);
        buffered_bar.set_margin_start(8);
        buffered_bar.set_margin_end(8);
        buffered_bar.style_context().add_class("mv-buffer-bar");
        timeline_wrap.add(&buffered_bar);
        timeline
            .style_context()
            .add_class("mv-native-timeline-scale");
        timeline_wrap.add_overlay(&timeline);
        let remaining = label("–", "mv-native-time");
        timeline_row.pack_start(&current, false, false, 0);
        timeline_row.pack_start(&timeline_wrap, true, true, 0);
        timeline_row.pack_start(&remaining, false, false, 0);
        bottom.pack_start(&timeline_row, false, false, 0);
        {
            let session = session.clone();
            let updating = updating.clone();
            let bump = last_activity.clone();
            let pending = Rc::new(Cell::new(0.0f64));
            let timer = seek_timer.clone();
            timeline.connect_value_changed(move |scale| {
                if updating.get() {
                    return;
                }
                bump.set(Instant::now());
                let target = scale.value().max(0.0);
                pending.set(target);
                if let Some(id) = timer.borrow_mut().take() {
                    cancel_source(id);
                }
                let session = session.clone();
                let pending = pending.clone();
                let id = glib::timeout_add_local(Duration::from_millis(80), move || {
                    let value = pending.get().round() as u32;
                    control(session.clone(), Action::Seek(value));
                    ControlFlow::Break
                });
                *timer.borrow_mut() = Some(id);
            });
        }
        let status_row = GtkBox::new(Orientation::Horizontal, 10);
        let status_left = label("Playing", "mv-native-status");
        let status_right = label("0:00 / –", "mv-native-status");
        status_right.set_hexpand(true);
        status_right.set_halign(Align::End);
        status_row.pack_start(&status_left, false, false, 0);
        status_row.pack_start(&status_right, true, true, 0);
        bottom.pack_start(&status_row, false, false, 0);
        let status_row = status_row;
        let controls = GtkBox::new(Orientation::Horizontal, 7);
        controls.set_hexpand(true);
        let prev_episode = icon_button(
            "media-skip-backward-symbolic",
            "Previous episode",
            "mv-native-btn mv-icon",
        );
        let back10 = icon_button(
            "media-seek-backward-symbolic",
            "Rewind 10 seconds",
            "mv-native-btn mv-icon",
        );
        let play_pause = icon_button(
            "media-playback-pause-symbolic",
            "Pause",
            "mv-native-btn mv-icon mv-primary",
        );
        let forward10 = icon_button(
            "media-seek-forward-symbolic",
            "Forward 10 seconds",
            "mv-native-btn mv-icon",
        );
        let next_episode = icon_button(
            "media-skip-forward-symbolic",
            "Next episode",
            "mv-native-btn mv-icon",
        );
        let go_live = icon_text_button("Go Live", "mv-native-btn mv-text");
        controls.pack_start(&prev_episode, false, false, 0);
        controls.pack_start(&back10, false, false, 0);
        controls.pack_start(&play_pause, false, false, 0);
        controls.pack_start(&forward10, false, false, 0);
        controls.pack_start(&next_episode, false, false, 0);
        controls.pack_start(&go_live, false, false, 0);
        {
            let session = session.clone();
            let window = window.clone();
            let bump = last_activity.clone();
            prev_episode.connect_clicked(move |_| {
                bump.set(Instant::now());
                let meta = player::chrome_meta();
                emit(
                    &window,
                    if meta.live {
                        "prevChannel"
                    } else {
                        "prevEpisode"
                    },
                );
                let _ = session.get();
            });
        }
        {
            let session = session.clone();
            let window = window.clone();
            let bump = last_activity.clone();
            next_episode.connect_clicked(move |_| {
                bump.set(Instant::now());
                let meta = player::chrome_meta();
                emit(
                    &window,
                    if meta.live {
                        "nextChannel"
                    } else {
                        "nextEpisode"
                    },
                );
                let _ = session.get();
            });
        }
        {
            let session = session.clone();
            let latest = latest.clone();
            let bump = last_activity.clone();
            back10.connect_clicked(move |_| {
                bump.set(Instant::now());
                if let Some(snapshot) = latest_snapshot(&latest)
                    && snapshot.seekable != Some(false)
                    && let Some(position) = snapshot.position
                {
                    control(
                        session.clone(),
                        Action::Seek((position - 10.0).max(0.0).floor() as u32),
                    );
                }
            });
        }
        {
            let session = session.clone();
            let latest = latest.clone();
            let bump = last_activity.clone();
            forward10.connect_clicked(move |_| {
                bump.set(Instant::now());
                if let Some(snapshot) = latest_snapshot(&latest)
                    && snapshot.seekable != Some(false)
                    && let Some(position) = snapshot.position
                {
                    let duration = snapshot.duration.unwrap_or(position + 10.0);
                    control(
                        session.clone(),
                        Action::Seek((position + 10.0).min(duration).floor() as u32),
                    );
                }
            });
        }
        {
            let session = session.clone();
            let bump = last_activity.clone();
            play_pause.connect_clicked(move |_| {
                bump.set(Instant::now());
                control(session.clone(), Action::Pause);
            });
        }
        {
            let session = session.clone();
            let latest = latest.clone();
            let bump = last_activity.clone();
            go_live.connect_clicked(move |_| {
                bump.set(Instant::now());
                if let Some(snapshot) = latest_snapshot(&latest)
                    && snapshot.seekable == Some(true)
                    && let Some(duration) = snapshot.duration
                {
                    control(session.clone(), Action::Seek(duration.floor() as u32));
                }
            });
        }
        let right = GtkBox::new(Orientation::Horizontal, 7);
        let mute = icon_button(
            "audio-volume-high-symbolic",
            "Mute",
            "mv-native-btn mv-icon",
        );
        {
            let session = session.clone();
            let bump = last_activity.clone();
            mute.connect_clicked(move |_| {
                bump.set(Instant::now());
                control(session.clone(), Action::Mute);
            });
        }
        let volume_adj = gtk::Adjustment::new(75.0, 0.0, 100.0, 1.0, 5.0, 0.0);
        let volume = Scale::new(Orientation::Horizontal, Some(&volume_adj));
        volume.set_draw_value(false);
        volume.set_size_request(90, -1);
        volume.style_context().add_class("mv-native-scale");
        {
            let session = session.clone();
            let updating = updating.clone();
            let bump = last_activity.clone();
            let timer = volume_timer.clone();
            let pending = Rc::new(Cell::new(75.0f64));
            volume.connect_value_changed(move |scale| {
                if updating.get() {
                    return;
                }
                bump.set(Instant::now());
                pending.set(scale.value().max(0.0));
                if let Some(id) = timer.borrow_mut().take() {
                    cancel_source(id);
                }
                let session = session.clone();
                let pending = pending.clone();
                let id = glib::timeout_add_local(Duration::from_millis(80), move || {
                    control(
                        session.clone(),
                        Action::Volume(pending.get().round().clamp(0.0, 100.0) as u8),
                    );
                    ControlFlow::Break
                });
                *timer.borrow_mut() = Some(id);
            });
        }
        let audio_button = icon_button(
            "audio-x-generic-symbolic",
            "Audio tracks and output",
            "mv-native-btn mv-icon",
        );
        let subtitles_button = icon_button(
            "media-view-subtitles-symbolic",
            "Subtitles and appearance",
            "mv-native-btn mv-icon",
        );
        let episodes_button =
            icon_button("view-list-symbolic", "Episodes", "mv-native-btn mv-icon");
        let source_button = icon_button(
            "document-open-symbolic",
            "Change source",
            "mv-native-btn mv-icon",
        );
        let settings_button = icon_button(
            "emblem-system-symbolic",
            "Playback settings",
            "mv-native-btn mv-icon",
        );
        let fullscreen = icon_button(
            "view-fullscreen-symbolic",
            "Enter fullscreen",
            "mv-native-btn mv-icon",
        );
        {
            let window = window.clone();
            let bump = last_activity.clone();
            fullscreen.connect_clicked(move |_| {
                bump.set(Instant::now());
                toggle_fullscreen(&window);
            });
        }
        right.pack_start(&mute, false, false, 0);
        right.pack_start(&volume, false, false, 0);
        right.pack_start(&audio_button, false, false, 0);
        right.pack_start(&subtitles_button, false, false, 0);
        right.pack_start(&episodes_button, false, false, 0);
        right.pack_start(&source_button, false, false, 0);
        right.pack_start(&settings_button, false, false, 0);
        right.pack_end(&fullscreen, false, false, 0);
        controls.pack_end(&right, false, false, 0);
        bottom.pack_start(&controls, false, false, 0);

        let buffer_chip = label("Buffering…", "mv-native-buffer");
        buffer_chip.set_halign(Align::Center);
        buffer_chip.set_valign(Align::Center);
        buffer_chip.set_visible(false);
        buffer_chip.set_no_show_all(true);
        root.add_overlay(&buffer_chip);
        root.set_overlay_pass_through(&buffer_chip, true);

        let (audio_popover, audio_content) = popover(&audio_button);
        let (subtitles_popover, subtitles_content) = popover(&subtitles_button);
        let (episodes_popover, episodes_content) = popover(&episodes_button);
        let (settings_popover, settings_content) = popover(&settings_button);
        let (diagnostics_popover, diagnostics_content) = popover(&settings_button);
        for pop in [
            &audio_popover,
            &subtitles_popover,
            &episodes_popover,
            &settings_popover,
            &diagnostics_popover,
        ] {
            let last_activity_closed = last_activity.clone();
            let play_pause = play_pause.clone();
            let window = window.clone();
            pop.connect_closed(move |_| {
                last_activity_closed.set(Instant::now());
                play_pause.grab_focus();
                let _ = window.is_fullscreen();
            });
            let last_activity_motion = last_activity.clone();
            let top_motion = top.clone();
            let bottom_motion = bottom.clone();
            let idle_motion = idle.clone();
            let shell_motion = shell.clone();
            let active_motion = active.clone();
            pop.connect_motion_notify_event(move |_, _| {
                if active_motion.get() {
                    last_activity_motion.set(Instant::now());
                    if idle_motion.replace(false) {
                        remove_class(&top_motion, "mv-idle");
                        remove_class(&bottom_motion, "mv-idle");
                    }
                    top_motion.set_visible(true);
                    bottom_motion.set_visible(true);
                    shell_motion.show();
                }
                Propagation::Proceed
            });
            let last_activity_press = last_activity.clone();
            pop.connect_button_press_event(move |_, _| {
                last_activity_press.set(Instant::now());
                Propagation::Proceed
            });
            let last_activity_key = last_activity.clone();
            pop.connect_key_press_event(move |_, _| {
                last_activity_key.set(Instant::now());
                Propagation::Proceed
            });
        }
        let all_popovers = vec![
            audio_popover.clone(),
            subtitles_popover.clone(),
            episodes_popover.clone(),
            settings_popover.clone(),
            diagnostics_popover.clone(),
        ];
        {
            let target = audio_popover.clone();
            let relative = audio_button.clone();
            let others = all_popovers.clone();
            audio_button.connect_clicked(move |_| {
                target.set_relative_to(Some(&relative));
                if target.is_visible() {
                    target.popdown();
                } else {
                    for p in &others {
                        if p != &target && p.is_visible() {
                            p.popdown();
                        }
                    }
                    target.popup();
                }
            });
        }
        {
            let target = subtitles_popover.clone();
            let relative = subtitles_button.clone();
            let others = all_popovers.clone();
            subtitles_button.connect_clicked(move |_| {
                target.set_relative_to(Some(&relative));
                if target.is_visible() {
                    target.popdown();
                } else {
                    for p in &others {
                        if p != &target && p.is_visible() {
                            p.popdown();
                        }
                    }
                    target.popup();
                }
            });
        }
        {
            let target = episodes_popover.clone();
            let relative = episodes_button.clone();
            let others = all_popovers.clone();
            episodes_button.connect_clicked(move |_| {
                target.set_relative_to(Some(&relative));
                if target.is_visible() {
                    target.popdown();
                } else {
                    for p in &others {
                        if p != &target && p.is_visible() {
                            p.popdown();
                        }
                    }
                    target.popup();
                }
            });
        }
        {
            let target = settings_popover.clone();
            let relative = settings_button.clone();
            let others = all_popovers.clone();
            settings_button.connect_clicked(move |_| {
                target.set_relative_to(Some(&relative));
                if target.is_visible() {
                    target.popdown();
                } else {
                    for p in &others {
                        if p != &target && p.is_visible() {
                            p.popdown();
                        }
                    }
                    target.popup();
                }
            });
        }
        {
            let content = audio_content.clone();
            let session = session.clone();
            let latest = latest.clone();
            audio_popover.connect_show(move |_| rebuild_audio(&content, &latest, &session));
        }
        {
            let content = subtitles_content.clone();
            let session = session.clone();
            let latest = latest.clone();
            let window = window.clone();
            subtitles_popover
                .connect_show(move |_| rebuild_subtitles(&content, &latest, &session, &window));
        }
        {
            let content = episodes_content.clone();
            let session = session.clone();
            let meta = meta.clone();
            let window = window.clone();
            episodes_popover
                .connect_show(move |_| rebuild_episodes(&content, &meta, &session, &window));
        }
        {
            let content = settings_content.clone();
            let session = session.clone();
            let latest = latest.clone();
            let window = window.clone();
            let diagnostics_popover = diagnostics_popover.clone();
            let settings_for_close = settings_popover.clone();
            settings_popover.connect_show(move |_| {
                rebuild_settings(
                    &content,
                    &latest,
                    &session,
                    &window,
                    &diagnostics_popover,
                    &settings_for_close,
                )
            });
        }
        {
            let content = diagnostics_content.clone();
            let session = session.clone();
            diagnostics_popover.connect_show(move |_| rebuild_diagnostics(&content, &session));
        }
        {
            let window = window.clone();
            let bump = last_activity.clone();
            source_button.connect_clicked(move |_| {
                bump.set(Instant::now());
                emit(&window, "changeSource");
            });
        }
        {
            let session = session.clone();
            let bump = last_activity.clone();
            episodes_button.connect_clicked(move |_| {
                bump.set(Instant::now());
                let meta = player::chrome_meta();
                if !meta.episodes.is_empty() {
                    let _ = session.get();
                }
            });
        }
        // Shell stays visible (transparent layout container). Motion over video is handled
        // by surface.rs GLArea hooks; motion over controls is handled by widget enter/motion.
        // Do NOT make shell a visible window: it would capture clicks away from GLArea.
        shell.add_events(
            gtk::gdk::EventMask::POINTER_MOTION_MASK | gtk::gdk::EventMask::ENTER_NOTIFY_MASK,
        );
        {
            let top = top.clone();
            let bottom = bottom.clone();
            let last_activity = last_activity.clone();
            let idle = idle.clone();
            let window = window.clone();
            let audio_popover_for_click = audio_popover.clone();
            let subtitles_popover_for_click = subtitles_popover.clone();
            let episodes_popover_for_click = episodes_popover.clone();
            let settings_popover_for_click = settings_popover.clone();
            let diagnostics_popover_for_click = diagnostics_popover.clone();
            shell.connect_button_press_event(move |shell, event| {
                last_activity.set(Instant::now());
                if idle.replace(false) {
                    remove_class(&top, "mv-idle");
                    remove_class(&bottom, "mv-idle");
                    top.set_visible(true);
                    bottom.set_visible(true);
                }
                if event.event_type() == gtk::gdk::EventType::DoubleButtonPress {
                    toggle_fullscreen(&window);
                    return Propagation::Stop;
                }
                // Outside-click dismissal only for background clicks on the chrome shell.
                let on_shell_bg = event
                    .window()
                    .zip(shell.window())
                    .is_some_and(|(hit, own)| hit == own);
                if on_shell_bg {
                    for pop in [
                        &audio_popover_for_click,
                        &subtitles_popover_for_click,
                        &episodes_popover_for_click,
                        &settings_popover_for_click,
                        &diagnostics_popover_for_click,
                    ] {
                        if pop.is_visible() {
                            pop.popdown();
                        }
                    }
                }
                Propagation::Proceed
            });
        }
        root.show_all();
        shell.hide();
        chrome_key_handler(
            window.clone(),
            session.clone(),
            active.clone(),
            latest.clone(),
            last_activity.clone(),
            top.clone(),
            bottom.clone(),
            idle.clone(),
            vec![
                audio_popover.clone(),
                subtitles_popover.clone(),
                episodes_popover.clone(),
                settings_popover.clone(),
                diagnostics_popover.clone(),
            ],
        );
        Chrome {
            shell,
            top,
            bottom,
            title,
            subtitle,
            live_badge,
            state_chip,
            fullscreen,
            timeline_row,
            timeline,
            timeline_adj,
            buffered_bar,
            current,
            remaining,
            status_row,
            status_left,
            status_right,
            buffer_chip,
            prev_episode,
            back10,
            play_pause,
            forward10,
            next_episode,
            go_live,
            mute,
            volume,
            volume_adj,
            audio_button,
            subtitles_button,
            episodes_button,
            source_button,
            settings_button,
            audio_popover,
            subtitles_popover,
            episodes_popover,
            settings_popover,
            diagnostics_popover,
            session,
            window,
            active,
            updating,
            latest,
            meta,
            last_activity,
            idle,
            seek_timer,
            volume_timer,
        }
    }

    pub fn widget(&self) -> &EventBox {
        &self.shell
    }

    pub fn set_session(&self, session: u64) {
        self.session.set(session);
        *self.latest.borrow_mut() = None;
        *self.meta.borrow_mut() = ChromeMeta::default();
    }

    pub fn is_active(&self) -> bool {
        self.active.get()
    }

    pub fn note_activity(&self) {
        if !self.active.get() {
            return;
        }
        self.last_activity.set(Instant::now());
        if self.idle.replace(false) {
            remove_class(&self.top, "mv-idle");
            remove_class(&self.bottom, "mv-idle");
        }
        self.top.set_visible(true);
        self.bottom.set_visible(true);
        self.shell.show();
        if let Some(window) = self.shell.window() {
            window.set_cursor(None);
        }
        if let Ok(gtk_window) = self.window.gtk_window()
            && let Some(gdk_window) = gtk_window.window()
        {
            gdk_window.set_cursor(None);
        }
    }

    pub fn menu_open(&self) -> bool {
        self.audio_popover.is_visible()
            || self.subtitles_popover.is_visible()
            || self.episodes_popover.is_visible()
            || self.settings_popover.is_visible()
            || self.diagnostics_popover.is_visible()
    }

    pub fn activate(&self) {
        if self.active.get() {
            return;
        }
        self.active.set(true);
        self.last_activity.set(Instant::now());
        self.idle.set(false);
        remove_class(&self.top, "mv-idle");
        remove_class(&self.bottom, "mv-idle");
        self.top.set_visible(true);
        self.bottom.set_visible(true);
        self.shell.show();
        self.play_pause.grab_focus();
    }

    pub fn deactivate(&self) {
        // Idempotent: always tear down visible/popover state even if active flag drifted.
        self.active.set(false);
        self.updating.set(false);
        self.idle.set(false);
        self.last_activity.set(Instant::now());
        self.audio_popover.popdown();
        self.subtitles_popover.popdown();
        self.episodes_popover.popdown();
        self.settings_popover.popdown();
        self.diagnostics_popover.popdown();
        remove_class(&self.top, "mv-idle");
        remove_class(&self.bottom, "mv-idle");
        self.top.set_visible(true);
        self.bottom.set_visible(true);
        self.buffer_chip.set_visible(false);
        self.buffer_chip.set_text("Buffering…");
        self.live_badge.set_visible(false);
        self.state_chip.set_visible(false);
        // Preserve title/meta across source switches/fullscreen transitions; next session overwrites.
        self.status_left.set_text("");
        self.status_right.set_text("");
        self.status_row.set_visible(false);
        self.timeline_row.set_visible(true);
        *self.latest.borrow_mut() = None;
        self.shell.hide();
        self.shell.set_visible(false);
        if let Some(id) = self.seek_timer.borrow_mut().take() {
            cancel_source(id);
        }
        if let Some(id) = self.volume_timer.borrow_mut().take() {
            cancel_source(id);
        }
    }

    pub fn sync(&mut self, snapshot: &Snapshot) {
        if !self.active.get() {
            return;
        }
        *self.latest.borrow_mut() = Some(Box::new(snapshot.clone()));
        let meta = player::chrome_meta();
        *self.meta.borrow_mut() = meta.clone();
        self.updating.set(true);
        self.title.set_text(if meta.title.is_empty() {
            "Playing"
        } else {
            &meta.title
        });
        self.subtitle.set_text(&meta.subtitle);
        self.state_chip.set_visible(false);
        self.live_badge.set_visible(meta.live);
        let fullscreen = self.window.is_fullscreen().unwrap_or(false);
        set_button_icon(
            &self.fullscreen,
            if fullscreen {
                "view-restore-symbolic"
            } else {
                "view-fullscreen-symbolic"
            },
        );
        self.fullscreen.set_tooltip_text(Some(if fullscreen {
            "Exit fullscreen (F)"
        } else {
            "Enter fullscreen (F)"
        }));
        let mut state_text = state_label(snapshot).to_string();
        if !snapshot.first_frame && meta.live {
            state_text = "Connecting".into();
        }
        let _ = &mut state_text;

        let left_text = if meta.live {
            if meta.live_status.is_empty() {
                format!("LIVE · {}", state_label(snapshot))
            } else {
                format!("LIVE · {} · {}", meta.live_status, state_label(snapshot))
            }
        } else {
            let mut text = state_label(snapshot).to_string();
            if snapshot.duration.is_none() {
                text.push_str(" · duration unavailable");
            }
            if snapshot.seekable == Some(false) {
                text.push_str(" · seeking unavailable");
            }
            text
        };
        self.status_left.set_text(&left_text);
        let right_text = if meta.live {
            if !meta.program_next.is_empty() {
                format!("Next: {}", meta.program_next)
            } else if !meta.program_now.is_empty() {
                meta.program_now.clone()
            } else {
                "Live stream".into()
            }
        } else {
            String::new()
        };
        self.status_right.set_text(&right_text);
        self.status_right.set_visible(meta.live);
        let special_status = meta.live
            || snapshot.duration.is_none()
            || snapshot.seekable == Some(false)
            || matches!(
                snapshot.state,
                movirune_mpv::PlaybackState::Connecting
                    | movirune_mpv::PlaybackState::Buffering
                    | movirune_mpv::PlaybackState::Initializing
                    | movirune_mpv::PlaybackState::Seeking
                    | movirune_mpv::PlaybackState::Stalled
                    | movirune_mpv::PlaybackState::Reconnecting
            );
        self.status_row.set_visible(special_status);
        let position = snapshot.position.unwrap_or(0.0).max(0.0);
        let duration = snapshot.duration.unwrap_or(0.0).max(0.0);
        let seekable = snapshot.seekable != Some(false) && duration > 0.0;
        let live_timeshift = meta.live && snapshot.seekable == Some(true) && duration > 0.0;
        self.timeline_row.set_visible(!meta.live || live_timeshift);
        self.timeline
            .set_sensitive(seekable && (!meta.live || live_timeshift));
        self.timeline_adj.set_upper(duration.max(1.0));
        self.timeline_adj.set_value(position.min(duration.max(1.0)));
        let buffered_fraction = if duration > 0.0 {
            snapshot
                .buffered
                .map(|buffered| (buffered.max(position) / duration).clamp(0.0, 1.0))
                .unwrap_or(0.0)
        } else {
            0.0
        };
        self.buffered_bar.set_fraction(buffered_fraction);
        self.buffered_bar
            .set_visible((!meta.live || live_timeshift) && duration > 0.0);
        self.current.set_text(&label_hms(snapshot.position));
        self.remaining.set_text(&if snapshot.duration.is_some() {
            format!("-{}", label_hms(Some((duration - position).max(0.0))))
        } else {
            "–".into()
        });
        set_button_icon(
            &self.play_pause,
            if snapshot.paused {
                "media-playback-start-symbolic"
            } else {
                "media-playback-pause-symbolic"
            },
        );
        self.play_pause.set_tooltip_text(Some(if snapshot.paused {
            "Play (Space)"
        } else {
            "Pause (Space)"
        }));
        let live_pausable = !meta.live || live_timeshift;
        self.play_pause.set_sensitive(live_pausable);
        self.play_pause.set_tooltip_text(if live_pausable {
            None
        } else {
            Some("This live provider does not support pausing or timeshift.")
        });
        self.back10
            .set_sensitive(seekable && (!meta.live || live_timeshift));
        self.forward10
            .set_sensitive(seekable && (!meta.live || live_timeshift));
        self.back10.set_visible(!meta.live || live_timeshift);
        self.forward10.set_visible(!meta.live || live_timeshift);
        self.go_live.set_visible(live_timeshift);
        self.prev_episode.set_visible(if meta.live {
            meta.channel_count > 1
        } else {
            meta.can_previous_episode
        });
        self.next_episode.set_visible(if meta.live {
            meta.channel_count > 1
        } else {
            meta.can_next_episode
        });
        self.prev_episode.set_tooltip_text(Some(if meta.live {
            "Previous channel"
        } else {
            "Previous episode"
        }));
        self.next_episode.set_tooltip_text(Some(if meta.live {
            "Next channel"
        } else {
            "Next episode"
        }));
        self.episodes_button
            .set_visible(!meta.live && !meta.episodes.is_empty());
        self.source_button
            .set_visible(meta.live || meta.can_change_source);
        self.source_button.set_sensitive(if meta.live {
            true
        } else {
            meta.can_change_source
        });
        self.source_button.set_tooltip_text(Some(if meta.live {
            "Channels"
        } else {
            "Change source"
        }));
        self.mute.set_sensitive(true);
        set_button_icon(
            &self.mute,
            if snapshot.muted {
                "audio-volume-muted-symbolic"
            } else {
                "audio-volume-high-symbolic"
            },
        );
        self.mute.set_tooltip_text(Some(if snapshot.muted {
            "Unmute (M)"
        } else {
            "Mute (M)"
        }));
        let width = {
            let allocated = self.bottom.allocated_width();
            if allocated > 0 {
                allocated as f64
            } else {
                self.window
                    .inner_size()
                    .map(|size| size.width as f64 / self.window.scale_factor().unwrap_or(1.0))
                    .unwrap_or(1100.0)
            }
        };
        let compact = width < 980.0;
        let tight = width < 760.0;
        for widget in [
            self.audio_button.upcast_ref::<gtk::Widget>(),
            self.subtitles_button.upcast_ref::<gtk::Widget>(),
            self.settings_button.upcast_ref::<gtk::Widget>(),
            self.fullscreen.upcast_ref::<gtk::Widget>(),
            self.source_button.upcast_ref::<gtk::Widget>(),
            self.episodes_button.upcast_ref::<gtk::Widget>(),
            self.mute.upcast_ref::<gtk::Widget>(),
            self.prev_episode.upcast_ref::<gtk::Widget>(),
            self.back10.upcast_ref::<gtk::Widget>(),
            self.play_pause.upcast_ref::<gtk::Widget>(),
            self.forward10.upcast_ref::<gtk::Widget>(),
            self.next_episode.upcast_ref::<gtk::Widget>(),
            self.go_live.upcast_ref::<gtk::Widget>(),
        ] {
            if compact {
                add_class(widget, "mv-compact");
            } else {
                remove_class(widget, "mv-compact");
            }
            if tight {
                add_class(widget, "mv-tight");
            } else {
                remove_class(widget, "mv-tight");
            }
        }
        if compact {
            add_class(&self.bottom, "mv-compact");
        } else {
            remove_class(&self.bottom, "mv-compact");
        }
        self.audio_button.set_visible(true);
        self.subtitles_button.set_visible(true);
        let episodes_visible = !meta.live && !meta.episodes.is_empty();
        let source_visible = meta.live || meta.can_change_source;
        // Never hide an active menu anchor.
        self.episodes_button
            .set_visible(episodes_visible || self.episodes_popover.is_visible());
        self.source_button.set_visible(source_visible);
        self.settings_button.set_visible(true);
        self.fullscreen.set_visible(true);
        self.volume.set_visible(true);
        self.volume.set_width_request(if tight {
            72
        } else if compact {
            96
        } else {
            118
        });
        self.volume_adj
            .set_value(snapshot.volume.unwrap_or(0.0).clamp(0.0, 100.0));
        let buffering = !snapshot.first_frame
            || snapshot.buffering
            || matches!(
                snapshot.state,
                movirune_mpv::PlaybackState::Buffering | movirune_mpv::PlaybackState::Stalled
            );
        let seeking_text = matches!(snapshot.state, movirune_mpv::PlaybackState::Seeking);
        if buffering || seeking_text {
            self.buffer_chip.set_text(if seeking_text {
                "Seeking…"
            } else {
                "Buffering…"
            });
            self.buffer_chip.set_visible(true);
        } else {
            self.buffer_chip.set_visible(false);
        }
        let dragging = self.timeline.has_grab() || self.volume.has_grab();
        let menu_open = self.menu_open();
        if dragging {
            self.last_activity.set(Instant::now());
        }
        // Keep control affordances stable while menus are open or playback is buffering.
        // Never hide/relocate menu anchors while active.
        self.audio_button.set_sensitive(true);
        self.subtitles_button.set_sensitive(true);
        self.episodes_button.set_sensitive(true);
        self.source_button.set_sensitive(if meta.live {
            true
        } else {
            meta.can_change_source
        });
        self.settings_button.set_sensitive(true);
        self.mute.set_sensitive(true);
        self.volume.set_sensitive(true);
        let inactive = self.last_activity.get().elapsed() > Duration::from_secs(3);
        let should_idle = inactive && !dragging;
        if should_idle {
            // Close menus on inactivity, then hide controls/cursor. No reopen on next mouse move.
            if menu_open {
                self.audio_popover.popdown();
                self.subtitles_popover.popdown();
                self.episodes_popover.popdown();
                self.settings_popover.popdown();
                self.diagnostics_popover.popdown();
            }
            add_class(&self.top, "mv-idle");
            add_class(&self.bottom, "mv-idle");
            self.shell.hide();
            if let Some(window) = self.shell.window() {
                window.set_cursor(gtk::gdk::Cursor::from_name(&window.display(), "none").as_ref());
            }
            if let Ok(gtk_window) = self.window.gtk_window()
                && let Some(gdk_window) = gtk_window.window()
            {
                gdk_window.set_cursor(
                    gtk::gdk::Cursor::from_name(&gdk_window.display(), "none").as_ref(),
                );
            }
            self.idle.set(true);
        } else {
            remove_class(&self.top, "mv-idle");
            remove_class(&self.bottom, "mv-idle");
            self.top.set_visible(true);
            self.bottom.set_visible(true);
            self.shell.show();
            if let Some(window) = self.shell.window() {
                window.set_cursor(None);
            }
            if let Ok(gtk_window) = self.window.gtk_window()
                && let Some(gdk_window) = gtk_window.window()
            {
                gdk_window.set_cursor(None);
            }
            self.idle.set(false);
        }
        self.updating.set(false);
    }
}

fn rebuild_audio(
    content: &GtkBox,
    latest: &Rc<RefCell<Option<Box<Snapshot>>>>,
    session: &Rc<Cell<u64>>,
) {
    clear(content);
    content.pack_start(&label("Audio", "mv-popover-title"), false, false, 0);
    let Some(snapshot) = latest_snapshot(latest) else {
        content.pack_start(
            &label("No audio tracks reported yet.", "mv-popover-note"),
            false,
            false,
            0,
        );
        show_popover_content(content);
        return;
    };
    let tracks: Vec<Track> = snapshot
        .tracks
        .iter()
        .filter(|track| track.kind == "audio")
        .cloned()
        .collect();
    section(content, "LANGUAGE");
    for track in &tracks {
        let channels = track.channels.map(|count| match count {
            1 => "Mono".to_string(),
            2 => "Stereo".to_string(),
            6 => "5.1".to_string(),
            8 => "7.1".to_string(),
            other => format!("{other} channels"),
        });
        let title = [
            track.language.clone(),
            track.title.clone(),
            track.codec.clone(),
            if track.layout.is_empty() {
                channels.unwrap_or_default()
            } else {
                track.layout.clone()
            },
        ]
        .into_iter()
        .filter(|v| !v.is_empty())
        .collect::<Vec<_>>()
        .join(" · ");
        let caption = if title.is_empty() {
            format!("Audio track {}", track.id)
        } else {
            title
        };
        add_action_button(
            content,
            &caption,
            track.selected,
            session.clone(),
            Action::AudioTrack(track.id as u32),
        );
    }
    if tracks.is_empty() {
        content.pack_start(
            &label("No audio tracks reported yet.", "mv-popover-note"),
            false,
            false,
            0,
        );
    }
    section(content, "AUDIO OUTPUT");
    let current_name = if snapshot.audio_device.is_empty() {
        "auto".to_string()
    } else {
        snapshot.audio_device.clone()
    };
    let current_label = snapshot
        .audio_devices
        .iter()
        .find(|d| d.name == current_name)
        .map(|d| {
            if d.description.is_empty() {
                d.name.clone()
            } else {
                d.description.clone()
            }
        })
        .unwrap_or_else(|| {
            if current_name == "auto" {
                "Automatic (system default)".to_string()
            } else {
                current_name.clone()
            }
        });
    content.pack_start(
        &label(&format!("Current: {current_label}"), "mv-popover-note"),
        false,
        false,
        0,
    );
    let show_devices = gtk::ToggleButton::with_label("Show output devices");
    add_classes(&show_devices, "mv-native-btn mv-option");
    let devices_box = GtkBox::new(Orientation::Vertical, 4);
    devices_box.set_visible(false);
    {
        let devices_box = devices_box.clone();
        show_devices.connect_toggled(move |btn| {
            devices_box.set_visible(btn.is_active());
            btn.set_label(if btn.is_active() {
                "Hide output devices"
            } else {
                "Show output devices"
            });
        });
    }
    content.pack_start(&show_devices, false, false, 0);
    let mut has_devices = false;
    for device in &snapshot.audio_devices {
        has_devices = true;
        let label_text = if device.description.is_empty() {
            device.name.clone()
        } else {
            device.description.clone()
        };
        let selected = device.name == snapshot.audio_device
            || (snapshot.audio_device.is_empty() && device.name == "auto");
        let widget = button(
            &label_text,
            if selected {
                "mv-native-btn mv-option mv-selected"
            } else {
                "mv-native-btn mv-option"
            },
        );
        let session = session.clone();
        let name = device.name.clone();
        widget
            .connect_clicked(move |_| control(session.clone(), Action::AudioDevice(name.clone())));
        devices_box.pack_start(&widget, false, false, 0);
    }
    if !has_devices {
        devices_box.pack_start(
            &label("Automatic (system default)", "mv-popover-note"),
            false,
            false,
            0,
        );
    }
    content.pack_start(&devices_box, false, false, 0);
    section(
        content,
        &format!(
            "AUDIO DELAY · {} ms",
            (1000.0 * snapshot.audio_delay.unwrap_or(0.0)).round() as i32
        ),
    );
    let chips = GtkBox::new(Orientation::Horizontal, 5);
    for delta in [-500i32, -100, 100, 500] {
        let widget = button(
            &format!("{}{}", if delta > 0 { "+" } else { "" }, delta),
            "mv-native-btn",
        );
        let session = session.clone();
        let base = (1000.0 * snapshot.audio_delay.unwrap_or(0.0)).round() as i32;
        widget.connect_clicked(move |_| {
            control(
                session.clone(),
                Action::AudioDelay((base + delta).clamp(-10000, 10000)),
            )
        });
        chips.pack_start(&widget, false, false, 0);
    }
    let reset = button("Reset", "mv-native-btn");
    let session_reset = session.clone();
    reset.connect_clicked(move |_| control(session_reset.clone(), Action::AudioDelay(0)));
    chips.pack_start(&reset, false, false, 0);
    content.pack_start(&chips, false, false, 0);
    show_popover_content(content);
}

#[allow(clippy::too_many_arguments)]
fn add_slider_row(
    content: &GtkBox,
    label_text: &str,
    min: f64,
    max: f64,
    step: f64,
    value: f64,
    session: Rc<Cell<u64>>,
    action: impl Fn(f64) -> Action + 'static,
) {
    let row = GtkBox::new(Orientation::Horizontal, 8);
    let caption = label(label_text, "mv-native-sub");
    caption.set_size_request(90, -1);
    let adjustment = gtk::Adjustment::new(value, min, max, step, step * 2.0, 0.0);
    let scale = Scale::new(Orientation::Horizontal, Some(&adjustment));
    scale.set_draw_value(false);
    scale.set_hexpand(true);
    scale.style_context().add_class("mv-native-scale");
    scale.connect_value_changed(move |scale| {
        control(session.clone(), action(scale.value()));
    });
    row.pack_start(&caption, false, false, 0);
    row.pack_start(&scale, true, true, 0);
    content.pack_start(&row, false, false, 0);
}

fn rebuild_subtitles(
    content: &GtkBox,
    latest: &Rc<RefCell<Option<Box<Snapshot>>>>,
    session: &Rc<Cell<u64>>,
    window: &tauri::WebviewWindow,
) {
    clear(content);
    content.pack_start(&label("Subtitles", "mv-popover-title"), false, false, 0);
    let Some(snapshot) = latest_snapshot(latest) else {
        content.pack_start(
            &label("No subtitle tracks reported yet.", "mv-popover-note"),
            false,
            false,
            0,
        );
        show_popover_content(content);
        return;
    };
    let tracks: Vec<Track> = snapshot
        .tracks
        .iter()
        .filter(|track| track.kind == "sub")
        .cloned()
        .collect();
    let none_selected = !tracks.iter().any(|track| track.selected);
    add_action_button(
        content,
        "Off",
        none_selected,
        session.clone(),
        Action::SubtitleTrack(0),
    );
    for track in &tracks {
        let indicators = [
            if track.forced { "Forced" } else { "" },
            if track.default { "Default" } else { "" },
            if track.external {
                "External"
            } else {
                "Embedded"
            },
        ]
        .into_iter()
        .filter(|value| !value.is_empty())
        .collect::<Vec<_>>()
        .join(" · ");
        let title = [track.language.clone(), track.title.clone(), indicators]
            .into_iter()
            .filter(|v| !v.is_empty())
            .collect::<Vec<_>>()
            .join(" · ");
        let caption = if title.is_empty() {
            format!("Subtitle track {}", track.id)
        } else {
            title
        };
        add_action_button(
            content,
            &caption,
            track.selected,
            session.clone(),
            Action::SubtitleTrack(track.id as u32),
        );
    }
    let pick = button("Open local subtitle file…", "mv-native-btn");
    {
        let window = window.clone();
        pick.connect_clicked(move |_| emit(&window, "loadSubtitle"));
    }
    content.pack_start(&pick, false, false, 0);
    section(content, "APPEARANCE");
    add_slider_row(
        content,
        "Size",
        20.0,
        72.0,
        2.0,
        snapshot.subtitle_font_size.unwrap_or(48) as f64,
        session.clone(),
        |value| Action::FontSize(value.round() as u8),
    );
    add_slider_row(
        content,
        "Position",
        60.0,
        100.0,
        5.0,
        snapshot.subtitle_position.unwrap_or(100) as f64,
        session.clone(),
        |value| Action::SubtitlePosition(value.round() as u8),
    );
    let outline_row = GtkBox::new(Orientation::Horizontal, 5);
    for label_text in ["0", "1", "2", "3", "4"] {
        let widget = button(label_text, "mv-native-btn");
        let session = session.clone();
        let value = label_text.parse::<u8>().unwrap_or(2);
        widget.connect_clicked(move |_| control(session.clone(), Action::SubtitleOutline(value)));
        outline_row.pack_start(&widget, false, false, 0);
    }
    section(content, "OUTLINE");
    content.pack_start(&outline_row, false, false, 0);
    let background_row = GtkBox::new(Orientation::Horizontal, 5);
    for (label_text, value) in [
        ("0%", 0u8),
        ("25%", 25),
        ("50%", 50),
        ("75%", 75),
        ("100%", 100),
    ] {
        let widget = button(label_text, "mv-native-btn");
        let session = session.clone();
        widget
            .connect_clicked(move |_| control(session.clone(), Action::SubtitleBackground(value)));
        background_row.pack_start(&widget, false, false, 0);
    }
    section(content, "BACKGROUND");
    content.pack_start(&background_row, false, false, 0);
    let color_row = GtkBox::new(Orientation::Horizontal, 5);
    for (label_text, value) in [("White", 0u8), ("Yellow", 1), ("Cyan", 2)] {
        let widget = button(label_text, "mv-native-btn");
        let session = session.clone();
        widget.connect_clicked(move |_| control(session.clone(), Action::SubtitleColor(value)));
        color_row.pack_start(&widget, false, false, 0);
    }
    section(content, "COLOUR");
    content.pack_start(&color_row, false, false, 0);
    section(
        content,
        &format!(
            "SUBTITLE TIMING · {} ms",
            (1000.0 * snapshot.subtitle_delay.unwrap_or(0.0)).round() as i32
        ),
    );
    let timing = GtkBox::new(Orientation::Horizontal, 5);
    for delta in [-500i32, -100, 100, 500] {
        let widget = button(
            &format!("{}{}", if delta > 0 { "+" } else { "" }, delta),
            "mv-native-btn",
        );
        let session = session.clone();
        let base = (1000.0 * snapshot.subtitle_delay.unwrap_or(0.0)).round() as i32;
        widget.connect_clicked(move |_| {
            control(
                session.clone(),
                Action::SubtitleDelay((base + delta).clamp(-60000, 60000)),
            )
        });
        timing.pack_start(&widget, false, false, 0);
    }
    let reset = button("Reset", "mv-native-btn");
    let session_reset = session.clone();
    reset.connect_clicked(move |_| control(session_reset.clone(), Action::SubtitleDelay(0)));
    timing.pack_start(&reset, false, false, 0);
    content.pack_start(&timing, false, false, 0);
    show_popover_content(content);
}

fn rebuild_episodes(
    content: &GtkBox,
    meta: &Rc<RefCell<ChromeMeta>>,
    session: &Rc<Cell<u64>>,
    window: &tauri::WebviewWindow,
) {
    clear(content);
    let meta = meta.borrow().clone();
    content.pack_start(&label("Episodes", "mv-popover-title"), false, false, 0);
    if meta.episodes.is_empty() {
        content.pack_start(
            &label(
                "Episode selection is unavailable for this source.",
                "mv-popover-note",
            ),
            false,
            false,
            0,
        );
        content.show_all();
        return;
    }
    let mut seasons: Vec<u32> = meta.episodes.iter().map(|e| e.season).collect();
    seasons.sort();
    seasons.dedup();
    let current_season = meta
        .episodes
        .iter()
        .find(|e| e.current)
        .map(|e| e.season)
        .or_else(|| seasons.last().copied())
        .unwrap_or(0);
    let selected_season = Rc::new(Cell::new(current_season));
    let body = GtkBox::new(Orientation::Vertical, 6);
    if seasons.len() > 1 {
        let row = GtkBox::new(Orientation::Horizontal, 6);
        row.style_context().add_class("mv-chip-row");
        for season in &seasons {
            let season_value = *season;
            let chip = button(
                &format!("Season {season}"),
                if season_value == current_season {
                    "mv-native-btn mv-active"
                } else {
                    "mv-native-btn"
                },
            );
            {
                let body = body.clone();
                let meta = meta.clone();
                let window = window.clone();
                let session = session.clone();
                let selected_season = selected_season.clone();
                let row = row.clone();
                chip.connect_clicked(move |_| {
                    selected_season.set(season_value);
                    for child in row.children() {
                        if let Ok(btn) = child.downcast::<Button>() {
                            let is_active = btn
                                .label()
                                .map(|l| l == format!("Season {season_value}"))
                                .unwrap_or(false);
                            let ctx = btn.style_context();
                            if is_active {
                                ctx.add_class("mv-active");
                            } else {
                                ctx.remove_class("mv-active");
                            }
                        }
                    }
                    rebuild_episode_cards(&body, &meta, &window, &session, season_value);
                });
            }
            row.pack_start(&chip, false, false, 0);
        }
        content.pack_start(&row, false, false, 0);
    }
    content.pack_start(&body, false, false, 0);
    rebuild_episode_cards(&body, &meta, window, session, current_season);
    show_popover_content(content);
}

fn rebuild_episode_cards(
    content: &GtkBox,
    meta: &ChromeMeta,
    window: &tauri::WebviewWindow,
    session: &Rc<Cell<u64>>,
    selected_season: u32,
) {
    clear(content);
    let mut seasons: Vec<u32> = meta.episodes.iter().map(|e| e.season).collect();
    seasons.sort();
    seasons.dedup();
    let mut upcoming_kept = false;
    for (index, episode) in meta.episodes.iter().enumerate() {
        if seasons.len() > 1 && episode.season != selected_season && !episode.current {
            continue;
        }
        let released = episode.released || !episode.upcoming;
        if !released && !episode.current {
            if upcoming_kept {
                continue;
            }
            upcoming_kept = true;
        }
        let row = GtkBox::new(Orientation::Horizontal, 10);
        row.style_context().add_class("mv-episode-row");
        if episode.current {
            row.style_context().add_class("mv-selected");
        }
        let thumb = GtkBox::new(Orientation::Vertical, 0);
        thumb.set_size_request(120, 68);
        thumb.style_context().add_class("mv-episode-thumb");
        if !episode.thumbnail.trim().is_empty() {
            let image = gtk::Image::new();
            image.set_size_request(120, 68);
            image.set_halign(Align::Fill);
            image.set_valign(Align::Fill);
            thumb.pack_start(&image, true, true, 0);
            load_thumbnail_async(&image, episode.thumbnail.clone(), 120, 68);
        }
        let badge_text = if episode.current {
            "Now playing"
        } else if episode.upcoming {
            "Upcoming"
        } else {
            ""
        };
        if !badge_text.is_empty() {
            let badge = label(
                badge_text,
                if episode.upcoming {
                    "mv-episode-badge mv-upcoming"
                } else {
                    "mv-episode-badge"
                },
            );
            badge.set_halign(Align::Start);
            badge.set_valign(Align::Start);
            thumb.pack_start(&badge, false, false, 0);
        }
        let meta_col = GtkBox::new(Orientation::Vertical, 3);
        meta_col.set_hexpand(true);
        let top = label(
            &format!(
                "S{} E{}{}",
                episode.season,
                episode.number,
                if episode.runtime > 0 {
                    format!(" · {} min", episode.runtime)
                } else {
                    String::new()
                }
            ),
            "mv-native-sub",
        );
        top.set_halign(Align::Start);
        let title_text = if episode.title.is_empty() {
            format!("Episode {}", episode.number)
        } else {
            episode.title.clone()
        };
        let title = label(&title_text, "mv-native-title");
        title.set_halign(Align::Start);
        title.set_line_wrap(true);
        title.set_xalign(0.0);
        let status = if episode.upcoming {
            if episode.date.is_empty() {
                "Available soon".to_string()
            } else {
                format!("Available {}", episode.date)
            }
        } else if episode.current {
            "Now playing".to_string()
        } else if episode.watched {
            "Watched".to_string()
        } else {
            match episode.source_state.as_str() {
                "available" => "Released · source available".to_string(),
                "unavailable" => "Released · source unavailable".to_string(),
                _ => "Released · source not checked".to_string(),
            }
        };
        let status_lbl = label(&status, "mv-native-sub");
        status_lbl.set_halign(Align::Start);
        meta_col.pack_start(&top, false, false, 0);
        meta_col.pack_start(&title, false, false, 0);
        meta_col.pack_start(&status_lbl, false, false, 0);
        if episode.progress > 0.0 && !episode.current && !episode.watched {
            let progress = gtk::ProgressBar::new();
            progress.set_fraction(episode.progress.clamp(0.0, 1.0));
            progress.style_context().add_class("mv-buffer-bar");
            progress.set_hexpand(true);
            meta_col.pack_start(&progress, false, false, 0);
        }
        row.pack_start(&thumb, false, false, 0);
        row.pack_start(&meta_col, true, true, 0);
        let clickable = !episode.upcoming || episode.current;
        if clickable {
            let btn = gtk::Button::new();
            btn.set_relief(gtk::ReliefStyle::None);
            btn.add(&row);
            btn.style_context().add_class("mv-episode-card-btn");
            let window = window.clone();
            let session = session.clone();
            btn.connect_clicked(move |_| {
                let _ = session.get();
                emit(&window, &format!("episode:{index}"));
            });
            content.pack_start(&btn, false, false, 0);
        } else {
            row.set_sensitive(false);
            content.pack_start(&row, false, false, 0);
        }
    }
    show_popover_content(content);
}

fn rebuild_settings(
    content: &GtkBox,
    latest: &Rc<RefCell<Option<Box<Snapshot>>>>,
    session: &Rc<Cell<u64>>,
    window: &tauri::WebviewWindow,
    diagnostics_popover: &Popover,
    settings_popover: &Popover,
) {
    clear(content);
    content.pack_start(
        &label("Playback settings", "mv-popover-title"),
        false,
        false,
        0,
    );
    let snapshot = latest_snapshot(latest);
    section(content, "VIDEO QUALITY");
    let quality_note = if let Some(s) = snapshot.as_ref() {
        let res = match (s.width, s.height) {
            (Some(w), Some(h)) => format!("{w}x{h}"),
            _ => "unknown resolution".to_string(),
        };
        let codec = if s.video_codec.is_empty() {
            "unknown codec".to_string()
        } else {
            s.video_codec.clone()
        };
        let fps = s
            .fps
            .map(|v| format!("{v:.3} fps"))
            .unwrap_or_else(|| "fps unavailable".to_string());
        format!(
            "Actual decoded: {res} · {codec} · {fps}. Source quality is determined by the selected stream; use Change source to switch available sources."
        )
    } else {
        "Actual decoded quality unavailable until playback reports video state. Use Change source to select an available source.".to_string()
    };
    content.pack_start(&label(&quality_note, "mv-popover-note"), false, false, 0);
    content.pack_start(&label("Picture modes (aspect/zoom) only scale display; they do not increase source resolution.", "mv-popover-note"), false, false, 0);
    section(
        content,
        &format!(
            "PLAYBACK SPEED · {}×",
            snapshot.as_ref().and_then(|s| s.speed).unwrap_or(1.0)
        ),
    );
    let speed_row = GtkBox::new(Orientation::Horizontal, 5);
    for speed in [0.5f32, 0.75, 1.0, 1.25, 1.5, 2.0] {
        let label_text = format!("{speed}×");
        let widget = button(&label_text, "mv-native-btn");
        let session = session.clone();
        widget.connect_clicked(move |_| control(session.clone(), Action::Speed(speed)));
        speed_row.pack_start(&widget, false, false, 0);
    }
    content.pack_start(&speed_row, false, false, 0);
    section(content, "ASPECT RATIO");
    let aspect_row = GtkBox::new(Orientation::Horizontal, 5);
    for (label_text, value) in [("Original", 0u8), ("16:9", 1), ("4:3", 2), ("2.39:1", 3)] {
        let widget = button(label_text, "mv-native-btn");
        let session = session.clone();
        widget.connect_clicked(move |_| control(session.clone(), Action::Aspect(value)));
        aspect_row.pack_start(&widget, false, false, 0);
    }
    content.pack_start(&aspect_row, false, false, 0);
    section(content, "PICTURE MODE");
    let fit_row = GtkBox::new(Orientation::Horizontal, 5);
    for (label_text, value) in [("Fit", 0u8), ("Fill", 1), ("Original", 2)] {
        let widget = button(label_text, "mv-native-btn mv-option");
        let session = session.clone();
        let window = window.clone();
        widget.connect_clicked(move |_| {
            control(session.clone(), Action::AspectMode(value));
            emit(&window, &format!("picture:{value}"));
        });
        fit_row.pack_start(&widget, false, false, 0);
    }
    content.pack_start(&fit_row, false, false, 0);
    let current_zoom = snapshot
        .as_ref()
        .and_then(|item| item.video_zoom)
        .map(|zoom| (2f64.powf(zoom) * 100.0).round().clamp(100.0, 300.0))
        .unwrap_or(100.0);
    let zoom_row = GtkBox::new(Orientation::Horizontal, 8);
    let zoom_label = label(
        &format!("Custom zoom · {}%", current_zoom.round() as u32),
        "mv-native-sub",
    );
    zoom_label.set_size_request(140, -1);
    let zoom_adj = gtk::Adjustment::new(current_zoom, 100.0, 300.0, 5.0, 25.0, 0.0);
    let zoom_scale = Scale::new(Orientation::Horizontal, Some(&zoom_adj));
    zoom_scale.set_draw_value(false);
    zoom_scale.set_hexpand(true);
    zoom_scale.style_context().add_class("mv-native-scale");
    {
        let session = session.clone();
        let window = window.clone();
        zoom_scale.connect_value_changed(move |scale| {
            let percent = scale.value().round().clamp(100.0, 300.0) as u16;
            control(session.clone(), Action::Zoom(percent));
            emit(&window, &format!("zoom:{percent}"));
        });
    }
    let zoom_reset = button("Reset", "mv-native-btn mv-text");
    {
        let session = session.clone();
        let window = window.clone();
        zoom_reset.connect_clicked(move |_| {
            control(session.clone(), Action::Zoom(100));
            emit(&window, "zoom:100");
        });
    }
    zoom_row.pack_start(&zoom_label, false, false, 0);
    zoom_row.pack_start(&zoom_scale, true, true, 0);
    zoom_row.pack_start(&zoom_reset, false, false, 0);
    content.pack_start(&zoom_row, false, false, 0);
    section(
        content,
        &format!(
            "HARDWARE DECODING · {}",
            snapshot
                .as_ref()
                .map(|s| s.hw.clone())
                .filter(|hw| !hw.is_empty())
                .unwrap_or_else(|| "Auto".into())
        ),
    );
    let hw_row = GtkBox::new(Orientation::Horizontal, 5);
    for (label_text, value) in [("Auto-safe", 0u8), ("NVIDIA NVDEC", 2), ("Software", 1)] {
        let widget = button(label_text, "mv-native-btn");
        let session = session.clone();
        let window = window.clone();
        widget.connect_clicked(move |_| {
            control(session.clone(), Action::Hwdec(value));
            emit(&window, &format!("hwdec:{value}"));
        });
        hw_row.pack_start(&widget, false, false, 0);
    }
    content.pack_start(&hw_row, false, false, 0);
    section(content, "AUDIO / SUBTITLE SYNC");
    let sync_row = GtkBox::new(Orientation::Horizontal, 5);
    for (label_text, audio, delta) in [
        ("Audio −100 ms", true, -100i32),
        ("Audio +100 ms", true, 100),
        ("Subtitle −100 ms", false, -100),
        ("Subtitle +100 ms", false, 100),
    ] {
        let widget = button(label_text, "mv-native-btn");
        let session = session.clone();
        let base = snapshot
            .as_ref()
            .map(|s| {
                if audio {
                    1000.0 * s.audio_delay.unwrap_or(0.0)
                } else {
                    1000.0 * s.subtitle_delay.unwrap_or(0.0)
                }
            })
            .unwrap_or(0.0)
            .round() as i32;
        widget.connect_clicked(move |_| {
            if audio {
                control(
                    session.clone(),
                    Action::AudioDelay((base + delta).clamp(-10000, 10000)),
                );
            } else {
                control(
                    session.clone(),
                    Action::SubtitleDelay((base + delta).clamp(-60000, 60000)),
                );
            }
        });
        sync_row.pack_start(&widget, false, false, 0);
    }
    content.pack_start(&sync_row, false, false, 0);
    section(content, "ADVANCED");
    let advanced = GtkBox::new(Orientation::Horizontal, 5);
    let diagnostics = button("Playback diagnostics", "mv-native-btn");
    {
        let popover = diagnostics_popover.clone();
        let settings_popover = settings_popover.clone();
        diagnostics.connect_clicked(move |_| {
            settings_popover.popdown();
            popover.popup();
        });
    }
    let quality = button("Quality / source", "mv-native-btn");
    {
        let window = window.clone();
        let settings_popover = settings_popover.clone();
        quality.connect_clicked(move |_| {
            settings_popover.popdown();
            emit(&window, "quality");
        });
    }
    let source = button("Change source", "mv-native-btn");
    {
        let window = window.clone();
        source.connect_clicked(move |_| emit(&window, "changeSource"));
    }
    advanced.pack_start(&diagnostics, false, false, 0);
    advanced.pack_start(&quality, false, false, 0);
    advanced.pack_start(&source, false, false, 0);
    content.pack_start(&advanced, false, false, 0);
    let _ = (session, latest);
    show_popover_content(content);
}

fn rebuild_diagnostics(content: &GtkBox, session: &Rc<Cell<u64>>) {
    clear(content);
    content.pack_start(
        &label("Playback diagnostics", "mv-popover-title"),
        false,
        false,
        0,
    );
    let raw = player::chrome_diagnostics(session.get());
    let parsed: serde_json::Value =
        serde_json::from_str(&raw).unwrap_or_else(|_| serde_json::json!({"raw": raw}));
    let startup = parsed.get("startupMs").cloned().unwrap_or_default();
    let network = parsed.get("network").cloned().unwrap_or_default();
    let decoder = parsed.get("decoder").cloned().unwrap_or_default();
    let native = parsed.get("native").cloned().unwrap_or_default();
    let summary = format!(
        "Startup total: {} ms\nFirst frame: {} ms\nP2P total: {} ms (metadata {} / peer+open {} / first bytes {} / probe {} / prefetch {} / relay {})\n\nDownload: {} B/s\nPeers connected: {} (queued {} connecting {})\nBuffered: {} s\nPrefetched: {} B\n\nDecoder: {}  hwdec={}  {}x{} @ {} fps\nAudio: {} / {}\nState: {}  paused={} buffering={}\n\nRaw diagnostics are included below (Copy copies full redacted report).",
        startup
            .get("total")
            .and_then(|v| v.as_u64())
            .map(|v| v.to_string())
            .unwrap_or_else(|| "-".into()),
        startup
            .get("firstFrame")
            .and_then(|v| v.as_u64())
            .map(|v| v.to_string())
            .unwrap_or_else(|| "-".into()),
        startup
            .get("p2pTotal")
            .and_then(|v| v.as_u64())
            .map(|v| v.to_string())
            .unwrap_or_else(|| "-".into()),
        startup
            .get("p2pMetadata")
            .and_then(|v| v.as_u64())
            .map(|v| v.to_string())
            .unwrap_or_else(|| "-".into()),
        startup
            .get("p2pPeerDiscovery")
            .and_then(|v| v.as_u64())
            .map(|v| v.to_string())
            .unwrap_or_else(|| "-".into()),
        startup
            .get("p2pFirstMediaBytes")
            .and_then(|v| v.as_u64())
            .map(|v| v.to_string())
            .unwrap_or_else(|| "-".into()),
        startup
            .get("p2pContainerProbe")
            .and_then(|v| v.as_u64())
            .map(|v| v.to_string())
            .unwrap_or_else(|| "-".into()),
        startup
            .get("p2pPrefetch")
            .and_then(|v| v.as_u64())
            .map(|v| v.to_string())
            .unwrap_or_else(|| "-".into()),
        startup
            .get("p2pRelayStart")
            .and_then(|v| v.as_u64())
            .map(|v| v.to_string())
            .unwrap_or_else(|| "-".into()),
        network
            .get("downloadSpeedBytesPerSec")
            .and_then(|v| v.as_f64())
            .map(|v| format!("{v:.0}"))
            .unwrap_or_else(|| "-".into()),
        network
            .get("peersConnected")
            .and_then(|v| v.as_u64())
            .map(|v| v.to_string())
            .unwrap_or_else(|| "-".into()),
        network
            .get("peersQueued")
            .and_then(|v| v.as_u64())
            .map(|v| v.to_string())
            .unwrap_or_else(|| "-".into()),
        network
            .get("peersConnecting")
            .and_then(|v| v.as_u64())
            .map(|v| v.to_string())
            .unwrap_or_else(|| "-".into()),
        network
            .get("bufferedSeconds")
            .and_then(|v| v.as_f64())
            .map(|v| format!("{v:.2}"))
            .unwrap_or_else(|| "-".into()),
        network
            .get("prefetchedBytes")
            .and_then(|v| v.as_u64())
            .map(|v| v.to_string())
            .unwrap_or_else(|| "-".into()),
        decoder
            .get("videoCodec")
            .and_then(|v| v.as_str())
            .filter(|v| !v.is_empty())
            .unwrap_or("-"),
        decoder
            .get("hwdec")
            .and_then(|v| v.as_str())
            .filter(|v| !v.is_empty())
            .unwrap_or("-"),
        decoder
            .get("width")
            .and_then(|v| v.as_u64())
            .map(|v| v.to_string())
            .unwrap_or_else(|| "-".into()),
        decoder
            .get("height")
            .and_then(|v| v.as_u64())
            .map(|v| v.to_string())
            .unwrap_or_else(|| "-".into()),
        decoder
            .get("fps")
            .and_then(|v| v.as_f64())
            .map(|v| format!("{v:.2}"))
            .unwrap_or_else(|| "-".into()),
        decoder
            .get("audioCodec")
            .and_then(|v| v.as_str())
            .filter(|v| !v.is_empty())
            .unwrap_or("-"),
        decoder
            .get("audioOutput")
            .and_then(|v| v.as_str())
            .filter(|v| !v.is_empty())
            .unwrap_or("-"),
        native.get("state").and_then(|v| v.as_str()).unwrap_or("-"),
        native
            .get("paused")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
        native
            .get("buffering")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
    );
    let summary_label = label(&summary, "mv-diagnostic-text");
    summary_label.set_line_wrap(true);
    summary_label.set_line_wrap_mode(pango::WrapMode::WordChar);
    summary_label.set_xalign(0.0);
    summary_label.set_selectable(true);
    content.pack_start(&summary_label, false, false, 0);

    let report = Rc::new(RefCell::new(raw));
    let text = label(&report.borrow(), "mv-diagnostic-text");
    text.set_line_wrap(true);
    text.set_line_wrap_mode(pango::WrapMode::WordChar);
    text.set_xalign(0.0);
    text.set_selectable(false);
    let scroller = ScrolledWindow::new(None::<&gtk::Adjustment>, None::<&gtk::Adjustment>);
    scroller.set_policy(gtk::PolicyType::Automatic, gtk::PolicyType::Automatic);
    scroller.set_min_content_height(220);
    scroller.set_min_content_width(420);
    scroller.add(&text);
    content.pack_start(&scroller, true, true, 0);
    let copy = button("Copy redacted diagnostics", "mv-native-btn");
    {
        let report = report.clone();
        copy.connect_clicked(move |button| {
            button
                .clipboard(&gtk::gdk::SELECTION_CLIPBOARD)
                .set_text(&report.borrow());
        });
    }
    content.pack_start(&copy, false, false, 0);
    show_popover_content(content);
}

#[allow(clippy::too_many_arguments)]
fn chrome_key_handler(
    window: tauri::WebviewWindow,
    session: Rc<Cell<u64>>,
    active: Rc<Cell<bool>>,
    latest: Rc<RefCell<Option<Box<Snapshot>>>>,
    last_activity: Rc<Cell<Instant>>,
    top: GtkBox,
    bottom: GtkBox,
    idle: Rc<Cell<bool>>,
    popovers: Vec<Popover>,
) {
    let Some(gtk_window) = window.gtk_window().ok() else {
        return;
    };
    {
        let active = active.clone();
        let last_activity = last_activity.clone();
        let idle = idle.clone();
        let top = top.clone();
        let bottom = bottom.clone();
        gtk_window.add_events(gtk::gdk::EventMask::POINTER_MOTION_MASK);
        gtk_window.connect_motion_notify_event(move |_, _| {
            if !active.get() {
                return Propagation::Proceed;
            }
            last_activity.set(Instant::now());
            if idle.replace(false) {
                remove_class(&top, "mv-idle");
                remove_class(&bottom, "mv-idle");
                top.set_visible(true);
                bottom.set_visible(true);
            }
            Propagation::Proceed
        });
    }
    gtk_window.connect_key_press_event(move |_, event| {
        if !active.get() {
            return Propagation::Proceed;
        }
        last_activity.set(Instant::now());
        if idle.replace(false) {
            remove_class(&top, "mv-idle");
            remove_class(&bottom, "mv-idle");
            top.set_visible(true);
            bottom.set_visible(true);
        }
        let key = event.keyval();
        let lower = key
            .to_unicode()
            .map(|character| character.to_ascii_lowercase());
        if key == keys::Escape {
            let mut closed_menu = false;
            for pop in &popovers {
                if pop.is_visible() {
                    pop.popdown();
                    closed_menu = true;
                }
            }
            if closed_menu {
                return Propagation::Stop;
            }
            if window.is_fullscreen().unwrap_or(false) {
                let _ = crate::window_state::exit_player_fullscreen(&window);
            } else {
                emit(&window, "close");
            }
            return Propagation::Stop;
        }
        if key == keys::Left || key == keys::Right {
            if let Some(snapshot) = latest_snapshot(&latest)
                && snapshot.seekable != Some(false)
                && let Some(position) = snapshot.position
            {
                let delta = if key == keys::Left { -10.0 } else { 10.0 };
                let duration = snapshot.duration.unwrap_or(position + delta);
                control(
                    session.clone(),
                    Action::Seek((position + delta).clamp(0.0, duration).floor() as u32),
                );
            }
            return Propagation::Stop;
        }
        if key == keys::Up || key == keys::Down {
            let value = latest_snapshot(&latest)
                .and_then(|snapshot| snapshot.volume)
                .unwrap_or(75.0);
            let next = if key == keys::Up {
                value + 5.0
            } else {
                value - 5.0
            };
            control(
                session.clone(),
                Action::Volume(next.clamp(0.0, 100.0).round() as u8),
            );
            return Propagation::Stop;
        }
        match lower {
            Some('f') => {
                toggle_fullscreen(&window);
                Propagation::Stop
            }
            Some('m') => {
                control(session.clone(), Action::Mute);
                Propagation::Stop
            }
            Some(' ') | Some('k') => {
                let meta = player::chrome_meta();
                let pausable = !meta.live
                    || latest_snapshot(&latest).and_then(|snapshot| snapshot.seekable)
                        == Some(true);
                if pausable {
                    control(session.clone(), Action::Pause);
                }
                Propagation::Stop
            }
            _ => Propagation::Proceed,
        }
    });
}
