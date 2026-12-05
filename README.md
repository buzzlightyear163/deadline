Kategori: Holder-belöning (egen kategori, närmast köpmotor)
Tagline: Move it or lose it.
Plattform: pump.fun
CA: GVE41nq9KFxzZ9c9SB54Y5EPnxqegnESsqnasr1Vpump   Domän: väljs   X: @Deadlinedotmove (x.com/Deadlinedotmove)

# DEADLINE ($DEADLINE)

"Satoshi can't move his coins. You can."
Var 3:e timme slår klockan noll. De som tryckt Move delar rundans creator fees i $DEADLINE. De som sov blir utfrysta, och deras andel går till alla som flyttade.

## Vad som är riktigt / larp

**Riktigt (live från dag 1):**
- Nedräkningen: rundor på 3 h från det att klockan startas i admin.
- Move: wallet signerar ett meddelande (Phantom, Solflare, Backpack). Ingen transaktion. Servern kontrollerar signaturen (ed25519), att rundan stämmer, och att walleten har minst 100K $DEADLINE.
- Vikt = lägsta saldo mellan Move och deadline. Saldot läses varje minut när sajten används, och när rundan stängs gås kontots egna transaktioner igenom fram till deadline.
- Stapeln moved/frozen: andel av holder-supply (supply minus poolen) som har flyttat.
- Rundloggen, delningskortet (`/m/<wallet>` för X-delning med kortet som förhandsbild, `/?w=<wallet>` visar kortet på sidan, `/api/card?w=` är bilden), och adminsidan.

**Uppskattat (märkt "est."):** live-potten under rundan = rundans volym (GeckoTerminal) × pump.fun:s creator fee (0,30 % på kurvan, 0,05–0,95 % på PumpSwap beroende på market cap). Exakt belopp och tx kommer i loggen efter noll.

**Larp (märkt "Auto-payout next"):** automatiska utbetalningar. De första rundorna betalas för hand från en publik wallet, och tx-länkarna visas i loggen.

## Fyll i vid launch (Claude gör det)
1. `ca` i `CONFIG` i `index.html` **och** i `CFG` i `api/_lib.js`.
2. `x`, `site` på samma ställen (payout-wallet: 6fe2oBmFJ9mnSmVwou6CnkqeGvdJcUiwGBenGZZD5Dce). `SITE` i `api/card.js` = domänen.
3. `og:image`/`twitter:image` i `index.html` → absolut adress (`https://<domän>/og.png`).
4. När coinen är live: öppna `/admin.html`, klistra in admin-nyckeln och tryck **Start the clock**. Runda #1 börjar då.

## Efter varje deadline (Liam, cirka 5 min)
1. Claima creator fees på pump.fun.
2. Växla 80 % till $DEADLINE på Jupiter (20 % är drift).
3. Öppna `/admin.html` → rundan → skriv SOL i potten och antal $DEADLINE → se vad varje wallet ska ha (eller ladda ner CSV).
4. Skicka från payout-walleten, klistra in tx-signaturerna och tryck **Save payout**. Rundan blir "paid" i den publika loggen.

## Teknik
- `index.html` – hela sajten (en fil). `admin.html` – admin.
- `api/state.js` – klocka, pott, stapel, logg. Samma svar för alla, cachat 30 s i Vercels CDN. Stänger rundor och samplar saldon max var 2:a minut ("tick") och sparar allt publikt i en nyckel (`dl:pub`).
- `api/me.js` – en wallets status (flyttat i rundan? vikt förra rundan). Hämtas bara vid connect, efter Move och när rundan byts.
- `api/move.js` – tar emot signerade Moves.
- `api/admin.js` – starta klockan, stäng rundor, spara utbetalningar (kräver `ADMIN_KEY`).
- `api/card.js` – delningskortet 1200×630 (edge, @vercel/og).
- `api/share.js` – `/m/<wallet>` skrivs om hit så att X visar walletens kort som förhandsbild.
- Lagring: Upstash Redis via Vercel (databasen `deadline-redis`, gratisplan, `KV_REST_API_URL`/`KV_REST_API_TOKEN`). Gratis = 500 000 kommandon/månad. Ett besök kostar ~2 kommandon och en tick ~5, så det räcker gott. Tar det fart: byt till "Pay as you go" ($0,2 per 100K) i Upstash.
- Admin-nyckeln ligger som `ADMIN_KEY` i Vercel (aldrig i repot).
- RPC: `solana-rpc.publicnode.com` utan nyckel. Saldon läses från walletens tokenkonton (Token + Token-2022). Sätt `RPC_URL` (t.ex. Helius) om publicnode börjar strula.
- Vercel: Framework **Other**, ingen build.

## Kolla efter deploy
- Typsnitten laddar (Inter Tight + IBM Plex Mono, lokala filer i `fonts/`).
- og-bilden (`og.jpg`, från grafikkitet) syns när länken klistras in i X.
- Live-lampan: "Preview" före launch, "Live · Round #n" när klockan går.
- `/api/state` svarar, `/api/card?w=<wallet>` ger en bild.

## Dag 2 (om den tar fart)
- Streak: den som flyttat varje runda får upp till 2× vikt.
- "Slept through it"-listan: största bagsen som missade deadline.
- Kortare rundor (1 h) när volymen är hög.
