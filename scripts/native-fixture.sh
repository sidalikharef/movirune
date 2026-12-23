set -eu
dir=${1:?}
mkdir -p "$dir"
printf '1\n00:00:00,000 --> 00:00:50,000\nMovirune track test\n' >"$dir/test.srt"
ffmpeg -y -nostdin -loglevel error -f lavfi -i testsrc2=size=640x360:rate=24 -f lavfi -i sine=frequency=440 -f lavfi -i sine=frequency=660 -i "$dir/test.srt" -map 0:v -map 1:a -map 2:a -map 3:s -metadata:s:a:0 language=eng -metadata:s:a:1 language=fra -metadata:s:s:0 language=spa -c:v libx264 -preset ultrafast -c:a aac -c:s srt -t 55 "$dir/tracks.mkv"
