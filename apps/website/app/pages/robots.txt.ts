import { site } from "../data";
const routes = [
  "/", "/features/", "/platforms/", "/roadmap/", "/open-source/",
  "/community/", "/about/", "/contributing/", "/docs/", "/downloads/",
  "/privacy/", "/terms/", "/faq/", "/contact/", "/developers/",
  "/addons/", "/self-hosting/", "/security/", "/license/", "/changelog/",
  "/releases/", "/brand/",
];
export function GET() {
  const allows = routes.map((r) => "Allow: " + r).join("\n");
  const body =
    "User-agent: *\n" + allows + "\nSitemap: " + new URL("/sitemap.xml", site).href + "\n";
  return new Response(body);
}
