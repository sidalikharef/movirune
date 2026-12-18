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

export type MetaBadge = {
  key?: string;
  label: React.ReactNode;
  tone?: "default" | "rating" | "type" | "muted";
};

export function MetaBadges({
  items,
  label = "Title metadata",
}: {
  items: Array<string | MetaBadge | false | null | undefined>;
  label?: string;
}) {
  const badges = items
    .filter(Boolean)
    .map((item, index) =>
      typeof item === "string" || typeof item === "number"
        ? { key: "meta-" + index, label: item }
        : (item as MetaBadge),
    )
    .filter((item) => item.label !== "" && item.label !== null && item.label !== undefined);
  if (!badges.length) return null;
  return (
    <ul className="meta-badges" aria-label={label}>
      {badges.map((badge) => (
        <li key={badge.key} className={"badge" + (badge.tone ? " badge-" + badge.tone : "")}>
          {badge.label}
        </li>
      ))}
    </ul>
  );
}

export function TitleArt({
  logo,
  title,
  headingRef,
  className = "",
  label,
}: {
  logo?: string;
  title: string;
  headingRef?: React.RefObject<HTMLHeadingElement>;
  className?: string;
  label?: string;
}) {
  if (logo) {
    return (
      <div className={"title-art has-logo " + className}>
        <img className="title-logo" src={logo} alt={label ?? title} />
        <h1 tabIndex={-1} ref={headingRef} className="sr-only">
          {title}
        </h1>
      </div>
    );
  }
  return (
    <h1 tabIndex={-1} ref={headingRef} className={"hero-title " + className}>
      {title}
    </h1>
  );
}

export function IconButton({
  label,
  path,
  children,
  className = "",
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  path?: string;
}) {
  return (
    <button
      type="button"
      className={"icon-button " + className}
      aria-label={label}
      title={label}
      {...rest}
    >
      {path ? (
        <svg
          viewBox="0 0 24 24"
          width="22"
          height="22"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d={path} />
        </svg>
      ) : null}
      {children}
    </button>
  );
}
