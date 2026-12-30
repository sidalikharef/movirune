// Set only after the owner-approved GitHub prerelease and its asset URLs have
// been verified. This is the offline/no-JavaScript snapshot; live-releases.ts
// validates actual published GitHub assets without guessing download URLs.
export interface DesktopRelease {
  tag: string;
  sourceSha: string;
  releaseUrl: string;
  checksumsUrl: string;
  buildUrl: string;
  assets: readonly {
    platform: "Windows" | "Fedora" | "Debian / Ubuntu" | "Linux" | "Arch";
    label: string;
    url: string;
    filename: string;
  }[];
}

export const desktopRelease: DesktopRelease | null = {
  "tag": "v0.1.0-rc.1",
  "sourceSha": "c6392be413e328080b94f33a71e81a74cd09473a",
  "releaseUrl": "https://github.com/sidalikharef/movirune/releases/tag/v0.1.0-rc.1",
  "buildUrl": "https://github.com/sidalikharef/movirune/actions/runs/52312957991",
  "checksumsUrl": "https://github.com/sidalikharef/movirune/releases/download/v0.1.0-rc.1/SHA256SUMS",
  "assets": [
    {
      "platform": "Windows",
      "label": "Download Windows EXE",
      "url": "https://github.com/sidalikharef/movirune/releases/download/v0.1.0-rc.1/Movirune_0.1.0_x64-setup.exe",
      "filename": "Movirune_0.1.0_x64-setup.exe"
    },
    {
      "platform": "Windows",
      "label": "Download Windows MSI",
      "url": "https://github.com/sidalikharef/movirune/releases/download/v0.1.0-rc.1/Movirune_0.1.0_x64_en-US.msi",
      "filename": "Movirune_0.1.0_x64_en-US.msi"
    },
    {
      "platform": "Fedora",
      "label": "Download Fedora RPM",
      "url": "https://github.com/sidalikharef/movirune/releases/download/v0.1.0-rc.1/Movirune-0.1.0-1.x86_64.rpm",
      "filename": "Movirune-0.1.0-1.x86_64.rpm"
    },
    {
      "platform": "Debian / Ubuntu",
      "label": "Download DEB",
      "url": "https://github.com/sidalikharef/movirune/releases/download/v0.1.0-rc.1/Movirune_0.1.0_amd64.deb",
      "filename": "Movirune_0.1.0_amd64.deb"
    }
  ]
};
