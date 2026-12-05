// GET /api/state — the clock, the pot, the bar, the log. Same answer for everyone, cached 30s at the CDN.
import { CFG, K, J, hasRedis, pipeline, launchCached, roundOf, send } from "./_lib.js";
import { tick } from "./_rounds.js";

const CACHE = "public, s-maxage=30, stale-while-revalidate=60";

export default async function handler(req, res) {
  const base = { now: Date.now(), roundHours: CFG.roundHours, minHold: CFG.minHold, split: CFG.split, ca: CFG.ca, payoutWallet: CFG.payoutWallet };
  try {
    if (!CFG.ca) return send(res, 200, { ...base, live: false, reason: "no-ca" }, CACHE);
    if (!hasRedis()) return send(res, 200, { ...base, live: false, reason: "no-redis" }, CACHE);
    const launch = await launchCached();
    if (!launch) return send(res, 200, { ...base, live: false, reason: "clock-not-started" }, "public, s-maxage=10");
    const { n, start, end } = roundOf(launch);

    // 2 commands per request. At most every 2 minutes one request also runs the tick.
    const [got, pubRaw] = await pipeline([["SET", K.tick, "1", "NX", "EX", "120"], ["GET", K.pub]]);
    let pub = J(pubRaw);
    if (got === "OK" || !pub) {
      try { pub = await tick(launch, n, start); } catch (e) { console.error("tick", e); }
    }
    pub = pub || {};
    const fresh = pub.n === n;
    send(res, 200, {
      ...base, live: true, launchAt: launch, round: n, start, end,
      movers: fresh ? pub.movers : 0, movedPct: fresh ? pub.movedPct : 0, frozenPct: fresh ? pub.frozenPct : 100,
      potSol: fresh ? pub.potSol : null, potTok: fresh ? pub.potTok : null,
      log: pub.log || [],
    }, CACHE);
  } catch (e) {
    console.error(e);
    send(res, 200, { ...base, live: false, reason: "error" }, "no-store");
  }
}
