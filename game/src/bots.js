// BotArena built-in bots.
//
// THE BOT INTERFACE (see the Developer page in the app):
//   A bot is an object { id, name, color, blurb, decideBid(state, rng) }.
//   decideBid(state, rng) receives the visible state and returns one hidden
//   integer bid, or null to pass:
//     state.order        { size, ceiling, cost }   // this order
//     state.capacityLeft // your remaining capacity units
//     state.ordersLeft   // orders left including this one
//     state.myScore      // your running score in this playing
//     state.oppScore     // opponent's running score in this playing
//     state.playing      // 1 or 2 (seats swap in playing 2)
//     state.orderIndex   // 0..29
//   rng is a seeded PRNG () => [0,1) — use it for any randomness so the duel
//   stays deterministic. A bid is valid only if it is an integer above the
//   cost (3 points per capacity unit), at most the price ceiling, and the bot
//   has enough capacity left. The lowest valid bid wins; equal bids go to
//   seat A (the first-listed bot).
//
// All four built-in bots are deterministic: same seed + same two bots =
// identical duel log.

/** Clamp a bid into the valid range, or null when no valid bid exists. */
export function clampBid(raw, state) {
  const { order, capacityLeft } = state;
  if (order.size > capacityLeft) return null;
  if (order.ceiling <= order.cost) return null; // nothing above cost fits
  const bid = Math.floor(raw);
  if (!Number.isFinite(bid)) return null;
  return Math.min(Math.max(bid, order.cost + 1), order.ceiling);
}

/** Sprint — bids low to win volume: always the cheapest legal bid. */
export const Sprint = {
  id: 'sprint', name: 'Sprint', color: '#2563eb',
  blurb: 'Bids the lowest legal price (cost + 1) on every order it can take. Wins volume, earns thin margins.',
  decideBid(state) {
    return clampBid(state.order.cost + 1, state);
  },
};

/** Marge — bids for margin: takes about 60% of the spread above cost. */
export const Marge = {
  id: 'marge', name: 'Marge', color: '#dc2626',
  blurb: 'Bids for margin: cost plus ~60% of the headroom to the ceiling. Fewer wins, fatter profit per win.',
  decideBid(state) {
    const spread = state.order.ceiling - state.order.cost;
    return clampBid(state.order.cost + 1 + Math.floor(spread * 0.6), state);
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
  blurb: 'Adapts: scarce capacity → high margin bids; plenty of capacity → low bids; behind on score → more aggressive.',
  decideBid(state) {
    const { order, capacityLeft, ordersLeft, myScore, oppScore } = state;
    const spread = order.ceiling - order.cost;
    if (spread <= 0 || order.size > capacityLeft) return null;
    // Capacity pressure: units needed per remaining order on average.
    const pressure = capacityLeft / Math.max(1, ordersLeft); // ~0.8 is exactly enough
    let share;
    if (pressure < 0.6) share = 0.75; // scarce: protect margin
    else if (pressure < 1.0) share = 0.5; // tight: balanced
    else share = 0.2; // plenty: chase volume
    if (myScore < oppScore - 10) share = Math.max(0.1, share - 0.25); // behind: push lower
    return clampBid(order.cost + 1 + Math.floor(spread * share), state);
  },
};

/**
 * Zufall-fix — seeded pseudo-random bids. Uses the seeded rng the engine
 * hands it, so the same seed always replays the same "random" bids.
 */
export const ZufallFix = {
  id: 'zufall-fix', name: 'Zufall-fix', color: '#d97706',
  blurb: 'Seeded pseudo-random bids: picks a random legal price per order. Same seed → same bids, every time.',
  decideBid(state, rng) {
    const spread = state.order.ceiling - state.order.cost;
    if (spread <= 0 || state.order.size > state.capacityLeft) return null;
    const pick = state.order.cost + 1 + Math.floor(rng() * spread);
    return clampBid(pick, state);
  },
};

/** All built-in bots, in display order. */
export const BUILTIN_BOTS = [Sprint, Marge, Taktik, ZufallFix];

/** Look a built-in bot up by id. */
export function botById(id) {
  return BUILTIN_BOTS.find((b) => b.id === id) ?? null;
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
      ...base, version: 2, id: 'sprint-v2', name: 'Sprint v2',
      blurb: 'Sprint v2: skips size-1 orders, bids cost+2 on wide spreads.',
      decideBid(state) {
        if (state.order.size === 1 && state.ordersLeft > 5) return null;
        const spread = state.order.ceiling - state.order.cost;
        return clampBid(state.order.cost + (spread >= 12 ? 2 : 1), state);
      },
    };
  }
  if (baseId === 'marge') {
    // Marge v2: takes 45% of the spread instead of 60% — wins more, earns less.
    return {
      ...base, version: 2, id: 'marge-v2', name: 'Marge v2',
      blurb: 'Marge v2: takes 45% of the spread — more wins, thinner margin.',
      decideBid(state) {
        const spread = state.order.ceiling - state.order.cost;
        return clampBid(state.order.cost + 1 + Math.floor(spread * 0.45), state);
      },
    };
  }
  if (baseId === 'taktik') {
    // Taktik v2: sharper pressure thresholds and a stronger comeback push.
    return {
      ...base, version: 2, id: 'taktik-v2', name: 'Taktik v2',
      blurb: 'Taktik v2: sharper capacity thresholds, stronger comeback.',
      decideBid(state) {
        const { order, capacityLeft, ordersLeft, myScore, oppScore } = state;
        const spread = order.ceiling - order.cost;
        if (spread <= 0 || order.size > capacityLeft) return null;
        const pressure = capacityLeft / Math.max(1, ordersLeft);
        let share;
        if (pressure < 0.7) share = 0.8;
        else if (pressure < 1.1) share = 0.45;
        else share = 0.15;
        if (myScore < oppScore - 5) share = Math.max(0.08, share - 0.3);
        return clampBid(order.cost + 1 + Math.floor(spread * share), state);
      },
    };
  }
  // Zufall-fix v2: same seeded randomness, but bids in the lower half only.
  return {
    ...base, version: 2, id: 'zufall-fix-v2', name: 'Zufall-fix v2',
    blurb: 'Zufall-fix v2: seeded random bids, lower half of the range only.',
    decideBid(state, rng) {
      const spread = state.order.ceiling - state.order.cost;
      if (spread <= 0 || state.order.size > state.capacityLeft) return null;
      const pick = state.order.cost + 1 + Math.floor(rng() * Math.max(1, Math.floor(spread / 2)));
      return clampBid(pick, state);
    },
  };
}

/** The bots that have a v2 for comparison (every built-in does). */
export const VERSIONED_BASES = ['sprint', 'marge', 'taktik', 'zufall-fix'];
