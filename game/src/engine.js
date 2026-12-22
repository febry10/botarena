// BotArena — the sealed-bid duel engine.
//
// How a duel works (the same rules the app shows on the Arena screen):
//   * Thirty delivery orders per playing. Every order needs between one and
//     five capacity units and pays no more than 8-28 points.
//   * Each side begins a playing with 24 capacity units.
//   * For each order both bots see the size, the ceiling and their own
//     remaining capacity, then each hides one integer bid — or passes.
//   * A bid counts only when it beats the bot's cost (3 points per unit),
//     stays at or under the ceiling, and the bot still holds enough
//     capacity for the order.
//   * The cheapest counting bid takes the order. If both bids match, the
//     bot in seat A (listed first) takes it — the same seat every order.
//   * The taker spends the capacity and banks its bid less its cost.
//   * An order nobody bids on validly goes to no one.
//   * The same thirty orders run twice, seats swapped the second time, each
//     bot starting each playing at 24 capacity. Higher total wins the duel;
//     level totals are a draw.
//
// Replays are exact: one seed plus the same two bots always yields the
// identical duel log (identical orders, bids and log hash).

export const ORDERS_PER_DUEL = 30; // orders in a single playing
export const START_CAPACITY = 24; // capacity units each bot starts a playing with
export const COST_PER_UNIT = 3; // points of cost per capacity unit
export const MIN_CEILING = 8; // lowest price ceiling an order can carry
export const MAX_CEILING = 28; // highest price ceiling an order can carry
export const SEAT_PRIORITY = 'A'; // equal bids always go to seat A, the first-listed bot

/** mulberry32 — a tiny seeded generator. Gives back () => a number in [0, 1). */
export function mulberry32(seed) {
  let state = seed >>> 0;
  return function draw() {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a over a string, 32-bit, as eight lowercase hex digits. */
export function fnv1aHex(text) {
  let hash = 0x811c9dc5;
  for (let pos = 0; pos < text.length; pos++) {
    hash ^= text.charCodeAt(pos);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** Build the duel's thirty orders from a seed. Pure; the same seed repeats them. */
export function generateOrders(seed) {
  const draw = mulberry32(seed);
  const list = [];
  for (let n = 0; n < ORDERS_PER_DUEL; n++) {
    const size = 1 + Math.floor(draw() * 5); // 1..5 capacity units
    const ceiling = MIN_CEILING + Math.floor(draw() * (MAX_CEILING - MIN_CEILING + 1)); // 8..28
    list.push({ index: n, size, ceiling, cost: COST_PER_UNIT * size });
  }
  return list;
}

/**
 * Does a bid count? It has to be a whole number, above the cost, no higher
 * than the ceiling, and the bot needs the capacity for the order's size.
 */
export function isValidBid(bid, order, capacityLeft) {
  return (
    bid !== null &&
    bid !== undefined &&
    Number.isInteger(bid) &&
    bid > order.cost &&
    bid <= order.ceiling &&
    order.size <= capacityLeft
  );
}

/** One short phrase for why a bid does not count (shown in the replay "why" panel). */
function whyInvalid(bid, ord, capacityLeft) {
  if (bid === null || bid === undefined) return 'passed';
  if (bid <= ord.cost) return `at/below cost ${ord.cost}`;
  if (bid > ord.ceiling) return `above ceiling ${ord.ceiling}`;
  return `needs ${ord.size} capacity, has ${capacityLeft}`;
}

const MSG_LOWEST = (low, high) => `Lowest valid bid wins (${low} < ${high}).`;
const MSG_TIED = (amount) => `Equal bids ${amount} = ${amount} — seat A has fixed priority.`;
const MSG_SOLO = (loserSeat, shown, why, winnerSeat) =>
  `seat ${loserSeat}'s bid ${shown} is invalid (${why}), so seat ${winnerSeat} wins unopposed.`;
const MSG_NONE = (aShown, bShown, ord) =>
  `No valid bid — order goes to nobody (seat A ${aShown}, seat B ${bShown}; cost ${ord.cost}, ceiling ${ord.ceiling}).`;

/** Settle a single order. Hands back the per-order record plus a plain-language why. */
export function decideOrder(order, bidA, bidB, capA, capB, playing) {
  const okA = isValidBid(bidA, order, capA);
  const okB = isValidBid(bidB, order, capB);
  const shownA = bidA === null ? 'passed' : `bid ${bidA}`;
  const shownB = bidB === null ? 'passed' : `bid ${bidB}`;
  let winner = null; // 'A' | 'B' | null
  let reason = '';
  if (okA && okB) {
    if (bidA < bidB) {
      winner = 'A';
      reason = MSG_LOWEST(bidA, bidB);
    } else if (bidB < bidA) {
      winner = 'B';
      reason = MSG_LOWEST(bidB, bidA);
    } else {
      winner = 'A';
      reason = MSG_TIED(bidA);
    }
  } else if (okA) {
    winner = 'A';
    reason = MSG_SOLO('B', bidB === null ? 'PASS' : bidB, whyInvalid(bidB, order, capB), 'A');
  } else if (okB) {
    winner = 'B';
    reason = MSG_SOLO('A', bidA === null ? 'PASS' : bidA, whyInvalid(bidA, order, capA), 'B');
  } else {
    reason = MSG_NONE(shownA, shownB, order);
  }
  const taken = winner === 'A' ? bidA : winner === 'B' ? bidB : null;
  const earned = winner === null ? 0 : taken - order.cost;
  return {
    playing, orderIndex: order.index, size: order.size, ceiling: order.ceiling,
    cost: order.cost, bidA, bidB, validA: okA, validB: okB, winner, winBid: taken, profit: earned,
    capABefore: capA, capBBefore: capB,
    capAAfter: winner === 'A' ? capA - order.size : capA,
    capBAfter: winner === 'B' ? capB - order.size : capB,
    reason,
  };
}

/** Small string hash that spreads per-bot RNG streams apart. */
export function hashName(name) {
  let acc = 0;
  for (let pos = 0; pos < name.length; pos++) {
    acc = (Math.imul(acc, 31) + name.charCodeAt(pos)) >>> 0;
  }
  return acc;
}

/**
 * Play one playing: the same order list once, with fixed seats.
 * Returns the records plus the two seat scores for this playing.
 */
function runPlaying(first, second, orders, seed, playingNo) {
  let leftFirst = START_CAPACITY;
  let leftSecond = START_CAPACITY;
  let scoreFirst = 0;
  let scoreSecond = 0;
  const records = [];
  for (let i = 0; i < orders.length; i++) {
    const ord = orders[i];
    const remaining = ORDERS_PER_DUEL - i;
    // Each bot draws from its own seeded stream, so a random bot replays
    // exactly and never depends on how much the opponent draws.
    const drawFirst = mulberry32((seed ^ 0x9e3779b9 ^ Math.imul(i + 1, 2654435761) ^ hashName(first.id)) >>> 0);
    const drawSecond = mulberry32((seed ^ 0x85ebca6b ^ Math.imul(i + 1, 2654435761) ^ hashName(second.id)) >>> 0);
    const viewFirst = { order: ord, capacityLeft: leftFirst, ordersLeft: remaining, myScore: scoreFirst, oppScore: scoreSecond, playing: playingNo, orderIndex: i };
    const viewSecond = { order: ord, capacityLeft: leftSecond, ordersLeft: remaining, myScore: scoreSecond, oppScore: scoreFirst, playing: playingNo, orderIndex: i };
    const bidFirst = first.decideBid(viewFirst, drawFirst);
    const bidSecond = second.decideBid(viewSecond, drawSecond);
    const entry = decideOrder(ord, bidFirst, bidSecond, leftFirst, leftSecond, playingNo);
    // Name the seats in the explanation, so "seat A" reads as the bot
    // actually sitting there in this playing (seats swap in playing 2).
    entry.reason = entry.reason.replaceAll('seat A', first.name).replaceAll('seat B', second.name);
    entry.seatA = first.id;
    entry.seatB = second.id;
    leftFirst = entry.capAAfter;
    leftSecond = entry.capBAfter;
    scoreFirst += entry.winner === 'A' ? entry.profit : 0;
    scoreSecond += entry.winner === 'B' ? entry.profit : 0;
    entry.scoreAAfter = scoreFirst;
    entry.scoreBAfter = scoreSecond;
    records.push(entry);
  }
  return { records, scoreFirst, scoreSecond };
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
    const first = p === 0 ? botA : botB; // the bot sitting in seat A here
    const second = p === 0 ? botB : botA;
    const outcome = runPlaying(first, second, orders, seed, p + 1);
    // Scores of the first-listed bots (botA / botB) in this playing.
    const scoreForA = p === 0 ? outcome.scoreFirst : outcome.scoreSecond;
    const scoreForB = p === 0 ? outcome.scoreSecond : outcome.scoreFirst;
    totalA += scoreForA;
    totalB += scoreForB;
    plays.push({
      playing: p + 1, seatA: first.id, seatB: second.id,
      scoreSeatA: outcome.scoreFirst, scoreSeatB: outcome.scoreSecond,
      scoreBotA: scoreForA, scoreBotB: scoreForB, records: outcome.records,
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
  return log.plays.flatMap((p) => p.records);
}

/** Export a duel log as pretty JSON text (developer page). */
export function exportDuelLog(log) {
  const text = JSON.stringify(log, null, 2);
  return text;
}

/** Import a duel log from JSON text. Throws on bad input; returns the log. */
export function importDuelLog(text) {
  const wrongKind = 'Not a BotArena duel log (kind must be botarena-duel-log with 2 playings).';
  const incomplete = 'Duel log is incomplete: seed or 30 orders missing.';
  const log = JSON.parse(text);
  const shapeOk = log && log.kind === 'botarena-duel-log' && Array.isArray(log.plays) && log.plays.length === 2;
  if (!shapeOk) throw new Error(wrongKind);
  const hasAll = Number.isInteger(log.seed) && Array.isArray(log.orders) && log.orders.length === ORDERS_PER_DUEL;
  if (!hasAll) throw new Error(incomplete);
  return log;
}
