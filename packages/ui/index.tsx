import React from "react";
import "./style.css";
export function Brand() {
  return (
    <strong>
      <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
        <path fill="#76efd0" d="M1 28V4l15 11L31 4v24h-7V17l-8 6-8-6v11z" />
      </svg>
      Movirune
    </strong>
  );
}
export function Details({ values }: { values: Record<string, string> }) {
  return (
    <dl>
      {Object.keys(values).map((label) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{values[label]}</dd>
        </div>
      ))}
    </dl>
  );
}
