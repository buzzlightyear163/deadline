// /m/<wallet> is rewritten here: the same page, but X sees that wallet's card as the preview image.
export default async function handler(req, res) {
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  const origin = `https://${host}`;
  const url = new URL(req.url, origin);
  const w = (url.searchParams.get("w") || "").replace(/[^1-9A-HJ-NP-Za-km-z]/g, "").slice(0, 44);
  let html = await fetch(origin + "/index.html").then(r => r.text());
  const img = `${origin}/api/card?w=${w}`;
  html = html
    .replace(/<meta property="og:image"[^>]*>/, `<meta property="og:image" content="${img}">`)
    .replace(/<meta name="twitter:image"[^>]*>/, `<meta name="twitter:image" content="${img}">`)
    .replace(/<meta property="og:title"[^>]*>/, `<meta property="og:title" content="Moved before the deadline · $DEADLINE">`);
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.setHeader("cache-control", "public, s-maxage=60");
  res.end(html);
}
