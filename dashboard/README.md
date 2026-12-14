# Firstlight · evidence map

Firstlight ranks every snapshot protocol that records no token by what its launch would be worth, and gives each one a costed farm plan. This page maps each judging criterion to the code that meets it and the screenshot that shows it.

| Criterion | Where it is met | Where it shows |
|---|---|---|
| A working radar: watchlist covered, ranked by a stated value, screens agree with code | `run` in model.js puts all 758 protocols in exactly one bucket (`classify`), ranks 40 watchlist + 138 early pre-token protocols; `selfCheck` re-proves the gate rules on every page load. main.ts calls the same `run` to write board.json, so page and board cannot differ. | Shot 1: the ledger bar (758 → 6 buckets) and the Audit line, six ticks |
| Value model from the snapshot's own figures, no name lists | `fitSizeCurve` (Huber log market cap on log TVL across 128 traded peers + shrunk family offset); `fitLaunchOdds` (ridge logit on log TVL, years since listed_at, chain reach, family), read as a launch curve so years with no token set the 12-month odds; `carry` applies change_7d. Tested by `testSizeCurve` (leave-one-out, walk-forward, TVL-shuffle placebo) and 5-fold AUC/Brier; `bootstrapRanks` gives every rank a 90% range. | Shot 1: model card, four held-out tests, scatter of traded peers vs ranked protocols. Shot 2: value waterfall and odds terms |
| Traded vs still to come kept apart | `classify`: `priced` and `traded` (token recorded) only price the curve and never rank; the Traded peers tab lists them. | Shot 1: teal ledger segments vs amber |
| Farm plans with cost and time | `farmPlan`: cheapest chain the protocol runs on (gas table `CHAINS`), category-specific entry step (`CATEGORY_ACTIONS`), transactions and gas, hold days and hours, airdrop maths at the chosen deposit, break-even launch value, farm / watch / skip verdict. | Shot 2: deposit slider, cost tiles, six numbered steps. Shot 3: early protocols filtered to FARM, sorted by expected $ per $10k |
| A usable page | Sort on every column header; filters for search, family, chain, watchlist/early, verdict and TVL floor; detail view per protocol; every view is a shareable address (`?slug=`, `?verdict=`, `?sort=`). | All three shots |
| It looks made | Night palette with dawn amber for value, teal for traded peers, violet for odds; tabular numerals; no framework. | All three shots |

Assumptions are stated, never hidden: 6% of launch value to users, 90-day hold, time at $30/h, carry capped at ±25%. DefiLlama's record is not proof: a ranked protocol *records* no token and may still have one.
