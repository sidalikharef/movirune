# Original player diagnostic
`player-test.mp4` is an original silent 12-second, 640×360, 24 fps H.264
(YUV420P, fast-start) calibration/title card generated for Movirune under
GPL-3.0-or-later. It contains no third-party film, music, provider URL or
credential. It is intentionally separate from catalogue results and never
writes a movie/episode progress checkpoint.

To reproduce (FFmpeg with libx264, DejaVu fonts):
```sh
ffmpeg -f lavfi -i "color=c=0x100c20:s=640x360:r=24:d=12" \
  -vf "drawgrid=w=80:h=80:t=1:c=0x8b5cf6@0.15,drawbox=x=44:y=42:w=552:h=276:color=0x8b5cf6@0.6:t=2,drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf:text='MOVIRUNE':fontsize=44:fontcolor=0xe4d8ff:x=(w-tw)/2:y=110,drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf:text='Built-in playback test':fontsize=21:fontcolor=white:x=(w-tw)/2:y=175,drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf:text='Silent sample  |  %{pts\\:hms}':fontsize=16:fontcolor=0xc4b5fd:x=(w-tw)/2:y=228,fade=in:0:12,fade=out:276:12" \
  -c:v libx264 -preset medium -crf 23 -pix_fmt yuv420p -movflags +faststart -an player-test.mp4
```
