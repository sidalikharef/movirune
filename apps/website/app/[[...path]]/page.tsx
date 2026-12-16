import { pages, platforms, discord, site, repo } from "../data";
import { notFound } from "next/navigation";
type Props = { params: Promise<{ path?: string[] }> };
export function generateStaticParams() {
  return Object.keys(pages).map((k) => ({ path: k ? [k] : [] }));
}
async function read({ params }: Props) {
  const key = (await params).path?.join("/") || "";
  if (!Object.hasOwn(pages, key)) notFound();
  return { key, content: pages[key] };
}
export async function generateMetadata(props: Props) {
  const {
    key,
    content: [name, description],
  } = await read(props);
  const title = name + " | Movirune",
    url = new URL(key ? "/" + key + "/" : "/", site);
  return {
    title,
    description,
    metadataBase: site,
    alternates: { canonical: url },
    openGraph: { title, description, url, images: ["/og.png"] },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: ["/og.png"],
    },
  };
}
const file = repo + "/blob/develop/";
const links: Record<string, string> = {
  Discussions: repo + "/discussions",
  Issues: repo + "/issues",
  "Good first issues":
    repo + "/issues?q=is%3Aopen+label%3A%22good+first+issue%22",
  "Help wanted": repo + "/issues?q=is%3Aopen+label%3A%22help+wanted%22",
  "Features and device reports": repo + "/issues/new/choose",
  "Code of Conduct": file + "CODE_OF_CONDUCT.md",
  Contributing: file + "CONTRIBUTING.md",
  Contributors: repo + "/graphs/contributors",
  "Active pull requests": repo + "/pulls",
  "Security reporting": "/security/",
  "Add-on development": "/addons/",
};
function Community() {
  return (
    <section>
      <h2>Open source. Built for everyone.</h2>
      <p>
        Join development on GitHub. Review an open change, translate a screen or
        document your setup.
      </p>
      <div className="flex flex-wrap gap-5">
        {Object.entries(links).map(([label, url]) => (
          <a key={label} href={url}>
            {label} ↗
          </a>
        ))}
        {discord ? (
          <a href={discord}>Discord ↗</a>
        ) : (
          <span>Discord — Coming Soon</span>
        )}
      </div>
    </section>
  );
}
function Founder() {
  return (
    <section>
      <small>Founder, Project Lead and Core Maintainer</small>
      <h2>Sid-Ali Kharef</h2>
      <p>
        Full-stack software engineer focused on Rust, cross-platform software,
        scalable backend systems and open-source engineering.
      </p>
      <p>
        <a href="https://sidalikharef.cc">Website</a> ·{" "}
        <a href="https://github.com/sidalikharef">GitHub</a> ·{" "}
        <a href="https://www.linkedin.com/in/sid-ali-kharef-b5195419b/">
          LinkedIn
        </a>
      </p>
      General ·{" "}
      <a href="mailto:sidalikharef@gmail.com">sidalikharef@gmail.com</a>
      <br />
      Partnerships ·{" "}
      <a href="mailto:sales@sidalikharef.cc">sales@sidalikharef.cc</a>
    </section>
  );
}
function Matrix() {
  return (
    <section>
      <h2>Device roadmap</h2>
      <p>
        Status describes client development. All installers and packages are
        coming soon.
      </p>
      {platforms.map(([status, ...list]) => (
        <div key={status}>
          <h3>{status}</h3>
          <ul className="grid md:grid-cols-2">
            {list.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
export default async function Page(props: Props) {
  const {
    key,
    content: [title, description, body],
  } = await read(props);
  return (
    <>
      {!key ? (
        <>
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{
              __html: JSON.stringify(
                ["WebSite", "SoftwareApplication"].map((type) => ({
                  "@context": "https://schema.org",
                  "@type": type,
                  name: "Movirune",
                  url: site,
                  description,
                  ...(type === "SoftwareApplication"
                    ? {
                        applicationCategory: "MultimediaApplication",
                        operatingSystem: "Linux (experimental)",
                      }
                    : {}),
                })),
              ),
            }}
          />
          <div className="hero">
            <div>
              <small>Phase 1 · In development</small>
              <h1>
                Your media.
                <br />
                <em>Every screen.</em>
              </h1>
              <p>{description}</p>
              <div className="flex gap-3 flex-wrap">
                <a className="button primary" href="/platforms/">
                  Explore platforms
                </a>
                <a className="button" href="/community/">
                  Join the community
                </a>
              </div>
            </div>
            <figure>
              <div className="devices" aria-hidden="true">
                {["tv", "laptop", "phone"].map((k) => (
                  <div key={k} className={k}>
                    <b>▶</b>
                    <i />
                  </div>
                ))}
              </div>
              <figcaption>Concept artwork · TV, desktop and mobile</figcaption>
            </figure>
          </div>
          <section>
            <small>Stream freely. Watch anywhere.</small>
            <h2>From your library to the living room</h2>
            <div className="grid md:grid-cols-3 gap-4">
              {[
                "features",
                "privacy",
                "addons",
                "self-hosting",
                "roadmap",
                "download",
              ].map((k) => (
                <a className="tile" key={k} href={"/" + k + "/"}>
                  <h3>
                    {k === "features" ? "Cinematic discovery" : pages[k][0]} ↗
                  </h3>
                  <p>{pages[k][1]}</p>
                </a>
              ))}
            </div>
          </section>
          <Matrix />
          <Community />
          <section>
            <h2>Common questions</h2>
            <details>
              <summary>Can I install Movirune today?</summary>
              <p>
                Developers can build the desktop shell. Public packages are
                coming later.
              </p>
            </details>
            <details>
              <summary>Is this a Stremio alternative?</summary>
              <p>
                That is a long-term goal. Movirune is independent and has no
                bundled catalog or working provider runtime.
              </p>
            </details>
            <details>
              <summary>Will I need a subscription?</summary>
              <p>
                Basic local playback is intended to remain free. Bring media you
                have permission to use.
              </p>
            </details>
          </section>
          <Founder />
        </>
      ) : (
        <section>
          <small>Movirune / {key}</small>
          <h1>{title}</h1>
          <p>{description}</p>
          <p>{body}</p>
          {["platforms", "download", "roadmap"].includes(key) && <Matrix />}
          {["contact", "about", "community"].includes(key) && <Founder />}
          {["contact", "community", "contribute", "addons"].includes(key) && (
            <Community />
          )}
          {["download", "releases"].includes(key) && (
            <a className="button" href={repo + "/releases"}>
              GitHub Releases ↗
            </a>
          )}
          {key === "security" && (
            <a className="button" href={repo + "/security/advisories/new"}>
              Report privately ↗
            </a>
          )}
          {key === "license" && <a href={file + "LICENSE"}>Full license ↗</a>}
          {key === "brand" && (
            <>
              <div
                className="samples"
                role="img"
                aria-label="Dark and light versions of the Movirune logo"
              />
              <a href="/monogram.svg" download>
                Download SVG
              </a>
            </>
          )}
          {["developers", "docs"].includes(key) && (
            <div className="flex flex-wrap gap-5">
              {[
                "development/fedora",
                "development/windows",
                "platforms/vidaa",
                "architecture/overview",
                "architecture/playback",
                "security/threat-model",
              ].map((path) => (
                <a key={path} href={"/guides/" + path + ".md"}>
                  {path}
                </a>
              ))}
            </div>
          )}
          <p>
            <a href="/contribute/">Contribute to Movirune →</a>
          </p>
        </section>
      )}
    </>
  );
}
