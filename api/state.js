// GET /api/state[?w=wallet] — the clock, the pot, the bar, the log. Everything the site shows.
import { CFG, K, J, hasRedis, redis, pipeline, launchAt, roundOf, validWallet, send } from "./_lib.js";
import { tick, roundLog, mine } from "./_rounds.js";

export default async function handler(req, res) {
  const url = new URL(req.url, "http://x");
  const w = url.searchParams.get("w");
  const base = { now: Date.now(), roundHours: CFG.roundHours, minHold: CFG.minHold, split: CFG.split, ca: CFG.ca, payoutWallet: CFG.payoutWallet };
  try {
    if (!CFG.ca) return send(res, 200, { ...base, live: false, reason: "no-ca" });
    if (!hasRedis()) return send(res, 200, { ...base, live: false, reason: "no-redis" });
    const launch = await launchAt();
    if (!launch) return send(res, 200, { ...base, live: false, reason: "clock-not-started" });
    const { n, start, end } = roundOf(launch);

    // At most once a minute: close finished rounds, sample balances, estimate the pot.
    if ((await redis("SET", K.tick, "1", "NX", "EX", "60")) === "OK") {
      try { await tick(launch, n, start); } catch (e) { console.error("tick", e); }
    }

    const [snapRaw, moversCount, closedRaw] = await pipeline([["GET", K.snap(n)], ["HLEN", K.movers(n)], ["GET", K.closed]]);
    const closedN = Number(closedRaw || 0);
    const [log, me] = await Promise.all([roundLog(closedN), w && validWallet(w) ? mine(w, n, closedN) : null]);
    send(res, 200, { ...base, live: true, launchAt: launch, round: n, start, end, movers: Number(moversCount || 0), ...(J(snapRaw) || {}), log, me });
  } catch (e) {
    console.error(e);
    send(res, 200, { ...base, live: false, reason: "error" });
  }
}
