"""Fedora X11 launch to accessible Home controls and five-second idle sample."""
import os, subprocess, time, psutil, gi
gi.require_version("Atspi", "2.0")
from gi.repository import Atspi, GLib

def ready(node):
    try:
        return node.get_name() == "View details" or any(ready(c) for c in node if c)
    except GLib.Error:
        return False  # WebKit may replace the accessible document during startup.

root = Atspi.get_desktop(0)
start = time.monotonic()
proc = subprocess.Popen([os.environ.get("MOVIRUNE_BIN","target/debug/movirune-desktop")], env=dict(
    os.environ, GDK_BACKEND="x11", WEBKIT_DISABLE_DMABUF_RENDERER="1"))
try:
    while time.monotonic() - start < 15:
        if any(ready(a) for a in root if a and a.get_process_id() == proc.pid):
            break
        time.sleep(.025)
    else:
        raise RuntimeError("No accessible home action")
    print("startup ms", round(1000*(time.monotonic()-start)))
    time.sleep(4)
    parent = psutil.Process(proc.pid)
    tree = [parent]+parent.children(recursive=True)
    for p in tree:
        p.cpu_percent()
    time.sleep(5)
    print("processes",len(tree),"idle % of one core",sum(p.cpu_percent() for p in tree))
    for child in tree:
        print(child.name(), "RSS", child.memory_info().rss, "PSS", child.memory_full_info().pss)
    print("RSS bytes",sum(p.memory_info().rss for p in tree))
    print("PSS bytes",sum(p.memory_full_info().pss for p in tree))
finally:
    proc.terminate()
    proc.wait()
