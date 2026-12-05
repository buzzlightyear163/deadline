// Round bookkeeping: sampling, closing and the public log.
import { CFG, K, J, ROUND_MS, redis, pipeline, balances, lowestSince, market, creatorFeePct, roundVolumeUsd, mintSupply } from "./_lib.js";

const hgetall = arr => { const o = {}; for (let i = 0; i < (arr || []).length; i += 2) o[arr[i]] = J(arr[i + 1]) ?? arr[i + 1]; return o; };

// Runs at most once a minute (lock in state.js).
export async function tick(launch, n, start) {
  // 1) close the oldest finished round that isn't closed yet (one per tick keeps requests fast)
  const closed = Number((await redis("GET", K.closed)) || 0);
  if (closed < n - 1) await closeRound(launch, closed + 1);

  // 2) sample this round's movers and keep each wallet's lowest balance
  const movers = hgetall(await redis("HGETALL", K.movers(n)));
  const wallets = Object.keys(movers);
  let moved = 0;
  if (wallets.length) {
    const bals = await balances(wallets);
    const upd = [];
    for (const w of wallets) {
      const m = movers[w], b = bals[w].bal;
      if (b < m.min) { m.min = b; upd.push(["HSET", K.movers(n), w, JSON.stringify(m)]); }
      if (m.min >= CFG.minHold) moved += m.min;
    }
    await pipeline(upd);
  }

  // 3) share of holder supply that moved + pot estimate from this round's volume
  const mk = await market().catch(() => null);
  const supply = await mintSupply().catch(() => 1e9);
  const holderSupply = Math.max(1, supply - (mk?.poolTokens || 0));
  const movedPct = Math.min(100, (moved / holderSupply) * 100);
  let potSol = null, potTok = null, feePct = null, volUsd = null;
  if (mk?.pair && mk.solUsd) {
    volUsd = await roundVolumeUsd(mk.pair, start);
    feePct = creatorFeePct(mk.dex, mk.mcap);
    const feeUsd = (volUsd * feePct) / 100;
    potSol = feeUsd / mk.solUsd;
    potTok = mk.priceUsd ? (feeUsd * CFG.split.movers) / 100 / mk.priceUsd : null;
  }
  await redis("SET", K.snap(n), JSON.stringify({ movedPct, frozenPct: 100 - movedPct, potSol, potTok, feePct, volUsd, sampledAt: Date.now() }));
}

// Weight = lowest balance between Move and the deadline (checked from the account's own history).
export async function closeRound(launch, k) {
  const lock = await redis("SET", K.closing, String(k), "NX", "EX", "240");
  if (lock !== "OK") return false;
  try {
    const end = launch + k * ROUND_MS;
    const movers = hgetall(await redis("HGETALL", K.movers(k)));
    const wallets = Object.keys(movers);
    const weights = {};
    let total = 0, eligible = 0;
    const queue = [...wallets];
    async function worker() {
      while (queue.length) {
        const w = queue.shift(), m = movers[w];
        let min = m.min;
        if (m.acc) { try { min = (await lowestSince(m.acc, m.t, end, m.min)).min; } catch { /* sampled minimum stands */ } }
        const wt = min >= CFG.minHold ? Math.floor(min) : 0;
        weights[w] = wt; total += wt; if (wt) eligible++;
      }
    }
    await Promise.all(Array.from({ length: Math.min(5, wallets.length) }, worker));
    const snap = J(await redis("GET", K.snap(k))) || {};
    const summary = { n: k, end, movers: wallets.length, eligible, totalWeight: total, frozenPct: snap.frozenPct ?? null, potSolEst: snap.potSol ?? null, closedAt: Date.now() };
    const cmds = [];
    const kv = Object.entries(weights).flatMap(([w, v]) => [w, String(v)]);
    if (kv.length) cmds.push(["HSET", K.weights(k), ...kv]);
    cmds.push(["SET", K.close(k), JSON.stringify(summary)], ["SET", K.closed, String(k)]);
    await pipeline(cmds);
    return true;
  } finally {
    await redis("DEL", K.closing);
  }
}

// Last closed rounds, newest first.
export async function roundLog(closedN, max = 24) {
  const ks = [];
  for (let k = closedN; k >= 1 && ks.length < max; k--) ks.push(k);
  if (!ks.length) return [];
  const res = await pipeline(ks.flatMap(k => [["GET", K.close(k)], ["GET", K.pay(k)]]));
  return ks.map((k, i) => {
    const c = J(res[i * 2]) || {}, p = J(res[i * 2 + 1]);
    return { n: k, movers: c.movers ?? 0, eligible: c.eligible ?? 0, frozenPct: c.frozenPct, potSol: p?.sol ?? c.potSolEst ?? null, potTok: p?.tokens ?? null, txs: p?.txs || [], paid: Boolean(p) };
  });
}

// One wallet: moved this round? latest payout?
export async function mine(w, n, closedN) {
  const ks = [];
  for (let k = closedN; k >= 1 && ks.length < 12; k--) ks.push(k);
  const res = await pipeline([["HGET", K.movers(n), w], ...ks.flatMap(k => [["HGET", K.weights(k), w], ["GET", K.close(k)], ["GET", K.pay(k)]])]);
  const now = J(res[0]);
  let last = null;
  for (let i = 0; i < ks.length; i++) {
    const wt = res[1 + i * 3];
    if (wt === null || wt === undefined) continue;
    const c = J(res[2 + i * 3]) || {}, p = J(res[3 + i * 3]);
    const weight = Number(wt);
    last = { n: ks[i], weight, share: c.totalWeight ? weight / c.totalWeight : 0, amount: p && c.totalWeight ? (p.tokens * weight) / c.totalWeight : null, paid: Boolean(p) };
    break;
  }
  return { moved: Boolean(now), movedAt: now?.t || null, bal: now?.bal ?? null, min: now?.min ?? null, last };
}
