//! In-window libmpv rendering surface. A GtkGLArea is placed behind the
//! application web view in a GtkOverlay; libmpv renders directly to the
//! GLArea OpenGL framebuffer while the web view supplies transparent controls.
use gtk::{GLArea, Overlay, glib, prelude::*};
use libmpv_sys as ffi;
use std::{
    cell::RefCell,
    ffi::{c_char, c_int, c_ulong, c_void},
    ptr,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use webkit2gtk::WebViewExt;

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

fn draw(area: &GLArea) -> bool {
    let info = HOST.with(|cell| {
        cell.borrow()
            .as_ref()
            .map(|host| (host.render_ctx, host.session, host.pending_update.clone()))
    });
    let Some((ctx, session, pending_update)) = info else {
        return false;
    };
    if ctx.is_null() || !area.is_realized() || !area.is_mapped() {
        return false;
    }
    area.make_current();
    if let Some(error) = area.error() {
        if session != 0 {
            crate::player::report_renderer_error(session, error.message());
        }
        return false;
    }
    let width = (area.allocated_width().max(1)) * area.scale_factor();
    let height = (area.allocated_height().max(1)) * area.scale_factor();
    if width <= 1 || height <= 1 {
        return true;
    }
    let mut fbo: c_int = 0;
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
                "OpenGL frame presentation failed; the video renderer reported an error.",
            );
        }
        return false;
    }
    let from_update = pending_update.swap(false, Ordering::AcqRel);
    if from_update && session != 0 && crate::player::session_video_ready(session) {
        crate::player::report_frame_presented(session);
    }
    true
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
        if let Some(visual) = gtk::gdk::Screen::default().and_then(|screen| screen.rgba_visual()) {
            webview.set_visual(Some(&visual));
        }
        webview.set_app_paintable(true);
        webview.set_background_color(&gtk::gdk::RGBA::new(0.027, 0.027, 0.047, 1.0));
        vbox.pack_start(&overlay, true, true, 0);
        vbox.reorder_child(&overlay, 0);
        overlay.show_all();
        vbox.queue_resize();
        area.connect_render(|area, _context| {
            if draw(area) {
                glib::Propagation::Proceed
            } else {
                glib::Propagation::Stop
            }
        });
        area.connect_map(|area| {
            area.queue_render();
        });
        area.connect_realize(|area| {
            area.queue_render();
        });
        HOST.with(|cell| {
            *cell.borrow_mut() = Some(Host {
                overlay,
                area,
                webview,
                render_ctx: ptr::null_mut(),
                wake: None,
                session: 0,
                pending_update: Arc::new(AtomicBool::new(false)),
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
        host.session = session;
        host.pending_update.store(false, Ordering::Release);
        host.area.show();
        host.overlay.show();
        host.area.realize();
        host.area.make_current();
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
        unsafe {
            ffi::mpv_render_context_set_update_callback(render_ctx, Some(render_update), wake_ptr);
        }
        host.webview
            .set_background_color(&gtk::gdk::RGBA::new(0.0, 0.0, 0.0, 0.0));
        if let Some(window) = host.webview.window() {
            window.raise();
        }
        host.webview.queue_draw();
        host.overlay.queue_draw();
        host.area.queue_render();
        Ok(())
    })
}

fn release_inner() {
    HOST.with(|cell| {
        if let Some(host) = cell.borrow_mut().as_mut() {
            free_render_context(host);
            host.session = 0;
            host.pending_update.store(false, Ordering::Release);
            host.area.hide();
            host.webview
                .set_background_color(&gtk::gdk::RGBA::new(0.027, 0.027, 0.047, 1.0));
            host.webview.queue_draw();
        }
    });
}

fn on_main<T: Send + 'static>(
    window: &tauri::WebviewWindow,
    f: impl FnOnce() -> T + Send + 'static,
) -> Result<T, String> {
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
