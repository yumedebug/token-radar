[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/yumedebug/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/yumedebug/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

# Token Radar

A static dashboard and a Node 22 program that rank **protocols whose DefiLlama record carries no token** by an
estimated launch value. The estimate is built only from the sealed `token-radar-01` snapshot: every pre-token
protocol is matched to tokenized protocols that look like it, and their median **market cap ÷ TVL** becomes its
multiple.

The board covers the whole house watchlist, adds the early rows below its $50M floor, and gives every row a
concrete farm plan. It does not predict whether a token will be issued.

- Snapshot: **2026-11-14**, DefiLlama `/protocols`, sealed by the kit
- Watchlist: **40** of **758** protocols
- Board: **198** ranked rows — **40** watchlist, **158** early
- Model: `comps-1` — peer-median market-cap/TVL, growth and maturity tilts

## Run it

Requires Node.js **22.18 or later** (Node runs the TypeScript directly).

```bash
node main.ts --input ../token-radar-01-kit/input/snapshot.json --output out
```

Inside the grader the snapshot is at `/input/snapshot.json` and the output at `/output`, which are the defaults:

```bash
node main.ts
```

The program writes:

| Path | What it is |
| --- | --- |
| `out/board.json` | `{rows: [...]}`, 198 rows, ranks 1–198, covered watchlist |
| `out/data.js` | `window.RADAR = {...}`, the dashboard's data |
| `out/dashboard/` | copy of `dashboard/`; open `out/dashboard/index.html` |
| `out/screenshots/` | copies of the three screenshots |
| `out/dossier.json` | `buildDossier(out, ...)` from the vendored library |

The page loads `../data.js`, so it also opens directly from this repository if you copy the generated file to the
root (`cp out/data.js data.js`). No server is needed, and the page makes no network request.

A copy of the generated `board.json`, `dossier.json` and `data.js` is kept at the repository root so the page and
the evidence can be inspected without running anything.

## What is selected

The radar keeps a protocol only when its snapshot record has **no token at all**: `mcap_usd`, `gecko_id` and
`symbol` are all `null`. It then removes the products that are a wrapper of a token that already trades:

- category `Bridge`, `Canonical Bridge`, `Liquid Staking`, `Liquid Restaking`, `Restaked BTC` or `CEX`;
- a name ending in a version marker (`V2`, `v2`, `2.0`, …);
- a name carrying the whole word `wrapped`, `staked` or `staking`, in any case;
- a name beginning with an exchange (Binance, Coinbase, Bybit, Kraken, Bitget, OKX, Bitfinex, Gemini).

Every watchlist slug is included first, so coverage cannot depend on a later filter. The remaining eligible
protocols are added even below the $50M floor: those are the early rows.

Exclusions applied to the **342 pre-token protocols** in the snapshot:

| Reason | Count |
| --- | ---: |
| `CEX` category | 42 |
| `Liquid Staking` category | 38 |
| `Bridge` category | 28 |
| `Canonical Bridge` category | 15 |
| Versioned pool name | 11 |
| Name says wrapped or staked | 5 |
| `Liquid Restaking` category | 3 |
| `Restaked BTC` category | 2 |
| **Remaining (on the board)** | **198** |

### What could not be determined

- The snapshot does not carry DefiLlama's `parentProtocol`, so a wrapped or staked product below the watchlist
  floor can only be recognised by the category and name rules above. The house watchlist was built with the
  parent check; for the early rows those field-level proxies are the whole test, as the rules' own list describes.
- `listed_at` is the day DefiLlama began tracking a protocol, not its launch date. The maturity tilt treats it as
  an age proxy and never claims a launch date.
- A protocol recording no token is **not proof** that no token exists: DefiLlama's record may lag. The dashboard
  says "no token on record" for this reason.

## How the implied value is calculated

For each selected protocol, peers are tokenized protocols with a market cap and a TVL above zero, excluding the
same wrapper, bridge, CEX and versioned names. The first peer rule that yields **at least three** peers is used:

| Step | Peer set | TVL window |
| --- | --- | --- |
| 1 | Same category | 0.2× – 5× of the protocol |
| 2 | Same category | any TVL |
| 3 | Related category group | 0.2× – 5× |
| 4 | Related category group | 0.05× – 20× |
| 5 | Any category | 0.25× – 4× |
| 6 | All tokenized comparables | any TVL |

The related-category groups pair Lending/CDP/Collateral, Dexs/Farm/Liquidity Manager, Yield/Aggregator/Basis
Trading, Risk Curators/Onchain Capital Allocator, RWA/Stablecoin Wrapper/Payments, Derivatives/Options/Synthetics,
and Staking Pool/Restaking/BTC staking. Step 6 is a last resort; on this snapshot steps 1–5 cover every row.

The multiple is the **median** of the peer set's `mcap_usd ÷ tvl_usd`, clipped to **0.03× – 5×**:

```
implied = TVL
        × peer median (mcap ÷ TVL)                 clipped 0.03 – 5
        × growth multiplier                        1 + clamp(7d, -50, 80)% × 0.15
        × maturity multiplier                      0.85 + min(age, 1095)/1095 × 0.15
                                                   (0.9 when age is unknown)
```

The multiple carries the estimate. Growth and maturity only tilt it: a +100% week adds +15%, a −50% week subtracts
7.5%, and a protocol tracked for three years matures from 0.85 to 1.0. With an unknown age the maturity factor is
0.9. The board is sorted by the resulting implied value, then TVL, then slug; ranks are exactly 1–198.

Peer sets on this board: 83 same-category-and-size, 13 same-category, 23 related-and-size, 79 similar-size across
categories. No row needed the all-comparable fallback.

### Worked example: OnRe (rank 8)

OnRe is an RWA protocol on Solana: TVL **$308,882,355**, 7-day change **+0.11%**, tracked since 2025-07-14.

Its same-category, similar-size peer set has four RWA protocols:

| Peer | TVL | Market cap | Mcap ÷ TVL |
| --- | ---: | ---: | ---: |
| Huma | $369.1M | $13.26M | 0.0359× |
| Re | $487.6M | $39.97M | 0.0820× |
| USD AI | $157.3M | $63.41M | 0.4032× |
| Usual USD0 | $79.3M | $21.79M | 0.2748× |

Median multiple **0.1784×**. Growth +0.11% → **1.0002×**. Age 488 days → **0.9168×**.

```
$308,882,355 × 0.1784 × 1.0002 × 0.9168 ≈ $50,530,826
```

That number is the board's implied value for OnRe. The detail view shows exactly this arithmetic, the four peers
with their own figures, the interquartile range, and the farm plan.

### What the multiple is, and is not

- It is **market cap ÷ TVL**, never FDV ÷ TVL. The snapshot carries no fully diluted valuation, so the dashboard
  never labels the multiple FDV.
- Medians are used instead of means so one extreme token cannot set a row. The 0.03×–5× clip is a second guard.
- Some categories have few tokenized peers (Risk Curators has one). Those rows fall to a broader peer set, and
  the detail view names the rule it used and how many peers it had.
- TVL is DefiLlama's count and can include double-counted or incentive-driven deposits. The snapshot is frozen;
  none of these figures is live.

## The board and the farm plans

Each `board.json` row carries the protocol's snapshot record, its `valuation` object (rule, peer count, median,
quartiles, peer list, multipliers), and `farm_steps` as 7 strings. The dashboard renders the same plan as steps
with cost and time.

The plan is operational and derived from the protocol's category and record:

1. a dedicated wallet, seed phrase offline;
2. the category action (supply, LP, vault deposit, mint, stake, margin) with a capital size scaled to TVL;
3. one repeatable use a month;
4. a holding period of 30–60 days;
5. check the protocol's own site for a claim page before withdrawing;
6. an exit rule tied to the category's main risk;
7. a farm log.

No campaign, snapshot date, point program or reward is invented. Step 5 states that any launch, snapshot or
eligibility rule is **unconfirmed**; the README and dashboard repeat it. The snapshot cannot establish campaign
terms, so they are not asserted.

## Dashboard

`dashboard/` is plain HTML, CSS and JavaScript. No framework, no external CDN, no external font, no network call;
`index.html` loads `../data.js` and `app.js` from the same directory tree. It has:

- the ranking board with rank, name, category, chains, TVL, 7-day change, peer multiple with peer count, and
  implied value;
- filters for free-text search, category, TVL band and implied-value band, with active filter chips and a live
  match count;
- a sort control — rank (implied value), TVL, 7-day change, peer multiple or name — that leaves each row's
  model rank visible;
- a detail view for every row: the calculation with its exact numbers, the peer table and median, the peer rule,
  the quartile range, and the seven farm steps with cost and time;
- a separate tokenized reference table, so the market evidence is visibly distinct from the ranked pre-token board;
- the method and its caveats on the same page.

The three screenshots in `screenshots/` were taken in Chrome at 1440 px wide from the generated page:
`1-board.png` (the board), `2-detail.png` (OnRe's detail), `3-filtered.png` (Lending + $50M–$150M).

## Verification performed

- `node main.ts --input ../token-radar-01-kit/input/snapshot.json --output out` exits 0 and writes 198 rows.
- Board assertions: 198 unique slugs, ranks 1–198 once each, non-increasing implied value, every watchlist slug
  present, 7 farm steps per row, each step 161–286 characters (gate allows 20–600).
- `dossier.json` rebuilds byte-for-byte with `vendor/makefun-board.ts`; its text is 41,738 bytes (cap 65,536),
  shows all three dashboard files whole, and is not cut.
- Screenshots are 1440×900, 1440×1460 and 1440×900 PNGs; the largest is 382,624 bytes (cap 512 KiB each), and the
  dossier is 1,485,915 bytes (cap 1,572,864).
- `makefun check --kit <kit> --repo . --worktree` passes license, entrypoint, snapshot and dossier size. Its
  `transcripts_present` failure is expected here: no session bundle is uploaded from this build.
- The dashboard was opened from `file://` with Chrome; all data comes from the local `data.js`.

`vendor/makefun-board.ts` is an unmodified copy of the kit's file (sha256
`9ca51b6e5cd84fe46cb0efa61e2ea99365a1fb0e21f2b75e6007f977f0dc326e`).

## Limitations

- Implied value is an estimate, not a price target, and not a promise that a token will launch.
- The snapshot is a single day (2026-11-14); the dashboard is not live.
- Market cap is used as the observable value; FDV is unavailable in the snapshot.
- Small peer sets and medians across categories make some rows less certain; the detail view exposes the set used.
- The snapshot has no revenue, user or unlock data, so none is used.
- Nothing here is financial advice.

## License

MIT. See `LICENSE`.
