# Alpha 60 regression root-cause report

## Installed package verification

- Installed package reported by RPM: `movirune-0.1.0-0.219-0.alpha.59.fcaa34a.fc45.x86_64`.
- Only desktop entry found: `/usr/share/applications/org.movirune.desktop.desktop` with `Exec=movirune-desktop`.
- `/usr/bin/movirune-desktop` SHA-256 `839609699e032bf3c6ad4c6c4fc4a861a7dc17cd6830c66f3a64926be2a06866` matched the binary extracted from the alpha59 RPM exactly.
- Hence the installed binary was the alpha59 package, not a stale older binary. The remaining defects were in that revision’s frontend/native behavior, not GNOME launching the wrong executable.
- Build revision is now compiled into diagnostics through `MOVIRUNE_BUILD_REVISION` / `git rev-parse` and shown on the startup screen and Settings diagnostics.

## Add-on manifest review generic failure

- For signed-in desktop users, `AddonsView.previewUrl` still called the account API preview action. Native `account.rs` returned only the numeric HTTP status, discarding `{error: code}`, and status 422 had no fallback message, producing “The request could not be completed.”
- Fix: native `addon_fetch` now handles manifest/resource fetching for all desktop modes including signed-in preview/test, with distinct actionable error codes for unreachable host, timeout, TLS certificate, invalid response/content-type, size, redirect, not found and invalid URL. Account status fallbacks are also actionable. Existing HTTPS/public-IP/no-redirect/size protections remain.

## Backdrop seam and cropping

- Home and details derived `backdrop` with a poster fallback. Titles without a landscape backdrop enlarged a portrait poster across the hero, creating the seam/face cropping/black-left artifact. The CSS also positioned an intrinsic-height image flush right beside a flat dark background, producing a visible vertical boundary.
- Fix: poster fallback removed; only landscape `media.Backdrop` is passed. Shared `CinematicBackdrop` uses a right-aligned intrinsic-ratio layer with feathered mask and continuous matching radial/linear gradient, responsive hero height and aligned content gutters. Missing backdrops render gradient only.

## Icon geometry

- Sidebar toggle was a raw button inheriting `.mv-sidebar button` padding (`0 13px`), shifting its SVG center by -4px in actual WebKitGTK. Shelf arrows were raw buttons with legacy hover transforms; poster artwork also scaled on hover, changing quick-action bounds.
- Fix: shared `IconButton` and CSS enforce exact 36×36 buttons, exact 18×18 block SVG, zero padding, flex centering, no hover scale on artwork containers/buttons. Automated layout test asserts 36×36, 18×18 and ≤0.5px axis center delta. Actual WebKitGTK computed-style probe was used to identify the inherited padding root cause.

## PIN input and profile unlock

- `Modal` refocused its dialog section in an effect depending on an inline `onClose`, stealing focus every time the parent PIN state changed. The old PIN control also used four separate editable inputs.
- Fix: Modal effect now runs once with a ref-backed close callback and does not steal focus from a focused descendant. `PinInput` is one real accessible input overlaying/controlling four visual 56×64 cells, preserves focus across typing/backspace/paste/reveal, keeps leading zeros as strings, guards duplicate completion, and unlocks after four digits. Profile unlock is a dedicated full-window centered screen (avatar, name, hint, cells, show/hide, full-width Unlock, Back to profiles, inline errors, submitting state). Automated browser regression types continuously including backspace and verifies single input, focus retention and automatic unlock; physical WebKitGTK/A11y confirmation remains required.

## Native acceptance limits

Headless WebKitGTK checks and browser geometry tests are not a substitute for the owner’s physical Fedora workstation. Native audio/fullscreen/trailer playback, physical onboarding/PIN typing on the desktop, screenshots across window sizes and controlled public HTTPS provider installation remain explicit owner acceptance items.
