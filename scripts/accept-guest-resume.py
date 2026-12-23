"""Packaged guest-resume regression: play, stop, exit, relaunch, resume, verify cleanup.

Run with a graphical/Xvfb session and the extracted RPM executable:

MOVIRUNE_BIN=/path/to/movirune-desktop python3 scripts/accept-guest-resume.py \
  --fixture /path/to/tracks.mkv --home /tmp/mov-home --screenshots /tmp/mov-shots
"""
import argparse
import json
import os
import pathlib
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time

import gi
import psutil

gi.require_version("Atspi", "2.0")
from gi.repository import Atspi, GLib


def walk(node):
    if not node:
        return
    yield node
    try:
        for child in node:
            yield from walk(child)
    except GLib.Error:
        return


class Driver:
    def __init__(self, binary, home, screenshots):
        self.binary = binary
        self.home = home
        self.screenshots = screenshots
        self.desktop = Atspi.get_desktop(0)
        self.proc = None

    def nodes(self):
        for app in self.desktop:
            try:
                if app and self.proc and app.get_process_id() == self.proc.pid:
                    yield from walk(app)
            except GLib.Error:
                pass

    def find(self, name):
        for node in self.nodes():
            try:
                if node.get_name() == name:
                    return node
            except GLib.Error:
                pass
        return None

    def wait(self, name, timeout=30):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if self.find(name):
                return True
            time.sleep(0.2)
        raise RuntimeError("missing accessible control: " + name)

    def activity(self):
        try:
            Atspi.generate_mouse_event(400, 300, "abs")
        except GLib.Error:
            pass
        time.sleep(0.2)

    def stop_playback(self):
        self.activity()
        deadline = time.monotonic() + 1.5
        while time.monotonic() < deadline:
            if self.find("Stop"):
                self.click("Stop")
                return
            time.sleep(0.1)
        Atspi.generate_keyboard_event(65307, None, Atspi.KeySynthType.PRESSRELEASE)
        time.sleep(0.5)

    def click(self, name):
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline:
            node = self.find(name)
            if node:
                for index in range(node.get_n_actions()):
                    if node.do_action(index):
                        time.sleep(0.5)
                        return
            time.sleep(0.2)
        raise RuntimeError("missing action: " + name)

    def screenshot(self, name):
        if not self.screenshots:
            return
        self.screenshots.mkdir(parents=True, exist_ok=True)
        subprocess.run(
            ["import", "-window", "root", str(self.screenshots / name)],
            capture_output=True,
            timeout=15,
        )

    def launch(self):
        env = dict(os.environ)
        env.update(
            XDG_DATA_HOME=str(self.home),
            XDG_CACHE_HOME=str(self.home),
            XDG_CONFIG_HOME=str(self.home),
            NO_AT_BRIDGE="0",
            GTK_A11Y="1",
        )
        if os.environ.get("ACCEPT_X11") == "1":
            env["GDK_BACKEND"] = "x11"
            env["WEBKIT_DISABLE_DMABUF_RENDERER"] = "1"
        self.proc = subprocess.Popen(
            [self.binary],
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
        self.wait("View details", timeout=30)
        time.sleep(1)
        return self.proc

    def stop(self):
        if not self.proc or self.proc.poll() is not None:
            return
        self.proc.terminate()
        try:
            self.proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            self.proc.wait(timeout=5)

    def has_mpv(self):
        try:
            parent = psutil.Process(self.proc.pid)
            return any(
                process.name() == "mpv"
                for process in [parent] + parent.children(recursive=True)
            )
        except psutil.Error:
            return False


def find_db(home):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        for path in home.rglob("guest.sqlite3"):
            return path
        time.sleep(0.2)
    raise RuntimeError("guest database missing")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--fixture", required=True, type=pathlib.Path)
    parser.add_argument("--home", type=pathlib.Path)
    parser.add_argument("--screenshots", type=pathlib.Path)
    parser.add_argument("--workdir", type=pathlib.Path)
    args = parser.parse_args()
    binary = os.environ.get("MOVIRUNE_BIN")
    if not binary:
        parser.error("MOVIRUNE_BIN is required")
    fixture = args.fixture.resolve(strict=True)
    cleanup = None
    if args.home is None:
        cleanup = tempfile.mkdtemp(prefix="movirune-resume-")
        home = pathlib.Path(cleanup)
    else:
        home = args.home
        if home.exists():
            shutil.rmtree(home)
        home.mkdir(parents=True, exist_ok=True)
    driver = Driver(binary, home, args.screenshots)
    result = {"fixture": str(fixture), "home": str(home)}
    try:
        process = driver.launch()
        db = find_db(home)
        with sqlite3.connect(db) as conn:
            conn.execute(
                "CREATE TABLE IF NOT EXISTS local_folder(id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, added_at INTEGER NOT NULL)"
            )
            conn.execute(
                "CREATE TABLE IF NOT EXISTS local_media(id TEXT PRIMARY KEY, folder_id TEXT NOT NULL, path TEXT NOT NULL UNIQUE, name TEXT NOT NULL, ext TEXT NOT NULL, size INTEGER NOT NULL, mtime INTEGER NOT NULL, duration INTEGER NOT NULL DEFAULT 0, missing INTEGER NOT NULL DEFAULT 0, position INTEGER NOT NULL DEFAULT 0, completed INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0, fingerprint TEXT NOT NULL DEFAULT '')"
            )
            conn.execute(
                "INSERT OR REPLACE INTO local_media(id,folder_id,path,name,ext,size,mtime,duration,missing,position,completed,updated_at,fingerprint) VALUES('local:1','adhoc',?,'Acceptance clip','mkv',?,1,55,0,0,0,1,'fixture')",
                (str(fixture), fixture.stat().st_size),
            )
        driver.click("Library")
        driver.wait("Play file")
        driver.screenshot("01-library.png")
        driver.click("Play file")
        time.sleep(4)
        result["playing_initial"] = driver.has_mpv()
        if not result["playing_initial"]:
            raise RuntimeError("mpv did not start")
        driver.screenshot("02-playing.png")
        driver.stop_playback()
        time.sleep(1.5)
        result["stopped"] = not driver.has_mpv()
        with sqlite3.connect(db) as conn:
            result["position_after_stop"] = conn.execute(
                "SELECT position,duration,completed FROM local_media WHERE id='local:1'"
            ).fetchone()
        driver.screenshot("03-stopped.png")
        driver.stop()
        time.sleep(1)
        result["orphans_after_exit"] = [
            process.info["name"]
            for process in psutil.process_iter(["name"])
            if process.info["name"] == "mpv"
        ]
        process = driver.launch()
        driver.click("Library")
        driver.wait("Resume")
        driver.screenshot("04-resume-after-restart.png")
        driver.click("Continue Watching")
        driver.screenshot("05-continue-watching.png")
        driver.click("Library")
        driver.wait("Resume")
        driver.click("Resume")
        time.sleep(4)
        result["resumed"] = driver.has_mpv()
        driver.screenshot("06-resumed.png")
        driver.stop_playback()
        time.sleep(1.5)
        with sqlite3.connect(db) as conn:
            result["position_after_resume"] = conn.execute(
                "SELECT position,duration,completed FROM local_media WHERE id='local:1'"
            ).fetchone()
        driver.stop()
        result["orphans_final"] = [
            process.info["name"]
            for process in psutil.process_iter(["name"])
            if process.info["name"] == "mpv"
        ]
        result["temp_subtitles"] = [
            str(path)
            for path in pathlib.Path(tempfile.gettempdir()).glob("movirune-mpv-*")
        ]
        result["passed"] = bool(
            result["playing_initial"]
            and result["stopped"]
            and result["position_after_stop"][0] > 0
            and not result["orphans_after_exit"]
            and result["resumed"]
            and result["position_after_resume"][0] >= result["position_after_stop"][0]
            and not result["orphans_final"]
            and not result["temp_subtitles"]
        )
        print(json.dumps(result, indent=2))
        return 0 if result["passed"] else 1
    finally:
        driver.stop()
        if cleanup:
            shutil.rmtree(cleanup, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
