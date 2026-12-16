import {site} from "../data";
export function GET(){return new Response("User-agent: *\nAllow: /\nSitemap: "+new URL("/sitemap.xml",site).href+"\n")}
