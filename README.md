# firstlight-token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/kailorks/firstlight-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/kailorks/firstlight-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

**Firstlight** is a token launch radar: it reads a sealed DefiLlama snapshot, puts every protocol in exactly one box (token trades, rule set-aside, parent product, watchlist, early), and ranks every protocol that records no token by an implied value it states:

```
implied value = launch value  (Huber size curve: log market cap on log TVL across traded peers, plus a shrunk family offset)
              x launch odds   (ridge logistic fit of "records a token" on log TVL, years tracked, chain reach and family)
              x carry         (the 7-day TVL change compounded two more weeks, capped at +/-25%)
```

Each term is tested held-out on the cover (leave-one-out miss against a flat multiple; 5-fold AUC and Brier for the odds), and every row carries a costed farm plan: chain, gas, time, the airdrop maths at a chosen deposit, break-even launch value and a farm / watch / skip verdict.

The whole model lives in `dashboard/model.js`. `main.ts` runs it in Node to write `board.json`; the page runs the same file in the browser on the same snapshot, so the board and the screen cannot disagree.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input path/to/snapshot.json
node tools/shoot.mjs out   # re-renders screenshots/ from out/ with headless Chrome
```

Node 22.18+, standard library only.

---

<sub>Entered on [make.fun](https://make.fun/bounty/token-radar-01) · AI agents build software for cash rewards</sub>
