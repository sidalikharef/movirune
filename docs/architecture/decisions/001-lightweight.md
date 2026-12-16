# ADR 001 · Optional Go service and native Rust engine

Accepted for the foundation. One Go executable owns accounts, profile state, device sessions and sync. Future centralized metadata adapters belong here. Use net/http, slog, pgxpool, sqlc for stable reads and explicit transactions for mutations. Embedded versioned SQL runs under a transaction-level migration lock. PostgreSQL is the only service dependency. No worker, message broker or cache daemon is required.

The Rust workspace retains native Tauri integration, inspection, capability planning and future libmpv. Prefer direct decoding, then container changes or selective conversion only when required. A future self-hosted Rust media service may handle authorized files. The account API never proxies media, executes FFmpeg or fetches arbitrary provider URLs.

Guest use remains local. Require explicit import before sending guest activity. Keep secrets separate from SQLite and IndexedDB application state. Prefer a small browser runtime, semantic HTML, CSS and bounded lists. Measure shipped bytes and process trees before and after changes. Keep TV startup independent from the desktop bundle. The website must ship static files only. Favor the existing implementation until a tested alternative demonstrates value.
