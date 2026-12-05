// Round bookkeeping: sampling, closing and the public summary.
// Budget: Upstash free = 500K commands/month, so the tick rebuilds one public JSON (dl:pub)
// and every visitor request reads just that.
import { CFG, K, J, ROUND_MS, redis, pipeline, balances, lowestSince, market, creatorFeePct, roundVolumeUsd, mintSupply } from "./_lib.js";

const hgetall = arr => { const o = {}; for (let i = 0; i < (arr || []).length; i += 2) o[arr[i]] = J(arr[i + 1]) ?? arr[i + 1]; return o; };
export const LOG_MAX = 48;

// Runs at most every 2 minutes (lock in state.js). Returns the fresh public summary.
export async function tick(launch, n, start) {
  const [closedRaw, moversRaw, logRaw] = await pipeline([["GET", K.closed], ["HGETALL", K.movers(n)], ["GET", K.log]]);
  let closed = Number(closedRaw || 0);
  let log = J(logRaw) || [];

  // 1) close the oldest finished round that isn't closed yet (one per tick keeps requests fast)
  if (closed < n - 1) {
    const newLog = await closeRound(launch, closed + 1, log);
    if (newLog) { log = newLog; closed++; }
  }

  // 2) sample this round's movers and keep each wallet's lowest balance
  const movers = hgetall(moversRaw);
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
    if (upd.length) await pipeline(upd);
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
  const snap = { movedPct, frozenPct: 100 - movedPct, potSol, potTok, feePct, volUsd, sampledAt: Date.now() };
  const pub = { launch, n, movers: wallets.length, ...snap, log: log.slice(0, 24), closed };
  await pipeline([["SET", K.snap(n), JSON.stringify(snap)], ["SET", K.pub, JSON.stringify(pub)]]);
  return pub;
}

// Weight = lowest balance between Move and the deadline (checked from the account's own history).
// Returns the updated log, or null if another request is already closing.
export async function closeRound(launch, k, log) {
  const lock = await redis("SET", K.closing, String(k), "NX", "EX", "240");
  if (lock !== "OK") return null;
  try {
    const end = launch + k * ROUND_MS;
    const [moversRaw, snapRaw] = await pipeline([["HGETALL", K.movers(k)], ["GET", K.snap(k)]]);
    if (!log) log = J(await redis("GET", K.log)) || [];
    const movers = hgetall(moversRaw);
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
    const snap = J(snapRaw) || {};
    const entry = { n: k, end, movers: wallets.length, eligible, totalWeight: total, frozenPct: snap.frozenPct ?? null, potSol: snap.potSol ?? null, potTok: null, txs: [], paid: false };
    const newLog = [entry, ...log.filter(e => e.n !== k)].slice(0, LOG_MAX);
    const cmds = [];
    const kv = Object.entries(weights).flatMap(([w, v]) => [w, String(v)]);
    if (kv.length) cmds.push(["HSET", K.weights(k), ...kv]);
    cmds.push(["SET", K.close(k), JSON.stringify({ ...entry, closedAt: Date.now() })], ["SET", K.log, JSON.stringify(newLog)], ["SET", K.closed, String(k)]);
    await pipeline(cmds);
    return newLog;
  } finally {
    await redis("DEL", K.closing);
  }
}
