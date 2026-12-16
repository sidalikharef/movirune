import { site, pages } from "./data";
export const dynamic = "force-static";
export default function sitemap() {
  return Object.keys(pages).map((key) => ({
    url: new URL(key ? "/" + key + "/" : "/", site).href,
  }));
}
