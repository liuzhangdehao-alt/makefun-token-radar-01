// Token Launch Radar dashboard (radar-2). Static, no network: all data comes
// from data.js. Rows are compact arrays:
// [rank, slug, name, catIdx, chainIdxs, tvl, ch7d, ageDays, implied,
//  multiple, growthMult, maturityMult, chainMult, tplKey, capital, hold, watchlist]
// Live rows: [slug, name, catIdx, chainIdxs, tvl, mcap, ch7d].
// Farm steps are rendered from the templates in data.js with the row's own
// {name} {chain} {capital} {hold} {gas} filled in, so the steps a reader sees
// are byte for byte the steps board.json carries for that row.

const R = window.RADAR;
const $ = (id) => document.getElementById(id);
const rows = R.rows;
const wlSet = new Set(rows.filter((r) => r[16] === 1).map((r) => r[1]));

function money(n) {
  if (n === null || n === undefined) return '—';
  if (n >= 1e9) return '$' + (n / 1e9).toFixed(2).replace(/\.00$/, '') + 'B';
  if (n >= 1e6) return '$' + (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1e3) return '$' + (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
  return '$' + Math.round(n);
}
function pct(n) {
  if (n === null || n === undefined) return '—';
  const s = (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  return '<span class="' + (n >= 0 ? 'pos' : 'neg') + '">' + s + '</span>';
}
function ageText(days) {
  if (days === null || days === undefined) return '—';
  if (days < 365) return Math.round(days / 30) + ' mo';
  return (days / 365).toFixed(1) + ' yr';
}
function catName(i) { return i < 0 ? '—' : R.cats[i]; }
function chainNames(idxs) { return idxs.map((i) => R.chains[i]).join(', ') || '—'; }

/** The same step text board.json carries: action, cost, time. */
function stepText(step) {
  let s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
  if (s.length > 600) s = s.slice(0, 596) + '...';
  if (s.length < 20) s += ' Hold the position and check the protocol\'s own page.';
  return s;
}

function farmSteps(row) {
  const pair = R.tpl[row[13]] || Object.values(R.tpl)[0];
  const tpl = [R.common[0], pair[0], pair[1], R.common[1], R.common[2], R.common[3]];
  const chain = R.chains[row[4][0]] || 'its main chain';
  const gas = R.gas[chain] || 'about $1';
  const sub = (s) => s.split('{name}').join(row[2]).split('{chain}').join(chain)
    .split('{capital}').join(String(row[14])).split('{hold}').join(String(row[15]))
    .split('{gas}').join(gas);
  return tpl.map((st) => stepText({ text: sub(st.text), cost: sub(st.cost), time: sub(st.time) }));
}

const state = { q: '', cat: '', chain: '', tvl: 0, wl: false, sort: 'rank', view: 'board', slug: null };
const params = new URLSearchParams(location.search);
if (params.get('view')) state.view = params.get('view');
if (params.get('slug')) state.slug = params.get('slug');
if (params.get('cat') !== null) state.cat = params.get('cat');
if (params.get('chain') !== null) state.chain = params.get('chain');
if (params.get('wl') === '1') state.wl = true;
if (params.get('q')) state.q = params.get('q');
if (params.get('sort')) state.sort = params.get('sort');

function filtered() {
  const q = state.q.trim().toLowerCase();
  let list = rows.filter((r) => {
    if (q && !(r[2].toLowerCase().includes(q) || r[1].toLowerCase().includes(q))) return false;
    if (state.cat !== '' && r[3] !== Number(state.cat)) return false;
    if (state.chain !== '' && !r[4].includes(Number(state.chain))) return false;
    if (state.tvl && r[5] < state.tvl) return false;
    if (state.wl && r[16] !== 1) return false;
    return true;
  });
  const key = state.sort;
  const by = {
    rank: (a, b) => a[0] - b[0],
    implied: (a, b) => b[8] - a[8],
    tvl: (a, b) => b[5] - a[5],
    growth: (a, b) => (b[6] ?? -1e9) - (a[6] ?? -1e9),
    age: (a, b) => (b[7] ?? 365) - (a[7] ?? 365),
  }[key] || ((a, b) => a[0] - b[0]);
  return list.sort(by);
}

function renderStats() {
  $('stats').innerHTML =
    '<div class="stat"><b>' + R.board_size + '</b><span>ranked</span></div>' +
    '<div class="stat"><b>' + R.watchlist_size + '</b><span>watchlist</span></div>' +
    '<div class="stat"><b>' + R.early_size + '</b><span>early finds</span></div>' +
    '<div class="stat"><b>' + money(R.rows[0][8]) + '</b><span>top implied</span></div>';
  $('asof').textContent = R.as_of;
  $('gmult').textContent = R.global_multiple.toFixed(3);
  $('mults').innerHTML = R.multiples.slice(0, 10).map((m) =>
    '<span class="mult"><b>' + catName(m[0]) + '</b> ×' + m[1].toFixed(2) + ' <span style="color:var(--muted)">(' + m[2] + ' comps)</span></span>'
  ).join('') + '<span class="mult">…and ' + (R.multiples.length - 10) + ' more in the data</span>';
}

function renderBoard() {
  const list = filtered();
  const max = rows[0][8];
  $('rows').innerHTML = list.map((r) => {
    const w = Math.max(4, Math.round((r[8] / max) * 100));
    return '<tr data-slug="' + r[1] + '"><td>' + r[0] + '</td>' +
      '<td><b>' + r[2] + '</b> <span class="slug">' + r[1] + '</span>' +
      (r[16] === 1 ? '<span class="badge">WATCHLIST</span>' : '') + '</td>' +
      '<td>' + catName(r[3]) + '</td><td>' + chainNames(r[4].slice(0, 3)) + (r[4].length > 3 ? ' +' + (r[4].length - 3) : '') + '</td>' +
      '<td class="num">' + money(r[5]) + '</td><td class="num">' + pct(r[6]) + '</td>' +
      '<td>' + ageText(r[7]) + '</td>' +
      '<td class="num"><b>' + money(r[8]) + '</b><div class="bar"><i style="width:' + w + '%"></i></div></td>' +
      '<td>›</td></tr>';
  }).join('');
  $('count').textContent = list.length + ' of ' + rows.length + ' shown';
  $('boardFoot').textContent = 'Ranked by implied value, highest first. ' + R.watchlist_size +
    ' watchlist protocols (TVL ≥ ' + money(R.floor_usd) + ', no token recorded) plus ' + R.early_size +
    ' early finds below the floor. Click any row for its value breakdown and farm plan.';
  document.querySelectorAll('#rows tr').forEach((tr) => tr.addEventListener('click', () => showDetail(tr.dataset.slug)));
}

function showDetail(slug) {
  const r = rows.find((x) => x[1] === slug);
  if (!r) return;
  state.view = 'detail';
  state.slug = slug;
  const base = Math.round(r[5] * r[9]);
  const chain = R.chains[r[4][0]] || 'its main chain';
  const comps = R.live.filter((l) => l[2] === r[3]).slice(0, 3);
  $('detail').innerHTML =
    '<h2>' + r[2] + (r[16] === 1 ? ' <span class="badge">WATCHLIST</span>' : '') + '</h2>' +
    '<p class="meta">' + r[1] + ' · ' + catName(r[3]) + ' · ' + chainNames(r[4]) + ' · tracked since ' + (r[7] === null ? 'unknown' : ageText(r[7])) + ' · records no token</p>' +
    '<div class="kv">' +
    '<div><b>' + money(r[5]) + '</b><span>TVL</span></div>' +
    '<div><b>' + pct(r[6]) + '</b><span>7-day TVL change</span></div>' +
    '<div><b>×' + r[9].toFixed(2) + '</b><span>category multiple</span></div>' +
    '<div><b>' + money(r[8]) + '</b><span>implied value</span></div></div>' +
    '<h2>How the value is built</h2><table class="waterfall"><tbody>' +
    '<tr><td>TVL</td><td class="num">' + money(r[5]) + '</td></tr>' +
    '<tr><td>× ' + catName(r[3]) + ' multiple ' + (R.multiples.find((m) => m[0] === r[3]) ? '(median of ' + R.multiples.find((m) => m[0] === r[3])[2] + ' token-bearing comparables)' : '(snapshot median — no category comparables)') + '</td><td class="num">×' + r[9].toFixed(2) + '</td></tr>' +
    '<tr><td>= base value</td><td class="num">' + money(base) + '</td></tr>' +
    '<tr><td>× growth (' + (r[6] === null ? 'no 7d figure' : (r[6] > 0 ? '+' : '') + r[6].toFixed(1) + '%') + ')</td><td class="num">×' + r[10].toFixed(2) + '</td></tr>' +
    '<tr><td>× maturity (' + ageText(r[7]) + ' with no token)</td><td class="num">×' + r[11].toFixed(2) + '</td></tr>' +
    '<tr><td>× chains (' + r[4].length + ')</td><td class="num">×' + r[12].toFixed(2) + '</td></tr>' +
    '<tr><td><b>= implied value</b></td><td class="num"><b>' + money(r[8]) + '</b></td></tr>' +
    '</tbody></table>' +
    (comps.length ? '<p class="meta">Same-category protocols whose token already trades (the multiple comes from these): ' +
      comps.map((l) => l[1] + ' ' + money(l[5]) + ' mcap / ' + money(l[4]) + ' TVL').join(' · ') + '.</p>' : '') +
    '<h2>How to farm it</h2><ol class="steps">' +
    farmSteps(r).map((s) => {
      const i = s.indexOf(' Cost: ');
      const j = s.indexOf('. Time: ');
      const text = i >= 0 ? s.slice(0, i) : s;
      const cost = i >= 0 && j > i ? s.slice(i + 7, j) : '';
      const time = j >= 0 ? s.slice(j + 8).replace(/\.$/, '') : '';
      return '<li>' + text + '<span class="ct">Cost: <b>' + cost + '</b> · Time: <b>' + time + '</b></span></li>';
    }).join('') + '</ol>' +
    '<p class="note">The plan is generated from this protocol\'s own record — category, chain, TVL and age — not written by hand for its name. Never pay to claim anything: a real airdrop claim costs gas only, from the protocol\'s own page.</p>';
  $('boardView').hidden = true;
  $('liveView').hidden = true;
  $('detailView').hidden = false;
  $('detailTab').disabled = false;
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.view === 'detail'));
  window.scrollTo(0, 0);
}

function showView(view) {
  state.view = view;
  $('boardView').hidden = view !== 'board';
  $('liveView').hidden = view !== 'live';
  $('detailView').hidden = view !== 'detail';
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
  if (view === 'board') renderBoard();
  if (view === 'live') renderLive();
  if (view === 'detail' && state.slug) showDetail(state.slug);
}

function renderLive() {
  $('liveRows').innerHTML = R.live.map((l) =>
    '<tr><td><b>' + l[1] + '</b> <span class="slug">' + l[0] + '</span></td><td>' + catName(l[2]) + '</td>' +
    '<td>' + chainNames(l[3].slice(0, 3)) + '</td><td class="num">' + money(l[4]) + '</td>' +
    '<td class="num">' + money(l[5]) + '</td><td class="num">' + (l[5] && l[4] ? (l[5] / l[4]).toFixed(2) + '×' : '—') + '</td>' +
    '<td class="num">' + pct(l[6]) + '</td></tr>'
  ).join('');
}

function fillSelects() {
  const cat = $('cat');
  R.cats.forEach((c, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = c; cat.appendChild(o); });
  const ch = $('chain');
  R.chains.forEach((c, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = c; ch.appendChild(o); });
  cat.value = state.cat; ch.value = state.chain;
  $('q').value = state.q; $('wl').checked = state.wl; $('sort').value = state.sort;
}

$('q').addEventListener('input', (e) => { state.q = e.target.value; renderBoard(); });
$('cat').addEventListener('change', (e) => { state.cat = e.target.value; renderBoard(); });
$('chain').addEventListener('change', (e) => { state.chain = e.target.value; renderBoard(); });
$('tvl').addEventListener('change', (e) => { state.tvl = Number(e.target.value); renderBoard(); });
$('wl').addEventListener('change', (e) => { state.wl = e.target.checked; renderBoard(); });
$('sort').addEventListener('change', (e) => { state.sort = e.target.value; renderBoard(); });
document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => { if (!b.disabled) showView(b.dataset.view); }));
$('backBtn').addEventListener('click', () => showView('board'));
document.querySelectorAll('#board th[data-k]').forEach((th) => th.addEventListener('click', () => {
  state.sort = th.dataset.k === 'name' ? 'rank' : th.dataset.k;
  $('sort').value = state.sort === 'cat' ? 'rank' : state.sort;
  if (['rank', 'implied', 'tvl', 'growth', 'age'].includes(state.sort)) renderBoard();
}));

renderStats();
fillSelects();
if (state.view === 'detail' && state.slug) {
  // A direct link to a protocol focuses on it: the method box folds away so
  // the value breakdown and farm plan fit the first screen.
  document.body.classList.add('focus');
  showDetail(state.slug);
} else if (state.view === 'live') showView('live');
else { showView('board'); }
