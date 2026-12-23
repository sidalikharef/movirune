export const PLAYER_TIMING = {
  playingInactivityMs: 3000,
  pausedInactivityMs: 3000,
  fadeMs: 240,
} as const;

export type PlaybackPhase = "idle" | "loading" | "playing" | "paused" | "error";

export type VisibilityState = {
  phase: PlaybackPhase;
  controls: boolean;
  cinematicPause: boolean;
  cursor: boolean;
  menuOpen: boolean;
  seeking: boolean;
  controlFocus: boolean;
  windowFocused: boolean;
};

export const initialVisibility: VisibilityState = {
  phase: "idle",
  controls: true,
  cinematicPause: false,
  cursor: true,
  menuOpen: false,
  seeking: false,
  controlFocus: false,
  windowFocused: true,
};

export type VisibilityEvent =
  | { type: "phase"; phase: PlaybackPhase }
  | { type: "activity" }
  | { type: "inactivity" }
  | { type: "menu"; open: boolean }
  | { type: "seeking"; active: boolean }
  | { type: "controlFocus"; focused: boolean }
  | { type: "windowFocus"; focused: boolean }
  | { type: "teardown" };

function showControls(state: VisibilityState): VisibilityState {
  if (state.controls && !state.cinematicPause && state.cursor) return state;
  return { ...state, controls: true, cinematicPause: false, cursor: true };
}

export function reduceVisibility(state: VisibilityState, event: VisibilityEvent): VisibilityState {
  switch (event.type) {
    case "teardown":
      return initialVisibility;
    case "phase": {
      if (state.phase === event.phase) return state;
      if (event.phase === "playing" || event.phase === "paused") {
        return {
          ...state,
          phase: event.phase,
          controls: true,
          cinematicPause: false,
          cursor: true,
          seeking: false,
        };
      }
      return {
        ...state,
        phase: event.phase,
        controls: event.phase !== "error",
        cinematicPause: false,
        cursor: event.phase !== "error",
        menuOpen: false,
        seeking: false,
        controlFocus: false,
      };
    }
    case "activity":
      if (state.phase !== "playing" && state.phase !== "paused") return state;
      return showControls(state);
    case "inactivity": {
      if (state.phase !== "playing" && state.phase !== "paused") return state;
      if (state.menuOpen || state.seeking || state.controlFocus) return state;
      if (!state.windowFocused) return { ...state, controls: false, cinematicPause: false, cursor: false };
      if (state.phase === "playing") {
        if (!state.controls && !state.cinematicPause && !state.cursor) return state;
        return { ...state, controls: false, cinematicPause: false, cursor: false };
      }
      if (state.controls && !state.cinematicPause && state.cursor) return state;
      return { ...state, controls: true, cinematicPause: false, cursor: true };
    }
    case "menu":
      if (event.open) {
        return {
          ...state,
          menuOpen: true,
          controls: true,
          cinematicPause: false,
          cursor: true,
        };
      }
      return {
        ...state,
        menuOpen: false,
        controls: true,
        cinematicPause: false,
        cursor: true,
      };
    case "seeking":
      return {
        ...state,
        seeking: event.active,
        controls: true,
        cinematicPause: false,
        cursor: true,
      };
    case "controlFocus":
      if (event.focused) {
        return {
          ...state,
          controlFocus: true,
          controls: true,
          cinematicPause: false,
          cursor: true,
        };
      }
      return { ...state, controlFocus: false };
    case "windowFocus":
      if (event.focused) {
        return {
          ...state,
          windowFocused: true,
          controls: true,
          cinematicPause: false,
          cursor: true,
        };
      }
      if (state.menuOpen || state.seeking || state.controlFocus || state.phase === "paused") {
        return { ...state, windowFocused: false, seeking: false };
      }
      return {
        ...state,
        windowFocused: false,
        controls: false,
        cinematicPause: false,
        cursor: false,
        menuOpen: false,
        seeking: false,
        controlFocus: false,
      };
  }
}

export function inactivityDelay(state: VisibilityState): number | null {
  if (state.phase !== "playing" && state.phase !== "paused") return null;
  if (!state.windowFocused || state.menuOpen || state.seeking || state.controlFocus) return null;
  if (!state.controls) return null;
  return state.phase === "paused" ? PLAYER_TIMING.pausedInactivityMs : PLAYER_TIMING.playingInactivityMs;
}
