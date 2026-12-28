// Set only after the owner-approved GitHub prerelease and its asset URLs have
// been verified. No runtime GitHub API requests or guessed download URLs.
export interface DesktopRelease {
  tag: string;
  sourceSha: string;
  releaseUrl: string;
  checksumsUrl: string;
  assets: readonly {
    platform: "Windows" | "Fedora" | "Debian / Ubuntu" | "Linux" | "Arch";
    label: string;
    url: string;
    filename: string;
  }[];
}

export const desktopRelease: DesktopRelease | null = null;
