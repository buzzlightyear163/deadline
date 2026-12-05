// Shared helpers for the DEADLINE API (files starting with _ are not endpoints).
import { ed25519 } from "@noble/curves/ed25519.js";
import crypto from "node:crypto";

/* ---------- tiny Solana key helpers (no web3.js: it breaks on Vercel's Node runtime) ---------- */
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function b58decode(str) {
  let n = 0n;
  for (const ch of str) { const i = B58.indexOf(ch); if (i < 0) throw new Error("bad base58"); n = n * 58n + BigInt(i); }
  const bytes = [];
  while (n > 0n) { bytes.unshift(Number(n % 256n)); n /= 256n; }
  for (const ch of str) { if (ch === "1") bytes.unshift(0); else break; }
  return Buffer.from(bytes);
}
export function b58encode(buf) {
  let n = BigInt("0x" + (Buffer.from(buf).toString("hex") || "0"));
  let out = "";
  while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n; }
  for (const b of buf) { if (b === 0) out = "1" + out; else break; }
  return out;
}
const onCurve = bytes => { try { ed25519.Point.fromBytes(Uint8Array.from(bytes)); return true; } catch { return false; } };
const key32 = s => { const b = b58decode(s); if (b.length !== 32) throw new Error("bad key"); return b; };
function findPda(seeds, programId) {
  const prog = key32(programId);
  for (let bump = 255; bump >= 0; bump--) {
    const h = crypto.createHash("sha256");
    for (const s of seeds) h.update(s);
    h.update(Buffer.from([bump])); h.update(prog); h.update("ProgramDerivedAddress");
    const out = h.digest();
    if (!onCurve(out)) return b58encode(out);
  }
  throw new Error("no PDA");
}

/* ================= SERVER CONFIG ================= */
export const CFG = {
  ca: "GVE41nq9KFxzZ9c9SB54Y5EPnxqegnESsqnasr1Vpump", // $DEADLINE mint (same as CONFIG.ca in index.html)
  roundHours: 3,
  minHold: 100000,        // $DEADLINE needed to Move
  split: { movers: 80, ops: 20 },
  payoutWallet: "6fe2oBmFJ9mnSmVwou6CnkqeGvdJcUiwGBenGZZD5Dce", // public wallet the first rounds are paid from
  rpc: process.env.RPC_URL || "https://solana-rpc.publicnode.com",
};
/* ================================================= */

export const ROUND_MS = CFG.roundHours * 3600e3;
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN22 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWB25efxNZ1zFdZwm";

/* ---------- Redis (Upstash REST, set up through Vercel) ---------- */
const R_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const R_TOK = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
export const hasRedis = () => Boolean(R_URL && R_TOK);

export async function redis(...cmd) {
  const res = await fetch(R_URL, { method: "POST", headers: { Authorization: `Bearer ${R_TOK}` }, body: JSON.stringify(cmd) });
  const j = await res.json();
  if (j.error) throw new Error("redis: " + j.error);
  return j.result;
}
export async function pipeline(cmds) {
  if (!cmds.length) return [];
  const res = await fetch(R_URL + "/pipeline", { method: "POST", headers: { Authorization: `Bearer ${R_TOK}` }, body: JSON.stringify(cmds) });
  const j = await res.json();
  return j.map(x => x.result);
}
export const K = {
  launch: "dl:launch",            // ms timestamp, start of round 1
  closed: "dl:closed",            // last closed round number
  tick: "dl:tick",                // 60s lock for sampling
  closing: "dl:closing",          // lock while a round is being closed
  movers: n => `dl:r:${n}:m`,     // HASH wallet -> {t, bal, min, acc}
  weights: n => `dl:r:${n}:w`,    // HASH wallet -> final weight
  close: n => `dl:r:${n}:close`,  // JSON summary of a closed round
  pay: n => `dl:r:${n}:pay`,      // JSON payout {sol, tokens, txs}
  snap: n => `dl:r:${n}:snap`,    // JSON live snapshot (pot est, moved %)
  log: "dl:log",                  // JSON array of closed rounds, newest first
  pub: "dl:pub",                  // JSON everything public, rebuilt by the tick
};
export const J = s => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

/* ---------- rounds ---------- */
export async function launchAt() {
  if (!hasRedis()) return null;
  const v = await redis("GET", K.launch);
  return v ? Number(v) : null;
}
// Launch time rarely changes: keep it in the warm function for a minute (only once it's set).
let launchMem = { v: null, at: 0 };
export async function launchCached() {
  if (launchMem.v && Date.now() - launchMem.at < 60e3 && !process.env.NO_LAUNCH_CACHE) return launchMem.v;
  const v = await launchAt();
  if (v) launchMem = { v, at: Date.now() };
  return v;
}
export function roundOf(launch, now = Date.now()) {
  const n = Math.max(0, Math.floor((now - launch) / ROUND_MS)) + 1;
  return { n, start: launch + (n - 1) * ROUND_MS, end: launch + n * ROUND_MS };
}

/* ---------- the Move message (client builds the exact same text) ---------- */
export function moveMessage(wallet, n, endIso) {
  return [
    "DEADLINE · Move",
    `Round #${n}`,
    `Wallet: ${wallet}`,
    `Deadline: ${endIso}`,
    "I moved before the deadline. This is a free signature, not a transaction.",
  ].join("\n");
}
export function verifySig(wallet, message, sigB64) {
  try {
    const pub = key32(wallet);
    const key = crypto.createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), pub]), format: "der", type: "spki" });
    return crypto.verify(null, Buffer.from(message, "utf8"), key, Buffer.from(sigB64, "base64"));
  } catch { return false; }
}
export const validWallet = w => { try { return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(w) && onCurve(key32(w)); } catch { return false; } };

/* ---------- Solana RPC (no API key needed) ---------- */
export async function rpc(method, params, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(CFG.rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      const j = await res.json();
      if (j.error) throw new Error(j.error.message);
      return j.result;
    } catch (e) {
      if (i === tries - 1) throw e;
      await new Promise(r => setTimeout(r, 400 * (i + 1)));
    }
  }
}

// Associated token accounts for a wallet (classic Token + Token-2022, pump.fun uses Token-2022).
export function ataFor(owner) {
  const o = key32(owner), m = key32(CFG.ca);
  return [TOKEN, TOKEN22].map(t => findPda([o, key32(t), m], ATA_PROGRAM));
}

// Balances for many wallets: { wallet: { bal, acc } }. Reads token accounts directly (getMultipleAccounts).
export async function balances(wallets) {
  const pairs = wallets.flatMap(w => ataFor(w).map(a => [w, a]));
  const out = Object.fromEntries(wallets.map(w => [w, { bal: 0, acc: null }]));
  for (let i = 0; i < pairs.length; i += 100) {
    const chunk = pairs.slice(i, i + 100);
    const res = await rpc("getMultipleAccounts", [chunk.map(p => p[1]), { encoding: "jsonParsed", commitment: "confirmed" }]);
    res.value.forEach((acc, j) => {
      const info = acc?.data?.parsed?.info;
      if (!info || info.mint !== CFG.ca) return;
      const [w, a] = chunk[j];
      const amt = Number(info.tokenAmount?.uiAmount || 0);
      const o = out[w];
      o.bal += amt;
      if (!o.acc || amt > (o.accBal || 0)) { o.acc = a; o.accBal = amt; }
    });
  }
  return out;
}

// Lowest balance of one token account between two times, from its own transaction history.
export async function lowestSince(acc, fromMs, toMs, startBal) {
  let min = startBal;
  const sigs = await rpc("getSignaturesForAddress", [acc, { limit: 100, commitment: "confirmed" }]);
  const inWindow = sigs.filter(s => s.blockTime && s.blockTime * 1000 > fromMs && s.blockTime * 1000 <= toMs && !s.err);
  for (const s of inWindow.slice(0, 30)) {
    const tx = await rpc("getTransaction", [s.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 1, commitment: "confirmed" }]);
    const keys = tx?.transaction?.message?.accountKeys || [];
    const idx = keys.findIndex(k => (k.pubkey || k) === acc);
    const post = (tx?.meta?.postTokenBalances || []).find(b => b.accountIndex === idx);
    if (post) min = Math.min(min, Number(post.uiTokenAmount?.uiAmount || 0));
  }
  return { min, checked: Math.min(inWindow.length, 30), more: inWindow.length > 30 };
}

/* ---------- market data (DexScreener + GeckoTerminal, free) ---------- */
export async function market() {
  const pairs = await fetch(`https://api.dexscreener.com/tokens/v1/solana/${CFG.ca}`).then(r => r.json()).catch(() => []);
  const p = (Array.isArray(pairs) ? pairs : []).sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0))[0];
  if (!p) return null;
  let solUsd = null;
  if (p.quoteToken?.symbol === "SOL") solUsd = Number(p.priceUsd) / Number(p.priceNative);
  if (!solUsd) {
    const s = await fetch("https://api.dexscreener.com/tokens/v1/solana/So11111111111111111111111111111111111111112").then(r => r.json()).catch(() => []);
    const top = (Array.isArray(s) ? s : []).find(x => x.quoteToken?.symbol === "USDC");
    solUsd = top ? Number(top.priceNative) : null;
  }
  return { pair: p.pairAddress, dex: p.dexId, priceUsd: Number(p.priceUsd), mcap: Number(p.marketCap || p.fdv || 0), poolTokens: Number(p.liquidity?.base || 0), solUsd };
}

// pump.fun creator fee: 0.30% on the curve; PumpSwap tiers by market cap (0.95% at $88K–$300K, down to 0.05% at $20M).
export function creatorFeePct(dex, mcap) {
  if (dex === "pumpfun") return 0.30;
  if (mcap < 88e3) return 0.30;
  if (mcap <= 300e3) return 0.95;
  if (mcap >= 20e6) return 0.05;
  const t = Math.log(mcap / 300e3) / Math.log(20e6 / 300e3);
  return 0.95 - t * 0.90;
}

export async function roundVolumeUsd(pair, sinceMs) {
  const url = `https://api.geckoterminal.com/api/v2/networks/solana/pools/${pair}/ohlcv/minute?aggregate=5&limit=40`;
  const j = await fetch(url, { headers: { accept: "application/json" } }).then(r => r.json()).catch(() => null);
  const list = j?.data?.attributes?.ohlcv_list || [];
  return list.filter(c => c[0] * 1000 >= sinceMs - 5 * 60e3).reduce((s, c) => s + Number(c[5] || 0), 0);
}

export async function mintSupply() {
  const a = await rpc("getAccountInfo", [CFG.ca, { encoding: "jsonParsed" }]);
  const info = a?.value?.data?.parsed?.info;
  return info ? Number(info.supply) / 10 ** info.decimals : 1e9;
}

/* ---------- http ---------- */
export function send(res, code, body, cache) {
  res.statusCode = code;
  res.setHeader("content-type", "application/json");
  res.setHeader("cache-control", cache || "no-store");
  res.end(JSON.stringify(body));
}
export async function body(req) {
  if (req.body && typeof req.body === "object") return req.body;
  let raw = "";
  for await (const c of req) raw += c;
  try { return JSON.parse(raw || "{}"); } catch { return {}; }
}
