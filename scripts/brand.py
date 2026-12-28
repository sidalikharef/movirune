"""Build from the PR #1 mark using PyGObject, librsvg, Pycairo and Pillow."""
from pathlib import Path
import io
import xml.etree.ElementTree as ET
import gi
gi.require_version("Rsvg","2.0")
from gi.repository import Rsvg
import cairo
from PIL import Image

root=Path("assets/branding")
master=(root/"movirune.svg").read_text()
symbol=master[master.index("<defs>"):master.index("<text")]
mark=symbol[symbol.index("<path"):]
dark="#0c0c18"
white="#f5f3ff"

def render(name,body,w=160,h=160,width=1024):
    svg=f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">{body}</svg>'
    ET.fromstring(svg)
    (root/f"{name}.svg").write_text(svg+"\n")
    surface=cairo.ImageSurface(cairo.FORMAT_ARGB32,width,round(width*h/w))
    ctx=cairo.Context(surface)
    ctx.scale(width/w,width/w)
    Rsvg.Handle.new_from_data(svg.encode()).render_cairo(ctx)
    buf=io.BytesIO()
    surface.write_to_png(buf)
    im=Image.open(buf).convert("RGBA")
    for ext in ["png","webp"]:
        im.save(root/f"{name}.{ext}",lossless=True)
    return im

def text(x,y,size,value,color=white):
    return f'<text x="{x}" y="{y}" font-family="Liberation Sans,sans-serif" font-weight="bold" font-size="{size}" fill="{color}">{value}</text>'

def bg(c):
    return f'<rect width="100%" height="100%" fill="{c}"/>'

mono=render("monogram",symbol)
render("transparent",symbol.replace(symbol[symbol.index("<rect"):symbol.index("<path")],""))
for name,c in [("black","#000"),("white","#fff")]:
    render(name,mark.replace("url(#g)",c).replace("#fff",c))
for name,c,ink in [("light",white,dark),("dark",dark,white),("horizontal","none","#8174ed")]:
    render(name,bg(c)+symbol+text(171,106,82,"movirune",ink),560,160)
render("vertical",'<g transform="translate(120 0)">'+symbol+'</g>'+text(43,216,72,"movirune","#8174ed"),400,240)
render("loading",symbol+'<circle cx="80" cy="80" r="76" fill="none" stroke="#a78bfa" stroke-width="6" stroke-dasharray="120 360"/>')
icon=render("app",bg("#15152b")+symbol)
for name in ["github","discord","social","tv"]:
    icon.save(root/f"{name}.png")
for name in ["preview","og","banner","splash"]:
    render(name,bg(dark)+'<g transform="translate(290 155) scale(1.3)">'+symbol+'</g>'+text(515,295,100,"movirune")+text(320,445,54,"Your media. Every screen.","#bdaafa"),1280,640,1280)
for n in [16,24,32,48,64,72,96,128,144,180,192,256,384,512,1024]:
    mono.resize((n,n),Image.Resampling.LANCZOS).save(root/f"icon-{n}.png")
mono.save(root/"favicon.ico",sizes=[(s,s) for s in [16,32,48,64,128,256]])
icon.convert("RGB").save(root/"ios.png")
icon.save(root/"app.icns")
render("android-foreground",'<g transform="translate(32 32) scale(.6)">'+symbol+"</g>")
render("android-background",bg("#15152b"))
for f in root.iterdir():
    if f.suffix==".svg": ET.parse(f)
    else: Image.open(f).load()
for a,b in [("icon-256.png","apps/desktop/src-tauri/icons/icon.png"),("favicon.ico","apps/desktop/src-tauri/icons/icon.ico"),("monogram.svg","packages/ui/mark.svg")]:
    Path(b).write_bytes((root/a).read_bytes())
