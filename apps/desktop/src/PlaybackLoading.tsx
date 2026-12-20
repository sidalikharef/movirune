import React from "react";

export type LoadingPhase =
  | "resolving"
  | "connecting"
  | "initializing"
  | "buffering"
  | "ready"
  | "playing"
  | "failed"
  | "cancelled";

const labels: Record<LoadingPhase, string> = {
  resolving: "Resolving source",
  connecting: "Connecting",
  initializing: "Initializing decoder",
  buffering: "Buffering",
  ready: "Ready",
  playing: "Playing",
  failed: "Playback failed",
  cancelled: "Playback cancelled",
};

export function PlaybackLoading({
  title,
  episode,
  source,
  backdrop,
  logo,
  overview,
  phase,
  detail,
  onCancel,
  onRetry,
  onChangeSource,
  onCopyDiagnostics,
}: {
  title: string;
  episode?: string;
  source?: string;
  backdrop?: string;
  logo?: string;
  overview?: string;
  phase: LoadingPhase;
  detail?: string;
  onCancel?: () => void;
  onRetry?: () => void;
  onChangeSource?: () => void;
  onCopyDiagnostics?: () => void;
}) {
  const failed = phase === "failed";
  const status = labels[phase];
  return (
    <section
      className={"playback-loading" + (failed ? " is-error" : "")}
      role={failed ? "alert" : "status"}
      aria-live="polite"
      aria-label={status + " · " + title}
    >
      {backdrop ? <img className="loading-backdrop scene" src={backdrop} alt="" /> : <div className="loading-backdrop loading-fallback" />}
      <div className="loading-shade" aria-hidden="true" />
      <div className="loading-content">
        <small>{episode ? "Now playing · " + episode : "Preparing playback"}</small>
        {logo ? <img className="title-logo loading-logo" src={logo} alt={title} /> : null}
        {logo ? <h2 className="sr-only">{title}</h2> : <h1>{title}</h1>}
        {episode && !logo ? <p className="loading-episode">{episode}</p> : null}
        <div className="loading-state">
          <span className={"loading-orbit" + (failed ? " is-error" : "")} aria-hidden="true" />
          <div>
            <strong>{status}</strong>
            <p role={failed ? "alert" : undefined}>{detail || (source ? "Source · " + source : "Waiting for the native player.")}</p>
          </div>
        </div>
        {overview ? <p className="loading-overview">{overview.slice(0, 260)}</p> : null}
        <div className="actions loading-actions">
          {failed && onRetry ? (
            <button className="primary" onClick={onRetry}>
              Retry
            </button>
          ) : null}
          {failed && onChangeSource ? (
            <button onClick={onChangeSource}>Change source</button>
          ) : null}
          {failed && onCopyDiagnostics ? (
            <button onClick={onCopyDiagnostics}>Copy diagnostics</button>
          ) : null}
          {onCancel ? (
            <button onClick={onCancel}>{failed ? "Close" : "Cancel"}</button>
          ) : null}
        </div>
      </div>
    </section>
  );
}
