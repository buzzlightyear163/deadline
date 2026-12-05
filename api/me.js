// GET /api/me?w=wallet — did this wallet move this round, and what did it weigh last round? (2–3 commands)
import { K, hasRedis, pipeline, redis, launchCached, roundOf, validWallet, send, J } from "./_lib.js";

export default async function handler(req, res) {
  const w = new URL(req.url, "http://x").searchParams.get("w");
  if (!w || !validWallet(w)) return send(res, 400, { error: "Bad wallet." });
  if (!hasRedis()) return send(res, 200, { moved: false, last: null });
  const launch = await launchCached();
  if (!launch) return send(res, 200, { moved: false, last: null });
  const { n } = roundOf(launch);
  const [now, closedRaw] = await pipeline([["HGET", K.movers(n), w], ["GET", K.closed]]);
  const closed = Number(closedRaw || 0);
  let last = null;
  if (closed) {
    const wt = await redis("HGET", K.weights(closed), w);
    if (wt !== null && wt !== undefined) last = { n: closed, weight: Number(wt) };
  }
  const m = J(now);
  send(res, 200, { round: n, moved: Boolean(m), movedAt: m?.t || null, last });
}
