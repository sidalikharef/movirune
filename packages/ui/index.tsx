import React from "react";
import "./style.css";
export function Brand() {
  return (
    <strong>
      <span className="mark" aria-hidden="true" />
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
