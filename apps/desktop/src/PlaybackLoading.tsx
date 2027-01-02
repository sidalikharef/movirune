import React, { useEffect, useState } from "react";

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
  | "first_frame"
  | "buffering"
  | "reconnecting"
  | "ready"
  | "playing"
  | "failed"
  | "cancelled";

const labels: Record<LoadingPhase, string> = {
  resolving: "Checking source…",
  connecting: "Establishing connection…",
  initializing: "Initializing player…",
  first_frame: "Waiting for first frame…",
  buffering: "Buffering…",
  reconnecting: "Reconnecting…",
  ready: "Waiting for first frame…",
  playing: "Waiting for first frame…",
  failed: "Playback failed",
  cancelled: "Playback stopped",
};

export function PlaybackLoading({
  title,
  episode,
  backdrop,
  logo,
  phase,
  detail,
  progress,
  diagnostics,
  startedAt,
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
  progress?: number;
  diagnostics?: string;
  startedAt?: number;
  onCancel?: () => void;
  onRetry?: () => void;
  onChangeSource?: () => void;
  onCopyDiagnostics?: () => void;
  storageFailure?: StorageFailureDetails | null;
  onManageStorage?: () => void;
}) {
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!startedAt || phase === "failed" || phase === "cancelled") return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [startedAt, phase]);
  const elapsedLabel = startedAt ? ((Math.max(0, now - startedAt) / 1000).toFixed(1) + "s") : undefined;
  const failed = phase === "failed";
  const status = labels[phase];
  const validProgress =
    typeof progress === "number" && Number.isFinite(progress) && progress >= 0 && progress <= 1
      ? progress
      : undefined;
  const nonRetryable =
    Boolean(storageFailure) ||
    Boolean(
      detail &&
        /empty|does not exist|not a supported media|unsafe|safety limit|invalid magnet|invalid bittorrent|exceeds the safe maximum|p2p playback has not been enabled|p2p_consent/i.test(
          detail,
        ),
    );
  return (
    <section
      className={"playback-loading" + (failed ? " is-error" : "")}
      role={failed ? "alert" : "status"}
      aria-live="polite"
      aria-label={status + " · " + title}
    >
      {backdrop ? (
        <img className="loading-backdrop scene" src={backdrop} alt="" />
      ) : (
        <div className="loading-backdrop loading-fallback" />
      )}
      <div className="loading-shade" aria-hidden="true" />
      <div className="loading-content">
        {logo ? (
          <img className="title-logo loading-logo" src={logo} alt={title} />
        ) : (
          <h1>{title}</h1>
        )}
        {logo ? <h1 className="sr-only">{title}</h1> : null}
        {episode ? <p className="loading-episode">{episode}</p> : null}
        <div className={"loading-state" + (failed ? " is-failed" : "")}>
          {failed ? (
            <span className="loading-error-icon" aria-hidden="true">
              !
            </span>
          ) : (
            <span className="loading-orbit" aria-hidden="true" />
          )}
          <div>
            <strong>{status}</strong>
            {detail ? <p role={failed ? "alert" : undefined} className={failed ? undefined : "loading-detail"}>{detail}{elapsedLabel && !failed ? " · " + elapsedLabel : ""}</p> : null}
            {!detail && elapsedLabel && !failed ? <p className="loading-detail">Elapsed {elapsedLabel}</p> : null}
            {!failed && validProgress !== undefined ? (
              <div
                className="loading-progress"
                role="progressbar"
                aria-label="Playback progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(validProgress * 100)}
              >
                <i style={{ width: Math.round(validProgress * 100) + "%" }} />
                <span>{Math.round(validProgress * 100)}%</span>
              </div>
            ) : null}
          </div>
        </div>
        {storageFailure ? (
          <dl
            className="loading-storage-details"
            aria-label="Storage requirement details"
          >
            <div>
              <dt>Selected media</dt>
              <dd>
                {storageFailure.selectedBytes > 0
                  ? formatBytes(storageFailure.selectedBytes)
                  : "—"}
              </dd>
            </div>
            <div>
              <dt>Required storage</dt>
              <dd>
                {storageFailure.requiredBytes > 0
                  ? formatBytes(storageFailure.requiredBytes)
                  : "—"}
              </dd>
            </div>
            <div>
              <dt>Configured budget</dt>
              <dd>
                {storageFailure.budgetBytes > 0
                  ? formatBytes(storageFailure.budgetBytes)
                  : "—"}
              </dd>
            </div>
            <div>
              <dt>Available disk space</dt>
              <dd>
                {storageFailure.availableBytes > 0
                  ? formatBytes(storageFailure.availableBytes)
                  : "—"}
              </dd>
            </div>
            {storageFailure.reserveBytes ? (
              <div>
                <dt>Safety reserve</dt>
                <dd>{formatBytes(storageFailure.reserveBytes)}</dd>
              </div>
            ) : null}
            {storageFailure.maxBudgetBytes ? (
              <div>
                <dt>Safe maximum</dt>
                <dd>{formatBytes(storageFailure.maxBudgetBytes)}</dd>
              </div>
            ) : null}
          </dl>
        ) : null}
        <div className="actions loading-actions">
          {failed && !nonRetryable && onRetry ? (
            <button className="primary" onClick={onRetry}>
              Retry
            </button>
          ) : null}
          {failed && onChangeSource ? (
            <button
              className={storageFailure ? "primary" : ""}
              onClick={onChangeSource}
            >
              Change source
            </button>
          ) : null}
          {failed && storageFailure && onManageStorage ? (
            <button
              className={storageFailure ? "" : "primary"}
              onClick={onManageStorage}
            >
              Manage storage
            </button>
          ) : null}
          {onCancel ? (
            <button onClick={onCancel}>{failed ? "Close" : "Cancel"}</button>
          ) : null}
        </div>
        {diagnostics ? (
          <div className="loading-diagnostics">
            <button
              type="button"
              className="loading-diagnostics-toggle"
              aria-expanded={showDiagnostics}
              onClick={() => setShowDiagnostics((value) => !value)}
            >
              {showDiagnostics ? "Hide diagnostics" : "Diagnostics"}
            </button>
            {showDiagnostics ? (
              <div className="loading-diagnostics-panel" role="dialog" aria-label="Playback diagnostics">
                <pre>{diagnostics}</pre>
                <button
                  type="button"
                  onClick={() => {
                    if (onCopyDiagnostics) onCopyDiagnostics();
                    else void navigator.clipboard?.writeText(diagnostics).catch(() => undefined);
                  }}
                >
                  Copy diagnostics
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
