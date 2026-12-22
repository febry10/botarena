// BotArena built-in bots.
//
// THE BOT INTERFACE (see the Developer page in the app):
//   A bot is an object { id, name, color, blurb, decideBid(state, rng) }.
//   decideBid(state, rng) gets the visible state and gives back one hidden
//   integer bid, or null to pass:
//     state.order        { size, ceiling, cost }   // this order
//     state.capacityLeft // your remaining capacity units
//     state.ordersLeft   // orders left including this one
//     state.myScore      // your running score in this playing
//     state.oppScore     // opponent's running score in this playing
//     state.playing      // 1 or 2 (seats swap in playing 2)
//     state.orderIndex   // 0..29
//   rng is a seeded PRNG () => [0,1) — use it for any randomness so the duel
//   stays deterministic. A bid counts only when it is an integer above the
//   cost (3 points per capacity unit), at most the price ceiling, and the bot
//   has enough capacity left. The cheapest counting bid wins; equal bids go
//   to seat A (the first-listed bot).
//
// All four built-in bots are deterministic: same seed + same two bots =
// identical duel log.

/** Squeeze a bid into the counting range, or null when no counting bid exists. */
export function clampBid(raw, state) {
  const ord = state.order;
  if (ord.size > state.capacityLeft) return null;
  if (ord.ceiling <= ord.cost) return null; // nothing above cost fits
  const whole = Math.floor(raw);
  if (!Number.isFinite(whole)) return null;
  return Math.min(Math.max(whole, ord.cost + 1), ord.ceiling);
}

/** Sprint — bids low to win volume: always the cheapest legal bid. */
export const Sprint = {
  id: 'sprint', name: 'Sprint', color: '#2563eb',
  blurb: 'Always bids the cheapest legal price (cost + 1) on every order it can take. Wins lots of orders on thin margins.',
  decideBid(state) {
    const cheapest = state.order.cost + 1;
    return clampBid(cheapest, state);
  },
};

/** Marge — bids for margin: takes about 60% of the spread above cost. */
export const Marge = {
  id: 'marge', name: 'Marge', color: '#dc2626',
  blurb: 'Bids for margin: cost plus roughly 60% of the headroom to the ceiling. Fewer wins, fatter profit per win.',
  decideBid(state) {
    const headroom = state.order.ceiling - state.order.cost;
    const target = state.order.cost + 1 + Math.floor(headroom * 0.6);
    return clampBid(target, state);
  },
};

/**
 * Taktik — adapts to remaining capacity and orders left. When capacity is
 * scarce relative to the orders left it protects margin (bids high); when
 * capacity is plentiful it chases volume (bids low). Falls behind on score
 * and it gets more aggressive.
 */
export const Taktik = {
  id: 'taktik', name: 'Taktik', color: '#059669',
  blurb: 'Adapts: scarce capacity means high margin bids; plenty of capacity means low bids; behind on score means more aggressive.',
  decideBid(state) {
    const { order, capacityLeft, ordersLeft, myScore, oppScore } = state;
    const headroom = order.ceiling - order.cost;
    if (headroom <= 0 || order.size > capacityLeft) return null;
    // Capacity strain: units needed per remaining order on average.
    const strain = capacityLeft / Math.max(1, ordersLeft); // ~0.8 is exactly enough
    let portion;
    if (strain < 0.6) portion = 0.75; // scarce: protect margin
    else if (strain < 1.0) portion = 0.5; // tight: balanced
    else portion = 0.2; // plenty: chase volume
    if (myScore < oppScore - 10) portion = Math.max(0.1, portion - 0.25); // behind: push lower
    const target = order.cost + 1 + Math.floor(headroom * portion);
    return clampBid(target, state);
  },
};

/**
 * Zufall-fix — seeded pseudo-random bids. Uses the seeded rng the engine
 * hands it, so the same seed always replays the same "random" bids.
 */
export const ZufallFix = {
  id: 'zufall-fix', name: 'Zufall-fix', color: '#d97706',
  blurb: 'Seeded pseudo-random bids: picks a random legal price per order. Same seed gives the same bids, every time.',
  decideBid(state, rng) {
    const headroom = state.order.ceiling - state.order.cost;
    if (headroom <= 0 || state.order.size > state.capacityLeft) return null;
    const pick = state.order.cost + 1 + Math.floor(rng() * headroom);
    return clampBid(pick, state);
  },
};

/** All built-in bots, in display order. */
export const BUILTIN_BOTS = [Sprint, Marge, Taktik, ZufallFix];

/** Look a built-in bot up by id. */
export function botById(id) {
  return BUILTIN_BOTS.find((candidate) => candidate.id === id) ?? null;
}

// ---- Versioned variants for the Version comparison screen ----
// A "version" is a bot id plus a version number; v2 changes the bidding rule
// slightly. Comparing v1 vs v2 on the same seeds and opponents shows exactly
// which orders flipped.

export function versionedBot(baseId, version) {
  const base = botById(baseId);
  if (!base) throw new Error(`Unknown bot ${baseId}`);
  if (version === 1) {
    return { ...base, version: 1, name: `${base.name} v1`, id: `${base.id}-v1` };
  }
  if (baseId === 'sprint') {
    // Sprint v2: still cheap, but skips tiny orders (size 1) to save capacity
    // for bigger ones, and bids cost+2 when the spread is wide.
    return {
      ...base, id: 'sprint-v2', name: 'Sprint v2', version: 2,
      blurb: 'Sprint v2: skips size-1 orders, bids cost+2 on wide spreads.',
      decideBid(state) {
        if (state.order.size === 1 && state.ordersLeft > 5) return null;
        const headroom = state.order.ceiling - state.order.cost;
        const extra = headroom >= 12 ? 2 : 1;
        return clampBid(state.order.cost + extra, state);
      },
    };
  }
  if (baseId === 'marge') {
    // Marge v2: takes 45% of the spread instead of 60% — wins more, earns less.
    return {
      ...base, id: 'marge-v2', name: 'Marge v2', version: 2,
      blurb: 'Marge v2: takes 45% of the spread — more wins, thinner margin.',
      decideBid(state) {
        const headroom = state.order.ceiling - state.order.cost;
        const target = state.order.cost + 1 + Math.floor(headroom * 0.45);
        return clampBid(target, state);
      },
    };
  }
  if (baseId === 'taktik') {
    // Taktik v2: sharper pressure thresholds and a stronger comeback push.
    return {
      ...base, id: 'taktik-v2', name: 'Taktik v2', version: 2,
      blurb: 'Taktik v2: sharper capacity thresholds, stronger comeback.',
      decideBid(state) {
        const { order, capacityLeft, ordersLeft, myScore, oppScore } = state;
        const headroom = order.ceiling - order.cost;
        if (headroom <= 0 || order.size > capacityLeft) return null;
        const strain = capacityLeft / Math.max(1, ordersLeft);
        let portion;
        if (strain < 0.7) portion = 0.8;
        else if (strain < 1.1) portion = 0.45;
        else portion = 0.15;
        if (myScore < oppScore - 5) portion = Math.max(0.08, portion - 0.3);
        const target = order.cost + 1 + Math.floor(headroom * portion);
        return clampBid(target, state);
      },
    };
  }
  // Zufall-fix v2: same seeded randomness, but bids in the lower half only.
  return {
    ...base, id: 'zufall-fix-v2', name: 'Zufall-fix v2', version: 2,
    blurb: 'Zufall-fix v2: seeded random bids, lower half of the range only.',
    decideBid(state, rng) {
      const headroom = state.order.ceiling - state.order.cost;
      if (headroom <= 0 || state.order.size > state.capacityLeft) return null;
      const half = Math.max(1, Math.floor(headroom / 2));
      const pick = state.order.cost + 1 + Math.floor(rng() * half);
      return clampBid(pick, state);
    },
  };
}

/** The bots that have a v2 for comparison (every built-in does). */
export const VERSIONED_BASES = [
  'sprint',
  'marge',
  'taktik',
  'zufall-fix',
];
