import { site } from "../data";
const routes = [
  "/", "/features/", "/platforms/", "/roadmap/", "/open-source/",
  "/community/", "/about/", "/contributing/", "/docs/", "/downloads/",
  "/privacy/", "/terms/", "/faq/", "/contact/", "/developers/",
  "/addons/", "/self-hosting/", "/security/", "/license/", "/changelog/",
  "/releases/", "/brand/",
];
export function GET() {
  const rows = routes.map(
    (r) => "<url><loc>" + new URL(r === "/" ? "/" : r, site).href + "</loc></url>"
  );
  return new Response(
    '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
      rows.join("") +
      "</urlset>"
  );
}
