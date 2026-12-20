import React from "react";

export function LoadingScreen({ message = "Preparing your library…", label, avatar, profileName }: { message?: string; label?: string; avatar?: React.ReactNode; profileName?: string }) {
  return (
    <div className="mv-loading-screen" role="status" aria-live="polite" aria-label={label || message}>
      <div className="mv-loading-screen-inner">
        <div className="mv-loading-brand" aria-hidden="true">
          <svg viewBox="0 0 72 72" width="88" height="88">
            <defs>
              <radialGradient id="mvlg" cx="35%" cy="25%" r="80%">
                <stop offset="0%" stopColor="#4b388a" />
                <stop offset="100%" stopColor="#13101f" />
              </radialGradient>
            </defs>
            <rect x="1" y="1" width="70" height="70" rx="20" fill="url(#mvlg)" stroke="#ffffff24" />
            <path d="M18 48V24l18 18 18-18v24" fill="none" stroke="#c9bcff" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
        {avatar ? <div className="mv-loading-avatar" aria-hidden="true">{avatar}</div> : null}
        <h1>Movirune</h1>
        {profileName ? <strong className="mv-loading-profile-name">Preparing {profileName}’s library…</strong> : null}
        <div className="mv-loading-screen-bar" aria-hidden="true"><i /></div>
        <p>{message}</p>
      </div>
    </div>
  );
}
