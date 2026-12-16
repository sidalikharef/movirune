export const repo = "https://github.com/sidalikharef/movirune";
export const site = new URL(
  process.env.SITE_URL || "https://movirune.sidalikharef.cc",
);
export const discord = process.env.DISCORD_INVITE;
export const pages: Record<string, [string, string, string]> = {
  "": [
    "Your media. Every screen.",
    "An open-source media player built around Rust, personal libraries and the freedom to choose where you watch.",
    "Explore the foundation",
  ],
  features: [
    "Cinematic discovery",
    "Browse fictional poster rows, search eight demo titles and explore seasons in the desktop prototype. The guest watchlist stays on your device. No streams are bundled.",
    "A separate Rust planner evaluates device formats. The Linux prototype opens local MP4 files in system mpv. Embedded playback and library indexing are planned. Native HLS depends on the TV browser.",
  ],
  platforms: [
    "Platform lab",
    "The Fedora media player prototype runs in Tauri. The Windows media player shares that shell. A macOS media player needs separate Intel and Apple Silicon validation.",
    "The VIDAA media player is a Hisense streaming application experiment. Android TV and Google TV need remote tests. LG webOS and Samsung Tizen require separate browser and packaging checks.",
  ],
  download: [
    "Download center",
    "There are no public binaries. Build from source to explore the current clients, or follow GitHub Releases.",
    "Before installing future builds, check the platform and architecture. Compare the published digest and verify signatures with a trusted maintainer key when available.",
  ],
  roadmap: [
    "Development roadmap",
    "First we need repeatable local playback and evidence from real devices. Each milestone depends on test results.",
    "The development browser client offers optional accounts, multiple viewing profiles and watchlist sync. Profiles can enable TVmaze series search. Smart TV QR pairing is planned. Local playback should work without an account. Optional self-hosted services come later.",
  ],
  community: [
    "Open source. Built for everyone.",
    "Share a device result, help a newcomer or bring a translation to the project.",
    "Include model, firmware, playback format and steps in compatibility reports. Remove serial numbers, credentials and personal URLs.",
  ],
  contribute: [
    "Make your first change",
    "Pick a focused issue, discuss your approach and fork the repository. Work on a feature branch and test locally.",
    "Use git commit -s for DCO sign-off. Include commands, results and screenshots in the pull request. Translation proposals should include locale and context. Documentation fixes can start with the setup guides.",
  ],
  developers: [
    "Developer workspace",
    "Cargo owns the Rust crates. pnpm and Turborepo connect Preact clients with shared TypeScript packages.",
    "Start with pnpm install --frozen-lockfile and pnpm build. Run cargo test --workspace and pnpm test before submitting a change.",
  ],
  docs: [
    "Documentation",
    "Start with your operating system, then follow a source from inspection to playback planning.",
    "The threat model defines requirements for future network access. TV testing uses only authorized sample files served by the operator.",
  ],
  addons: [
    "Community media add-ons",
    "An early TypeScript manifest contract describes catalog, metadata, stream and subtitle resources.",
    "The browser prototype has one built-in TVmaze connector. No community store or arbitrary manifest installation exists. Help design schema validation, permission prompts and provider isolation before connecting sources.",
  ],
  "self-hosting": [
    "A server at home",
    "A self-hosted streaming server could adapt personal media for a TV that cannot decode the original file.",
    "The planned FFmpeg streaming engine will need pairing, restricted file access and job limits. No media server image is published.",
  ],
  about: [
    "Independent by choice",
    "Movirune began with a simple problem. A file that plays on a computer may fail on the living room TV.",
    "We want an open-source streaming application with native performance and no mandatory subscription for basic local playback.",
  ],
  contact: [
    "Get in touch",
    "Use GitHub Issues for reproducible problems and Discussions for technical questions.",
    "For security concerns, use GitHub private vulnerability reporting. Keep private media links out of public reports.",
  ],
  security: [
    "Report privately",
    "Use GitHub private vulnerability reporting for suspected vulnerabilities. Never post exploit details in a public issue.",
    "Include affected versions, impact and minimal reproduction steps using your own systems. The security policy describes private fallback contact.",
  ],
  privacy: [
    "Privacy and control",
    "These clients have no mandatory analytics. Browser capability checks run locally. The website sets no tracking cookies.",
    "Optional series searches send your query through the account server to TVmaze. Web requests expose network information to hosting providers. External services such as GitHub apply their own policies when you follow links. Avoid including personal data in reports.",
  ],
  terms: [
    "Authorized media only",
    "Use Movirune only with files and services you have permission to access. The project supplies no subscriptions, channels or movie catalog.",
    "Third-party services have their own terms. Platform names identify development targets and imply no endorsement, certification or affiliation.",
  ],
  license: [
    "GPL-3.0-or-later",
    "You can study, modify and redistribute Movirune under GNU GPL version 3 or any later version.",
    "Review the full license for source-distribution obligations and warranty terms. Third-party components retain their own notices.",
  ],
  changelog: [
    "Development log",
    "Unreleased · The initial repository established governance, contribution rules and a security policy.",
    "Phase 1 adds the Rust planner, local FFprobe inspection, a fictional discovery demo, TV playback tests and shared visual identity.",
  ],
  releases: [
    "Release history",
    "No production release has been published. Development snapshots may change without migration support.",
    "Future release notes should identify verified platforms, known limitations, checksums and signature instructions.",
  ],
  brand: [
    "Brand resources",
    "The folded M frames a play symbol. Its violet stroke carries across launchers, TV screens and documentation.",
    "Use the original vector artwork and preserve its spacing. The preview below shows both background treatments.",
  ],
};
export const platforms = [
  ["In development", "Windows installer", "Fedora RPM", "Hisense VIDAA"],
  [
    "Planned",
    "Debian and Ubuntu DEB",
    "Arch and other Linux distributions",
    "Linux AppImage",
    "macOS Intel and Apple Silicon",
    "Android phones and tablets",
    "iOS (iPhone and iPad)",
    "Android TV",
    "Google TV",
    "LG webOS",
    "Samsung Tizen",
    "Amazon Fire TV",
    "Apple TV / tvOS",
    "Web browsers and PWA",
    "Docker server",
    "Linux and home media servers",
    "NAS and Roku (feasibility pending)",
  ],
];
