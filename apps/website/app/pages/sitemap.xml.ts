import {site,pages} from "../data";
export function GET(){
 const rows=Object.keys(pages).map(k=>"<url><loc>"+new URL(k?"/"+k+"/":"/",site).href+"</loc></url>")
 return new Response('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+rows.join("")+'</urlset>')
}
