import React from "react";

export type StorageFailureDetails = {
  reason: string;
  selectedBytes: number;
  requiredBytes: number;
  budgetBytes: number;
  availableBytes: number;
  reserveBytes?: number;
  maxBudgetBytes?: number;
  message?: string;
};

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value < 0) return "Unavailable";
  if (value >= 1 << 30) return (value / (1 << 30)).toFixed(2) + " GiB";
  if (value >= 1 << 20) return (value / (1 << 20)).toFixed(1) + " MiB";
  if (value >= 1 << 10) return (value / (1 << 10)).toFixed(1) + " KiB";
  return Math.round(value) + " bytes";
}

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
  storageFailure,
  onManageStorage,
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
  storageFailure?: StorageFailureDetails | null;
  onManageStorage?: () => void;
}) {
  const failed = phase === "failed";
  const status = labels[phase];
  const nonRetryable = Boolean(storageFailure) || Boolean(detail && /empty|does not exist|not a supported media|unsafe|safety limit|invalid magnet|invalid bittorrent|exceeds the safe maximum|p2p playback has not been enabled|p2p_consent/i.test(detail));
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
        <div className={"loading-state" + (failed ? " is-failed" : "")}>
          {failed ? <span className="loading-error-icon" aria-hidden="true">!</span> : <span className="loading-orbit" aria-hidden="true" />}
          <div>
            <strong>{status}</strong>
            <p role={failed ? "alert" : undefined}>{detail || (source ? "Source · " + source : "Waiting for the native player.")}</p>
          </div>
        </div>
        {storageFailure ? (
          <dl className="loading-storage-details" aria-label="Storage requirement details">
            <div><dt>Selected media</dt><dd>{storageFailure.selectedBytes > 0 ? formatBytes(storageFailure.selectedBytes) : "—"}</dd></div>
            <div><dt>Required storage</dt><dd>{storageFailure.requiredBytes > 0 ? formatBytes(storageFailure.requiredBytes) : "—"}</dd></div>
            <div><dt>Configured budget</dt><dd>{storageFailure.budgetBytes > 0 ? formatBytes(storageFailure.budgetBytes) : "—"}</dd></div>
            <div><dt>Available disk space</dt><dd>{storageFailure.availableBytes > 0 ? formatBytes(storageFailure.availableBytes) : "—"}</dd></div>
            {storageFailure.reserveBytes ? <div><dt>Safety reserve</dt><dd>{formatBytes(storageFailure.reserveBytes)}</dd></div> : null}
            {storageFailure.maxBudgetBytes ? <div><dt>Safe maximum</dt><dd>{formatBytes(storageFailure.maxBudgetBytes)}</dd></div> : null}
          </dl>
        ) : null}
        {overview ? <p className="loading-overview">{overview.slice(0, 260)}</p> : null}
        <div className="actions loading-actions">
          {failed && !nonRetryable && onRetry ? (
            <button className="primary" onClick={onRetry}>
              Retry
            </button>
          ) : null}
          {failed && onChangeSource ? (
            <button className={storageFailure ? "primary" : ""} onClick={onChangeSource}>Change source</button>
          ) : null}
          {failed && storageFailure && onManageStorage ? (
            <button className={storageFailure ? "" : "primary"} onClick={onManageStorage}>Manage storage</button>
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
