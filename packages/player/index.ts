export const samples = {
  MP4: "/media/test.mp4",
  HLS: "/media/test.m3u8",
} as const;
/** Browser hints only. Successful decoding still requires a playback test. */
export function capabilities(video: HTMLVideoElement) {
  const hint = (mime: string) => video.canPlayType?.(mime) || "Unreported";
  return {
    "H.264 / AAC": hint('video/mp4; codecs="avc1.42E01E, mp4a.40.2"'),
    HEVC: hint('video/mp4; codecs="hvc1.1.6.L93.B0"'),
    AV1: hint('video/mp4; codecs="av01.0.05M.08"'),
    "Native HLS": hint("application/vnd.apple.mpegurl"),
  };
}
