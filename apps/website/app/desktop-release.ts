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
  "tag": "v0.1.2-rc.1",
  "sourceSha": "5bf9f7f1ac019f1bacf15e265542594bbcc55cc5",
  "releaseUrl": "https://github.com/sidalikharef/movirune/releases/tag/v0.1.2-rc.1",
  "checksumsUrl": "https://github.com/sidalikharef/movirune/releases/download/v0.1.2-rc.1/SHA256SUMS",
  "buildUrl": "https://github.com/sidalikharef/movirune/actions/runs/52833901022",
  "assets": [
    {
      "platform": "Windows",
      "label": "Download Windows EXE",
      "url": "https://github.com/sidalikharef/movirune/releases/download/v0.1.2-rc.1/Movirune_0.1.2_x64-setup.exe",
      "filename": "Movirune_0.1.2_x64-setup.exe"
    },
    {
      "platform": "Windows",
      "label": "Download Windows MSI",
      "url": "https://github.com/sidalikharef/movirune/releases/download/v0.1.2-rc.1/Movirune_0.1.2_x64_en-US.msi",
      "filename": "Movirune_0.1.2_x64_en-US.msi"
    },
    {
      "platform": "Fedora",
      "label": "Download Fedora RPM",
      "url": "https://github.com/sidalikharef/movirune/releases/download/v0.1.2-rc.1/Movirune-0.1.2-1.x86_64.rpm",
      "filename": "Movirune-0.1.2-1.x86_64.rpm"
    },
    {
      "platform": "Debian / Ubuntu",
      "label": "Download DEB",
      "url": "https://github.com/sidalikharef/movirune/releases/download/v0.1.2-rc.1/Movirune_0.1.2_amd64.deb",
      "filename": "Movirune_0.1.2_amd64.deb"
    },
    {
      "platform": "Linux",
      "label": "Download AppImage",
      "url": "https://github.com/sidalikharef/movirune/releases/download/v0.1.2-rc.1/Movirune_0.1.2_amd64.AppImage",
      "filename": "Movirune_0.1.2_amd64.AppImage"
    },
    {
      "platform": "Arch",
      "label": "Download Arch package",
      "url": "https://github.com/sidalikharef/movirune/releases/download/v0.1.2-rc.1/movirune-0.1.2-1-x86_64.pkg.tar.zst",
      "filename": "movirune-0.1.2-1-x86_64.pkg.tar.zst"
    }
  ]
};
