//! Native GTK player chrome. Rendering the video in a GtkGLArea below an
//! opaque WebKit layer is unreliable on NVIDIA Wayland/X11 because transparent
//! WebKit surfaces can retain stale frames. During embedded playback the web
//! view is hidden and these native controls are shown above the GLArea instead.
use crate::player::{self, ChromeMeta, Snapshot, Track};
use glib::{ControlFlow, Propagation};
use gtk::gdk::keys::constants as keys;
use gtk::{
    Align, Box as GtkBox, Button, ComboBoxText, EventBox, Label, Orientation, Overlay, Popover,
    Scale, ScrolledWindow, glib, pango, prelude::*,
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

const CSS: &str = r#"
.mv-native-top { padding: 10px 20px 12px; background-color: #090912; border-bottom: 1px solid #211f31; }
.mv-native-bottom { padding: 12px 20px 14px; background-color: #090912; border-top: 1px solid #211f31; }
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
fn set_button_label(widget: &Button, text: &str) {
    if let Some(child) = widget
        .children()
        .first()
        .and_then(|c| c.downcast_ref::<Label>())
    {
        child.set_text(text);
    }
}
fn clear(container: &GtkBox) {
    for child in container.children() {
        container.remove(&child);
    }
}
fn section(container: &GtkBox, text: &str) {
    container.pack_start(&label(text, "mv-popover-section"), false, false, 0);
}
fn popover(button: &Button) -> (Popover, GtkBox) {
    let popover = Popover::new(Some(button));
    popover.set_position(gtk::PositionType::Top);
    popover.style_context().add_class("mv-popover");
    let content = GtkBox::new(Orientation::Vertical, 5);
    content.style_context().add_class("mv-popover-box");
    content.set_spacing(5);
    popover.add(&content);
    popover.connect_show(|popover| popover.set_position(gtk::PositionType::Top));
    (popover, content)
}
fn emit(window: &tauri::WebviewWindow, command: &str) {
    let _ = window.emit("movirune-player-command", command.to_string());
}
fn toggle_fullscreen(window: &tauri::WebviewWindow) {
    let current = window.is_fullscreen().unwrap_or(false);
    let _ = window.set_fullscreen(!current);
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
    let _ = player::chrome_control(session.get(), &action);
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
    eyebrow: Label,
    live_badge: Label,
    state_chip: Label,
    fullscreen: Button,
    timeline_row: GtkBox,
    timeline: Scale,
    timeline_adj: gtk::Adjustment,
    buffered_bar: gtk::ProgressBar,
    current: Label,
    remaining: Label,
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
    volume_adj: gtk::Adjustment,
    episodes_button: Button,
    source_button: Button,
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
        column.pack_start(&top, false, false, 0);
        column.pack_start(&spacer, true, true, 0);
        column.pack_start(&bottom, false, false, 0);
        let shell = EventBox::new();
        shell.set_visible_window(false);
        shell.set_hexpand(true);
        shell.set_vexpand(true);
        shell.set_halign(Align::Fill);
        shell.set_valign(Align::Fill);
        shell.add(&root);

        let back = button("← Back", "mv-native-btn");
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
        let eyebrow = label("PLAYING", "mv-native-eyebrow");
        let title = label("Playing", "mv-native-title");
        let subtitle = label("", "mv-native-sub");
        for text_label in [&eyebrow, &title, &subtitle] {
            text_label.set_halign(Align::Fill);
            text_label.set_hexpand(true);
            text_label.set_xalign(0.0);
            text_label.set_ellipsize(pango::EllipsizeMode::End);
        }
        heading.pack_start(&eyebrow, false, false, 0);
        heading.pack_start(&title, false, false, 0);
        heading.pack_start(&subtitle, false, false, 0);
        top.pack_start(&heading, true, true, 0);
        let live_badge = label("LIVE", "mv-native-live");
        top.pack_start(&live_badge, false, false, 0);
        let state_chip = label("Windowed · Playing", "mv-native-chip");
        top.pack_start(&state_chip, false, false, 0);
        let fullscreen = button("Fullscreen", "mv-native-btn");
        {
            let window = window.clone();
            let bump = last_activity.clone();
            fullscreen.connect_clicked(move |_| {
                bump.set(Instant::now());
                toggle_fullscreen(&window);
            });
        }
        top.pack_start(&fullscreen, false, false, 0);

        let timeline_row = GtkBox::new(Orientation::Horizontal, 10);
        timeline_row.set_hexpand(true);
        let current = label("0:00", "mv-native-time");
        let timeline_adj = gtk::Adjustment::new(0.0, 0.0, 100.0, 1.0, 10.0, 0.0);
        let timeline = Scale::new(Orientation::Horizontal, Some(&timeline_adj));
        timeline.set_draw_value(false);
        timeline.set_hexpand(true);
        timeline.style_context().add_class("mv-native-scale");
        let remaining = label("–", "mv-native-time");
        timeline_row.pack_start(&current, false, false, 0);
        timeline_row.pack_start(&timeline, true, true, 0);
        timeline_row.pack_start(&remaining, false, false, 0);
        bottom.pack_start(&timeline_row, false, false, 0);
        let buffered_bar = gtk::ProgressBar::new();
        buffered_bar.set_show_text(false);
        buffered_bar.set_hexpand(true);
        buffered_bar.style_context().add_class("mv-buffer-bar");
        bottom.pack_start(&buffered_bar, false, false, 0);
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
        let controls = GtkBox::new(Orientation::Horizontal, 7);
        controls.set_hexpand(true);
        let prev_episode = button("◀◀", "mv-native-btn");
        let back10 = button("−10", "mv-native-btn");
        let play_pause = button("▶", "mv-native-btn mv-primary");
        let forward10 = button("+10", "mv-native-btn");
        let next_episode = button("▶▶", "mv-native-btn");
        let go_live = button("Go Live", "mv-native-btn");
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
        let mute = button("Mute", "mv-native-btn");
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
        let audio_button = button("Audio", "mv-native-btn");
        let subtitles_button = button("Subtitles", "mv-native-btn");
        let episodes_button = button("Episodes", "mv-native-btn");
        let source_button = button("Source", "mv-native-btn");
        let settings_button = button("Settings", "mv-native-btn");
        right.pack_start(&mute, false, false, 0);
        right.pack_start(&volume, false, false, 0);
        right.pack_start(&audio_button, false, false, 0);
        right.pack_start(&subtitles_button, false, false, 0);
        right.pack_start(&episodes_button, false, false, 0);
        right.pack_start(&source_button, false, false, 0);
        right.pack_start(&settings_button, false, false, 0);
        controls.pack_end(&right, false, false, 0);
        bottom.pack_start(&controls, false, false, 0);

        let buffer_chip = label("Buffering…", "mv-native-buffer");
        buffer_chip.set_halign(Align::Center);
        buffer_chip.set_valign(Align::Center);
        root.add_overlay(&buffer_chip);
        root.set_overlay_pass_through(&buffer_chip, true);

        let (audio_popover, audio_content) = popover(&audio_button);
        let (subtitles_popover, subtitles_content) = popover(&subtitles_button);
        let (episodes_popover, episodes_content) = popover(&episodes_button);
        let (settings_popover, settings_content) = popover(&settings_button);
        let (diagnostics_popover, diagnostics_content) = popover(&settings_button);

        {
            let target = audio_popover.clone();
            audio_button.connect_clicked(move |_| {
                if target.is_visible() {
                    target.popdown();
                } else {
                    target.popup();
                }
            });
        }
        {
            let target = subtitles_popover.clone();
            subtitles_button.connect_clicked(move |_| {
                if target.is_visible() {
                    target.popdown();
                } else {
                    target.popup();
                }
            });
        }
        {
            let target = episodes_popover.clone();
            episodes_button.connect_clicked(move |_| {
                if target.is_visible() {
                    target.popdown();
                } else {
                    target.popup();
                }
            });
        }
        {
            let target = settings_popover.clone();
            settings_button.connect_clicked(move |_| {
                if target.is_visible() {
                    target.popdown();
                } else {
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
        let root_for_motion = shell.clone();
        shell.add_events(
            gtk::gdk::EventMask::POINTER_MOTION_MASK | gtk::gdk::EventMask::BUTTON_PRESS_MASK,
        );
        {
            let top = top.clone();
            let bottom = bottom.clone();
            let last_activity = last_activity.clone();
            let idle = idle.clone();
            shell.connect_motion_notify_event(move |_, _| {
                last_activity.set(Instant::now());
                if idle.replace(false) {
                    remove_class(&top, "mv-idle");
                    remove_class(&bottom, "mv-idle");
                    top.set_visible(true);
                    bottom.set_visible(true);
                }
                let _ = &root_for_motion;
                Propagation::Proceed
            });
        }
        {
            let top = top.clone();
            let bottom = bottom.clone();
            let last_activity = last_activity.clone();
            let idle = idle.clone();
            let window = window.clone();
            shell.connect_button_press_event(move |_, event| {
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
        );
        Chrome {
            shell,
            top,
            bottom,
            title,
            subtitle,
            eyebrow,
            live_badge,
            state_chip,
            fullscreen,
            timeline_row,
            timeline,
            timeline_adj,
            buffered_bar,
            current,
            remaining,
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
            volume_adj,
            episodes_button,
            source_button,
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
        if !self.active.get() {
            return;
        }
        self.active.set(false);
        self.audio_popover.popdown();
        self.subtitles_popover.popdown();
        self.episodes_popover.popdown();
        self.settings_popover.popdown();
        self.diagnostics_popover.popdown();
        self.shell.hide();
        if let Some(id) = self.seek_timer.borrow_mut().take() {
            cancel_source(id);
        }
        if let Some(id) = self.volume_timer.borrow_mut().take() {
            cancel_source(id);
        }
        let _ = self.window.set_fullscreen(false);
    }

    pub fn sync(&mut self, snapshot: &Snapshot) {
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
        self.eyebrow
            .set_text(if meta.live { "LIVE TV" } else { "PLAYING" });
        self.live_badge.set_visible(meta.live);
        let fullscreen = self.window.is_fullscreen().unwrap_or(false);
        set_button_label(
            &self.fullscreen,
            if fullscreen {
                "Exit fullscreen"
            } else {
                "Fullscreen"
            },
        );
        let mut state_text = state_label(snapshot).to_string();
        if !snapshot.first_frame && meta.live {
            state_text = "Connecting".into();
        }
        self.state_chip.set_text(&format!(
            "{} · {}",
            if fullscreen { "Fullscreen" } else { "Windowed" },
            state_text
        ));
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
            format!(
                "{} / {}",
                label_hms(snapshot.position),
                label_hms(snapshot.duration)
            )
        };
        self.status_right.set_text(&right_text);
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
        set_button_label(&self.play_pause, if snapshot.paused { "▶" } else { "II" });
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
        set_button_label(&self.prev_episode, if meta.live { "◀ CH" } else { "◀◀" });
        set_button_label(&self.next_episode, if meta.live { "CH ▶" } else { "▶▶" });
        self.episodes_button
            .set_visible(!meta.live && !meta.episodes.is_empty());
        self.source_button
            .set_visible(meta.live || meta.can_change_source);
        self.source_button.set_sensitive(if meta.live {
            true
        } else {
            meta.can_change_source
        });
        set_button_label(
            &self.source_button,
            if meta.live { "Channels" } else { "Source" },
        );
        self.mute.set_sensitive(true);
        set_button_label(&self.mute, if snapshot.muted { "Unmute" } else { "Mute" });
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
        let menu_open = self.audio_popover.is_visible()
            || self.subtitles_popover.is_visible()
            || self.episodes_popover.is_visible()
            || self.settings_popover.is_visible()
            || self.diagnostics_popover.is_visible();
        if menu_open {
            self.last_activity.set(Instant::now());
        }
        let playing = matches!(snapshot.state, movirune_mpv::PlaybackState::Playing)
            && !snapshot.paused
            && !buffering
            && !menu_open;
        let should_idle = playing && self.last_activity.get().elapsed() > Duration::from_secs(3);
        if should_idle != self.idle.get() {
            self.idle.set(should_idle);
            if should_idle {
                add_class(&self.top, "mv-idle");
                add_class(&self.bottom, "mv-idle");
                self.top.set_visible(false);
                self.bottom.set_visible(false);
            } else {
                remove_class(&self.top, "mv-idle");
                remove_class(&self.bottom, "mv-idle");
                self.top.set_visible(true);
                self.bottom.set_visible(true);
            }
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
        content.show_all();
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
        let title = [track.language.clone(), track.title.clone()]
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
    let devices = ComboBoxText::new();
    devices.style_context().add_class("mv-popover-combo");
    let mut selected_index = 0u32;
    for (index, device) in snapshot.audio_devices.iter().enumerate() {
        let label_text = if device.description.is_empty() {
            device.name.clone()
        } else {
            device.description.clone()
        };
        devices.append(Some(&device.name), &label_text);
        if device.name == snapshot.audio_device {
            selected_index = index as u32;
        }
    }
    if snapshot.audio_devices.is_empty() {
        devices.append(Some("auto"), "Automatic");
    } else if !snapshot
        .audio_devices
        .iter()
        .any(|device| device.name == snapshot.audio_device)
    {
        devices.append(Some("auto"), "Automatic");
        selected_index = (snapshot.audio_devices.len()) as u32;
    }
    devices.set_active(Some(selected_index));
    {
        let session = session.clone();
        devices.connect_changed(move |combo| {
            if let Some(name) = combo.active_id() {
                control(session.clone(), Action::AudioDevice(name.to_string()));
            }
        });
    }
    content.pack_start(&devices, false, false, 0);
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
    content.show_all();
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
        content.show_all();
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
        let title = [track.language.clone(), track.title.clone()]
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
    content.show_all();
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
    }
    for (index, episode) in meta.episodes.iter().enumerate() {
        let caption = format!(
            "S{} E{} · {}",
            episode.season, episode.number, episode.title
        );
        let widget = button(
            &caption,
            if episode.current {
                "mv-native-btn mv-option mv-selected"
            } else {
                "mv-native-btn mv-option"
            },
        );
        let window = window.clone();
        let session = session.clone();
        widget.connect_clicked(move |_| {
            let _ = session.get();
            emit(&window, &format!("episode:{index}"));
        });
        content.pack_start(&widget, false, false, 0);
    }
    content.show_all();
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
    section(content, "VIDEO FIT");
    let fit_row = GtkBox::new(Orientation::Horizontal, 5);
    for (label_text, value) in [("Fit", 0u8), ("Fill", 1), ("Original size", 2)] {
        let widget = button(label_text, "mv-native-btn");
        let session = session.clone();
        widget.connect_clicked(move |_| control(session.clone(), Action::AspectMode(value)));
        fit_row.pack_start(&widget, false, false, 0);
    }
    content.pack_start(&fit_row, false, false, 0);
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
    let source = button("Change source", "mv-native-btn");
    {
        let window = window.clone();
        source.connect_clicked(move |_| emit(&window, "changeSource"));
    }
    advanced.pack_start(&diagnostics, false, false, 0);
    advanced.pack_start(&source, false, false, 0);
    content.pack_start(&advanced, false, false, 0);
    let _ = (session, latest);
    content.show_all();
}

fn rebuild_diagnostics(content: &GtkBox, session: &Rc<Cell<u64>>) {
    clear(content);
    content.pack_start(
        &label("Playback diagnostics", "mv-popover-title"),
        false,
        false,
        0,
    );
    let report = Rc::new(RefCell::new(player::chrome_diagnostics(session.get())));
    let text = label(&report.borrow(), "mv-diagnostic-text");
    text.set_line_wrap(true);
    text.set_line_wrap_mode(pango::WrapMode::WordChar);
    text.set_xalign(0.0);
    text.set_selectable(true);
    let scroller = ScrolledWindow::new(None::<&gtk::Adjustment>, None::<&gtk::Adjustment>);
    scroller.set_policy(gtk::PolicyType::Automatic, gtk::PolicyType::Automatic);
    scroller.set_min_content_height(320);
    scroller.set_min_content_width(380);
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
    content.show_all();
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
) {
    let Some(gtk_window) = window.gtk_window().ok() else {
        return;
    };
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
            emit(&window, "close");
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
