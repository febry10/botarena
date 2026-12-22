// BotArena league + version comparison.
//
// Leaderboard: round-robin of all built-in bots — every pair plays one duel
// (both seat orders are already inside one duel: each duel plays the order
// sequence twice with seats swapped), on a fixed seed per pairing so the
// table is reproducible. League points: 3 per win, 1 per draw.
// Version comparison: bot version X vs version Y against the same three
// opponents on the same seeds; shows the score difference and lists the
// orders where the result changed.

import { playDuel, flatRecords } from './engine.js';
import { BUILTIN_BOTS } from './bots.js';

export const LEAGUE_WIN_POINTS = 3; // league points for a duel win
export const LEAGUE_DRAW_POINTS = 1; // league points for a duel draw

/** One league pairing: a duel between two bots on a fixed seed. */
export function leaguePairing(botA, botB, seed) {
  const duel = playDuel(botA, botB, seed);
  return { botA: botA.id, botB: botB.id, seed, log: duel };
}

/** A fresh, empty league row for one bot. */
function freshRow(bot) {
  return {
    id: bot.id, name: bot.name, color: bot.color,
    played: 0, wins: 0, draws: 0, losses: 0,
    points: 0, scoreFor: 0, scoreAgainst: 0, duels: [],
  };
}

/** Fold one finished duel into the two rows, from each side's point of view. */
function recordDuel(rowA, rowB, duel, seed) {
  rowA.played++;
  rowB.played++;
  rowA.scoreFor += duel.totalA;
  rowA.scoreAgainst += duel.totalB;
  rowB.scoreFor += duel.totalB;
  rowB.scoreAgainst += duel.totalA;
  const resultA = duel.winner === 'A' ? 'W' : duel.winner === 'B' ? 'L' : 'D';
  const resultB = duel.winner === 'B' ? 'W' : duel.winner === 'A' ? 'L' : 'D';
  if (duel.winner === 'A') {
    rowA.wins++;
    rowB.losses++;
    rowA.points += LEAGUE_WIN_POINTS;
  } else if (duel.winner === 'B') {
    rowB.wins++;
    rowA.losses++;
    rowB.points += LEAGUE_WIN_POINTS;
  } else {
    rowA.draws++;
    rowB.draws++;
    rowA.points += LEAGUE_DRAW_POINTS;
    rowB.points += LEAGUE_DRAW_POINTS;
  }
  rowA.duels.push({ opp: rowB.id, seed, for: duel.totalA, against: duel.totalB, result: resultA });
  rowB.duels.push({ opp: rowA.id, seed, for: duel.totalB, against: duel.totalA, result: resultB });
}

/**
 * Run the full round-robin. seedBase is the first seed; each pairing uses
 * seedBase + pairing index, so the table is the same on every load.
 */
export function runRoundRobin(bots = BUILTIN_BOTS, seedBase = 20261222) {
  const table = new Map();
  for (const bot of bots) table.set(bot.id, freshRow(bot));
  let pairIndex = 0;
  for (let i = 0; i < bots.length; i++) {
    for (let j = i + 1; j < bots.length; j++) {
      const first = bots[i];
      const second = bots[j];
      const seed = seedBase + pairIndex++;
      const { log } = leaguePairing(first, second, seed);
      recordDuel(table.get(first.id), table.get(second.id), log, seed);
    }
  }
  const rows = [...table.values()].map((r) => ({
    ...r,
    avgScore: r.played === 0 ? 0 : r.scoreFor / r.played,
    avgAgainst: r.played === 0 ? 0 : r.scoreAgainst / r.played,
  }));
  rows.sort((x, y) => y.points - x.points || y.scoreFor - x.scoreFor || x.name.localeCompare(y.name));
  return rows;
}

/** One line describing how an order's winner changed between versions. */
function flipNote(winnerX, winnerY) {
  const word = (w) => (w === 'A' ? 'won' : w === 'B' ? 'lost' : 'no one won');
  return `v1 ${word(winnerX)} → v2 ${word(winnerY)}`;
}

/**
 * Compare two versions of one bot against the same opponents on the same
 * seeds. Returns per-opponent duel totals for X and Y, the difference, and
 * the list of orders where the outcome changed between versions.
 * changedOrders entries: { seed, opponent, playing, orderIndex, size,
 * ceiling, winnerX, winnerY, bidX, bidY }.
 */
export function compareVersions(botX, botY, opponents, seeds) {
  const perOpponent = [];
  const changedOrders = [];
  let winsX = 0;
  let winsY = 0;
  let draws = 0;
  let totalX = 0;
  let totalY = 0;
  for (let k = 0; k < opponents.length; k++) {
    const opp = opponents[k];
    const seed = seeds[k % seeds.length];
    const logX = playDuel(botX, opp, seed);
    const logY = playDuel(botY, opp, seed);
    const scoreX = logX.totalA; // botX is always bot A in these duels
    const scoreY = logY.totalA;
    totalX += scoreX;
    totalY += scoreY;
    let resultX = 'D';
    let resultY = 'D';
    if (logX.winner === 'A') {
      resultX = 'W';
      winsX++;
    } else if (logX.winner === 'B') {
      resultX = 'L';
    } else {
      draws++;
    }
    if (logY.winner === 'A') {
      resultY = 'W';
      winsY++;
    } else if (logY.winner === 'B') {
      resultY = 'L';
    }
    perOpponent.push({
      opponent: opp.id, opponentName: opp.name, seed,
      scoreX, scoreY, diff: scoreY - scoreX, resultX, resultY,
      hashX: logX.hash, hashY: logY.hash,
    });
    // Which individual orders flipped? Compare the winner of each order
    // (seat A here is always the version under test).
    const recX = flatRecords(logX);
    const recY = flatRecords(logY);
    for (let i = 0; i < recX.length; i++) {
      const a = recX[i];
      const b = recY[i];
      if (a.winner !== b.winner) {
        changedOrders.push({
          seed, opponent: opp.id, opponentName: opp.name,
          playing: a.playing, orderIndex: a.orderIndex,
          size: a.size, ceiling: a.ceiling, cost: a.cost,
          bidX: a.bidA, bidY: b.bidA, oppBidX: a.bidB, oppBidY: b.bidB,
          winnerX: a.winner, winnerY: b.winner,
          note: flipNote(a.winner, b.winner),
        });
      }
    }
  }
  const verdict =
    totalY > totalX ? `${botY.name} is stronger (+${totalY - totalX} pts)` :
    totalX > totalY ? `${botX.name} is stronger (+${totalX - totalY} pts)` :
    'Versions are tied on total score';
  return {
    botX: botX.name, botY: botY.name,
    perOpponent, changedOrders,
    winsX, winsY, draws, totalX, totalY,
    totalDiff: totalY - totalX,
    verdict,
  };
}
