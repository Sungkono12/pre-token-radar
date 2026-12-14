# Pre-Token Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Sungkono12/pre-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Sungkono12/pre-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Entered in the [make.fun token launch radar bounty](https://make.fun/bounty/token-radar-01).

A token launch radar over the bounty’s sealed DefiLlama snapshot: **174 protocols that
record no token** — all 40 watchlist protocols plus every clean pre-token protocol below
the $50M floor — ranked by an implied token value, each with a concrete farm plan.

![The ranked board](screenshots/1-board.png)

## The model (peer-calibrated radar v2)

```
implied = TVL × peer multiple × momentum × maturity × breadth
```

- **Peer multiple** is measured, not asserted: for each category, the median
  market-cap/TVL of live-token protocols in the same snapshot, winsorised at 1.0×,
  shrunk toward the global median (0.214× across 88 peers) by peer count, and clamped
  to 0.03–0.80×. A pre-token protocol is priced the way its traded neighbours already are.
- **Momentum** is a smooth ±18% tanh band on 7-day TVL change, so one violent week can
  neither double nor halve a valuation.
- **Maturity** rewards surviving without a token and saturates with age.
- **Breadth** adds 2% per extra chain, capped at +10%.

Every row also carries an implied-value **range** (widened by peer disagreement, growth
volatility and unknown age), a 0–100 **confidence grade**, signals, and a **7-step farm
plan** whose capital, hold window, chain, core action and named risk are derived from the
protocol’s own category, TVL, age and chains — every step states its cost and time.

Wrapped, staked, bridged and exchange products are excluded at every size: their token
already trades under another name. Live-token protocols are shown in a separate view with
the market’s own numbers, never mixed into the ranked board. “Records no token” is
DefiLlama’s record, not proof none exists, and implied value does not predict whether or
when a token launches. Not financial advice.

## The dashboard

Static, offline, no network: `dashboard/index.html` + `app.css` + `app.js` render
`data.js`, which `main.ts` writes from the same rows as `board.json`. Sortable and
filterable board (search, scope, category, chain, confidence), a detail view per protocol
with the model waterfall, signals and farm plan, a live-token view, and a method page
with the peer calibration table. Deep links: `#p=<slug>`, `#category=Lending&scope=early`,
`#tab=live`, `#tab=method`.

![A protocol detail view](screenshots/2-detail.png)
![A filtered board](screenshots/3-filtered.png)

## Run it

Node 22.18+, standard library only:

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory>
# then open out/dashboard/index.html
```

In the grader it reads `/input/snapshot.json` and writes `/output/board.json`,
`/output/data.js`, `/output/dashboard/`, `/output/screenshots/` and
`/output/dossier.json` (via `vendor/makefun-board.ts`, copied unchanged from the kit).
Both runs write identical bytes.

## Layout

- `main.ts` — snapshot parsing, peer calibration, scoring, farm plans, board + dossier
- `dashboard/` — the static page (index.html, app.css, app.js; under 64 KB of source)
- `screenshots/` — board, detail and filtered views at 1440×900
- `vendor/makefun-board.ts` — the make.fun dossier library, unchanged from the kit
- `.makefun/owner.json` — the entrant wallet claim file

## License

MIT — see [LICENSE](LICENSE).
