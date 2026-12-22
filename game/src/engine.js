// BotArena duel engine — sealed-bid delivery-order duels.
//
// The fixed rules, also shown in the app's footer and on the Arena screen:
//  - A duel has exactly 30 delivery orders. Each order needs 1-5 capacity
//    units and pays at most 8-28 points (its price ceiling).
//  - Each bot starts with 24 capacity units per playing.
//  - On every order both bots see the order size, the price ceiling and
//    their own remaining capacity. Each submits one hidden integer bid, or
//    passes.
//  - A bid is valid only if it is above the bot's cost (3 points per
//    capacity unit) and not above the price ceiling, and the bot has enough
//    capacity left.
//  - The lowest valid bid wins the order. On equal bids the bot in seat A
//    (the first-listed bot) has priority — fixed for every order.
//  - The winner spends the capacity and earns its own bid minus its cost.
//  - An order with no valid bid goes to nobody.
//  - Every order sequence is played twice with the seats swapped. Each bot
//    starts EACH playing with 24 capacity. The higher total score wins the
//    duel; equal totals are a draw.
//
// Determinism: the same seed + the same two bots always produce exactly the
// same duel log (same orders, same bids, same log hash).

export const ORDERS_PER_DUEL = 30;
export const START_CAPACITY = 24;
export const COST_PER_UNIT = 3;
export const MIN_CEILING = 8;
export const MAX_CEILING = 28;
export const SEAT_PRIORITY = 'A'; // seat A (first-listed bot) wins equal bids

/** mulberry32 — small fast seeded PRNG. Returns a function () => [0, 1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function nextRandom() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a 32-bit hash of a string, returned as 8 lowercase hex digits. */
export function fnv1aHex(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** Build the 30 orders of a duel from a seed. Pure and deterministic. */
export function generateOrders(seed) {
  const rng = mulberry32(seed);
  const orders = [];
  for (let i = 0; i < ORDERS_PER_DUEL; i++) {
    const size = 1 + Math.floor(rng() * 5); // 1..5 capacity units
    const ceiling = MIN_CEILING + Math.floor(rng() * (MAX_CEILING - MIN_CEILING + 1)); // 8..28
    orders.push({ index: i, size, ceiling, cost: COST_PER_UNIT * size });
  }
  return orders;
}

/**
 * Is a bid valid? It must be an integer, above cost, at most the ceiling,
 * and the bot must have enough capacity left for the order size.
 */
export function isValidBid(bid, order, capacityLeft) {
  if (bid === null || bid === undefined) return false;
  if (!Number.isInteger(bid)) return false;
  if (bid <= order.cost) return false;
  if (bid > order.ceiling) return false;
  if (order.size > capacityLeft) return false;
  return true;
}

/** One sentence saying why a bid is not valid (for the replay "why" panel). */
function invalidWhy(bid, order, capacityLeft) {
  if (bid === null || bid === undefined) return 'passed';
  if (bid <= order.cost) return `at/below cost ${order.cost}`;
  if (bid > order.ceiling) return `above ceiling ${order.ceiling}`;
  return `needs ${order.size} capacity, has ${capacityLeft}`;
}

/** Decide one order. Returns the per-order record with a human-readable why. */
export function decideOrder(order, bidA, bidB, capA, capB, playing) {
  const validA = isValidBid(bidA, order, capA);
  const validB = isValidBid(bidB, order, capB);
  let winner = null; // 'A' | 'B' | null
  let reason = '';
  if (validA && validB) {
    if (bidA < bidB) { winner = 'A'; reason = `Lowest valid bid wins (${bidA} < ${bidB}).`; }
    else if (bidB < bidA) { winner = 'B'; reason = `Lowest valid bid wins (${bidB} < ${bidA}).`; }
    else { winner = 'A'; reason = `Equal bids ${bidA} = ${bidB} — seat A has fixed priority.`; }
  } else if (validA) {
    winner = 'A';
    reason = `seat B's bid ${bidB === null ? 'PASS' : bidB} is invalid (${invalidWhy(bidB, order, capB)}), so seat A wins unopposed.`;
  } else if (validB) {
    winner = 'B';
    reason = `seat A's bid ${bidA === null ? 'PASS' : bidA} is invalid (${invalidWhy(bidA, order, capA)}), so seat B wins unopposed.`;
  } else {
    reason = `No valid bid — order goes to nobody (seat A ${bidA === null ? 'passed' : `bid ${bidA}`}, seat B ${bidB === null ? 'passed' : `bid ${bidB}`}; cost ${order.cost}, ceiling ${order.ceiling}).`;
  }
  const winBid = winner === 'A' ? bidA : winner === 'B' ? bidB : null;
  const profit = winner === null ? 0 : winBid - order.cost;
  return {
    playing, orderIndex: order.index, size: order.size, ceiling: order.ceiling,
    cost: order.cost, bidA, bidB, validA, validB, winner, winBid, profit,
    capABefore: capA, capBBefore: capB,
    capAAfter: winner === 'A' ? capA - order.size : capA,
    capBAfter: winner === 'B' ? capB - order.size : capB,
    reason,
  };
}

/** Small string hash used to decorrelate per-bot RNG streams. */
export function hashName(name) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (Math.imul(h, 31) + name.charCodeAt(i)) >>> 0;
  return h;
}

/**
 * Play one full duel: the same 30 orders twice, seats swapped in playing 2.
 * botA / botB are bot objects { id, name, decideBid(state, rng) }.
 * Returns the full duel log (JSON-serialisable).
 */
export function playDuel(botA, botB, seed) {
  const orders = generateOrders(seed);
  const plays = [];
  let totalA = 0;
  let totalB = 0;
  for (let p = 0; p < 2; p++) {
    const seatA = p === 0 ? botA : botB; // seat A in this playing
    const seatB = p === 0 ? botB : botA;
    let capA = START_CAPACITY;
    let capB = START_CAPACITY;
    let scoreA = 0;
    let scoreB = 0;
    const records = [];
    for (let i = 0; i < orders.length; i++) {
      const order = orders[i];
      const ordersLeft = ORDERS_PER_DUEL - i;
      // Each bot gets its own seeded RNG so a random bot is deterministic
      // and independent of the opponent's draws.
      const rngA = mulberry32((seed ^ 0x9e3779b9 ^ Math.imul(i + 1, 2654435761) ^ hashName(seatA.id)) >>> 0);
      const rngB = mulberry32((seed ^ 0x85ebca6b ^ Math.imul(i + 1, 2654435761) ^ hashName(seatB.id)) >>> 0);
      const stateA = { order, capacityLeft: capA, ordersLeft, myScore: scoreA, oppScore: scoreB, playing: p + 1, orderIndex: i };
      const stateB = { order, capacityLeft: capB, ordersLeft, myScore: scoreB, oppScore: scoreA, playing: p + 1, orderIndex: i };
      const bidA = seatA.decideBid(stateA, rngA);
      const bidB = seatB.decideBid(stateB, rngB);
      const rec = decideOrder(order, bidA, bidB, capA, capB, p + 1);
      // Name the seats in the explanation, so "seat A" reads as the bot
      // actually sitting there in this playing (seats swap in playing 2).
      rec.reason = rec.reason.replaceAll('seat A', seatA.name).replaceAll('seat B', seatB.name);
      rec.seatA = seatA.id;
      rec.seatB = seatB.id;
      capA = rec.capAAfter;
      capB = rec.capBAfter;
      scoreA += rec.winner === 'A' ? rec.profit : 0;
      scoreB += rec.winner === 'B' ? rec.profit : 0;
      rec.scoreAAfter = scoreA;
      rec.scoreBAfter = scoreB;
      records.push(rec);
    }
    // Scores of the first-listed bots (botA / botB) in this playing.
    const playingScoreA = p === 0 ? scoreA : scoreB;
    const playingScoreB = p === 0 ? scoreB : scoreA;
    totalA += playingScoreA;
    totalB += playingScoreB;
    plays.push({
      playing: p + 1, seatA: seatA.id, seatB: seatB.id,
      scoreSeatA: scoreA, scoreSeatB: scoreB,
      scoreBotA: playingScoreA, scoreBotB: playingScoreB, records,
    });
  }
  const winner = totalA > totalB ? 'A' : totalB > totalA ? 'B' : null;
  const log = {
    kind: 'botarena-duel-log', version: 1, seed,
    botA: botA.id, botB: botB.id,
    botAName: botA.name, botBName: botB.name,
    orders: orders.map((o) => ({ size: o.size, ceiling: o.ceiling, cost: o.cost })),
    plays,
    totalA, totalB, winner,
    result: winner === null ? 'draw' : winner === 'A' ? `${botA.name} wins` : `${botB.name} wins`,
  };
  log.hash = fnv1aHex(JSON.stringify([log.seed, log.botA, log.botB, log.orders, log.plays]));
  return log;
}

/** Flatten a duel log into one ordered list of 60 order records (playing 1 then 2). */
export function flatRecords(log) {
  return [...log.plays[0].records, ...log.plays[1].records];
}

/** Export a duel log as pretty JSON text (developer page). */
export function exportDuelLog(log) {
  return JSON.stringify(log, null, 2);
}

/** Import a duel log from JSON text. Throws on bad input; returns the log. */
export function importDuelLog(text) {
  const log = JSON.parse(text);
  if (!log || log.kind !== 'botarena-duel-log' || !Array.isArray(log.plays) || log.plays.length !== 2) {
    throw new Error('Not a BotArena duel log (kind must be botarena-duel-log with 2 playings).');
  }
  if (!Number.isInteger(log.seed) || !Array.isArray(log.orders) || log.orders.length !== ORDERS_PER_DUEL) {
    throw new Error('Duel log is incomplete: seed or 30 orders missing.');
  }
  return log;
}
