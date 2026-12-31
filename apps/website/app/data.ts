import { desktopRelease } from "./desktop-release";

export const repo = "https://github.com/sidalikharef/movirune";
export const site = new URL(
  process.env.SITE_URL || "https://movirune.sidalikharef.cc",
);
export const discord = process.env.DISCORD_INVITE || "https://discord.gg/bcdaaJrh5";

export const tmdb = {
  url: "https://www.themoviedb.org",
  notice: "This product uses the TMDB API but is not endorsed or certified by TMDB.",
};

export const founder = {
  name: "Sid-Ali Kharef",
  title: "Founder, Project Lead & Core Maintainer",
  portfolio: "https://sidalikharef.cc",
  github: "https://github.com/sidalikharef",
  linkedin: "https://www.linkedin.com/in/sid-ali-kharef-b5195419b/",
  email: "sidalikharef@gmail.com",
  discord: "https://discord.gg/bcdaaJrh5",
  avatar: "https://github.com/sidalikharef.png?size=240",
  bio: `Movirune began with a simple problem: a media file that plays on a computer
  may fail on the living room TV. I started this project to build an independent,
  lightweight, open-source media ecosystem where playback decisions stay on your
  devices, not in a service. Movirune is developed in the open, under the GPL
  license, with no mandatory accounts, no bundled catalogs, and no tracking.`,
};

export const nav = [
  { href: "/", label: "Home" },
  { href: "/downloads/", label: "Downloads" },
  { href: "/features/", label: "Features" },
  { href: "/platforms/", label: "Platforms" },
  { href: "/roadmap/", label: "Roadmap" },
  { href: "/open-source/", label: "Open Source" },
  { href: "/community/", label: "Community" },
  { href: repo, label: "GitHub", external: true },
  { href: discord, label: "Join Discord", external: true },
];

export const footerProduct = [
  { href: "/features/", label: "Features" },
  { href: "/platforms/", label: "Platforms" },
  { href: "/roadmap/", label: "Roadmap" },
  { href: "/docs/", label: "Documentation" },
  { href: "/downloads/", label: "Downloads" },
  { href: "/faq/", label: "FAQ" },
];
export const footerDeveloper = [
  { href: "/open-source/", label: "Open Source" },
  { href: "/contributing/", label: "Contributing" },
  { href: repo, label: "GitHub", external: true },
  { href: repo + "/issues", label: "Issues", external: true },
  { href: repo + "/discussions", label: "Discussions", external: true },
];
export const footerCommunity = [
  { href: discord, label: "Discord", external: true },
  { href: founder.portfolio, label: "Founder website", external: true },
  { href: "mailto:" + founder.email, label: "Founder email" },
  { href: "/contact/", label: "Contact" },
];
export const footerLegal = [
  { href: "/privacy/", label: "Privacy" },
  { href: "/terms/", label: "Terms" },
  { href: "/license/", label: "License" },
  { href: "/security/", label: "Security reporting" },
];

export const hero = {
  kicker: "Phase 1 · In active development",
  headline: "Your media. Every screen.",
  sub:
    "A lightweight, open-source media experience built for the screens you already own.",
  primary: { label: "Explore Movirune", href: "/features/" },
  secondary: { label: "View on GitHub", href: repo },
  tertiary: { label: "Join the Community", href: discord },
  statusLabel: "In active development",
  statusNote: desktopRelease ? "Unsigned desktop preview builds are available for testing." : "Public testing builds are coming later. No binaries are published yet.",
};

export type Status = "implemented" | "experimental" | "in-development" | "planned";

export const statusLabel: Record<string, string> = {
  implemented: "Implemented",
  experimental: "Experimental",
  "in-development": "In development",
  planned: "Planned",
};

export interface ProductItem {
  title: string;
  image: string;
  alt: string;
  status: Status;
  note: string;
}

export const product: ProductItem[] = [
  {
    title: "Cinematic discovery",
    image: "/images/discovery.webp",
    alt: "Movirune desktop discovery shelf showing movie posters",
    status: "implemented",
    note: "Offline desktop prototype with searchable poster rows and season browsing.",
  },
  {
    title: "Movie and television details",
    image: "/images/details.webp",
    alt: "Movirune title details page",
    status: "implemented",
    note: "Movie and series detail views with metadata and season listings.",
  },
  {
    title: "Personal watchlists",
    image: "/images/watchlist.webp",
    alt: "Movirune guest watchlist screen",
    status: "implemented",
    note: "Device-local watchlist that stays under your control, no account required.",
  },
  {
    title: "Viewing profiles",
    image: "/images/profiles.webp",
    alt: "Movirune profiles and account screen",
    status: "implemented",
    note: "Independent viewing profiles with device session management.",
  },
  {
    title: "Metadata discovery",
    image: "/images/metadata.webp",
    alt: "Movirune metadata discovery interface",
    status: "experimental",
    note: "TVmaze series search and TMDB browsing available through the account server.",
  },
  {
    title: "Add-on management",
    image: "/images/addons.webp",
    alt: "Movirune community add-ons screen",
    status: "experimental",
    note: "Restricted community catalogue imports from approved manifests.",
  },
  {
    title: "Playback controls",
    image: "/images/playback.webp",
    alt: "Movirune playback controls and diagnostics",
    status: "implemented",
    note: "Integrated in-window libmpv playback with native GTK controls on Linux; full physical display acceptance remains in progress.",
  },
];

export interface FeatureItem {
  title: string;
  description: string;
  status: Status;
}

export const features: FeatureItem[] = [
  {
    title: "Lightweight by design",
    description:
      "Minimal JavaScript bundles, static delivery and a native Rust core keep the client small and fast.",
    status: "implemented",
  },
  {
    title: "Native playback architecture",
    description:
      "In-process libmpv rendering in the Movirune window, validated HTTPS/HLS/DASH and live MPEG-TS client-side transport, opt-in Linux P2P and native playback controls.",
    status: "implemented",
  },
  {
    title: "Live TV and XMLTV guide",
    description:
      "User-supplied authorized HTTPS M3U/M3U8 sources and XMLTV guides with profile favorites, categories/countries/languages, a time-based guide and integrated live channel playback.",
    status: "implemented",
  },
  {
    title: "Personal media discovery",
    description:
      "Browse, search and organize your own media with device-local watchlists and profiles.",
    status: "implemented",
  },
  {
    title: "Optional accounts",
    description:
      "Sign-in is optional. Basic local playback works without an account; profiles and sync require one.",
    status: "in-development",
  },
  {
    title: "Independent viewing profiles",
    description:
      "Separate profiles per viewer with isolated watchlists, history and device sessions.",
    status: "implemented",
  },
  {
    title: "Local-first experience",
    description:
      "Preferences, watchlists and playback state live on your device by default.",
    status: "implemented",
  },
  {
    title: "Cross-device synchronization",
    description:
      "Incremental profile sync through the Go account service; full device pairing remains planned.",
    status: "in-development",
  },
  {
    title: "Extensible community add-ons",
    description:
      "Community manifests for metadata and sources, gated by approval and permission prompts.",
    status: "experimental",
  },
  {
    title: "Privacy-conscious architecture",
    description:
      "No mandatory analytics, no tracking cookies and local browser capability checks.",
    status: "implemented",
  },
  {
    title: "Self-hosting options",
    description:
      "Planned self-hosted streaming and media server components for home infrastructure.",
    status: "planned",
  },
  {
    title: "Smart TV accessibility",
    description:
      "TV-first navigation and focus management, starting with the Hisense VIDAA client.",
    status: "experimental",
  },
];

export interface PlatformItem {
  name: string;
  status: Status;
  icon: string;
  note?: string;
}

export const platforms: PlatformItem[] = [
  {
    name: "Windows x86_64 (EXE/MSI)",
    status: "experimental",
    icon: "🪟",
    note: "Windows EXE and MSI preview packages published; stable signing and runtime validation remain separate.",
  },
  {
    name: "Fedora Linux x86_64 (RPM)",
    status: "experimental",
    icon: "🐧",
    note: "RPM preview package published. Hardware-specific runtime validation continues.",
  },
  {
    name: "Arch Linux x86_64 (PKGBUILD/pkg)",
    status: "experimental",
    icon: "🐧",
    note: "Arch preview package published; runtime/install validation continues.",
  },
  {
    name: "Debian/Ubuntu x86_64 (DEB)",
    status: "experimental",
    icon: "🐧",
    note: "DEB preview package published; distribution-specific runtime validation continues.",
  },
  {
    name: "Linux AppImage x86_64",
    status: "experimental",
    icon: "🐧",
    note: "AppImage preview package published; distribution-specific runtime validation continues.",
  },
  {
    name: "Android phone & tablet (APK)",
    status: "experimental",
    icon: "📱",
    note: "Native touch client. Version 0.1.2 preview built; check official releases for availability.",
  },
  {
    name: "Android TV / Google TV (APK)",
    status: "experimental",
    icon: "📺",
    note: "Dedicated remote-control client. Public APK availability depends on the verified TV release.",
  },
  {
    name: "Hisense VIDAA",
    status: "experimental",
    icon: "📺",
    note: "Exploratory web client; physical device validation pending.",
  },
  {
    name: "macOS, iOS / iPadOS, Apple TV and other smart TVs",
    status: "planned",
    icon: "◇",
    note: "Future platform targets; no public stable support claimed.",
  },
];

export interface RoadmapItem {
  title: string;
  status: string;
  description: string;
}

export const roadmap: RoadmapItem[] = [
  {
    title: "Rust core and workspace foundations",
    status: "Completed",
    description: "Initial Rust workspace, playback contracts, local FFprobe inspection and a playback planner.",
  },
  {
    title: "Cinematic desktop discovery",
    status: "Completed",
    description: "Offline prototype with poster shelves, demo titles, season browsing and a guest watchlist.",
  },
  {
    title: "TVmaze live series search and TMDB adapter",
    status: "Completed",
    description: "Optional TMDB adapter implemented; live verification, provider crosswalks and localization remain pending.",
  },
  {
    title: "Optional Go accounts and isolated profiles",
    status: "Completed",
    description: "Initial PostgreSQL accounts and profiles API implemented; account recovery pending.",
  },
  {
    title: "Profile-scoped search and restricted community catalogue",
    status: "Completed",
    description: "Profile-scoped TVmaze search and restricted community catalogue imports implemented.",
  },
  {
    title: "External Linux mpv adapter",
    status: "Completed",
    description: "External mpv adapter implemented; embedded playback and library indexing remain pending.",
  },
  {
    title: "Incremental profile sync API",
    status: "Completed",
    description: "Incremental sync API implemented; full device pairing remains planned.",
  },
  {
    title: "VIDAA application and physical device verification",
    status: "In progress",
    description: "VIDAA client for Hisense TVs; physical device validation is pending.",
  },
  {
    title: "Mobile and additional TV platforms",
    status: "Planned",
    description: "Android, iOS, Android TV, Google TV, Samsung Tizen, LG webOS, Amazon Fire TV and Apple TV.",
  },
  {
    title: "Self-hosted services, accessibility review and release preparation",
    status: "Planned",
    description: "Docker and home server options, accessibility review and release preparation.",
  },
];

export const performance = {
  title: "Performance (measured, no fabrication)",
  intro:
    "Only reproducible measurements are published. Values below come from repository measurement notes/scripts; this v0.1.0 release pass did not rerun full physical playback benchmarks.",
  rows: [
    {
      label: "Fedora Alpha 96 RPM size",
      value: "9.6 MiB",
      note: "Local verified package: movirune-0.1.0-0.alpha.96.d9ae1a4a23a6.fc45.x86_64.rpm (SHA256 recorded in docs).",
    },
    {
      label: "Desktop initial JS gzip (historical checkpoints)",
      value: "16.7–20.9 KB",
      note: "Range from docs/performance.md checkpoints; not a single cold-start guarantee.",
    },
    {
      label: "Idle CPU (headless Weston sample)",
      value: "6.40% -> 0.00%",
      note: "Alpha 46 baseline vs optimized sample; software-rendered headless session, not owner NVIDIA desktop.",
    },
    {
      label: "Idle process-tree PSS (headless Weston sample)",
      value: "288.5 MB -> 297.7 MB",
      note: "Above 150 MB target; WebKit-dominated. Physical desktop measurements still required.",
    },
  ],
  conditions: [
    "Release/performance claims must use production builds and recorded environment details.",
    "Not measured in this pass: cold/warm startup, 1080p/4K playback CPU/GPU/RAM, HW decode confirmation, seek latency, dropped frames, long-run memory growth.",
    "See docs/performance/v0.1.0-results.md for the full status table.",
  ],
  memoryNote:
    "Memory remains above the 150 MB idle target in measured samples. No fabricated benchmark numbers are published.",
};

export const architecture = {
  title: "How Movirune is built",
  intro:
    "Movirune prioritizes a lightweight architecture so the player stays fast on modest hardware and inexpensive to run on TVs. The stack below explains the production path; detailed engineering documentation is available in the repository.",
  layers: [
    {
      name: "Rust native media engine",
      role: "Playback planning, media inspection and native logic.",
      detail: "FFprobe-powered inspection and a Rust planner that decides direct play, remux, convert or reject per device.",
    },
    {
      name: "Tauri desktop shell",
      role: "Cross-platform desktop container for the Preact interface.",
      detail: "Fedora and Windows desktop shells share the Tauri runtime; macOS validation is planned.",
    },
    {
      name: "Preact application interfaces",
      role: "Desktop, TV and browser user interfaces.",
      detail: "Component UI rendered with Preact, shared TypeScript packages and design tokens.",
    },
    {
      name: "Go account and synchronization services",
      role: "Optional accounts, profiles and incremental sync.",
      detail: "PostgreSQL-backed API; accounts are optional and local playback works without signing in.",
    },
    {
      name: "PostgreSQL persistence",
      role: "Account, profile and sync data storage.",
      detail: "Used by the optional Go account service; not required for local media playback.",
    },
    {
      name: "Astro website",
      role: "This static marketing site.",
      detail: "Zero client-side JavaScript by default, statically generated and hosted on a home server.",
    },
    {
      name: "Local-first storage",
      role: "Device-local preferences, watchlists and playback state.",
      detail: "Data stays on your device by default; sync is opt-in through an account.",
    },
    {
      name: "FFmpeg and mpv integrations",
      role: "Media transcoding and playback backends.",
      detail: "FFmpeg for planned streaming/remux work; system mpv for local Linux playback on request.",
    },
  ],
};

export const openSource = {
  title: "Open source by design",
  intro:
    "Movirune is developed in the open. Anyone can inspect, modify and redistribute the code under the project's license.",
  license: "GPL-3.0-or-later",
  links: [
    { label: "GitHub repository", url: repo },
    { label: "Contributing guide", url: repo + "/contribute" },
    { label: "Discussions", url: repo + "/discussions" },
    { label: "Issues", url: repo + "/issues" },
    { label: "Good first issues", url: repo + "/issues?q=is%3Aopen+label%3A%22good+first+issue%22" },
    { label: "Security policy", url: repo + "/security/policy" },
  ],
};

export const community = {
  title: "Join the community",
  invite: discord,
  intro:
    "Movirune is built by developers, designers, translators, testers and media enthusiasts. Join the official Discord to discuss development, follow announcements and get support.",
  roles: [
    "Rust developers",
    "Go developers",
    "TypeScript developers",
    "UI/UX designers",
    "Smart TV testers",
    "Translators",
    "Technical writers",
  ],
};

export const faq = [
  {
    q: "Can I install Movirune today?",
    a: desktopRelease ? "Yes. The first unsigned desktop preview is available for Windows and Linux on the Downloads page. Stable signing and wider runtime validation remain pending." : "No public binaries are published yet. Developers can build the desktop shell from source; public testing builds are coming later.",
  },
  {
    q: "Is Movirune a Stremio alternative?",
    a: "That is a long-term goal. Movirune is independent and has no bundled catalog or working provider runtime.",
  },
  {
    q: "Will I need a subscription?",
    a: "Basic local playback is intended to remain free. Bring media you have permission to use.",
  },
  {
    q: "Which platforms are supported?",
    a: "No platform currently has supported or released status. Fedora and VIDAA are experimental; Windows is in development; the remaining targets are planned. See the Platforms page.",
  },
  {
    q: "Is my data tracked?",
    a: "No. There is no mandatory analytics, no tracking cookies and no external marketing scripts on this site.",
  },
  {
    q: "How do I contribute?",
    a: "Pick a focused issue, fork the repository, work on a feature branch, test locally and open a pull request against `develop` with a DCO sign-off (`git commit -s`).",
  },
];
