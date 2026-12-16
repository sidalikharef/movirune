// The two fixed local test slots never store URLs or provider credentials.
export function resume(video: HTMLVideoElement, slot: "MP4" | "HLS") {
  if (!window.indexedDB) return;
  let db: IDBDatabase | undefined;
  let last = 0;
  let closed = false;
  let request: IDBOpenDBRequest;
  try {
    request = indexedDB.open("movirune-tv", 1);
  } catch {
    return;
  }
  request.onupgradeneeded = () => request.result.createObjectStore("positions");
  request.onsuccess = () => {
    if (closed) return request.result.close();
    db = request.result;
    const read = db.transaction("positions").objectStore("positions").get(slot);
    read.onsuccess = () => {
      const apply = () => {
        const record = read.result;
        if (
          !closed &&
          record &&
          video.currentTime < 1 &&
          record.duration === video.duration &&
          record.position > 0 &&
          record.position < video.duration
        )
          video.currentTime = record.position;
      };
      if (video.readyState) apply();
      else video.addEventListener("loadedmetadata", apply);
    };
  };
  function save() {
    if (!db || !isFinite(video.duration) || video.duration <= 0) return;
    last = Date.now();
    try {
      db.transaction("positions", "readwrite")
        .objectStore("positions")
        .put(
          {
            duration: video.duration,
            position: video.ended ? 0 : video.currentTime,
          },
          slot,
        );
    } catch {
      /* Playback remains available when storage is blocked. */
    }
  }
  function tick() {
    if (Date.now() - last >= 30000 && video.currentTime > 1) save();
  }
  video.addEventListener("timeupdate", tick);
  video.addEventListener("pause", save);
  video.addEventListener("ended", save);
  window.addEventListener("pagehide", save);
  return () => {
    closed = true;
    save();
    db?.close();
    video.removeEventListener("timeupdate", tick);
    video.removeEventListener("pause", save);
    video.removeEventListener("ended", save);
    window.removeEventListener("pagehide", save);
  };
}
