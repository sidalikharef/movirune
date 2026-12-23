//! In-window libmpv rendering surface. libmpv renders directly to a GtkGLArea
//! framebuffer. While loading, the WebView displays the loading/error UI; once
//! the first video frame is presented, the WebView is hidden and native GTK
//! controls are shown above the GLArea. This avoids relying on transparent
//! WebKit surfaces over OpenGL, which retain stale pixels on NVIDIA systems.
use glib::ControlFlow;
use gtk::{
    GLArea, Overlay,
    gdk::{self, EventMask, keys::constants as keys},
    glib,
    prelude::*,
};
use libmpv_sys as ffi;
use std::{
    cell::RefCell,
    ffi::{c_char, c_int, c_ulong, c_void},
    ptr,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
use tauri::Emitter;
use tauri::Manager;
use webkit2gtk::WebViewExt;

fn cancel_source(id: glib::SourceId) {
    unsafe {
        let _ = glib::ffi::g_source_remove(id.as_raw());
    }
}

struct Wake {
    area: glib::SendWeakRef<GLArea>,
    queued: Arc<AtomicBool>,
    pending_update: Arc<AtomicBool>,
}

struct Host {
    overlay: Overlay,
    area: GLArea,
    webview: webkit2gtk::WebView,
    render_ctx: *mut ffi::mpv_render_context,
    wake: Option<Box<Wake>>,
    session: u64,
    pending_update: Arc<AtomicBool>,
    chrome: crate::chrome::Chrome,
    gate_timer: Option<glib::SourceId>,
    gl_vendor: String,
    gl_renderer: String,
    gl_version: String,
    environment_reported: bool,
    terminal_reported: bool,
    uosc_active: bool,
    legacy_chrome: bool,
    first_frame_seen_at: Option<Instant>,
    last_progress_emit: Instant,
}

thread_local! {
    static HOST: RefCell<Option<Host>> = const { RefCell::new(None) };
}

unsafe extern "C" fn gl_proc_address(_ctx: *mut c_void, name: *const c_char) -> *mut c_void {
    if name.is_null() {
        return ptr::null_mut();
    }
    let direct = unsafe { libc::dlsym(libc::RTLD_DEFAULT, name) };
    if !direct.is_null() {
        return direct;
    }
    let egl = unsafe { libc::dlsym(libc::RTLD_DEFAULT, c"eglGetProcAddress".as_ptr()) };
    if !egl.is_null() {
        let getter: unsafe extern "C" fn(*const c_char) -> *mut c_void =
            unsafe { std::mem::transmute(egl) };
        let result = unsafe { getter(name) };
        if !result.is_null() {
            return result;
        }
    }
    let glx = unsafe { libc::dlsym(libc::RTLD_DEFAULT, c"glXGetProcAddressARB".as_ptr()) };
    if !glx.is_null() {
        let getter: unsafe extern "C" fn(*const c_char) -> *mut c_void =
            unsafe { std::mem::transmute(glx) };
        let result = unsafe { getter(name) };
        if !result.is_null() {
            return result;
        }
    }
    ptr::null_mut()
}

fn gl_integer() -> Option<unsafe extern "C" fn(c_ulong, *mut c_int)> {
    let name = c"glGetIntegerv";
    let ptr = unsafe { gl_proc_address(ptr::null_mut(), name.as_ptr()) };
    if ptr.is_null() {
        return None;
    }
    Some(unsafe {
        std::mem::transmute::<*mut c_void, unsafe extern "C" fn(c_ulong, *mut c_int)>(ptr)
    })
}

unsafe extern "C" fn render_update(data: *mut c_void) {
    let wake = unsafe { &*(data as *const Wake) };
    wake.pending_update.store(true, Ordering::Release);
    if wake.queued.swap(true, Ordering::AcqRel) {
        return;
    }
    let area = wake.area.clone();
    let queued = wake.queued.clone();
    glib::MainContext::default().invoke(move || {
        queued.store(false, Ordering::Release);
        if let Some(area) = area.upgrade() {
            area.queue_render();
        }
    });
}

fn free_render_context(host: &mut Host) {
    if host.render_ctx.is_null() {
        return;
    }
    host.area.make_current();
    unsafe {
        ffi::mpv_render_context_set_update_callback(host.render_ctx, None, ptr::null_mut());
        ffi::mpv_render_context_free(host.render_ctx);
    }
    host.render_ctx = ptr::null_mut();
    host.wake = None;
    host.pending_update.store(false, Ordering::Release);
}

fn gl_string(name: c_ulong) -> String {
    let symbol = c"glGetString";
    let pointer = unsafe { gl_proc_address(ptr::null_mut(), symbol.as_ptr()) };
    if pointer.is_null() {
        return "Unavailable".to_string();
    }
    let getter: unsafe extern "C" fn(c_ulong) -> *const c_char =
        unsafe { std::mem::transmute(pointer) };
    let value = unsafe { getter(name) };
    if value.is_null() {
        return "Unavailable".to_string();
    }
    unsafe { std::ffi::CStr::from_ptr(value) }
        .to_string_lossy()
        .chars()
        .filter(|character| !character.is_control())
        .take(160)
        .collect()
}
fn draw(area: &GLArea) -> bool {
    let info = HOST.with(|cell| {
        cell.borrow()
            .as_ref()
            .map(|host| (host.render_ctx, host.session, host.pending_update.clone()))
    });
    let Some((ctx, session, pending_update)) = info else {
        return false;
    };
    let realized = area.is_realized();
    let mapped = area.is_mapped();
    let width = (area.allocated_width().max(1)) * area.scale_factor();
    let height = (area.allocated_height().max(1)) * area.scale_factor();
    if session != 0 {
        crate::player::count_surface_draw(session, mapped, realized, width, height);
    }
    if ctx.is_null() || !realized || !mapped {
        if session != 0 {
            crate::player::note_surface(
                session,
                &format!(
                    "draw-skipped ctx={} realized={realized} mapped={mapped}",
                    !ctx.is_null()
                ),
            );
        }
        return false;
    }
    area.make_current();
    if let Some(error) = area.error() {
        if session != 0 {
            crate::player::report_renderer_error(session, error.message());
        }
        return false;
    }
    if width <= 1 || height <= 1 {
        if session != 0 {
            crate::player::note_surface(session, "draw-skipped zero-size viewport");
        }
        return false;
    }
    let flags = unsafe { ffi::mpv_render_context_update(ctx) } as u32;
    let new_frame = (flags & ffi::mpv_render_update_flag_MPV_RENDER_UPDATE_FRAME) != 0;
    let queued_update = pending_update.swap(false, Ordering::AcqRel);
    if (new_frame || queued_update) && session != 0 {
        crate::player::count_surface_update(session);
    }
    let mut fbo: c_int = -1;
    if let Some(get_integer) = gl_integer() {
        unsafe { get_integer(0x8CA6, &mut fbo) };
    }
    let mut framebuffer = ffi::mpv_opengl_fbo {
        fbo,
        w: width,
        h: height,
        internal_format: 0,
    };
    let mut flip_y: c_int = 1;
    let mut params = [
        ffi::mpv_render_param {
            type_: ffi::mpv_render_param_type_MPV_RENDER_PARAM_OPENGL_FBO,
            data: &mut framebuffer as *mut _ as *mut c_void,
        },
        ffi::mpv_render_param {
            type_: ffi::mpv_render_param_type_MPV_RENDER_PARAM_FLIP_Y,
            data: &mut flip_y as *mut _ as *mut c_void,
        },
        ffi::mpv_render_param {
            type_: ffi::mpv_render_param_type_MPV_RENDER_PARAM_INVALID,
            data: ptr::null_mut(),
        },
    ];
    let result = unsafe { ffi::mpv_render_context_render(ctx, params.as_mut_ptr()) };
    if result < 0 {
        if session != 0 {
            crate::player::report_renderer_error(
                session,
                &format!("OpenGL frame presentation failed with libmpv code {result}."),
            );
        }
        return false;
    }
    if session != 0 {
        if crate::player::session_video_ready(session) {
            let present = if new_frame {
                crate::player::count_surface_present(session);
                true
            } else {
                false
            };
            if present {
                crate::player::report_frame_presented(session, width, height);
            }
        }
        crate::player::note_surface_draw_result(session, width, height, fbo, flags, new_frame);
    }
    true
}
fn forwarding_enabled() -> bool {
    HOST.with(|cell| {
        cell.borrow()
            .as_ref()
            .is_some_and(|host| host.session != 0 && host.uosc_active)
    })
}
fn physical_position(area: &GLArea, x: f64, y: f64) -> (f64, f64) {
    let scale = f64::from(area.scale_factor().max(1));
    (x * scale, y * scale)
}
fn mpv_key_name(keyval: gdk::keys::Key) -> Option<String> {
    let named = match keyval {
        keys::Left => Some("LEFT"),
        keys::Right => Some("RIGHT"),
        keys::Up => Some("UP"),
        keys::Down => Some("DOWN"),
        keys::Return => Some("ENTER"),
        keys::KP_Enter => Some("KP_ENTER"),
        keys::Escape => Some("ESC"),
        keys::Tab => Some("TAB"),
        keys::ISO_Left_Tab => Some("TAB"),
        keys::BackSpace => Some("BS"),
        keys::Page_Up => Some("PGUP"),
        keys::Page_Down => Some("PGDWN"),
        keys::Home => Some("HOME"),
        keys::End => Some("END"),
        keys::Insert => Some("INS"),
        keys::Delete => Some("DEL"),
        keys::F1 => Some("F1"),
        keys::F2 => Some("F2"),
        keys::F3 => Some("F3"),
        keys::F4 => Some("F4"),
        keys::F5 => Some("F5"),
        keys::F6 => Some("F6"),
        keys::F7 => Some("F7"),
        keys::F8 => Some("F8"),
        keys::F9 => Some("F9"),
        keys::F10 => Some("F10"),
        keys::F11 => Some("F11"),
        keys::F12 => Some("F12"),
        _ => None,
    };
    if let Some(name) = named {
        return Some(name.to_string());
    }
    let character = keyval.to_unicode()?;
    if character == ' ' {
        return Some("SPACE".to_string());
    }
    if character.is_ascii_graphic() {
        return Some(character.to_ascii_lowercase().to_string());
    }
    match character {
        '\r' | '\n' => Some("ENTER".to_string()),
        '\t' => Some("TAB".to_string()),
        '\u{8}' | '\u{7f}' => Some("BS".to_string()),
        '\u{1b}' => Some("ESC".to_string()),
        _ => None,
    }
}
fn forward_key(area: &GLArea, event: &gdk::EventKey, pressed: bool) -> bool {
    if !forwarding_enabled() {
        return false;
    }
    let Some(base) = mpv_key_name(event.keyval()) else {
        return false;
    };
    if matches!(base.as_str(), "ENTER" | "TAB" | "ESC" | "BS") && area.has_focus() {
        // Special keys still go to mpv/uosc; text input is handled by menu widgets.
    }
    let state = event.state();
    let mut modifiers = Vec::new();
    if state.contains(gdk::ModifierType::CONTROL_MASK) {
        modifiers.push("ctrl");
    }
    if state.contains(gdk::ModifierType::MOD1_MASK) {
        modifiers.push("alt");
    }
    if state.contains(gdk::ModifierType::SHIFT_MASK) {
        modifiers.push("shift");
    }
    let name = if modifiers.is_empty() {
        base
    } else {
        format!("{}+{}", modifiers.join("+"), base)
    };
    crate::player::input_key(&name, pressed)
}

fn ensure_host(window: &tauri::WebviewWindow) -> Result<(), String> {
    if HOST.with(|cell| cell.borrow().is_some()) {
        return Ok(());
    }
    {
        let vbox = window
            .default_vbox()
            .map_err(|_| "Window layout unavailable.".to_string())?;
        let webview_widget = vbox
            .children()
            .into_iter()
            .find(|child| child.is::<webkit2gtk::WebView>())
            .ok_or_else(|| "Application web view unavailable.".to_string())?;
        let webview = webview_widget
            .downcast::<webkit2gtk::WebView>()
            .map_err(|_| "Application web view type mismatch.".to_string())?;
        vbox.remove(&webview);
        let overlay = Overlay::new();
        overlay.set_hexpand(true);
        overlay.set_vexpand(true);
        let area = GLArea::new();
        area.set_hexpand(true);
        area.set_vexpand(true);
        area.set_auto_render(true);
        area.set_no_show_all(true);
        area.set_widget_name("movirune-video");
        overlay.set_child(Some(&area));
        webview.set_hexpand(true);
        webview.set_vexpand(true);
        webview.set_halign(gtk::Align::Fill);
        webview.set_valign(gtk::Align::Fill);
        overlay.add_overlay(&webview);
        webview.set_background_color(&gtk::gdk::RGBA::new(0.027, 0.027, 0.047, 1.0));
        vbox.pack_start(&overlay, true, true, 0);
        vbox.reorder_child(&overlay, 0);
        overlay.show_all();
        vbox.queue_resize();
        area.connect_render(|area, _context| {
            if draw(area) {
                glib::Propagation::Stop
            } else {
                glib::Propagation::Proceed
            }
        });
        area.add_events(
            EventMask::POINTER_MOTION_MASK
                | EventMask::BUTTON_PRESS_MASK
                | EventMask::BUTTON_RELEASE_MASK
                | EventMask::SCROLL_MASK
                | EventMask::SMOOTH_SCROLL_MASK
                | EventMask::KEY_PRESS_MASK
                | EventMask::KEY_RELEASE_MASK
                | EventMask::FOCUS_CHANGE_MASK
                | EventMask::ENTER_NOTIFY_MASK
                | EventMask::LEAVE_NOTIFY_MASK,
        );
        area.set_can_focus(true);
        area.connect_motion_notify_event(|area, event| {
            if forwarding_enabled() {
                let (x, y) = event.position();
                let (x, y) = physical_position(area, x, y);
                crate::player::input_mouse(x, y);
            } else {
                HOST.with(|cell| {
                    if let Some(host) = cell.borrow().as_ref()
                        && host.session != 0
                        && !crate::player_ui::is_active()
                        && host.chrome.is_active()
                    {
                        host.chrome.note_activity();
                    }
                });
            }
            glib::Propagation::Proceed
        });
        area.connect_enter_notify_event(|area, event| {
            if forwarding_enabled() {
                let (x, y) = event.position();
                let (x, y) = physical_position(area, x, y);
                crate::player::input_mouse(x, y);
            } else {
                HOST.with(|cell| {
                    if let Some(host) = cell.borrow().as_ref()
                        && host.session != 0
                        && !crate::player_ui::is_active()
                        && host.chrome.is_active()
                    {
                        host.chrome.note_activity();
                    }
                });
            }
            glib::Propagation::Proceed
        });
        area.connect_button_press_event(|area, event| {
            if forwarding_enabled() {
                area.grab_focus();
                let (x, y) = event.position();
                let (x, y) = physical_position(area, x, y);
                crate::player::input_mouse(x, y);
                crate::player::input_button(event.button(), true);
            } else {
                HOST.with(|cell| {
                    if let Some(host) = cell.borrow().as_ref()
                        && host.session != 0
                        && !crate::player_ui::is_active()
                        && host.chrome.is_active()
                    {
                        host.chrome.note_activity();
                        host.area.grab_focus();
                    }
                });
            }
            glib::Propagation::Proceed
        });
        area.connect_button_release_event(|area, event| {
            if forwarding_enabled() {
                let (x, y) = event.position();
                let (x, y) = physical_position(area, x, y);
                crate::player::input_mouse(x, y);
                crate::player::input_button(event.button(), false);
            }
            glib::Propagation::Proceed
        });
        area.connect_scroll_event(|_area, event| {
            if forwarding_enabled() {
                let steps = {
                    let (_, dy) = event.delta();
                    if dy.abs() >= 1.0 {
                        dy.abs().round().clamp(1.0, 8.0) as u32
                    } else {
                        1
                    }
                };
                let direction = match event.direction() {
                    gdk::ScrollDirection::Up => Some(true),
                    gdk::ScrollDirection::Down => Some(false),
                    gdk::ScrollDirection::Smooth => {
                        let (_, dy) = event.delta();
                        if dy < 0.0 {
                            Some(true)
                        } else if dy > 0.0 {
                            Some(false)
                        } else {
                            None
                        }
                    }
                    _ => None,
                };
                if let Some(up) = direction {
                    crate::player::input_scroll(up, steps);
                }
            }
            glib::Propagation::Proceed
        });
        {
            let window = window.clone();
            area.connect_key_press_event(move |area, event| {
                // Native Escape fallback is handled regardless of overlay/uosc state.
                if event.keyval() == gdk::keys::constants::Escape && forwarding_enabled() {
                    let (session, html_ui, uosc_active, fullscreen) = HOST.with(|cell| {
                        let borrow = cell.borrow();
                        let Some(host) = borrow.as_ref() else {
                            return (0u64, false, false, false);
                        };
                        (
                            host.session,
                            crate::player_ui::is_active(),
                            host.uosc_active || host.legacy_chrome,
                            crate::player::is_fullscreen(host.session),
                        )
                    });
                    if session != 0 {
                        if uosc_active {
                            let _ = forward_key(area, event, true);
                            return glib::Propagation::Stop;
                        }
                        if fullscreen {
                            let _ = crate::window_state::exit_player_fullscreen(&window);
                            crate::player::set_fullscreen(session, false);
                        } else if html_ui {
                            crate::player_ui::emit_close_command();
                        } else {
                            crate::player::push_uosc_action(session, "back");
                        }
                        return glib::Propagation::Stop;
                    }
                }
                if forward_key(area, event, true) {
                    glib::Propagation::Stop
                } else {
                    glib::Propagation::Proceed
                }
            });
        }
        area.connect_key_release_event(|area, event| {
            if forward_key(area, event, false) {
                glib::Propagation::Stop
            } else {
                glib::Propagation::Proceed
            }
        });
        area.connect_map(|area| {
            area.queue_render();
        });
        area.connect_realize(|area| {
            area.queue_render();
        });
        let chrome = crate::chrome::Chrome::new(window.clone());
        overlay.add_overlay(chrome.widget());
        chrome.widget().hide();
        chrome.widget().set_halign(gtk::Align::Fill);
        chrome.widget().set_valign(gtk::Align::Fill);
        HOST.with(|cell| {
            *cell.borrow_mut() = Some(Host {
                overlay,
                area,
                webview,
                render_ctx: ptr::null_mut(),
                wake: None,
                session: 0,
                pending_update: Arc::new(AtomicBool::new(false)),
                chrome,
                gate_timer: None,
                gl_vendor: String::new(),
                gl_renderer: String::new(),
                gl_version: String::new(),
                environment_reported: false,
                terminal_reported: false,
                uosc_active: false,
                legacy_chrome: std::env::var("MOVIRUNE_LEGACY_CHROME").ok().as_deref() == Some("1"),
                first_frame_seen_at: None,
                last_progress_emit: Instant::now(),
            });
        });
    }
    Ok(())
}

fn attach_inner(window: &tauri::WebviewWindow, handle: usize, session: u64) -> Result<(), String> {
    ensure_host(window)?;
    HOST.with(|cell| {
        let mut borrow = cell.borrow_mut();
        let host = borrow
            .as_mut()
            .ok_or_else(|| "Video surface unavailable.".to_string())?;
        free_render_context(host);
        if let Some(timer) = host.gate_timer.take() {
            cancel_source(timer);
        }
        host.session = session;
        host.pending_update.store(false, Ordering::Release);
        host.environment_reported = false;
        host.terminal_reported = false;
        host.uosc_active = false;
        host.first_frame_seen_at = None;
        host.last_progress_emit = Instant::now();
        host.chrome.set_session(session);
        host.chrome.deactivate();
        host.webview.set_visible(true);
        host.webview
            .set_background_color(&gtk::gdk::RGBA::new(0.027, 0.027, 0.047, 1.0));
        host.area.show();
        host.overlay.show();
        host.area.realize();
        host.area.make_current();
        // Experimental Nuvio HTML player UI (X11/XWayland only). Opt-in until input routing is proven.
        let enable_html = std::env::var("MOVIRUNE_ENABLE_HTML_PLAYER_UI")
            .ok()
            .map(|v| matches!(v.to_ascii_lowercase().as_str(), "1" | "true" | "yes" | "on"))
            .unwrap_or(false);
        let display_present = std::env::var_os("DISPLAY").is_some();
        let wayland_backend = std::env::var("GDK_BACKEND")
            .ok()
            .map(|v| v.eq_ignore_ascii_case("wayland"))
            .unwrap_or_else(|| std::env::var_os("WAYLAND_DISPLAY").is_some() && std::env::var_os("DISPLAY").is_none());
        let html_ui = if !enable_html {
            eprintln!("[MOVIRUNE_SURFACE] html player ui disabled by default (set MOVIRUNE_ENABLE_HTML_PLAYER_UI=1 to opt in); using native chrome");
            false
        } else if !display_present {
            eprintln!("[MOVIRUNE_SURFACE] html player ui unavailable: DISPLAY missing; using native chrome");
            false
        } else {
            match window.gtk_window() {
                Ok(gtk_window) => match crate::player_ui::attach(window.app_handle(), &gtk_window, session) {
                    Ok(()) => {
                        eprintln!("[MOVIRUNE_SURFACE] active player ui=html-overlay session={session} display_present={display_present} wayland_backend={wayland_backend}");
                        true
                    }
                    Err(err) => {
                        eprintln!("[MOVIRUNE_SURFACE] html player ui unavailable, using native chrome: {err} (display_present={display_present} wayland_backend={wayland_backend})");
                        false
                    }
                },
                Err(err) => {
                    eprintln!("[MOVIRUNE_SURFACE] gtk window unavailable for html player ui: {err}; using native chrome");
                    false
                }
            }
        };
        if html_ui {
            host.chrome.deactivate();
        } else {
            eprintln!("[MOVIRUNE_SURFACE] active player ui=gtk-chrome session={session} display_present={display_present} wayland_backend={wayland_backend}");
        }
        crate::player::note_surface(
            session,
            &format!(
                "attach realized={} mapped={} visible={}",
                host.area.is_realized(),
                host.area.is_mapped(),
                host.area.is_visible()
            ),
        );
        if let Some(error) = host.area.error() {
            host.session = 0;
            host.area.hide();
            return Err(format!(
                "OpenGL video rendering is unavailable on this display: {}.",
                error.message()
            ));
        }
        let init = ffi::mpv_opengl_init_params {
            get_proc_address: Some(gl_proc_address),
            get_proc_address_ctx: ptr::null_mut(),
            extra_exts: ptr::null(),
        };
        let wake = Box::new(Wake {
            area: host.area.downgrade().into(),
            queued: Arc::new(AtomicBool::new(false)),
            pending_update: host.pending_update.clone(),
        });
        let wake_ptr = (&*wake) as *const Wake as *mut c_void;
        let mut params = [
            ffi::mpv_render_param {
                type_: ffi::mpv_render_param_type_MPV_RENDER_PARAM_API_TYPE,
                data: ffi::MPV_RENDER_API_TYPE_OPENGL.as_ptr() as *mut c_void,
            },
            ffi::mpv_render_param {
                type_: ffi::mpv_render_param_type_MPV_RENDER_PARAM_OPENGL_INIT_PARAMS,
                data: &init as *const _ as *mut c_void,
            },
            ffi::mpv_render_param {
                type_: ffi::mpv_render_param_type_MPV_RENDER_PARAM_INVALID,
                data: ptr::null_mut(),
            },
        ];
        let mut render_ctx: *mut ffi::mpv_render_context = ptr::null_mut();
        let result = unsafe {
            ffi::mpv_render_context_create(
                &mut render_ctx,
                handle as *mut ffi::mpv_handle,
                params.as_mut_ptr(),
            )
        };
        if result < 0 || render_ctx.is_null() {
            host.session = 0;
            host.area.hide();
            return Err("Native video renderer could not be initialized.".to_string());
        }
        host.render_ctx = render_ctx;
        host.wake = Some(wake);
        host.gl_vendor = gl_string(0x1F00);
        host.gl_renderer = gl_string(0x1F01);
        host.gl_version = gl_string(0x1F02);
        unsafe {
            ffi::mpv_render_context_set_update_callback(render_ctx, Some(render_update), wake_ptr);
        }
        host.webview
            .set_background_color(&gtk::gdk::RGBA::new(0.027, 0.027, 0.047, 1.0));
        if let Some(window) = host.webview.window() {
            window.raise();
        }
        host.webview.queue_draw();
        host.overlay.queue_draw();
        host.area.queue_render();
        let timer_session = session;
        let timer_window = window.clone();
        let timer = glib::timeout_add_local(Duration::from_millis(150), move || {
            let mut keep_running = true;
            HOST.with(|cell| {
                let borrow = cell.borrow();
                if borrow.as_ref().is_none_or(|host| host.session != timer_session) {
                    keep_running = false;
                }
            });
            if !keep_running {
                return ControlFlow::Break;
            }
            HOST.with(|cell| {
                let mut borrow = cell.borrow_mut();
                let Some(host) = borrow.as_mut() else {
                    return;
                };
                if host.session != timer_session {
                    return;
                }
                if !host.environment_reported {
                    host.environment_reported = true;
                    crate::player::report_surface_environment(
                        timer_session,
                        host.gl_vendor.clone(),
                        host.gl_renderer.clone(),
                        host.gl_version.clone(),
                    );
                }
                if let Some(action) = crate::player::take_uosc_action(timer_session) {
                    if action == "copyDiagnostics" {
                        let report = crate::player::chrome_diagnostics(timer_session);
                        host.area
                            .clipboard(&gdk::SELECTION_CLIPBOARD)
                            .set_text(&report);
                    } else if action == "diagnostics" {
                        // uosc opens the diagnostics menu itself; report remains available via copy.
                    } else {
                        let command = match action.as_str() {
                            "back" => "close".to_string(),
                            "quality" => "quality".to_string(),
                            _ => action,
                        };
                        let _ = timer_window.emit("movirune-player-command", command);
                    }
                }
                if crate::player_ui::is_active() {
                    if host.chrome.is_active() || host.uosc_active {
                        host.chrome.deactivate();
                        host.uosc_active = false;
                    }
                    match crate::player::ui_status(timer_session) {
                        Some(crate::player::UiStatus::State(snapshot)) => {
                            if snapshot.first_frame {
                                host.webview.set_visible(false);
                                if host.first_frame_seen_at.is_none() {
                                    host.first_frame_seen_at = Some(Instant::now());
                                }
                            }
                            if host.last_progress_emit.elapsed() >= Duration::from_secs(1) {
                                crate::player::refresh_uosc_diagnostics(timer_session);
                                if let Some(position) = snapshot.position
                                    && let Some(duration) = snapshot.duration
                                    && duration > 0.0
                                {
                                    let _ = timer_window.emit(
                                        "movirune-playback-progress",
                                        serde_json::json!({"position": position, "duration": duration, "ratio": (position / duration).clamp(0.0, 1.0)}),
                                    );
                                }
                                host.last_progress_emit = Instant::now();
                            }
                        }
                        Some(crate::player::UiStatus::Ended) => {
                            host.terminal_reported = true;
                            let _ = timer_window.emit("movirune-player-command", "ended".to_string());
                        }
                        Some(crate::player::UiStatus::Failed(message)) => {
                            host.terminal_reported = true;
                            let _ = timer_window.emit(
                                "movirune-player-command",
                                format!("failed:{message}"),
                            );
                        }
                        None => {}
                    }
                    if let Ok(gtk_window) = timer_window.gtk_window() {
                        crate::player_ui::handle_host_resize(&gtk_window);
                    }
                } else if !host.chrome.is_active() {
                    if let Some(crate::player::UiStatus::State(snapshot)) =
                        crate::player::ui_status(timer_session)
                    {
                        if snapshot.first_frame {
                            host.webview.set_visible(false);
                        }
                        let uosc_ready = crate::player::uosc_ready(timer_session);
                        let uosc_error = crate::player::uosc_error(timer_session);
                        if snapshot.first_frame && host.first_frame_seen_at.is_none() {
                            host.first_frame_seen_at = Some(Instant::now());
                        }
                        let first_frame_seen = snapshot.first_frame;
                        // Safety-first: never leave video without controls.
                        // Baseline is native GTK chrome once a frame is visible.
                        // Promote to uosc only after explicit ready handshake and no error.
                        // Default to proven native GTK controls. uosc is only promoted when
                        // explicitly enabled and it reports a readiness handshake with no error.
                        let allow_uosc = std::env::var("MOVIRUNE_ENABLE_UOSC").ok().as_deref() == Some("1");
                        let promote_uosc = allow_uosc && !host.legacy_chrome && uosc_ready && uosc_error.is_none();
                        if promote_uosc && first_frame_seen {
                            if host.chrome.is_active() {
                                host.chrome.deactivate();
                            }
                            if !host.uosc_active {
                                host.uosc_active = true;
                                host.area.grab_focus();
                                crate::player::note_surface(timer_session, "uosc ready; using uosc controls");
                            }
                        } else if first_frame_seen {
                            host.uosc_active = false;
                            if !host.chrome.is_active() {
                                host.chrome.activate();
                                if let Some(reason) = uosc_error.as_ref() {
                                    crate::player::note_surface(
                                        timer_session,
                                        &format!("uosc unavailable; using native controls: {reason}"),
                                    );
                                } else {
                                    crate::player::note_surface(
                                        timer_session,
                                        "uosc not ready; using native controls",
                                    );
                                }
                            }
                            host.chrome.sync(&snapshot);
                        }

                        if host.last_progress_emit.elapsed() >= Duration::from_secs(1) {
                            crate::player::refresh_uosc_diagnostics(timer_session);
                            if let Some(position) = snapshot.position
                                && let Some(duration) = snapshot.duration
                                && duration > 0.0
                            {
                                let _ = timer_window.emit(
                                    "movirune-player-progress",
                                    serde_json::json!({
                                        "position": position,
                                        "duration": duration,
                                        "paused": snapshot.paused,
                                        "completed": position >= duration - duration.min(2.0).max(duration * 0.02),
                                    }),
                                );
                            }
                            host.last_progress_emit = Instant::now();
                        }
                    }
                    return;
                }
                if host.terminal_reported {
                    return;
                }
                match crate::player::ui_status(timer_session) {
                    Some(crate::player::UiStatus::State(snapshot)) => {
                        host.chrome.sync(&snapshot);
                        if host.last_progress_emit.elapsed() >= Duration::from_secs(1)
                            && let Some(position) = snapshot.position
                            && let Some(duration) = snapshot.duration
                            && duration > 0.0
                        {
                            let _ = timer_window.emit(
                                "movirune-player-progress",
                                serde_json::json!({
                                    "position": position,
                                    "duration": duration,
                                    "paused": snapshot.paused,
                                    "completed": position >= duration - duration.min(2.0).max(duration * 0.02),
                                }),
                            );
                            host.last_progress_emit = Instant::now();
                        }
                    }
                    Some(crate::player::UiStatus::Ended) => {
                        host.terminal_reported = true;
                        let _ = timer_window.emit("movirune-player-command", "ended".to_string());
                    }
                    Some(crate::player::UiStatus::Failed(message)) => {
                        host.terminal_reported = true;
                        let _ = timer_window.emit(
                            "movirune-player-command",
                            format!("failed:{message}"),
                        );
                    }
                    None => {}
                }
            });
            ControlFlow::Continue
        });
        host.gate_timer = Some(timer);
        Ok(())
    })
}

fn release_inner() {
    crate::player_ui::detach();
    crate::player::set_chrome_meta(None);
    HOST.with(|cell| {
        if let Some(host) = cell.borrow_mut().as_mut() {
            if host.session != 0 {
                crate::player::note_surface(host.session, "release");
            }
            if let Some(timer) = host.gate_timer.take() {
                cancel_source(timer);
            }
            host.chrome.deactivate();
            free_render_context(host);
            host.uosc_active = false;
            host.session = 0;
            host.environment_reported = false;
            host.terminal_reported = false;
            host.first_frame_seen_at = None;
            host.pending_update.store(false, Ordering::Release);
            host.area.hide();
            host.webview.set_visible(true);
            host.webview
                .set_background_color(&gtk::gdk::RGBA::new(0.027, 0.027, 0.047, 1.0));
            host.webview.queue_draw();
            host.overlay.queue_draw();
            host.webview.grab_focus();
        }
    });
}

fn on_main<T: Send + 'static>(
    window: &tauri::WebviewWindow,
    f: impl FnOnce() -> T + Send + 'static,
) -> Result<T, String> {
    if glib::MainContext::default().is_owner() {
        return Ok(f());
    }
    let (tx, rx) = std::sync::mpsc::channel();
    window
        .run_on_main_thread(move || {
            let _ = tx.send(f());
        })
        .map_err(|_| "Main window thread unavailable.".to_string())?;
    rx.recv_timeout(Duration::from_secs(3))
        .map_err(|_| "Main window thread timed out.".to_string())
}

pub fn attach_embedded(
    window: tauri::WebviewWindow,
    handle: usize,
    session: u64,
) -> Result<(), String> {
    let target = window.clone();
    on_main(&window, move || attach_inner(&target, handle, session))?
}
pub fn redraw(window: &tauri::WebviewWindow) {
    let target = window.clone();
    let _ = on_main(window, move || {
        let _ = &target;
        HOST.with(|cell| {
            if let Some(host) = cell.borrow().as_ref()
                && !host.render_ctx.is_null()
            {
                host.area.queue_render();
            }
        });
    });
}
pub fn release_embedded(window: &tauri::WebviewWindow) -> Result<(), String> {
    let target = window.clone();
    on_main(window, move || {
        let _ = &target;
        release_inner();
    })
}

pub fn render_mode(_window: &tauri::WebviewWindow) -> &'static str {
    "native-libmpv-glarea"
}
