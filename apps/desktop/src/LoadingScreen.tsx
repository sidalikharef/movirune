import React from "react";
import markUrl from "./mark.svg";

export function LoadingScreen({ message = "Preparing your library…", label, avatar, profileName, version }: { message?: string; label?: string; avatar?: React.ReactNode; profileName?: string; version?: string }) {
  return (
    <div className="mv-loading-screen" role="status" aria-live="polite" aria-label={label || message}>
      <div className="mv-loading-screen-inner">
        <div className="mv-loading-brand" aria-hidden="true">
          <img className="mv-loading-mark" src={markUrl} alt="" draggable={false} />
        </div>
        {avatar ? <div className="mv-loading-avatar" aria-hidden="true">{avatar}</div> : null}
        {profileName ? <strong className="mv-loading-profile-name">{profileName}</strong> : null}
        <p className="mv-loading-message">{message}</p>
        <div className="mv-loading-screen-bar" aria-hidden="true"><i /></div>
        {version ? <small className="mv-loading-version">{version}</small> : null}
      </div>
    </div>
  );
}
