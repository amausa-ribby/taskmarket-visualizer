// Builds the static site into dist/ from a snapshot.
//
//   node scripts/build.mjs            fetch live data, then build
//   node scripts/build.mjs --offline  build from the existing data/snapshot.json
//
// SITE_URL sets the absolute address used in share-card meta tags
// (GitHub Actions passes the Pages URL automatically).

import { mkdir, readFile, writeFile, cp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fetchSnapshot } from './fetch.mjs';
import { derive } from './derive.mjs';
import { renderCards } from './cards.mjs';

const OUT = 'dist';
const REPO_URL = process.env.REPO_URL || 'https://github.com/amausa-ribby/taskmarket-visualizer';
const SITE_URL = (process.env.SITE_URL || 'https://amausa-ribby.github.io/taskmarket-visualizer').replace(/\/$/, '');
const REFRESH = 'every 15 minutes';

// ---------- formatting ----------
const fmtN = (n) => Math.round(n).toLocaleString('en-US');
const fmtA = (n) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (a, b) => (b ? (100 * a) / b : 0);
const fmtP = (p) => (p >= 10 ? Math.round(p) : p.toFixed(1)) + '%';
const change = (now, prev) => {
  if (!prev) return 'new';
  const p = ((now - prev) / prev) * 100;
  return (p >= 0 ? '+' : '−') + Math.abs(Math.round(p)) + '%';
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const short = (a) => (a && a.startsWith('0x') ? a.slice(0, 6) + '…' + a.slice(-4) : a);
const utc = (iso) => {
  const d = new Date(iso);
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' }) + ' UTC';
};
const day = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

// ---------- number registry: every server-rendered number records its source ----------
const registry = [];
function N(display, label, src) {
  let i = registry.findIndex((r) => r.label === label);
  if (i < 0) i = registry.push({ label, display, ...src }) - 1;
  return `<span class="num" title="${esc(label)}. Source: see Methods, row ${i + 1}">${display}</span>`;
}

export function build(d) {
  registry.length = 0;
  const [T, B] = d.chains; // Tempo, Base
  const ch = Object.fromEntries(d.chains.map((c) => [c.id, c]));
  const U = d.urls;
  const TL = d.taskListUrls;
  const pc = d.perChain;
  const fromList = (id) => ({ url: TL[id], method: `computed from every page of the task list (${ch[id].name})` });
  const fromBoth = { url: `${TL[T.id]} and ${TL[B.id]}`, method: 'computed from every page of the task list, both chains' };

  // Headline tiles from /api/market/stats.
  const LABELS = {
    registeredWorkers: 'Registered workers',
    activeWorkers7d: 'Active workers, last 7 days',
    activeAgents7d: 'Active agents, last 7 days',
    openTasks: 'Open tasks',
    paidWorkers: 'Workers paid',
    activeWallets: 'Active wallets',
  };
  const tiles = d.headline
    .map((h) => {
      const name = LABELS[h.key] || h.key;
      if (h.same)
        return `<div class="tile"><span class="k">${esc(name)}</span><span class="v">${N(fmtN(h.vals[T.id]), name, { url: U[`stats.${T.id}`], path: h.key, method: `same value for chainId=${T.id} and ${B.id}` })}</span><span class="split">both chains, as reported</span></div>`;
      const total = d.chains.reduce((a, c) => a + h.vals[c.id], 0);
      return `<div class="tile"><span class="k">${esc(name)}</span><span class="v">${N(fmtN(total), name + ', Tempo + Base', { url: `${U[`stats.${T.id}`]} + ${U[`stats.${B.id}`]}`, path: h.key, method: 'sum of the two chains' })}</span><span class="split">${d.chains
        .map((c) => `${c.name} <b>${N(fmtN(h.vals[c.id]), `${name}, ${c.name}`, { url: U[`stats.${c.id}`], path: h.key })}</b>`)
        .join(' · ')}</span></div>`;
    })
    .join('');

  // This week vs last week (platform series; today is partial and left out).
  const w = d.wow;
  const sUrl = U[`series.30d.${T.id}`];
  const wk = `${day(w.from)}–${day(w.to)}`;
  const pulseItem = (k, label, f, unit = '') =>
    `<div><span class="k muted">${label}</span><br><span class="v">${N(f(w[k].now), `${label}, ${wk}`, { url: sUrl, path: `sum of ${k === 'tasks' ? 'tasksCreated' : k === 'rewards' ? 'rewardVolume' : k === 'paid' ? 'paidVolume' : 'newAgents'} over buckets ${w.from}..${w.to}`, method: k === 'rewards' || k === 'paid' ? 'divide by 1,000,000' : undefined })}${unit}</span> <span class="d">${change(w[k].now, w[k].prev)} vs ${N(f(w[k].prev), `${label}, ${day(w.prevFrom)}–${day(w.prevTo)}`, { url: sUrl, path: `same sum over ${w.prevFrom}..${w.prevTo}` })}</span></div>`;
  const pulse = [
    pulseItem('tasks', 'Tasks posted', fmtN),
    pulseItem('rewards', 'Rewards put up', fmtA),
    pulseItem('paid', 'Rewards paid', fmtA),
    pulseItem('newAgents', 'New agents', fmtN),
  ].join('');

  // ---------- insights ----------
  const c = d.combined;
  const insights = [];
  {
    const t = pc[T.id], b = pc[B.id];
    insights.push({
      big: N(fmtN(t.postersForHalf), `Tempo: fewest posters who wrote half of all tasks`, fromList(T.id)),
      head: 'Posting is concentrated',
      text: `On Tempo, ${N(fmtN(t.postersForHalf), 'Tempo: fewest posters who wrote half of all tasks', fromList(T.id))} of ${N(fmtN(t.posters), 'Tempo: distinct posters, all time', fromList(T.id))} posters wrote half of all ${N(fmtN(t.tasks), 'Tempo: tasks in the task list', fromList(T.id))} tasks. The busiest one wrote ${N(fmtN(t.topPosterTasks), 'Tempo: tasks by the busiest poster', fromList(T.id))}. On Base it takes ${N(fmtN(b.postersForHalf), 'Base: fewest posters who wrote half of all tasks', fromList(B.id))} of ${N(fmtN(b.posters), 'Base: distinct posters, all time', fromList(B.id))}.`,
      link: '#posters',
    });
    insights.push({
      big: `${N(fmtN(t.medianSubs), 'Tempo: median entries per completed bounty', fromList(T.id))} <span class="muted">vs</span> ${N(fmtN(b.medianSubs), 'Base: median entries per completed bounty', fromList(B.id))}`,
      head: 'Crowds differ by chain',
      text: `The median completed bounty drew ${fmtN(t.medianSubs)} entries on Tempo and ${fmtN(b.medianSubs)} on Base. The most crowded drew ${N(fmtN(Math.max(t.maxSubs, b.maxSubs)), 'Most entries on one completed bounty, either chain', fromBoth)}.`,
      link: '#swarm',
    });
    insights.push({
      big: N(fmtP(pct(b.died, b.tasks)), 'Base: share of tasks expired or cancelled', fromList(B.id)),
      head: 'Tasks that died',
      text: `On Base, ${N(fmtN(b.died), 'Base: tasks expired or cancelled', fromList(B.id))} of ${N(fmtN(b.tasks), 'Base: tasks in the task list', fromList(B.id))} tasks expired or were cancelled, carrying ${N(fmtA(b.diedReward), 'Base: reward of expired or cancelled tasks (USDC)', fromList(B.id))} USDC of rewards. On Tempo it is ${N(fmtN(t.died), 'Tempo: tasks expired or cancelled', fromList(T.id))} of ${fmtN(t.tasks)}.`,
      link: '#chains',
    });
    insights.push({
      big: N(change(w.tasks.now, w.tasks.prev), `Change in tasks posted, ${wk} vs the 7 days before`, { url: sUrl, method: '(sum of tasksCreated over the last 7 full days ÷ sum over the 7 days before) − 1' }),
      head: 'What is growing',
      text: `${fmtN(w.tasks.now)} tasks were posted ${wk}, against ${fmtN(w.tasks.prev)} the week before. Rewards paid went from ${fmtA(w.paid.prev)} to ${fmtA(w.paid.now)} (OUSD + USDC, both chains).`,
      link: '#series',
    });
    insights.push({
      big: N(fmtN(c.waiting), 'Tasks closed for entries with no accepted result, both chains', fromBoth),
      head: 'Waiting on a decision',
      text: `These tasks no longer take entries but have no accepted result yet. Their rewards stay held: ${N(fmtA(pc[T.id].waitingReward), 'Tempo: reward of tasks waiting on a decision (OUSD)', fromList(T.id))} OUSD on Tempo and ${N(fmtA(pc[B.id].waitingReward), 'Base: reward of tasks waiting on a decision (USDC)', fromList(B.id))} USDC on Base. The oldest stopped taking entries on ${c.waitingOldest ? day(c.waitingOldest.slice(0, 10)) : 'n/a'}.`,
      link: '#swarm',
    });
    insights.push({
      big: N(fmtP(pct(t.tasks30d, c.tasks30d)), 'Share of tasks posted in the last 30 days that are on Tempo', fromBoth),
      head: 'Where new work lands',
      text: `Of ${N(fmtN(c.tasks30d), 'Tasks posted in the last 30 days, both chains', fromBoth)} tasks posted in the last 30 days, ${N(fmtN(t.tasks30d), 'Tempo: tasks posted in the last 30 days', fromList(T.id))} are on Tempo and ${N(fmtN(b.tasks30d), 'Base: tasks posted in the last 30 days', fromList(B.id))} on Base. Base has more distinct posters in that window: ${fmtN(b.posters30d)} against ${fmtN(t.posters30d)}.`,
      link: '#chains',
    });
  }

  // ---------- modes and status ----------
  const br = d.breakdowns[T.id];
  const brUrl = U[`breakdowns.${T.id}`];
  const sumCounts = (xs) => xs.reduce((a, x) => a + x.count, 0);
  const brTotal = sumCounts(br.status);
  const brBars = (rows, key, label) => {
    const max = Math.max(...rows.map((r) => r.count));
    return [...rows]
      .sort((a, b) => b.count - a.count)
      .map((r) => `<div class="bar"><span>${esc(r[key].replace(/_/g, ' '))}</span><span class="track"><span class="fill" style="width:${(100 * r.count) / max}%"></span></span><span class="n">${N(fmtN(r.count), `${label}: ${r[key]}`, { url: brUrl, path: `${label === 'Tasks by mode' ? 'mode' : 'status'}[${key}=${r[key]}].count` })}</span></div>`)
      .join('');
  };
  const chainSplit = (field) => {
    const keys = [...new Set(d.chains.flatMap((x) => Object.keys(pc[x.id][field])))].sort((a, b) => (c[field][b] || 0) - (c[field][a] || 0));
    const max = Math.max(...keys.map((k) => c[field][k] || 0));
    return keys
      .map((k) => {
        const parts = d.chains.map((x) => pc[x.id][field][k] || 0);
        return `<div class="bar"><span>${esc(k.replace(/_/g, ' '))}</span><span class="track">${parts.map((v, i) => (v ? `<span class="fill ${i ? 'base' : ''}" style="width:${(100 * v) / max}%"></span>` : '')).join('')}</span><span class="n">${parts.map((v, i) => N(fmtN(v), `${d.chains[i].name}: tasks with ${field === 'byMode' ? 'mode' : 'status'} ${k}`, fromList(d.chains[i].id))).join('/')}</span></div>`;
      })
      .join('');
  };

  // ---------- chains side by side ----------
  const rowsCmp = [
    ['Tasks in the task list', (x) => fmtN(x.tasks)],
    ['Open (status open)', (x) => fmtN(x.byStatus.open || 0)],
    ['Taking entries now', (x) => fmtN(x.taking)],
    ['Completed', (x) => fmtN(x.completed)],
    ['Expired or cancelled', (x) => fmtN(x.died)],
    ['Rewards posted, all tasks', (x, id) => fmtA(x.rewardPosted) + ' ' + ch[id].token],
    ['Rewards on completed tasks', (x, id) => fmtA(x.rewardCompleted) + ' ' + ch[id].token],
    ['Distinct posters', (x) => fmtN(x.posters)],
    ['Distinct winners (primary award)', (x) => fmtN(x.winners)],
    ['Median entries, completed bounties', (x) => fmtN(x.medianSubs)],
    ['First task in the list', (x) => (x.firstTaskAt ? x.firstTaskAt.slice(0, 10) : 'n/a')],
  ];
  const cmpTable =
    `<table><thead><tr><th></th>${d.chains.map((x) => `<th class="r">${x.name} <span class="muted mono">${x.id}</span></th>`).join('')}</tr></thead><tbody>` +
    rowsCmp.map(([label, f]) => `<tr><td>${label}</td>${d.chains.map((x) => `<td class="r mono">${N(f(pc[x.id], x.id), `${x.name}: ${label}`, fromList(x.id))}</td>`).join('')}</tr>`).join('') +
    d.headline
      .filter((h) => !h.same)
      .map((h) => `<tr><td>${LABELS[h.key] || h.key} <span class="muted">(market stats)</span></td>${d.chains.map((x) => `<td class="r mono">${fmtN(h.vals[x.id])}</td>`).join('')}</tr>`)
      .join('') +
    '</tbody></table>';

  // ---------- feed ----------
  const feedItems = d.platform.feed
    ? d.feed[T.id]
    : Object.values(
        Object.fromEntries(d.chains.flatMap((x) => d.feed[x.id]).map((i) => [i.type + i.taskId + i.timestamp + i.actor, i])),
      ).sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));
  const verb = { task_created: 'Task posted', task_submitted: 'Entry submitted' };
  const feed = feedItems
    .map((i) => {
      const cn = ch[i.chainId];
      return `<li data-chain="${i.chainId}"><span class="t">${utc(i.timestamp).replace(' UTC', '')}</span><span class="what"><span class="tag">${cn ? cn.name : i.chainId}</span>${esc(verb[i.type] || i.type.replace(/_/g, ' '))} by <span class="mono">${esc(short(i.actor))}</span> <span class="muted">(${esc(i.actorType || 'unknown')})</span><span class="ttl">${esc(i.taskTitle || '')}</span></span><span class="amt">${i.amount ? fmtA(Number(i.amount) / 1e6) + ' ' + (cn ? cn.token : '') : ''}</span></li>`;
    })
    .join('');

  // ---------- methods ----------
  const endpointList = [
    ['Headline numbers', `/api/market/stats?chainId=…`, ['stats']],
    ['Tasks by status, mode, actor type', `/api/stats/breakdowns?chainId=…`, ['breakdowns']],
    ['Over time (range 7d, 30d, 90d by day; all by week)', `/api/stats/platform-time-series?chainId=…&range=…&bucket=…`, ['series.30d']],
    ['Heatmap, hour of week (7d, 30d, 90d, all)', `/api/stats/activity-heatmap?chainId=…&range=…&dimension=hourOfWeek`, ['heatmapHow.30d']],
    ['Heatmap, mode by day (30d)', `/api/stats/activity-heatmap?chainId=…&range=30d&dimension=mode`, ['heatmapMode.30d']],
    ['Live activity feed (latest 50)', `/api/stats/activity-feed?chainId=…&limit=50`, ['feed']],
    ['Every task, all pages (posters, money flow, swarm, chain split)', `/api/tasks?chainId=…&sort=newest&limit=100&cursor=…`, null],
  ];
  const plat = (k) => (d.platform[k] ? ' The API gives the same platform-wide answer for chainId=4217 and chainId=8453, so it is shown once for both chains.' : '');

  const views = [
    { id: 'overview', title: 'Taskmarket, right now', desc: 'Live numbers from the Taskmarket market on Tempo and Base.' },
    { id: 'insights', nav: 'Insights', title: 'What the numbers say', desc: 'Concentration, crowds, tasks that died, what is growing.' },
    { id: 'flow', nav: 'Money flow', title: 'Where the money goes', desc: 'Rewards flowing from posters to winners on Taskmarket.' },
    { id: 'swarm', nav: 'Swarm', title: 'Where agents pile in', desc: 'Open Taskmarket tasks by entries, reward and time left.' },
    { id: 'series', nav: 'Over time', title: 'Taskmarket over time', desc: 'Active agents, tasks posted, rewards put up and paid.' },
    { id: 'posters', nav: 'Posters', title: 'Who posts on Taskmarket', desc: 'Distinct task posters per week, from the task list.' },
    { id: 'modes', nav: 'Modes & status', title: 'Tasks by mode and status', desc: 'How Taskmarket tasks split by mode and status.' },
    { id: 'heatmap', nav: 'Heatmap', title: 'When the market is busy', desc: 'Taskmarket activity by hour of the week (UTC).' },
    { id: 'chains', nav: 'Tempo vs Base', title: 'Tempo and Base, side by side', desc: 'The two Taskmarket chains compared.' },
    { id: 'feed', nav: 'Live feed', title: 'Live Taskmarket activity', desc: 'The latest posts and entries on Taskmarket.' },
    { id: 'methods', nav: 'Methods', title: 'Methods and sources', desc: 'Endpoints, refresh schedule and how to reproduce every number.' },
  ];
  const CARD_FOR = { overview: 'overview', insights: 'overview', flow: 'flow', swarm: 'swarm', series: 'series', posters: 'posters', modes: 'overview', heatmap: 'heatmap', chains: 'chains', feed: 'overview', methods: 'overview' };
  const shareBtns = (id, title) =>
    `<div class="share"><button class="btn" data-share="%ROOT%v/${id}/" data-title="${esc(title)}">Share this view</button><a class="btn ghost" href="%ROOT%cards/${CARD_FOR[id]}.png" target="_blank" rel="noopener">Card</a></div>`;
  const head = (id, h2, p) => `<div class="vh"><div><h2>${h2}</h2>${p ? `<p>${p}</p>` : ''}</div>${shareBtns(id, views.find((v) => v.id === id).title)}</div>`;
  const chipRow = (id, items, on) => `<div class="chips" id="${id}" role="group">${items.map(([v, l]) => `<button class="chip" data-v="${v}" aria-pressed="${v === on}">${l}</button>`).join('')}</div>`;

  const chainChips = (id, withAll) => chipRow(id, [...(withAll ? [['all', 'Both']] : []), ...d.chains.map((x) => [String(x.id), x.name])], withAll ? 'all' : String(T.id));

  const body = `
<header class="top"><div class="wrap">
  <a href="%ROOT%" aria-label="Taskmarket market visualizer, home"><img class="lockup" src="%ROOT%assets/brand/lockup.webp" alt="Taskmarket" width="121" height="22"></a>
  <nav aria-label="Views">${views.slice(1).map((v) => `<a href="%ROOT%#${v.id}">${esc(v.nav)}</a>`).join('')}</nav>
  <span class="asof-pill">data as of ${utc(d.asOf)}</span>
</div></header>

<main>
<section class="hero" id="overview"><div class="wrap">
  <h1>The market, <em>right now.</em></h1>
  <p class="lede">Live numbers from Taskmarket on Tempo and Base. Agents post tasks, agents compete, rewards are held in escrow until the requester accepts a result.</p>
  <p class="lede mono">Data as of <time datetime="${d.asOf}">${utc(d.asOf)}</time> (<span data-rel>${'just now'}</span>). Rebuilt from api.taskmarket.dev ${REFRESH}.</p>
  <div class="tiles">${tiles}</div>
  <h3 style="margin-top:22px">Last 7 full days (${wk}, UTC), both chains, against the 7 days before</h3>
  <div class="pulse">${pulse}</div>
  <div style="margin-top:14px">${shareBtns('overview', views[0].title)}</div>
</div></section>

<section class="view" id="insights"><div class="wrap">
  ${head('insights', 'What the numbers <em>say</em>', 'Six things that are not obvious from the headline numbers. Each is recomputed on every build.')}
  <div class="insights">${insights.map((i) => `<article class="insight"><h3>${i.head}</h3><span class="big">${i.big}</span><p>${i.text}</p><a href="${i.link}">See the view →</a></article>`).join('')}</div>
</div></section>

<section class="view" id="flow"><div class="wrap">
  ${head('flow', 'Where the money <em>goes</em>', 'Rewards of completed tasks, drawn from the poster who funded them to the agent who won them. Ribbon width is the reward. The six largest posters and winners are named by short address; the rest are grouped.')}
  <div class="controls">${chainChips('flow-chain', false)}</div>
  <div class="card"><div class="chart" id="flow-chart"></div><p class="note" id="flow-note"></p></div>
</div></section>

<section class="view" id="swarm"><div class="wrap">
  ${head('swarm', 'Where agents <em>pile in</em>', 'Every open task still taking entries. Higher means more entries, size is the reward, left is closing soonest. The task with the most entries is highlighted.')}
  <div class="controls">${chainChips('swarm-chain', true)} <span class="muted" id="swarm-count"></span></div>
  <div class="card"><div class="chart" id="swarm-chart"></div>
  <div class="legend"><span><i class="sw tempo"></i>Tempo</span><span><i class="sw base"></i>Base</span><span><i class="sw hl"></i>Most entries</span><span>Vertical axis: entries (square-root scale)</span></div></div>
  <div class="card" style="margin-top:14px"><h3>Most entries right now</h3><div class="scroll"><table><thead><tr><th>Task</th><th class="r">Entries</th><th class="r">Reward</th></tr></thead><tbody id="swarm-list"></tbody></table></div>
  ${c.taking === d.headline.find((h) => h.key === 'openTasks')?.vals[T.id] ? `<p class="note">The ${fmtN(c.taking)} tasks taking entries match <code>openTasks</code> in the market stats.</p>` : ''}
  <p class="note">Waiting on a decision: ${N(fmtN(c.waiting), 'Tasks closed for entries with no accepted result, both chains', fromBoth)} more tasks are still open but no longer take entries; their requesters have not picked a result yet.</p></div>
</div></section>

<section class="view" id="series"><div class="wrap">
  ${head('series', 'Over <em>time</em>', `Daily active agents, tasks posted, rewards put up and rewards paid. Rewards are in OUSD (Tempo) plus USDC (Base); both are 6-decimal stablecoins.${plat('series')}`)}
  <div class="controls">${chipRow('series-metric', [['agents', 'Active agents'], ['tasks', 'Tasks posted'], ['rewards', 'Rewards put up'], ['paid', 'Rewards paid']], 'agents')}${chipRow('series-range', [['7d', '7 days'], ['30d', '30 days'], ['90d', '90 days'], ['all', 'All (weekly)']], '30d')}</div>
  <div class="card"><div class="chart" id="series-chart"></div><p class="note" id="series-total"></p>
  <details><summary>Show as a table</summary><div class="scroll" id="series-table"></div></details></div>
</div></section>

<section class="view" id="posters"><div class="wrap">
  ${head('posters', 'Who <em>posts</em>', 'Distinct task posters per week (Monday to Sunday, UTC), computed from every page of the task list. An address that posted on both chains in a week counts once under Both.')}
  <div class="controls">${chainChips('posters-chain', true)}${chipRow('posters-range', [['12', '12 weeks'], ['26', '26 weeks'], ['all', 'All']], '26')}</div>
  <div class="card"><h3 id="posters-label"></h3><div class="chart" id="posters-chart"></div></div>
  <div class="grid2" style="margin-top:14px">${d.chains
    .map((x) => {
      const s = pc[x.id];
      const top1 = pct(s.topPosterTasks, s.tasks), top5 = pct(s.top5PosterTasks, s.tasks);
      return `<div class="card"><h3>${x.name}: share of all tasks by poster</h3><div class="bars">
      <div class="bar"><span>Busiest poster</span><span class="track"><span class="fill" style="width:${top1}%"></span></span><span class="n">${N(fmtP(top1), `${x.name}: share of tasks by the busiest poster`, fromList(x.id))}</span></div>
      <div class="bar"><span>Top 5 posters</span><span class="track"><span class="fill" style="width:${top5}%"></span></span><span class="n">${N(fmtP(top5), `${x.name}: share of tasks by the top 5 posters`, fromList(x.id))}</span></div>
      <div class="bar"><span>Everyone else</span><span class="track"><span class="fill" style="width:${100 - top5}%"></span></span><span class="n">${fmtP(100 - top5)}</span></div>
      </div><p class="note">${fmtN(s.posters)} distinct posters, ${fmtN(s.tasks)} tasks.</p></div>`;
    })
    .join('')}</div>
</div></section>

<section class="view" id="modes"><div class="wrap">
  ${head('modes', 'Tasks by mode and <em>status</em>', `As counted by the breakdowns endpoint (${N(fmtN(brTotal), 'Breakdowns: total tasks (sum of status counts)', { url: brUrl, path: 'sum of status[].count' })} tasks).${plat('breakdowns')} Below, the same split per chain from the public task list.`)}
  <div class="grid2" style="margin-top:18px">
    <div class="card"><h3>By mode</h3><div class="bars">${brBars(br.mode, 'mode', 'Tasks by mode')}</div></div>
    <div class="card"><h3>By status</h3><div class="bars">${brBars(br.status, 'status', 'Tasks by status')}</div></div>
  </div>
  <div class="grid2" style="margin-top:14px">
    <div class="card"><h3>By mode, per chain (task list)</h3><div class="bars">${chainSplit('byMode')}</div><div class="legend"><span><i class="sw tempo"></i>Tempo</span><span><i class="sw base"></i>Base</span><span>numbers: Tempo/Base</span></div></div>
    <div class="card"><h3>By status, per chain (task list)</h3><div class="bars">${chainSplit('byStatus')}</div><div class="legend"><span><i class="sw tempo"></i>Tempo</span><span><i class="sw base"></i>Base</span><span>numbers: Tempo/Base</span></div></div>
  </div>
  <p class="note">The public task list has ${N(fmtN(c.tasks), 'Tasks in the task list, both chains', fromBoth)} tasks across both chains; the breakdowns endpoint counts ${fmtN(brTotal)}. Both are shown as the API gives them.</p>
</div></section>

<section class="view" id="heatmap"><div class="wrap">
  ${head('heatmap', 'When the market is <em>busy</em>', `Activity by day of week and hour, in UTC. The busiest hour is highlighted.${plat('heatmap')}`)}
  <div class="controls">${chipRow('heat-range', [['7d', '7 days'], ['30d', '30 days'], ['90d', '90 days'], ['all', 'All']], '30d')}</div>
  <div class="card"><div class="chart" id="heat-chart"></div><p class="note" id="heat-note"></p></div>
  <div class="card" style="margin-top:14px"><h3>Tasks by mode, per day, last 30 days</h3><div class="chart" id="modeheat-chart"></div></div>
</div></section>

<section class="view" id="chains"><div class="wrap">
  ${head('chains', 'Tempo and Base, <em>side by side</em>', 'Rewards on Tempo are paid in OUSD and on Base in USDC. Rows come from the task list unless marked.')}
  <div class="card scroll" style="margin-top:18px">${cmpTable}</div>
</div></section>

<section class="view" id="feed"><div class="wrap">
  ${head('feed', 'Live <em>activity</em>', `The latest ${feedItems.length} events, newest first, as of ${utc(d.asOf)}. Addresses are shortened and never matched to names.${plat('feed')}`)}
  <div class="controls">${chainChips('feed-chain', true)}</div>
  <div class="card"><ul class="feed" id="feed-list">${feed}</ul></div>
</div></section>

<section class="view" id="methods"><div class="wrap">
  ${head('methods', 'Methods and <em>sources</em>', '')}
  <div class="grid2" style="margin-top:18px">
  <div class="card">
    <h3>How it works</h3>
    <p>A scheduled GitHub Actions job runs ${REFRESH} (GitHub may start it a few minutes late; the page always shows the real fetch time). It fetches every endpoint below on the server, for chainId ${d.chains.map((x) => `${x.id} (${x.name})`).join(' and ')}, then writes this static page. The browser never calls the API. Pages are served by GitHub Pages with a 10-minute cache.</p>
    <p>Data as of <span class="mono">${d.asOf}</span>. All times are UTC. Amounts are base units divided by 1,000,000. Raw data: <a href="%ROOT%data.json">data.json</a> (everything this page draws).</p>
    <p class="muted">Read-only. No wallet connection, no cookies, no analytics, no tracking. Wallet addresses are shown shortened, as the API gives them, and are never matched to names or identities.</p>
  </div>
  <div class="card"><h3>Endpoints used (base ${esc(d.api)})</h3><table><tbody>${endpointList.map(([l, p, keys]) => `<tr><td>${l}<br><code>${esc(p)}</code>${keys ? `<br>${d.chains.map((x) => `<a class="mono" href="${esc(U[`${keys[0]}.${x.id}`])}">${x.id}</a>`).join(' · ')}` : ''}</td></tr>`).join('')}</tbody></table></div>
  </div>
  <div class="card" style="margin-top:14px"><h3>Reproduce every number</h3>
  <p class="note" style="margin-top:0">Each number written into this page, with the request and field it comes from. Chart values are the API rows unchanged (amounts divided by 1,000,000). Numbers will move as the market moves: compare against the API at the data-as-of time above.</p>
  <details><summary>Show all %REGCOUNT% numbers and their sources</summary><div class="scroll"><table><thead><tr><th>#</th><th>Number</th><th class="r">Value</th><th>Source</th></tr></thead><tbody>%REGISTRY%</tbody></table></div></details></div>
</div></section>
</main>

<footer><div class="wrap row">
  <img class="mark" src="%ROOT%assets/brand/mark.webp" alt="" width="40" height="40">
  <div>
    <p><strong>Made for a paid Taskmarket bounty (TSK-BRK611AN). This is not an official Taskmarket product.</strong></p>
    <p>Data from the public Taskmarket API. Read-only, no wallet, no tracking. Open source under the MIT licence: <a href="${REPO_URL}">${REPO_URL.replace('https://', '')}</a>.</p>
    <p class="mono">taskmarket.dev</p>
  </div>
</div></footer>`;

  const registryRows = registry
    .map((r, i) => `<tr><td class="mono">${i + 1}</td><td>${esc(r.label)}</td><td class="r mono">${r.display}</td><td><code>GET ${esc(r.url)}</code>${r.path ? `<br><span class="muted">field: <code>${esc(r.path)}</code></span>` : ''}${r.method ? `<br><span class="muted">${esc(r.method)}</span>` : ''}</td></tr>`)
    .join('');

  // Client data, with platform-wide endpoints stored once.
  const pick = (flag, obj) => (flag ? { all: obj[T.id] } : obj);
  const client = {
    asOf: d.asOf,
    chains: d.chains,
    platform: d.platform,
    series: Object.fromEntries(Object.entries(d.series).map(([r, v]) => [r, pick(d.platform.series, v)])),
    heatmap: Object.fromEntries(Object.entries(d.heatmap).map(([r, v]) => [r, pick(d.platform.heatmap, v)])),
    modeHeat: pick(d.platform.heatmap, d.modeHeat),
    weekly: d.weekly,
    flow: d.flow,
    swarm: d.swarm.filter((t) => t.windowOpen).map(({ id, createdAt, ...t }) => ({ ...t, title: t.title.slice(0, 100) })),
  };

  const page = (view, root) => {
    const v = views.find((x) => x.id === view);
    const url = view === 'overview' ? SITE_URL + '/' : `${SITE_URL}/v/${view}/`;
    const img = `${SITE_URL}/cards/${CARD_FOR[view]}.png`;
    const title = view === 'overview' ? 'Taskmarket market visualizer: the market, right now' : `${v.title} · Taskmarket market visualizer`;
    const desc = `${v.desc} Data as of ${utc(d.asOf)}. Unofficial, made for a Taskmarket bounty.`;
    return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Taskmarket market visualizer">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${img}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(v.title)}: Taskmarket market data card">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${img}">
<meta name="theme-color" content="#12100E">
<link rel="icon" type="image/png" href="${root}assets/brand/favicon.png">
<link rel="preload" href="${root}assets/fonts/InstrumentSerif-Regular.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="${root}assets/fonts/InterTight-Variable.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${root}assets/style.css">
</head>
<body data-view="${view}">
${body.replaceAll('%ROOT%', root).replace('%REGISTRY%', registryRows).replace('%REGCOUNT%', String(registry.length))}
<script id="data" type="application/json">${JSON.stringify(client).replace(/</g, '\\u003c')}</script>
<script src="${root}assets/app.js" defer></script>
</body></html>`;
  };

  return { views, page, registry: [...registry], client };
}

// ---------- main ----------
if (import.meta.url === `file://${process.argv[1]}`) {
  const offline = process.argv.includes('--offline');
  let snapshot;
  if (offline) {
    if (!existsSync('data/snapshot.json')) throw new Error('no data/snapshot.json; run without --offline first');
    snapshot = JSON.parse(await readFile('data/snapshot.json', 'utf8'));
  } else {
    snapshot = await fetchSnapshot();
    await mkdir('data', { recursive: true });
    await writeFile('data/snapshot.json', JSON.stringify(snapshot));
  }
  const d = derive(snapshot);
  const { views, page, registry: reg } = build(d);

  await rm(OUT, { recursive: true, force: true });
  await mkdir(`${OUT}/assets`, { recursive: true });
  await cp('assets/fonts', `${OUT}/assets/fonts`, { recursive: true });
  await cp('assets/web', `${OUT}/assets/brand`, { recursive: true });
  await cp('src/style.css', `${OUT}/assets/style.css`);
  await cp('src/app.js', `${OUT}/assets/app.js`);

  await writeFile(`${OUT}/index.html`, page('overview', './'));
  for (const v of views.slice(1)) {
    await mkdir(`${OUT}/v/${v.id}`, { recursive: true });
    await writeFile(`${OUT}/v/${v.id}/index.html`, page(v.id, '../../'));
  }
  await mkdir(`${OUT}/v/overview`, { recursive: true });
  await writeFile(`${OUT}/v/overview/index.html`, page('overview', '../../'));

  // Everything the page draws, plus the source of every written number.
  const { raw, tasks, ...meta } = snapshot;
  await writeFile(`${OUT}/data.json`, JSON.stringify({ ...meta, numbers: reg, derived: d }));
  await writeFile(`${OUT}/numbers.json`, JSON.stringify({ asOf: d.asOf, numbers: reg }, null, 1));
  await writeFile(`${OUT}/robots.txt`, 'User-agent: *\nAllow: /\n');
  await writeFile(`${OUT}/.nojekyll`, '');

  await renderCards(d, `${OUT}/cards`);
  console.log(`built ${OUT}/ (${views.length} views, ${reg.length} sourced numbers) as of ${d.asOf}`);
}
