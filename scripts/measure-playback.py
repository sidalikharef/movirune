"""Run with an isolated X11 display. Index one generated fixture in a fresh guest DB."""

import os
import pathlib
import sqlite3
import subprocess
import sys
import tempfile
import time

import gi
import psutil

gi.require_version("Atspi", "2.0")
from gi.repository import Atspi, GLib


def walk(n):
    if not n:
        return
    yield n
    for child in n:
        yield from walk(child)


def action(name):
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        for a in desktop:
            try:
                if a and a.get_process_id() == app.pid:
                    for n in walk(a):
                        if (
                            n.get_name() == name
                            and n.get_n_actions()
                            and n.do_action(0)
                        ):
                            time.sleep(0.5)
                            return
            except GLib.Error:
                continue
        time.sleep(0.1)
    raise RuntimeError(name)


def sample(label, playing):
    time.sleep(3)
    parent = psutil.Process(app.pid)
    tree = [parent] + parent.children(recursive=True)
    assert any(p.name() == "mpv" for p in tree) == playing
    for p in tree:
        p.cpu_percent()
    time.sleep(5)
    cpu = sum(p.cpu_percent() for p in tree)
    mem = [p.memory_full_info() for p in tree]
    print(
        label,
        "RSS",
        sum(m.rss for m in mem),
        "PSS",
        sum(m.pss for m in mem),
        "CPU",
        round(cpu, 1),
        flush=True,
    )


desktop = Atspi.get_desktop(0)
video = pathlib.Path(sys.argv[1]).resolve(strict=True)
with tempfile.TemporaryDirectory() as folder:
    app = subprocess.Popen(
        [os.environ["MOVIRUNE_BIN"]],
        env=dict(
            os.environ,
            GDK_BACKEND="x11",
            WEBKIT_DISABLE_DMABUF_RENDERER="1",
            XDG_DATA_HOME=folder,
            XDG_CACHE_HOME=folder,
            XDG_CONFIG_HOME=folder,
        ),
    )
    try:
        for _ in range(150):
            db = next(pathlib.Path(folder).rglob("guest.sqlite3"), None)
            if db:
                break
            time.sleep(0.1)
        if not db:
            raise RuntimeError("guest database missing")
        time.sleep(1)
        with sqlite3.connect(db) as conn:
            conn.execute(
                "INSERT INTO local_media(id,folder_id,path,name,ext,size,mtime,duration,updated_at) VALUES('local:1','adhoc',?,'Benchmark','mkv',?,1,55,1)",
                (str(video), video.stat().st_size),
            )
        action("Library")
        action("Play file")
        sample("playing", True)
        action("Stop")
        sample("stopped", False)
    finally:
        app.terminate()
        app.wait(timeout=10)
