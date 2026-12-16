import "./style.css";
import { pages, repo } from "./data";
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="flex items-center justify-between flex-wrap">
          <a className="logo" href="/">
            movirune
          </a>
          <nav className="flex flex-wrap">
            <a href="/features/">Features</a>
            <a href="/platforms/">Platforms</a>
            <a href="/docs/">Docs</a>
            <a href="/community/">Community</a>
          </nav>
          <a className="button" href={repo}>
            GitHub ↗
          </a>
        </header>
        <main>{children}</main>
        <footer>
          <a className="logo" href="/">
            movirune
          </a>
          <nav className="grid grid-cols-2 md:grid-cols-4">
            {Object.keys(pages)
              .slice(1)
              .map((k) => (
                <a key={k} href={"/" + k + "/"}>
                  {k.replace("-", " ")}
                </a>
              ))}
          </nav>
          Independent software · GPL-3.0-or-later
        </footer>
      </body>
    </html>
  );
}
