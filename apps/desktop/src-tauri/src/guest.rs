//! A single bounded guest record. No caller-controlled paths, SQL or credentials.
use rusqlite::{Connection, OptionalExtension};
use tauri::Manager;

fn access(conn: &Connection, value: Option<&str>) -> rusqlite::Result<Option<String>> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS guest(id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL CHECK(length(value)<=65536))")?;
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

#[tauri::command]
pub async fn guest_state(
    app: tauri::AppHandle,
    value: Option<String>,
) -> Result<Option<String>, ()> {
    if value.as_ref().is_some_and(|v| v.len() > 65536) {
        return Err(());
    }
    let dir = app.path().app_local_data_dir().map_err(|_| ())?;
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::create_dir_all(&dir).map_err(|_| ())?;
        let conn = Connection::open(dir.join("guest.sqlite3")).map_err(|_| ())?;
        access(&conn, value.as_deref()).map_err(|_| ())
    })
    .await
    .map_err(|_| ())?
}

#[test]
fn guest_round_trip() {
    let db = Connection::open_in_memory().unwrap();
    assert_eq!(access(&db, None).unwrap(), None);
    access(&db, Some("one")).unwrap();
    access(&db, Some("two")).unwrap();
    assert_eq!(access(&db, None).unwrap().as_deref(), Some("two"));
}
