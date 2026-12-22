// BotArena app — five screens driven by the real duel engine:
//  1. Arena (live duel)   2. Replay   3. Leaderboard   4. Version comparison
//  5. Developer page (bot interface + duel-log export/import).
// Screenshot mode: open with ?shot=1..4 to render a fixed, deterministic
// screen state for capture (arena / replay / leaderboard / compare).

import { playDuel, flatRecords, exportDuelLog, importDuelLog, START_CAPACITY, COST_PER_UNIT, ORDERS_PER_DUEL } from './engine.js';
import { BUILTIN_BOTS, botById, clampBid, versionedBot, VERSIONED_BASES } from './bots.js';
import { runRoundRobin, compareVersions } from './league.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- state ----------
const state = {
  log: null,            // current duel log
  cursor: 0,            // orders played so far (0..60)
  playing: false,
  timer: null,
  screen: 'arena',
  customBots: [],       // user-added bots (template-based, no code eval)
  compareResult: null,
  leagueRows: null,
};

function allBots() { return [...BUILTIN_BOTS, ...state.customBots]; }

// ---------- snapshots: score/capacity after each of the 60 records ----------
// Score and capacity are tracked per first-listed bot (bot A / bot B), not
// per seat: in playing 2 the seats are swapped, so a seat-A win there is a
// bot-B win. Capacity resets to 24 at the start of playing 2.
function buildSnapshots(log) {
  const snaps = [{ scoreA: 0, scoreB: 0, capA: START_CAPACITY, capB: START_CAPACITY }];
  let scoreA = 0, scoreB = 0, capA = START_CAPACITY, capB = START_CAPACITY;
  for (const rec of flatRecords(log)) {
    if (rec.playing === 2 && rec.orderIndex === 0) { capA = START_CAPACITY; capB = START_CAPACITY; }
    const seatAIsBotA = rec.playing === 1;
    if (rec.winner === 'A') {
      if (seatAIsBotA) { scoreA += rec.profit; capA = rec.capAAfter; }
      else { scoreB += rec.profit; capB = rec.capAAfter; }
    } else if (rec.winner === 'B') {
      if (seatAIsBotA) { scoreB += rec.profit; capB = rec.capBAfter; }
      else { scoreA += rec.profit; capA = rec.capBAfter; }
    }
    snaps.push({ scoreA, scoreB, capA, capB });
  }
  return snaps;
}

// ---------- navigation ----------
function showScreen(name) {
  state.screen = name;
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === `screen-${name}`));
  document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('active', b.dataset.screen === name));
}
document.querySelectorAll('nav button').forEach((b) => b.addEventListener('click', () => showScreen(b.dataset.screen)));

// ---------- arena / replay shared rendering ----------
function seedBarHTML(log) {
  return `<div class="seedbar">
    <div class="item"><span class="lbl">SEED</span><b>${log.seed}</b></div>
    <div class="item"><span class="lbl">DUEL-LOG HASH</span><b>${log.hash}</b></div>
    <div class="item"><span class="lbl">DUEL</span><b style="font-size:26px">${esc(log.botAName)} vs ${esc(log.botBName)}</b></div>
  </div>`;
}

function scoreboardHTML(log, snap, cursor) {
  const botA = botById(log.botA) ?? state.customBots.find((b) => b.id === log.botA);
  const botB = botById(log.botB) ?? state.customBots.find((b) => b.id === log.botB);
  const colorA = botA?.color ?? '#888';
  const colorB = botB?.color ?? '#888';
  const done = cursor >= 60;
  const badgeA = done && log.totalA > log.totalB ? '<span class="winner-badge">WINNER</span>' : '';
  const badgeB = done && log.totalB > log.totalA ? '<span class="winner-badge">WINNER</span>' : '';
  const badgeDraw = done && log.totalA === log.totalB ? '<span class="winner-badge">DRAW</span>' : '';
  return `<div class="scoreboard">
    <div class="scorecard" style="border-color:${colorA}">
      <div class="name"><span class="dot" style="background:${colorA}"></span>${esc(log.botAName)}${badgeA}</div>
      <div class="pts" style="color:${colorA}">${snap.scoreA} pts</div>
      <div class="cap">Capacity left: ${snap.capA} / ${START_CAPACITY}</div>
      <div class="capbar"><div style="width:${(snap.capA / START_CAPACITY) * 100}%;background:${colorA}"></div></div>
    </div>
    <div class="vs">VS ${badgeDraw}</div>
    <div class="scorecard" style="border-color:${colorB}">
      <div class="name"><span class="dot" style="background:${colorB}"></span>${esc(log.botBName)}${badgeB}</div>
      <div class="pts" style="color:${colorB}">${snap.scoreB} pts</div>
      <div class="cap">Capacity left: ${snap.capB} / ${START_CAPACITY}</div>
      <div class="capbar"><div style="width:${(snap.capB / START_CAPACITY) * 100}%;background:${colorB}"></div></div>
    </div>
  </div>`;
}

function orderTableHTML(log, cursor, playingFilter) {
  const records = flatRecords(log);
  const rows = records.filter((r) => r.playing === playingFilter);
  const playedInPlaying = Math.max(0, Math.min(ORDERS_PER_DUEL, cursor - (playingFilter - 1) * ORDERS_PER_DUEL));
  let html = `<table><thead><tr><th>#</th><th class="num">Size</th><th class="num">Ceiling</th><th class="num">Cost</th>
    <th class="num">Bid ${esc(log.botAName)}</th><th class="num">Bid ${esc(log.botBName)}</th>
    <th>Winner</th><th class="num">Profit</th><th class="num">Cap A</th><th class="num">Cap B</th></tr></thead><tbody>`;
  rows.forEach((rec, i) => {
    const played = i < playedInPlaying;
    const isCurrent = played && i === playedInPlaying - 1;
    // Bids are shown from the point of view of the first-listed bot (bot A):
    // playing 1 seat A = bot A; playing 2 seat A = bot B, so swap.
    const bidBotA = rec.playing === 1 ? rec.bidA : rec.bidB;
    const bidBotB = rec.playing === 1 ? rec.bidB : rec.bidA;
    const fmtBid = (b) => (b === null || b === undefined ? '<span class="pass">PASS</span>' : String(b));
    const winCell = !played ? '<td class="winNone">—</td>'
      : rec.winner === null ? '<td class="winNone">nobody</td>'
      : (rec.winner === 'A') === (rec.playing === 1)
        ? `<td class="winA">${esc(log.botAName)}</td>` : `<td class="winB">${esc(log.botBName)}</td>`;
    const capA = rec.playing === 1 ? rec.capAAfter : rec.capBAfter;
    const capB = rec.playing === 1 ? rec.capBAfter : rec.capAAfter;
    html += `<tr class="${isCurrent ? 'current' : ''}" style="${played ? '' : 'opacity:.45'}">
      <td>${rec.orderIndex + 1}</td><td class="num">${rec.size}</td><td class="num">${rec.ceiling}</td>
      <td class="num">${rec.cost}</td>
      <td class="num">${played ? fmtBid(bidBotA) : '—'}</td>
      <td class="num">${played ? fmtBid(bidBotB) : '—'}</td>
      ${winCell}
      <td class="num">${played ? (rec.winner === null ? 0 : `+${rec.profit}`) : '—'}</td>
      <td class="num">${played ? capA : '—'}</td><td class="num">${played ? capB : '—'}</td></tr>`;
  });
  return html + '</tbody></table>';
}

function renderArena() {
  const log = state.log;
  if (!log) { $('arena-body').innerHTML = '<p class="muted">Pick two bots and a seed, then press <b>Start duel</b>.</p>'; return; }
  const snaps = buildSnapshots(log);
  const snap = snaps[state.cursor];
  const playing = state.cursor >= ORDERS_PER_DUEL ? 2 : 1;
  const recs = flatRecords(log);
  const current = state.cursor > 0 && state.cursor <= 60 ? recs[state.cursor - 1] : null;
  $('arena-body').innerHTML = seedBarHTML(log) + scoreboardHTML(log, snap, state.cursor) + `
    <div class="progress"><div style="width:${(state.cursor / 60) * 100}%"></div></div>
    <div class="controls">
      <button id="btn-play" class="big">${state.playing ? '⏸ Pause' : '▶ Play'}</button>
      <button id="btn-back" class="ghost">◀ Step back</button>
      <button id="btn-fwd" class="ghost">Step ▶</button>
      <button id="btn-restart" class="ghost">↺ Restart</button>
      <span class="pos">Order ${Math.min(state.cursor, 60)} / 60 · Playing ${playing} of 2</span>
    </div>
    ${current ? `<div class="why"><b>Order ${current.orderIndex + 1} (playing ${current.playing}):</b> ${esc(current.reason)}</div>` : ''}
    <div class="row"><div class="grow"><h3>Playing 1 — seats as listed</h3>${orderTableHTML(log, state.cursor, 1)}</div></div>
    <div class="row"><div class="grow"><h3>Playing 2 — seats swapped</h3>${orderTableHTML(log, state.cursor, 2)}</div></div>
    <p class="rules">Rules: 30 orders per playing · each bot starts with ${START_CAPACITY} capacity · cost ${COST_PER_UNIT} pts per unit ·
    bid must be &gt; cost and ≤ ceiling · lowest valid bid wins · equal bids → seat A (${esc(log.botAName)} in playing 1) has priority ·
    winner earns bid − cost · no valid bid → nobody · higher total over both playings wins.</p>`;
  $('btn-play').addEventListener('click', togglePlay);
  $('btn-back').addEventListener('click', () => stepTo(state.cursor - 1));
  $('btn-fwd').addEventListener('click', () => stepTo(state.cursor + 1));
  $('btn-restart').addEventListener('click', () => stepTo(0));
  $('arena-status').textContent = state.cursor >= 60
    ? `Duel finished: ${log.result} — ${log.botAName} ${log.totalA} vs ${log.totalB} ${log.botBName}.`
    : `Duel in progress: ${state.cursor} of 60 orders played.`;
}

function stepTo(n) {
  state.cursor = Math.max(0, Math.min(60, n));
  if (state.cursor >= 60) pause();
  renderArena();
  renderReplay();
}

function togglePlay() {
  if (state.playing) { pause(); renderArena(); return; }
  if (state.cursor >= 60) state.cursor = 0;
  state.playing = true;
  state.timer = setInterval(() => {
    if (state.cursor >= 60) { pause(); renderArena(); return; }
    state.cursor++;
    renderArena();
    if (state.screen === 'replay') renderReplay();
  }, 650);
  renderArena();
}
function pause() {
  state.playing = false;
  if (state.timer) { clearInterval(state.timer); state.timer = null; }
}

// ---------- replay ----------
function renderReplay() {
  const log = state.log;
  if (!log) { $('replay-body').innerHTML = '<p class="muted">Load a duel first (start one in the Arena, or import a duel log on the Developer page).</p>'; return; }
  const snaps = buildSnapshots(log);
  const snap = snaps[state.cursor];
  const recs = flatRecords(log);
  const current = state.cursor > 0 ? recs[state.cursor - 1] : null;
  const next = state.cursor < 60 ? recs[state.cursor] : null;
  $('replay-body').innerHTML = seedBarHTML(log) + scoreboardHTML(log, snap, state.cursor) + `
    <div class="progress"><div style="width:${(state.cursor / 60) * 100}%"></div></div>
    <div class="controls">
      <button id="btn-rback" class="ghost">◀ Step back</button>
      <button id="btn-rfwd" class="ghost big">Step forward ▶</button>
      <button id="btn-rstart" class="ghost">↺ To start</button>
      <span class="pos">Order ${state.cursor} / 60${current ? ` · playing ${current.playing}, order ${current.orderIndex + 1}` : ''}</span>
    </div>
    ${current ? `<div class="why"><b>Why order ${current.orderIndex + 1} (playing ${current.playing}) went the way it did:</b><br>
      Size ${current.size} · ceiling ${current.ceiling} · cost ${current.cost}.<br>
      ${esc(log.botAName)} bid <b>${current.playing === 1 ? fmtBidPlain(current.bidA) : fmtBidPlain(current.bidB)}</b> ·
      ${esc(log.botBName)} bid <b>${current.playing === 1 ? fmtBidPlain(current.bidB) : fmtBidPlain(current.bidA)}</b>.<br>
      ${esc(current.reason)} ${current.winner === null ? '' : `Winner earns +${current.profit} pts and spends ${current.size} capacity.`}</div>`
      : `<div class="why">Step forward to play the duel order by order. Every step shows exactly why the order was won, lost, or went to nobody.</div>`}
    ${next ? `<p class="muted">Next: order ${next.orderIndex + 1} of playing ${next.playing} — size ${next.size}, ceiling ${next.ceiling}, cost ${next.cost}.</p>` : '<p class="muted">Duel complete.</p>'}
    <div class="row"><div class="grow"><h3>Playing ${state.cursor >= ORDERS_PER_DUEL ? 2 : 1}</h3>${orderTableHTML(log, state.cursor, state.cursor >= ORDERS_PER_DUEL ? 2 : 1)}</div></div>`;
  $('btn-rback').addEventListener('click', () => stepTo(state.cursor - 1));
  $('btn-rfwd').addEventListener('click', () => stepTo(state.cursor + 1));
  $('btn-rstart').addEventListener('click', () => stepTo(0));
}
function fmtBidPlain(b) { return b === null || b === undefined ? 'PASS' : String(b); }

// ---------- leaderboard ----------
function renderLeague() {
  const rows = state.leagueRows;
  if (!rows) { $('league-body').innerHTML = '<p class="muted">Press <b>Run round-robin</b> — every pair of built-in bots plays one duel (both seat orders inside each duel), seed 20261222 + pairing index.</p>'; return; }
  let html = `<table><thead><tr><th>#</th><th>Bot</th><th class="num">P</th><th class="num">W</th><th class="num">D</th><th class="num">L</th>
    <th class="num">League pts</th><th class="num">Avg score</th><th class="num">Avg conceded</th></tr></thead><tbody>`;
  rows.forEach((r, i) => {
    html += `<tr><td>${i + 1}</td><td><span class="dot" style="background:${r.color}"></span><b>${esc(r.name)}</b></td>
      <td class="num">${r.played}</td><td class="num">${r.wins}</td><td class="num">${r.draws}</td><td class="num">${r.losses}</td>
      <td class="num"><b>${r.points}</b></td><td class="num">${r.avgScore.toFixed(1)}</td><td class="num">${r.avgAgainst.toFixed(1)}</td></tr>`;
  });
  html += '</tbody></table><h3>Every duel</h3><table><thead><tr><th>Bot</th><th>vs</th><th class="num">Score</th><th class="num">Seed</th><th>Result</th></tr></thead><tbody>';
  for (const r of rows) {
    for (const d of r.duels) {
      const pill = d.result === 'W' ? '<span class="pill w">WIN</span>' : d.result === 'L' ? '<span class="pill l">LOSS</span>' : '<span class="pill d">DRAW</span>';
      html += `<tr><td>${esc(r.name)}</td><td>${esc(botById(d.opp)?.name ?? d.opp)}</td><td class="num">${d.for} – ${d.against}</td><td class="num">${d.seed}</td><td>${pill}</td></tr>`;
    }
  }
  $('league-body').innerHTML = html + '</tbody></table><p class="rules">League points: 3 per win, 1 per draw. Each duel = the same 30 orders twice, seats swapped, each bot starting with 24 capacity per playing.</p>';
}

// ---------- version comparison ----------
function renderCompare() {
  const res = state.compareResult;
  if (!res) { $('compare-body').innerHTML = '<p class="muted">Pick a bot and press <b>Run comparison</b>: version 1 and version 2 each face the same three opponents on the same seeds.</p>'; return; }
  let html = `<div class="panel"><h3 style="margin-top:0">${esc(res.verdict)}</h3>
    <p>${esc(res.botX)} total <b>${res.totalX}</b> pts (${res.winsX} wins) vs ${esc(res.botY)} total <b>${res.totalY}</b> pts (${res.winsY} wins), ${res.draws} draws.
    Difference: <span class="${res.totalDiff >= 0 ? 'diff-up' : 'diff-down'}">${res.totalDiff >= 0 ? '+' : ''}${res.totalDiff} pts</span> for ${esc(res.botY)}.</p></div>`;
  html += `<table><thead><tr><th>Opponent</th><th class="num">Seed</th><th class="num">${esc(res.botX)}</th><th class="num">${esc(res.botY)}</th>
    <th class="num">Diff</th><th>Result v1 → v2</th></tr></thead><tbody>`;
  for (const p of res.perOpponent) {
    const arrow = p.resultX === p.resultY ? 'same' : `${p.resultX} → ${p.resultY}`;
    html += `<tr><td>${esc(p.opponentName)}</td><td class="num">${p.seed}</td><td class="num">${p.scoreX}</td><td class="num">${p.scoreY}</td>
      <td class="num ${p.diff >= 0 ? 'diff-up' : 'diff-down'}">${p.diff >= 0 ? '+' : ''}${p.diff}</td><td>${arrow}</td></tr>`;
  }
  html += '</tbody></table>';
  html += `<h3>Orders where the result changed (${res.changedOrders.length})</h3>`;
  if (res.changedOrders.length === 0) {
    html += '<p class="muted">No order changed winner between the two versions on these seeds.</p>';
  } else {
    html += `<table><thead><tr><th>Seed</th><th>Opponent</th><th>Playing</th><th class="num">Order</th><th class="num">Size</th><th class="num">Ceiling</th>
      <th class="num">Bid v1</th><th class="num">Bid v2</th><th>Change</th></tr></thead><tbody>`;
    for (const c of res.changedOrders) {
      html += `<tr><td class="num">${c.seed}</td><td>${esc(c.opponentName)}</td><td class="num">${c.playing}</td>
        <td class="num">${c.orderIndex + 1}</td><td class="num">${c.size}</td><td class="num">${c.ceiling}</td>
        <td class="num">${fmtBidPlain(c.bidX)}</td><td class="num">${fmtBidPlain(c.bidY)}</td><td>${esc(c.note)}</td></tr>`;
    }
    html += '</tbody></table>';
  }
  $('compare-body').innerHTML = html;
}

// ---------- developer page ----------
function renderDev() {
  const log = state.log;
  $('dev-log').value = log ? exportDuelLog(log) : '';
  $('dev-log-info').textContent = log
    ? `Current duel: ${log.botAName} vs ${log.botBName}, seed ${log.seed}, hash ${log.hash}.`
    : 'No duel loaded yet — start one in the Arena first.';
}

// ---------- controls wiring ----------
function fillBotSelect(sel, selectedId) {
  sel.innerHTML = '';
  for (const b of allBots()) {
    const opt = document.createElement('option');
    opt.value = b.id; opt.textContent = b.name;
    if (b.id === selectedId) opt.selected = true;
    sel.appendChild(opt);
  }
}
function refreshBotSelects() {
  fillBotSelect($('bot-a'), 'sprint');
  fillBotSelect($('bot-b'), 'marge');
  fillBotSelect($('replay-bot-a'), 'sprint');
  fillBotSelect($('replay-bot-b'), 'marge');
}
refreshBotSelects();

function startDuel(botAId, botBId, seed) {
  const botA = allBots().find((b) => b.id === botAId);
  const botB = allBots().find((b) => b.id === botBId);
  if (!botA || !botB) return;
  pause();
  state.log = playDuel(botA, botB, seed);
  state.cursor = 0;
  renderArena();
  renderReplay();
  renderDev();
}

$('btn-start').addEventListener('click', () => {
  const seed = parseInt($('seed').value, 10);
  startDuel($('bot-a').value, $('bot-b').value, Number.isInteger(seed) ? seed : 1);
});
$('btn-replay-load').addEventListener('click', () => {
  const seed = parseInt($('replay-seed').value, 10);
  startDuel($('replay-bot-a').value, $('replay-bot-b').value, Number.isInteger(seed) ? seed : 1);
  showScreen('replay');
});
$('btn-league').addEventListener('click', () => {
  state.leagueRows = runRoundRobin();
  renderLeague();
});
$('btn-compare').addEventListener('click', () => {
  const base = $('compare-bot').value;
  const botX = versionedBot(base, 1);
  const botY = versionedBot(base, 2);
  const opponents = BUILTIN_BOTS.filter((b) => b.id !== base);
  state.compareResult = compareVersions(botX, botY, opponents, [11, 222, 3333]);
  renderCompare();
});

// Developer: template-based custom bot (no code evaluation).
$('btn-add-bot').addEventListener('click', () => {
  const base = botById($('custom-base').value);
  const share = parseInt($('custom-share').value, 10) / 100;
  const skipSmall = $('custom-skip').checked;
  const name = ($('custom-name').value.trim() || `${base.name} custom`).slice(0, 24);
  const id = `custom-${state.customBots.length + 1}`;
  const colors = ['#7c3aed', '#0891b2', '#be185d', '#65a30d'];
  const bot = {
    id, name, color: colors[state.customBots.length % colors.length],
    blurb: `Custom bot based on ${base.name} (margin share ${Math.round(share * 100)}%${skipSmall ? ', skips size-1 orders' : ''}).`,
    decideBid(bidState) {
      if (skipSmall && bidState.order.size === 1 && bidState.ordersLeft > 5) return null;
      const spread = bidState.order.ceiling - bidState.order.cost;
      return clampBid(bidState.order.cost + 1 + Math.floor(spread * share), bidState);
    },
  };
  state.customBots.push(bot);
  refreshBotSelects();
  $('custom-status').textContent = `Added “${name}” — it now appears in the Arena bot lists.`;
});

// Developer: export / import duel log.
$('btn-export').addEventListener('click', () => {
  if (!state.log) return;
  const blob = new Blob([exportDuelLog(state.log)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `botarena-duel-${state.log.seed}-${state.log.hash}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});
$('btn-import').addEventListener('click', () => {
  try {
    const log = importDuelLog($('dev-import').value);
    pause();
    state.log = log;
    state.cursor = 0;
    renderArena();
    renderReplay();
    renderDev();
    $('import-status').textContent = `Imported duel: ${log.botAName} vs ${log.botBName}, seed ${log.seed}, hash ${log.hash}. Open the Replay screen to step through it.`;
    showScreen('replay');
  } catch (err) {
    $('import-status').textContent = `Import failed: ${err.message}`;
  }
});

// ---------- screenshot mode (?shot=1..4) ----------
function applyShot(n) {
  if (n === 1) {
    startDuel('sprint', 'marge', 20261222);
    stepTo(17); // live duel in progress, order 17 of 60
    showScreen('arena');
  } else if (n === 2) {
    startDuel('sprint', 'marge', 20261222);
    stepTo(42); // replay stepped to playing 2, order 12 — with the WHY panel
    showScreen('replay');
  } else if (n === 3) {
    state.leagueRows = runRoundRobin();
    renderLeague();
    showScreen('leaderboard');
  } else if (n === 4) {
    const botX = versionedBot('sprint', 1);
    const botY = versionedBot('sprint', 2);
    state.compareResult = compareVersions(botX, botY, BUILTIN_BOTS.filter((b) => b.id !== 'sprint'), [11, 222, 3333]);
    renderCompare();
    showScreen('compare');
  }
}

// ---------- boot ----------
const params = new URLSearchParams(location.search);
const shot = parseInt(params.get('shot') ?? '', 10);
if (shot >= 1 && shot <= 4) {
  applyShot(shot);
} else {
  startDuel('sprint', 'marge', 20261222);
  showScreen('arena');
}
renderLeague();
renderCompare();
renderDev();
