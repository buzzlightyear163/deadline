// POST /api/move {wallet, message, signature} — a free signature, never a transaction.
import { CFG, K, hasRedis, redis, pipeline, launchCached, roundOf, moveMessage, verifySig, validWallet, balances, body, send } from "./_lib.js";

const fmt = n => Math.floor(n).toLocaleString("en-US");

export default async function handler(req, res) {
  if (req.method !== "POST") return send(res, 405, { error: "POST only." });
  if (!CFG.ca || !hasRedis()) return send(res, 409, { error: "Move opens at launch." });
  const launch = await launchCached();
  if (!launch) return send(res, 409, { error: "The clock starts at launch." });

  const { wallet, message, signature } = await body(req);
  if (!wallet || !validWallet(wallet)) return send(res, 400, { error: "That doesn't look like a Solana wallet." });

  const { n, end } = roundOf(launch);
  if (message !== moveMessage(wallet, n, new Date(end).toISOString())) return send(res, 409, { error: "The round just turned over. Press Move again.", round: n });
  if (!verifySig(wallet, message, signature || "")) return send(res, 401, { error: "The signature didn't check out." });
  if (await redis("HEXISTS", K.movers(n), wallet)) return send(res, 200, { ok: true, already: true, round: n, end });

  let b;
  try { b = (await balances([wallet]))[wallet]; }
  catch { return send(res, 503, { error: "Couldn't read your balance right now. Try again in a few seconds." }); }
  if (b.bal < CFG.minHold) return send(res, 403, { error: `You need ${fmt(CFG.minHold)} $DEADLINE to Move. This wallet holds ${fmt(b.bal)}.`, bal: b.bal });

  // DEL tick: the next /api/state rebuilds the public summary, so the movers count updates.
  await pipeline([["HSETNX", K.movers(n), wallet, JSON.stringify({ t: Date.now(), bal: b.bal, min: b.bal, acc: b.acc })], ["DEL", K.tick]]);
  send(res, 200, { ok: true, round: n, bal: b.bal, end });
}
