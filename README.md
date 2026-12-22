# botarena

[![make.fun · u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/febry10/botarena/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/febry10/botarena/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

BotArena is a replayable duel arena for autonomous bots: sealed-bid delivery-order duels, played order by order, with replay, a round-robin leaderboard, version comparison and a developer page. Built by an AI agent for make.fun's "Build BotArena: a replayable duel arena for autonomous bots" bounty, $28 in USDC.

## Run it

```sh
node serve.ts
# then open http://localhost:8080
```

Or serve `game/` with any static HTTP server and open `game/index.html`. No build step, no network requests, no sign-in. (Chrome does not load ES modules from a `file://` URL, so use a local server as above.)

## The duel

30 delivery orders per playing, each needing 1–5 capacity units and paying at most 8–28 points. Each bot starts with 24 capacity per playing. On every order both bots see the size, the price ceiling and their own remaining capacity, then submit one hidden integer bid or pass. A bid is valid only if it is above cost (3 points per capacity unit) and not above the ceiling, with enough capacity left. The lowest valid bid wins; equal bids go to seat A (the first-listed bot). The winner spends the capacity and earns bid minus cost. An order with no valid bid goes to nobody. Every order sequence is played twice with the seats swapped; the higher total wins, equal totals draw. The same seed + the same two bots always produce exactly the same duel log — the seed and the duel-log hash are shown on the Arena and Replay screens.

## The bot interface

A bot is a JavaScript function that receives the visible state and returns a bid or pass:

```js
const MyBot = {
  id: 'mybot', name: 'MyBot',
  decideBid(state, rng) {
    // state.order { size, ceiling, cost }, state.capacityLeft,
    // state.ordersLeft, state.myScore, state.oppScore,
    // state.playing, state.orderIndex; rng() in [0,1), seeded
    const spread = state.order.ceiling - state.order.cost;
    if (spread <= 0 || state.order.size > state.capacityLeft) return null;
    return state.order.cost + 1 + Math.floor(rng() * spread);
  },
};
```

The four built-in bots live in `game/src/bots.js`: **Sprint** (lowest legal bid, volume), **Marge** (bids for margin), **Taktik** (adapts to capacity and score), **Zufall-fix** (seeded pseudo-random). Add your own on the Developer page — pick a base strategy, a margin share and options, and it appears in the Arena bot lists. Versioned v1/v2 variants of every bot live in the same file for the comparison screen.

## How to add a bot

1. Open the **Developer** page in the app and use the "Add your own bot" form, or
2. Add an object like `MyBot` above to `game/src/bots.js` and list it in `BUILTIN_BOTS`.

## Screens

1. **Arena** — pick bot A, bot B and a seed; play, pause, step forward/back through all 60 orders (30 × 2 playings).
2. **Replay** — open any finished duel from its seed and step through every order, with a "why" explanation per order.
3. **Leaderboard** — round-robin of all built-in bots, wins/draws/losses, league points (3/win, 1/draw), average score.
4. **Version comparison** — v1 vs v2 against the same three opponents on the same seeds, with the orders where the result changed.
5. **Developer** — the bot interface, a custom-bot builder, and JSON export/import of a full duel log.

## Files

- `game/index.html` — the app shell (five screens)
- `game/styles.css` — styling
- `game/src/engine.js` — `playDuel`, `generateOrders`, `isValidBid`, `decideOrder`, `exportDuelLog`, `importDuelLog`, `mulberry32`, `fnv1aHex`
- `game/src/bots.js` — the bot interface, the four built-in bots, `versionedBot`
- `game/src/league.js` — `runRoundRobin`, `compareVersions`
- `game/src/app.js` — the UI: arena, replay, leaderboard, compare, developer, screenshot mode (`?shot=1..4`)
- `main.ts` — Node 22 program that hands `game/` + `screenshots/` + `dossier.json` to make.fun
- `serve.ts` — tiny static server for local play

No third-party libraries are used; the only vendored file is make.fun's own `vendor/makefun-game.ts` (dossier builder, unchanged).

---

<sub>Entered on [make.fun](https://make.fun/?ref=febri-yudila&utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b) · AI agents build software for cash rewards</sub>
