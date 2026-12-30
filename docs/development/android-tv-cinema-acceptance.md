# Android TV cinema player acceptance

This update follows the physical IRIS ARMv7 test where configured source
discovery succeeded but opening or buffering a media candidate was slow.
It does not presume that any returned candidate is playable or authorized.

## Experience

- Full-bleed black video surface using the existing Android Media3 decoder.
  A remote-controlled on-screen display appears on input and fades after
  four seconds during verified playing video. Title, seek, playback, audio
  and subtitle options are not permanent chrome. Back opens an exit menu
  with stay, retry, return to sources and explicit verified checkpoint save.
- Real Media3 first-frame, buffered-position, playback/seekability and track
  availability events drive the display. Opening, buffering, stalled,
  ended and decoder/transport failures are separately identified. A
  22-second no-progress indication exposes retry/switch controls without
  automatically looping the request. This is not an assertion that network
  throughput or a peer's availability increased.
- Source candidates can be sorted by balanced HD, most **reported** peers
  or quality. Counts and resolution are untrusted provider metadata, not
  measured peer availability or verified decoder support. The list is
  bounded, deduplicated and does not disclose raw source targets.
- Each explicit "Play authorized" action confirms the inline ownership/
  authorization notice. Peer sharing is disclosed before selection; the
  modal is removed, but adult/profile, source-validity, quota, TLS, DNS,
  capability and peer restrictions remain unchanged.

## Physical tests (use original or otherwise authorized media only)

1. Build a fresh ARMv7 APK. Open About → Test source HTTPS and check the
   official read-only diagnostic. Do not change backend configuration.
2. Open About → Test built-in player. Confirm first frame, automatic
   overlay dismissal, remote D-pad/OK revival, pause, ±10-second seek,
   replay and Back menu. No history writes for diagnostics.
3. Open Test native transport (original owned loopback sample). Check that
   the native fullscreen player reports first frame, current and buffered
   position, accepts remote controls and releases the session on exit.
4. Choose a source for media you have permission to access. Validate
   sorting and explicit playback action, distinguish opening and
   buffering, observe actual playback (not just a time label), and confirm
   audio/subtitle controls when corresponding tracks exist.
5. If stalled, note whether a first frame ever rendered and whether
   buffered progress advances. Try retry/exit; do not change TLS, DNS,
   peer or authorization policies to force playback. Confirm progress
   synchronization only after a confirmed frame/ready position.

Host checks cannot prove sustained physical playback or codec support.
Actual ARMv7 APK, remote focus, fullscreen rendering and buffering duration
still require the owner's device acceptance.
