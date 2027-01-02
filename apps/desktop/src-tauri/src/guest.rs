//! Bounded guest state and local media index. No caller-controlled paths/SQL.
use rusqlite::{Connection, OptionalExtension};
use std::sync::{Mutex, OnceLock};
use tauri::Manager;

fn access(conn: &Connection, value: Option<&str>) -> rusqlite::Result<Option<String>> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS guest(id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL CHECK(length(value)<=262144))")?;
    if let Some(state) = value {
        conn.execute(
            "INSERT INTO guest VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET value=excluded.value",
            [state],
        )?;
        return Ok(None);
    }
    conn.query_row("SELECT value FROM guest WHERE id=1", [], |row| row.get(0))
        .optional()
}

fn ensure_local(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS local_folder(id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, added_at INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS local_media(id TEXT PRIMARY KEY, folder_id TEXT NOT NULL, path TEXT NOT NULL UNIQUE, name TEXT NOT NULL, ext TEXT NOT NULL, size INTEGER NOT NULL, mtime INTEGER NOT NULL, duration INTEGER NOT NULL DEFAULT 0, missing INTEGER NOT NULL DEFAULT 0, position INTEGER NOT NULL DEFAULT 0, completed INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0, fingerprint TEXT NOT NULL DEFAULT '');
         CREATE INDEX IF NOT EXISTS local_media_folder ON local_media(folder_id);
         CREATE INDEX IF NOT EXISTS local_media_updated ON local_media(updated_at DESC);",
    )?;
    let _ = conn.execute(
        "ALTER TABLE local_media ADD COLUMN fingerprint TEXT NOT NULL DEFAULT ''",
        [],
    );
    let _ = conn.execute(
        "CREATE INDEX IF NOT EXISTS local_media_fingerprint ON local_media(fingerprint)",
        [],
    );
    Ok(())
}

fn db(app: &tauri::AppHandle) -> Result<Connection, ()> {
    let dir = app.path().app_local_data_dir().map_err(|_| ())?;
    std::fs::create_dir_all(&dir).map_err(|_| ())?;
    let conn = Connection::open(dir.join("guest.sqlite3")).map_err(|_| ())?;
    ensure_local(&conn).map_err(|_| ())?;
    Ok(conn)
}

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn hash_id(input: &str) -> String {
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};
    let mut h = DefaultHasher::new();
    input.hash(&mut h);
    format!("local:{:016x}", h.finish())
}

fn quick_fingerprint(path: &std::path::Path, size: i64) -> String {
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};
    use std::io::{Read, Seek, SeekFrom};
    let mut h = DefaultHasher::new();
    size.hash(&mut h);
    if let Ok(mut f) = std::fs::File::open(path) {
        let mut buf = [0u8; 4096];
        if let Ok(n) = f.read(&mut buf) {
            buf[..n].hash(&mut h);
        }
        if size > 8192 {
            let _ = f.seek(SeekFrom::End(-4096));
            let mut tail = [0u8; 4096];
            if let Ok(n) = f.read(&mut tail) {
                tail[..n].hash(&mut h);
            }
        }
    }
    format!("{:016x}", h.finish())
}

#[derive(Clone, serde::Serialize)]
pub struct LocalEntry {
    pub id: String,
    pub name: String,
    pub position: u32,
    pub duration: u32,
    pub completed: bool,
    pub missing: bool,
    pub ext: String,
}

#[derive(Clone, serde::Serialize, Default)]
pub struct ScanState {
    pub running: bool,
    pub scanned: u32,
    pub indexed: u32,
    pub missing: u32,
    pub cancelled: bool,
    pub message: String,
}

fn scan_state() -> &'static Mutex<ScanState> {
    static STATE: OnceLock<Mutex<ScanState>> = OnceLock::new();
    STATE.get_or_init(|| Mutex::new(ScanState::default()))
}

fn cancel_flag() -> &'static Mutex<bool> {
    static FLAG: OnceLock<Mutex<bool>> = OnceLock::new();
    FLAG.get_or_init(|| Mutex::new(false))
}

fn is_allowed(ext: &str) -> bool {
    matches!(ext, "mp4" | "m4v" | "mkv" | "webm")
}

fn inspect_duration(path: &std::path::Path) -> u32 {
    let out = std::process::Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
        ])
        .arg(path)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .output();
    let Ok(out) = out else { return 0 };
    if !out.status.success() {
        return 0;
    }
    String::from_utf8_lossy(&out.stdout)
        .trim()
        .parse::<f64>()
        .ok()
        .filter(|v| v.is_finite() && *v > 0.0)
        .map(|v| v.floor() as u32)
        .unwrap_or(0)
}

fn scan_folder(conn: &Connection, folder_id: &str, root: &std::path::Path) -> Result<(), ()> {
    let mut stack = vec![root.to_path_buf()];
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    while let Some(dir) = stack.pop() {
        if *cancel_flag().lock().map_err(|_| ())? {
            return Err(());
        }
        let entries = std::fs::read_dir(&dir).map_err(|_| ())?;
        for entry in entries.flatten() {
            if *cancel_flag().lock().map_err(|_| ())? {
                return Err(());
            }
            let path = entry.path();
            let meta = match entry.metadata() {
                Ok(m) => m,
                Err(_) => continue,
            };
            if meta.is_dir() {
                stack.push(path);
                continue;
            }
            if !meta.is_file() {
                continue;
            }
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if !is_allowed(&ext) {
                continue;
            }
            let canon = match path.canonicalize() {
                Ok(p) => p,
                Err(_) => continue,
            };
            let canon_s = canon.to_string_lossy().into_owned();
            seen.insert(canon_s.clone());
            let size = meta.len() as i64;
            let mtime = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);
            let name = canon
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("Local video")
                .to_string();
            let existing: Option<(String, i64, i64, i64, String)> = conn
                .query_row(
                    "SELECT id,size,mtime,duration,fingerprint FROM local_media WHERE path=?1",
                    rusqlite::params![canon_s],
                    |row| {
                        Ok((
                            row.get(0)?,
                            row.get(1)?,
                            row.get(2)?,
                            row.get(3)?,
                            row.get(4)?,
                        ))
                    },
                )
                .optional()
                .map_err(|_| ())?;
            if let Some((id, old_size, old_mtime, old_duration, old_fp)) = existing {
                let duration = if old_size == size && old_mtime == mtime && old_duration > 0 {
                    old_duration
                } else {
                    inspect_duration(&canon) as i64
                };
                let fingerprint = if old_size == size && old_mtime == mtime && !old_fp.is_empty() {
                    old_fp
                } else {
                    quick_fingerprint(&canon, size)
                };
                conn.execute("UPDATE local_media SET folder_id=?2,name=?3,ext=?4,size=?5,mtime=?6,duration=?7,fingerprint=?8,missing=0,updated_at=?9 WHERE id=?1",
                    rusqlite::params![id,folder_id,name,ext,size,mtime,duration,fingerprint,now()]).map_err(|_| ())?;
                let mut st = scan_state().lock().map_err(|_| ())?;
                st.scanned += 1;
                st.indexed += 1;
            } else {
                let fingerprint = quick_fingerprint(&canon, size);
                let renamed: Option<String> = {
                    let mut stmt = conn
                        .prepare("SELECT id,path,name,fingerprint FROM local_media WHERE folder_id=?1 AND ext=?2 AND size=?3")
                        .map_err(|_| ())?;
                    let rows = stmt
                        .query_map(rusqlite::params![folder_id, ext, size], |row| {
                            Ok((
                                row.get::<_, String>(0)?,
                                row.get::<_, String>(1)?,
                                row.get::<_, String>(2)?,
                                row.get::<_, String>(3)?,
                            ))
                        })
                        .map_err(|_| ())?
                        .flatten()
                        .filter(|(_, old_path, old_name, old_fp)| {
                            !seen.contains(old_path)
                                && (!std::path::Path::new(old_path).exists() || *old_name == name)
                                && (old_fp == &fingerprint
                                    || (*old_name == name && *old_fp == String::new()))
                        })
                        .collect::<Vec<_>>();
                    if rows.len() == 1 {
                        Some(rows[0].0.clone())
                    } else {
                        None
                    }
                };
                if let Some(id) = renamed {
                    let duration = inspect_duration(&canon) as i64;
                    conn.execute("UPDATE local_media SET path=?2,name=?3,ext=?4,size=?5,mtime=?6,duration=?7,fingerprint=?8,missing=0,updated_at=?9 WHERE id=?1",
                        rusqlite::params![id,canon_s,name,ext,size,mtime,duration,fingerprint,now()]).map_err(|_| ())?;
                } else {
                    let existing_fp: Option<(String, String)> = conn
                        .query_row(
                            "SELECT id,path FROM local_media WHERE fingerprint=?1 AND missing=0 AND fingerprint != '' LIMIT 1",
                            [&fingerprint],
                            |row| Ok((row.get(0)?, row.get(1)?)),
                        )
                        .optional()
                        .map_err(|_| ())?;
                    if let Some((_, existing_path)) = existing_fp.as_ref()
                        && existing_path != &canon_s
                        && std::path::Path::new(existing_path).exists()
                    {
                        let mut st = scan_state().lock().map_err(|_| ())?;
                        st.scanned += 1;
                        continue;
                    }
                    let id = existing_fp
                        .map(|e| e.0)
                        .unwrap_or_else(|| hash_id(&canon_s));
                    let duration = inspect_duration(&canon) as i64;
                    conn.execute("INSERT OR REPLACE INTO local_media(id,folder_id,path,name,ext,size,mtime,duration,missing,position,completed,updated_at,fingerprint) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,0,COALESCE((SELECT position FROM local_media WHERE id=?1),0),COALESCE((SELECT completed FROM local_media WHERE id=?1),0),?9,?10)",
                        rusqlite::params![id,folder_id,canon_s,name,ext,size,mtime,duration,now(),fingerprint]).map_err(|_| ())?;
                }
                let mut st = scan_state().lock().map_err(|_| ())?;
                st.scanned += 1;
                st.indexed += 1;
            }
        }
    }
    // mark missing
    let mut stmt = conn
        .prepare("SELECT id,path FROM local_media WHERE folder_id=?1 AND missing=0")
        .map_err(|_| ())?;
    let rows = stmt
        .query_map([folder_id], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|_| ())?;
    let mut missing_ids = Vec::new();
    for row in rows.flatten() {
        if !seen.contains(&row.1) {
            missing_ids.push(row.0);
        }
    }
    for id in &missing_ids {
        conn.execute(
            "UPDATE local_media SET missing=1, updated_at=?2 WHERE id=?1",
            rusqlite::params![id, now()],
        )
        .map_err(|_| ())?;
    }
    let mut st = scan_state().lock().map_err(|_| ())?;
    st.missing += missing_ids.len() as u32;
    Ok(())
}

#[tauri::command]
pub async fn guest_state(
    app: tauri::AppHandle,
    value: Option<String>,
) -> Result<Option<String>, ()> {
    if value.as_ref().is_some_and(|v| v.len() > 262144) {
        return Err(());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db(&app)?;
        access(&conn, value.as_deref()).map_err(|_| ())
    })
    .await
    .map_err(|_| ())?
}

#[tauri::command]
pub async fn local_folder_pick(app: tauri::AppHandle) -> Result<Option<LocalFolder>, ()> {
    #[cfg(target_os = "linux")]
    {
        let pick = tauri::async_runtime::spawn_blocking(|| {
            let out = std::process::Command::new("/usr/bin/zenity")
                .args([
                    "--file-selection",
                    "--directory",
                    "--title=Choose media folder",
                ])
                .stdin(std::process::Stdio::null())
                .output()
                .map_err(|_| ())?;
            if out.status.code() == Some(1) {
                return Ok(None);
            }
            if !out.status.success() {
                return Err(());
            }
            let path = String::from_utf8(out.stdout).map_err(|_| ())?;
            let path = path.trim_end_matches('\n').to_string();
            if path.is_empty() || path.contains('\r') {
                return Err(());
            }
            Ok(Some(path))
        })
        .await
        .map_err(|_| ())??;
        let Some(path) = pick else {
            return Ok(None);
        };
        let app2 = app.clone();
        let path_for_db = path.clone();
        let folder = tauri::async_runtime::spawn_blocking(move || {
            let conn = db(&app2)?;
            let canon = std::path::Path::new(&path_for_db)
                .canonicalize()
                .map_err(|_| ())?;
            let canon_s = canon.to_string_lossy().into_owned();
            let id = hash_id(&("folder:".to_string() + &canon_s));
            let name = canon
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("Folder")
                .to_string();
            conn.execute(
                "INSERT OR IGNORE INTO local_folder(id,path,added_at) VALUES(?1,?2,?3)",
                rusqlite::params![id, canon_s, now()],
            )
            .map_err(|_| ())?;
            Ok::<LocalFolder, ()>(LocalFolder { id, name })
        })
        .await
        .map_err(|_| ())??;
        let app3 = app.clone();
        let scan_id = folder.id.clone();
        tauri::async_runtime::spawn(async move {
            let _ = local_scan(app3, Some(scan_id)).await;
        });
        Ok(Some(folder))
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = app;
        Err(())
    }
}

#[tauri::command]
pub async fn local_scan(app: tauri::AppHandle, folder_id: Option<String>) -> Result<ScanState, ()> {
    tauri::async_runtime::spawn_blocking(move || {
        {
            let mut st = scan_state().lock().map_err(|_| ())?;
            if st.running {
                return Ok(st.clone());
            }
            *st = ScanState {
                running: true,
                message: "Scanning folders".into(),
                ..Default::default()
            };
            *cancel_flag().lock().map_err(|_| ())? = false;
        }
        let conn = db(&app)?;
        let mut stmt = conn
            .prepare("SELECT id,path FROM local_folder ORDER BY added_at DESC")
            .map_err(|_| ())?;
        let mut folders: Vec<(String, String)> = stmt
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .map_err(|_| ())?
            .flatten()
            .collect();
        if let Some(id) = folder_id {
            folders.retain(|f| f.0 == id);
        }
        for (id, path) in folders {
            if *cancel_flag().lock().map_err(|_| ())? {
                break;
            }
            {
                let mut st = scan_state().lock().map_err(|_| ())?;
                st.message = "Scanning folder".into();
            }
            let _ = scan_folder(&conn, &id, std::path::Path::new(&path));
        }
        let mut st = scan_state().lock().map_err(|_| ())?;
        st.running = false;
        st.cancelled = *cancel_flag().lock().map_err(|_| ())?;
        st.message = if st.cancelled {
            "Scan cancelled".into()
        } else {
            "Scan complete".into()
        };
        Ok(st.clone())
    })
    .await
    .map_err(|_| ())?
}

#[tauri::command]
pub async fn local_scan_cancel() -> Result<(), ()> {
    *cancel_flag().lock().map_err(|_| ())? = true;
    Ok(())
}

#[tauri::command]
pub async fn local_scan_status() -> Result<ScanState, ()> {
    Ok(scan_state().lock().map_err(|_| ())?.clone())
}

#[tauri::command]
pub async fn local_media_list(
    app: tauri::AppHandle,
    query: Option<String>,
) -> Result<Vec<LocalEntry>, ()> {
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db(&app)?;
        let q = query.unwrap_or_default().to_lowercase();
        let mut stmt = conn.prepare("SELECT id,name,position,duration,completed,missing,ext FROM local_media ORDER BY updated_at DESC LIMIT 500").map_err(|_| ())?;
        let rows = stmt.query_map([], |row| Ok(LocalEntry {
            id: row.get(0)?, name: row.get(1)?, position: row.get(2)?, duration: row.get(3)?, completed: row.get::<_,i64>(4)? != 0, missing: row.get::<_,i64>(5)? != 0, ext: row.get(6)?
        })).map_err(|_| ())?;
        let mut out = Vec::new();
        for row in rows.flatten() {
            if q.is_empty() || row.name.to_lowercase().contains(&q) { out.push(row); }
        }
        Ok(out)
    }).await.map_err(|_| ())?
}

#[cfg(any(windows, target_os = "linux"))]
pub fn register_local(
    app: &tauri::AppHandle,
    id: &str,
    path: &str,
    name: &str,
) -> Result<LocalEntry, ()> {
    let conn = db(app)?;
    let canon = std::path::Path::new(path).canonicalize().map_err(|_| ())?;
    let meta = std::fs::metadata(&canon).map_err(|_| ())?;
    let ext = canon
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let size = meta.len() as i64;
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let folder_id = "adhoc".to_string();
    conn.execute(
        "INSERT OR IGNORE INTO local_folder(id,path,added_at) VALUES('adhoc','',?1)",
        [now()],
    )
    .map_err(|_| ())?;
    let existing: Option<(i64, String)> = conn
        .query_row(
            "SELECT duration,fingerprint FROM local_media WHERE id=?1",
            [id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|_| ())?;
    let duration = match existing.as_ref().map(|e| e.0).unwrap_or(0) {
        d if d > 0 => d,
        _ => inspect_duration(&canon) as i64,
    };
    let fingerprint = match existing.and_then(|e| if e.1.is_empty() { None } else { Some(e.1) }) {
        Some(fp) => fp,
        None => quick_fingerprint(&canon, size),
    };
    conn.execute("INSERT INTO local_media(id,folder_id,path,name,ext,size,mtime,missing,position,completed,updated_at,duration,fingerprint) VALUES(?1,?2,?3,?4,?5,?6,?7,0,0,0,?8,?9,?10)
        ON CONFLICT(id) DO UPDATE SET path=excluded.path,name=excluded.name,ext=excluded.ext,size=excluded.size,mtime=excluded.mtime,missing=0,updated_at=excluded.updated_at,duration=CASE WHEN local_media.duration>0 THEN local_media.duration ELSE excluded.duration END,fingerprint=excluded.fingerprint",
        rusqlite::params![id,folder_id,canon.to_string_lossy(),name,ext,size,mtime,now(),duration,fingerprint]).map_err(|_| ())?;
    conn.query_row(
        "SELECT id,name,position,duration,completed,missing,ext FROM local_media WHERE id=?1",
        [id],
        |row| {
            Ok(LocalEntry {
                id: row.get(0)?,
                name: row.get(1)?,
                position: row.get(2)?,
                duration: row.get(3)?,
                completed: row.get::<_, i64>(4)? != 0,
                missing: row.get::<_, i64>(5)? != 0,
                ext: row.get(6)?,
            })
        },
    )
    .map_err(|_| ())
}

#[cfg(any(windows, target_os = "linux"))]
pub fn local_path(app: &tauri::AppHandle, id: &str) -> Result<String, ()> {
    let conn = db(app)?;
    conn.query_row(
        "SELECT path FROM local_media WHERE id=?1 AND missing=0",
        [id],
        |row| row.get(0),
    )
    .map_err(|_| ())
}

#[tauri::command]
pub async fn local_media_progress(
    app: tauri::AppHandle,
    id: String,
    position: u32,
    duration: u32,
    completed: bool,
) -> Result<(), ()> {
    if id.is_empty() || id.len() > 128 || duration == 0 || position > duration {
        return Err(());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db(&app)?;
        conn.execute(
            "UPDATE local_media SET position=?2,duration=?3,completed=?4,updated_at=?5 WHERE id=?1",
            rusqlite::params![id, position, duration, completed as i64, now()],
        )
        .map_err(|_| ())?;
        Ok::<(), ()>(())
    })
    .await
    .map_err(|_| ())?
}

#[tauri::command]
pub async fn local_media_set_watched(
    app: tauri::AppHandle,
    id: String,
    watched: bool,
) -> Result<(), ()> {
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db(&app)?;
        if watched {
            conn.execute(
                "UPDATE local_media SET completed=1, position=duration, updated_at=?2 WHERE id=?1",
                rusqlite::params![id, now()],
            )
            .map_err(|_| ())?;
        } else {
            conn.execute(
                "UPDATE local_media SET completed=0, position=0, updated_at=?2 WHERE id=?1",
                rusqlite::params![id, now()],
            )
            .map_err(|_| ())?;
        }
        Ok::<(), ()>(())
    })
    .await
    .map_err(|_| ())?
}

#[tauri::command]
pub async fn local_media_delete(app: tauri::AppHandle, id: String) -> Result<(), ()> {
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db(&app)?;
        conn.execute("DELETE FROM local_media WHERE id=?1", [id])
            .map_err(|_| ())?;
        Ok::<(), ()>(())
    })
    .await
    .map_err(|_| ())?
}

#[derive(Clone, serde::Serialize)]
pub struct LocalFolder {
    pub id: String,
    pub name: String,
}

#[tauri::command]
pub async fn local_folders(app: tauri::AppHandle) -> Result<Vec<LocalFolder>, ()> {
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db(&app)?;
        let mut stmt = conn
            .prepare("SELECT id,path FROM local_folder WHERE path != '' ORDER BY added_at DESC")
            .map_err(|_| ())?;
        let rows = stmt
            .query_map([], |row| {
                let id: String = row.get(0)?;
                let path: String = row.get(1)?;
                let name = std::path::Path::new(&path)
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("Folder")
                    .to_string();
                Ok(LocalFolder { id, name })
            })
            .map_err(|_| ())?;
        Ok(rows.flatten().collect())
    })
    .await
    .map_err(|_| ())?
}

#[tauri::command]
pub async fn local_folder_remove(app: tauri::AppHandle, id: String) -> Result<(), ()> {
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db(&app)?;
        conn.execute("DELETE FROM local_media WHERE folder_id=?1", [&id])
            .map_err(|_| ())?;
        conn.execute("DELETE FROM local_folder WHERE id=?1", [&id])
            .map_err(|_| ())?;
        Ok::<(), ()>(())
    })
    .await
    .map_err(|_| ())?
}

#[test]
fn guest_round_trip() {
    let conn = Connection::open_in_memory().unwrap();
    ensure_local(&conn).unwrap();
    assert_eq!(access(&conn, None).unwrap(), None);
    access(&conn, Some("one")).unwrap();
    access(&conn, Some("two")).unwrap();
    assert_eq!(access(&conn, None).unwrap().as_deref(), Some("two"));
}

#[test]
fn local_media_progress_round_trip() {
    let conn = Connection::open_in_memory().unwrap();
    ensure_local(&conn).unwrap();
    conn.execute(
        "INSERT OR IGNORE INTO local_folder(id,path,added_at) VALUES('adhoc','',1)",
        [],
    )
    .unwrap();
    conn.execute("INSERT INTO local_media(id,folder_id,path,name,ext,size,mtime,missing,position,completed,updated_at) VALUES('local:1','adhoc','/tmp/a.mp4','a.mp4','mp4',1,1,0,0,0,1)", []).unwrap();
    conn.execute("UPDATE local_media SET position=42,duration=100,completed=0,updated_at=2 WHERE id='local:1'", []).unwrap();
    let row: (i64, i64, i64) = conn
        .query_row(
            "SELECT position,duration,completed FROM local_media WHERE id='local:1'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    assert_eq!(row, (42, 100, 0));
    conn.execute(
        "UPDATE local_media SET completed=1, position=duration, updated_at=3 WHERE id='local:1'",
        [],
    )
    .unwrap();
    let row: (i64, i64) = conn
        .query_row(
            "SELECT position,completed FROM local_media WHERE id='local:1'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(row, (100, 1));
    conn.execute("DELETE FROM local_media WHERE id='local:1'", [])
        .unwrap();
    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM local_media", [], |r| r.get(0))
        .unwrap();
    assert_eq!(count, 0);
}

#[test]
fn scan_detects_missing_and_rename() {
    let dir = std::env::temp_dir().join(format!("movirune-scan-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let a = dir.join("a.mp4");
    std::fs::write(&a, b"\0\0\0\x18ftypmp42").unwrap();
    let conn = Connection::open_in_memory().unwrap();
    ensure_local(&conn).unwrap();
    conn.execute(
        "INSERT INTO local_folder(id,path,added_at) VALUES('f1',?1,1)",
        rusqlite::params![dir.to_string_lossy()],
    )
    .unwrap();
    scan_folder(&conn, "f1", &dir).unwrap();
    let count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM local_media WHERE missing=0",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(count, 1);
    scan_folder(&conn, "f1", &dir).unwrap();
    let count2: i64 = conn
        .query_row("SELECT COUNT(*) FROM local_media", [], |r| r.get(0))
        .unwrap();
    assert_eq!(count2, 1);
    let b = dir.join("b.mp4");
    std::fs::rename(&a, &b).unwrap();
    scan_folder(&conn, "f1", &dir).unwrap();
    let rows: Vec<(String, i64)> = conn
        .prepare("SELECT name,missing FROM local_media")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .flatten()
        .collect();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].0, "b.mp4");
    assert_eq!(rows[0].1, 0);
    std::fs::remove_file(&b).unwrap();
    scan_folder(&conn, "f1", &dir).unwrap();
    let missing: i64 = conn
        .query_row("SELECT missing FROM local_media LIMIT 1", [], |r| r.get(0))
        .unwrap();
    assert_eq!(missing, 1);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn scan_detects_duplicate_content() {
    let dir = std::env::temp_dir().join(format!("movirune-dup-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let a = dir.join("a.mp4");
    let bytes = b"\0\0\0\x18ftypmp42same-content";
    std::fs::write(&a, bytes).unwrap();
    let b = dir.join("copy.mp4");
    std::fs::write(&b, bytes).unwrap();
    let conn = Connection::open_in_memory().unwrap();
    ensure_local(&conn).unwrap();
    conn.execute(
        "INSERT INTO local_folder(id,path,added_at) VALUES('f1',?1,1)",
        rusqlite::params![dir.to_string_lossy()],
    )
    .unwrap();
    scan_folder(&conn, "f1", &dir).unwrap();
    let count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM local_media WHERE missing=0",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(count, 1);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn local_progress_persists_across_restart() {
    let dir = std::env::temp_dir().join(format!("movirune-db-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let db_path = dir.join("guest.sqlite3");
    let media = dir.join("movie.mp4");
    std::fs::write(&media, b"\0\0\0\x18ftypmp42movie").unwrap();
    {
        let conn = Connection::open(&db_path).unwrap();
        ensure_local(&conn).unwrap();
        conn.execute(
            "INSERT INTO local_folder(id,path,added_at) VALUES('f1',?1,1)",
            rusqlite::params![dir.to_string_lossy()],
        )
        .unwrap();
        scan_folder(&conn, "f1", &dir).unwrap();
        let id: String = conn
            .query_row(
                "SELECT id FROM local_media WHERE missing=0 LIMIT 1",
                [],
                |r| r.get(0),
            )
            .unwrap();
        conn.execute(
            "UPDATE local_media SET position=42,duration=100,completed=0,updated_at=2 WHERE id=?1",
            [&id],
        )
        .unwrap();
    }
    {
        let conn = Connection::open(&db_path).unwrap();
        ensure_local(&conn).unwrap();
        let row: (i64, i64, i64, String) = conn
            .query_row(
                "SELECT position,duration,completed,path FROM local_media LIMIT 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap();
        assert_eq!(row.0, 42);
        assert_eq!(row.1, 100);
        assert_eq!(row.2, 0);
        assert!(row.3.ends_with("movie.mp4"));
    }
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn guest_state_and_continue_watching_lifecycle_survives_restart() {
    let dir = std::env::temp_dir().join(format!("movirune-resume-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let db_path = dir.join("guest.sqlite3");
    {
        let conn = Connection::open(&db_path).unwrap();
        ensure_local(&conn).unwrap();
        access(&conn, Some(r#"{"progress":{"local:1":{"name":"Fixture","position":18,"duration":55,"completed":false}}}"#)).unwrap();
        conn.execute(
            "INSERT INTO local_folder(id,path,added_at) VALUES('adhoc','',1)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO local_media(id,folder_id,path,name,ext,size,mtime,duration,missing,position,completed,updated_at,fingerprint) VALUES('local:1','adhoc','/tmp/fixture.mkv','Fixture','mkv',1,1,55,0,18,0,2,'fp')",
            [],
        )
        .unwrap();
    }
    {
        let conn = Connection::open(&db_path).unwrap();
        ensure_local(&conn).unwrap();
        let saved = access(&conn, None).unwrap().unwrap();
        assert!(saved.contains("\"position\":18"));
        let row: (i64, i64, i64) = conn
            .query_row(
                "SELECT position,duration,completed FROM local_media WHERE id='local:1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(row, (18, 55, 0));
        conn.execute(
            "UPDATE local_media SET position=duration,completed=1,updated_at=3 WHERE id='local:1'",
            [],
        )
        .unwrap();
        access(&conn, Some(r#"{"progress":{}}"#)).unwrap();
    }
    {
        let conn = Connection::open(&db_path).unwrap();
        ensure_local(&conn).unwrap();
        let row: (i64, i64) = conn
            .query_row(
                "SELECT position,completed FROM local_media WHERE id='local:1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(row, (55, 1));
        assert_eq!(
            access(&conn, None).unwrap().as_deref(),
            Some(r#"{"progress":{}}"#)
        );
        conn.execute("DELETE FROM local_media WHERE id='local:1'", [])
            .unwrap();
    }
    {
        let conn = Connection::open(&db_path).unwrap();
        ensure_local(&conn).unwrap();
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM local_media", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 0);
    }
    let _ = std::fs::remove_dir_all(&dir);
}

#[cfg(windows)]
pub fn register_adhoc(app: &tauri::AppHandle, path: &std::path::Path) -> Result<LocalEntry, ()> {
    let canonical = path.canonicalize().map_err(|_| ())?;
    let name = canonical
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("Local video")
        .to_string();
    let id = hash_id(&canonical.to_string_lossy());
    register_local(app, &id, &canonical.to_string_lossy(), &name)
}
