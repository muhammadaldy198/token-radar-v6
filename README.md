# Pre-Token Ledger — token launch radar

[![make.fun competition](https://make.fun/badge/token-radar-01.svg)](https://make.fun/c/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/muhammadaldy198/token-radar-v6/rank.svg)](https://make.fun/c/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/muhammadaldy198/token-radar-v6/reward.svg)](https://make.fun/c/token-radar-01)

Entry for the [make.fun](https://make.fun) bounty **Build the best token launch radar**
(`token-radar-01`).

The program reads the sealed DefiLlama snapshot, accounts for all 758 protocols
(416 record a token, 198 record no token and form the board, 144 are set aside as
wrapped, staked, bridged or CEX products of tokens that already trade), and ranks
the 198 by implied value:

- **Launch value** — `log10(launch) = a + b·log10(TVL) + c·log10(chains + 1)`,
  fitted on the dated clean peers whose token already trades with a recorded
  market cap. Held-out miss ×2.63 leave-one-out, ×2.14 walk-forward, against
  ×4.07 for a flat TVL multiple. A 7-day-growth term was tested and dropped: it
  worsened both held-out tests.
- **Token odds** — logistic(size, 7-day growth, age with no token recorded) over
  every clean protocol; 5-fold Brier 0.216 against a 0.248 base rate.
- **Implied value** = launch value × token odds. The dashboard re-derives every
  row's implied value in the page from the printed coefficients.

Each row carries a costed farm plan: a $10,000, 90-day plan priced against a
points pool worth 5% of implied value shared pro-rata against the third of TVL
assumed actively farming, after gas, bridge, swap slippage and the T-bill return
forgone net of a 3% base yield. Verdicts are FARM (net ≥ $250), THIN (net > $0)
or SKIP, with net per hour and a breakeven deposit.

Run it with Node 22:

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

That writes `board.json`, the static `dashboard/` (board, per-protocol detail
view, filters, sorting, search — no network), `screenshots/` and `dossier.json`.

A protocol on the board records no token on DefiLlama; that is not proof it has
none. Implied value is this entry's claim, not a prediction that a token will launch.

MIT licensed.
