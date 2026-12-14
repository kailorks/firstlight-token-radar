# Firstlight · evidence map

Where each judging criterion is met in this source, and where it shows in the three screenshots.

- **Working radar.** `run` puts all 758 protocols in exactly one bucket (`classify`) and ranks the 40 watchlist and 138 early pre-token protocols. main.ts calls the same `run` to write board.json; `selfCheck` and `checksum` re-prove the board on every load. Shot 1: ledger bar and Audit line.
- **Value model.** `fitSizeCurve` (Huber line, log market cap on log TVL, traded peers) × `fitLaunchOdds` (12-month odds from the launch curve over years with no token, log TVL, 7-day growth, family) × `carry` (7-day trend). `sizeTerms` and `oddsTerms` test every term held out, a placebo included; `testSizeCurve` adds walk-forward, placebo and band checks; `bootstrapRanks` gives each rank a 90% range. Shot 1: model card. Shot 2: value waterfall, odds terms.
- **Traded vs to come.** Protocols that record a token only price the curve and never rank (Traded peers tab). Shot 1: teal vs amber ledger.
- **Farm plans.** `farmPlan`: cheapest chain (`CHAINS`), category step (`CATEGORY_ACTIONS`), gas, hours, payoff at the chosen deposit, break-even, verdict. Shot 2: plan and deposit table. Shot 3: early protocols filtered to FARM.
- **Page.** Every column sorts; six filters; a detail view per protocol; each view is an address (`?slug=`, `?verdict=`).

Assumptions are stated on screen: 6% of launch value to users, 90-day hold, $30/h. A ranked protocol *records* no token on DefiLlama; it may still have one.
