// GET /api/card?w=wallet — 1200×630 share card. "Moved before the deadline · Round #12 · +4,210 $DEADLINE"
import { ImageResponse } from "@vercel/og";

export const config = { runtime: "edge" };

const SITE = "deadline-omega-ruby.vercel.app"; // shown bottom-right; switch to the domain at launch
const R_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const R_TOK = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const ROUND_MS = 3 * 3600e3;
const J = s => { try { return s ? JSON.parse(s) : null; } catch { return null; } };
const fmt = n => Math.floor(n).toLocaleString("en-US");
const short = w => (w.length > 10 ? `${w.slice(0, 4)}…${w.slice(-4)}` : w);

async function pipe(cmds) {
  const r = await fetch(R_URL + "/pipeline", { method: "POST", headers: { Authorization: `Bearer ${R_TOK}` }, body: JSON.stringify(cmds) });
  return (await r.json()).map(x => x.result);
}

async function lookup(w) {
  const [launchRaw, closedRaw] = await pipe([["GET", "dl:launch"], ["GET", "dl:closed"]]);
  if (!launchRaw) return null;
  const launch = Number(launchRaw), closed = Number(closedRaw || 0);
  const n = Math.max(0, Math.floor((Date.now() - launch) / ROUND_MS)) + 1;
  const ks = []; for (let k = closed; k >= 1 && ks.length < 12; k--) ks.push(k);
  const res = await pipe([["HGET", `dl:r:${n}:m`, w], ...ks.flatMap(k => [["HGET", `dl:r:${k}:w`, w], ["GET", `dl:r:${k}:close`], ["GET", `dl:r:${k}:pay`]])]);
  for (let i = 0; i < ks.length; i++) {
    const wt = res[1 + i * 3];
    if (wt === null || wt === undefined) continue;
    const weight = Number(wt), c = J(res[2 + i * 3]) || {}, p = J(res[3 + i * 3]);
    if (!weight) return { top: "Slept through", bottom: "the deadline", round: ks[i], amount: "+0 $DEADLINE", dim: true };
    if (p && c.totalWeight) return { top: "Moved before", bottom: "the deadline", round: ks[i], amount: `+${fmt((p.tokens * weight) / c.totalWeight)} $DEADLINE` };
    if (!res[0]) return { top: "Moved before", bottom: "the deadline", round: ks[i], amount: "Payout pending" };
    break;
  }
  if (res[0]) return { top: "Moved before", bottom: "the deadline", round: n, amount: "Paid at zero" };
  return { top: "Move it", bottom: "or lose it.", round: n, amount: "Not moved yet", dim: true };
}

const h = (type, style, children) => ({ type, props: { style, children } });

export default async function handler(req) {
  const url = new URL(req.url);
  const w = (url.searchParams.get("w") || "").replace(/[^1-9A-HJ-NP-Za-km-z]/g, "").slice(0, 44);
  const [black, mono] = await Promise.all([
    fetch(new URL("/fonts/inter-tight-latin-900-normal.woff", url)).then(r => r.arrayBuffer()),
    fetch(new URL("/fonts/ibm-plex-mono-latin-500-normal.woff", url)).then(r => r.arrayBuffer()),
  ]);

  let d = { top: "Moved before", bottom: "the deadline", round: 12, amount: "+4,210 $DEADLINE" };
  if (w && R_URL && R_TOK) { try { d = (await lookup(w)) || d; } catch { /* keep sample */ } }

  const mark = h("div", { display: "flex", alignItems: "center", gap: 10 }, [
    h("div", { width: 30, height: 30, borderRadius: 30, background: "#fff" }),
    h("div", { width: 9, height: 42, background: "#fff" }),
  ]);

  const card = h("div", { width: 1200, height: 630, display: "flex", flexDirection: "column", justifyContent: "space-between", background: "#E2231A", color: "#fff", padding: "56px 64px", fontFamily: "Inter Tight" }, [
    h("div", { display: "flex", alignItems: "center", justifyContent: "space-between", borderBottom: "2px solid rgba(255,255,255,.55)", paddingBottom: 22 }, [
      h("div", { display: "flex", alignItems: "center", gap: 18 }, [mark, h("div", { fontSize: 38, letterSpacing: -1 }, "DEADLINE")]),
      h("div", { fontFamily: "Plex Mono", fontSize: 26, letterSpacing: 1 }, `ROUND #${d.round}`),
    ]),
    h("div", { display: "flex", flexDirection: "column", fontSize: 128, lineHeight: 0.92, letterSpacing: -6 }, [
      h("div", {}, d.top),
      h("div", { color: "#0B0B0B" }, d.bottom),
    ]),
    h("div", { display: "flex", alignItems: "flex-end", justifyContent: "space-between" }, [
      h("div", { display: "flex", background: d.dim ? "transparent" : "#0B0B0B", border: d.dim ? "3px solid #fff" : "3px solid #0B0B0B", color: "#fff", fontSize: 58, letterSpacing: -2, padding: "8px 22px 12px" }, d.amount),
      h("div", { display: "flex", flexDirection: "column", alignItems: "flex-end", fontFamily: "Plex Mono", fontSize: 22, gap: 6 }, [
        h("div", {}, w ? short(w) : "your wallet"),
        h("div", { opacity: 0.85 }, SITE),
      ]),
    ]),
  ]);

  return new ImageResponse(card, {
    width: 1200, height: 630,
    fonts: [{ name: "Inter Tight", data: black, weight: 900, style: "normal" }, { name: "Plex Mono", data: mono, weight: 500, style: "normal" }],
    headers: { "cache-control": "public, max-age=60, s-maxage=60" },
  });
}
