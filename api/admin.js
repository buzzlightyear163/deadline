// POST /api/admin {key, action, ...} — start the clock, see who to pay, save payout txs.
import { CFG, K, J, hasRedis, redis, pipeline, launchAt, roundOf, body, send } from "./_lib.js";
import { closeRound } from "./_rounds.js";

const hgetall = arr => { const o = {}; for (let i = 0; i < (arr || []).length; i += 2) o[arr[i]] = arr[i + 1]; return o; };

export default async function handler(req, res) {
  if (req.method !== "POST") return send(res, 405, { error: "POST only." });
  const b = await body(req);
  if (!process.env.ADMIN_KEY || b.key !== process.env.ADMIN_KEY) return send(res, 401, { error: "Wrong admin key." });
  if (!hasRedis()) return send(res, 500, { error: "Redis is not connected." });

  const launch = await launchAt();
  const now = Date.now();

  if (b.action === "start") {
    if (launch && !b.force) return send(res, 409, { error: "The clock is already running.", launchAt: launch });
    await redis("SET", K.launch, String(now));
    if (b.force) await redis("DEL", K.closed);
    return send(res, 200, { ok: true, launchAt: now });
  }

  if (!launch) return send(res, 200, { ok: true, running: false, ca: CFG.ca, payoutWallet: CFG.payoutWallet, rounds: [] });
  const { n, end } = roundOf(launch, now);
  let closed = Number((await redis("GET", K.closed)) || 0);

  if (b.action === "close") {
    while (closed < n - 1) { if (!(await closeRound(launch, closed + 1))) break; closed++; }
  }

  if (b.action === "payout") {
    const k = Number(b.n);
    if (!(k >= 1 && k <= closed)) return send(res, 400, { error: "That round isn't closed yet." });
    const txs = String(b.txs || "").split(/[\s,]+/).map(s => s.trim()).filter(s => /^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(s));
    const pay = { sol: Number(b.sol) || 0, tokens: Number(b.tokens) || 0, txs, at: now };
    await redis("SET", K.pay(k), JSON.stringify(pay));
  }

  if (b.action === "round") {
    const k = Number(b.n);
    const [c, p, w, m] = await pipeline([["GET", K.close(k)], ["GET", K.pay(k)], ["HGETALL", K.weights(k)], ["HGETALL", K.movers(k)]]);
    const close = J(c), pay = J(p), weights = hgetall(w), movers = hgetall(m);
    const rows = Object.keys(movers).map(wallet => {
      const mv = J(movers[wallet]) || {};
      const weight = Number(weights[wallet] ?? 0);
      return { wallet, movedAt: mv.t, balAtMove: mv.bal, weight, share: close?.totalWeight ? weight / close.totalWeight : 0 };
    }).sort((a, b2) => b2.weight - a.weight);
    return send(res, 200, { ok: true, n: k, close, pay, rows });
  }

  // default: status
  const ks = []; for (let k = closed; k >= 1 && ks.length < 24; k--) ks.push(k);
  const res2 = ks.length ? await pipeline(ks.flatMap(k => [["GET", K.close(k)], ["GET", K.pay(k)]])) : [];
  const rounds = ks.map((k, i) => ({ n: k, close: J(res2[i * 2]), pay: J(res2[i * 2 + 1]) }));
  const moversNow = await redis("HLEN", K.movers(n));
  send(res, 200, { ok: true, running: true, launchAt: launch, round: n, end, moversNow, closed, ca: CFG.ca, payoutWallet: CFG.payoutWallet, split: CFG.split, rounds });
}
