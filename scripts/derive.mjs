// Turns a raw snapshot into the numbers the page shows. Pure functions only:
// the same snapshot always gives the same output, which is what makes every
// number reproducible from the API.

export const UNIT = 1e6; // OUSD and USDC both use 6 decimals

export const amt = (s) => Number(s || 0) / UNIT;
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
// Sums reward strings in integer base units first, then converts once (no float drift).
export const sumAmt = (xs) => sum(xs.map((t) => Number(t.reward || 0))) / UNIT;
const lc = (a) => String(a || '').toLowerCase();
const DAY = 864e5;

export function median(xs) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Monday 00:00 UTC of the week containing d (ISO weeks).
export function weekStart(d) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return t.toISOString().slice(0, 10);
}

// True when the API gave the same body for every chainId (platform-wide data).
export function sameForAllChains(raw, prefix, chains) {
  const bodies = chains.map((c) => JSON.stringify(raw[`${prefix}.${c.id}`].data));
  return bodies.every((b) => b === bodies[0]);
}

function seriesRows(rows) {
  return rows.map((r) => ({
    t: r.bucket,
    agents: r.activeAgents,
    tasks: r.tasksCreated,
    rewards: amt(r.rewardVolume),
    paid: amt(r.paidVolume),
    newAgents: r.newAgents,
    completed: r.completedTasks,
    settlements: r.settlements,
  }));
}

function chainTaskStats(tasks, asOf) {
  const by = (k) => tasks.reduce((m, t) => ((m[t[k]] = (m[t[k]] || 0) + 1), m), {});
  const completed = tasks.filter((t) => t.status === 'completed');
  const died = tasks.filter((t) => t.status === 'expired' || t.status === 'cancelled');
  const posters = new Set(tasks.map((t) => lc(t.requester)));
  const winners = new Set(completed.filter((t) => t.winner).map((t) => lc(t.winner)));

  // Concentration: how many tasks the busiest posters wrote.
  const perPoster = {};
  for (const t of tasks) perPoster[lc(t.requester)] = (perPoster[lc(t.requester)] || 0) + 1;
  const ranked = Object.entries(perPoster).sort((a, b) => b[1] - a[1]);
  const top = (n) => sum(ranked.slice(0, n).map((x) => x[1]));
  let acc = 0;
  let halfBy = 0;
  for (const [, n] of ranked) {
    acc += n;
    halfBy++;
    if (acc * 2 >= tasks.length) break;
  }

  const bounties = completed.filter((t) => t.mode === 'bounty');
  const subs = bounties.map((t) => t.submissionCount || 0);

  // Open but no longer taking entries: the requester has not picked a result yet.
  const waiting = tasks.filter((t) => t.status === 'open' && !t.submissionWindowOpen);
  const taking = tasks.filter((t) => t.status === 'open' && t.submissionWindowOpen);

  const last30 = tasks.filter((t) => new Date(asOf) - new Date(t.createdAt) <= 30 * DAY);

  return {
    tasks: tasks.length,
    byStatus: by('status'),
    byMode: by('mode'),
    rewardPosted: sumAmt(tasks),
    rewardCompleted: sumAmt(completed),
    completed: completed.length,
    died: died.length,
    diedReward: sumAmt(died),
    expired: tasks.filter((t) => t.status === 'expired').length,
    cancelled: tasks.filter((t) => t.status === 'cancelled').length,
    posters: posters.size,
    winners: winners.size,
    topPosterTasks: top(1),
    top5PosterTasks: top(5),
    postersForHalf: halfBy,
    completedBounties: bounties.length,
    medianSubs: median(subs),
    maxSubs: subs.length ? Math.max(...subs) : 0,
    bountiesWith10Plus: subs.filter((n) => n >= 10).length,
    waiting: waiting.length,
    waitingReward: sumAmt(waiting),
    waitingOldest: waiting.length ? waiting.reduce((a, t) => (t.expiryTime < a ? t.expiryTime : a), waiting[0].expiryTime) : null,
    taking: taking.length,
    takingReward: sumAmt(taking),
    tasks30d: last30.length,
    posters30d: new Set(last30.map((t) => lc(t.requester))).size,
    firstTaskAt: tasks.length ? tasks[tasks.length - 1].createdAt : null,
  };
}

// Distinct requester addresses per ISO week, per chain and across both chains.
function weeklyPosters(snapshot) {
  const weeks = {};
  for (const c of snapshot.chains) {
    for (const t of snapshot.tasks[c.id].tasks) {
      const w = weekStart(new Date(t.createdAt));
      weeks[w] ??= { all: new Set(), tasks: 0 };
      weeks[w][c.id] ??= new Set();
      weeks[w][c.id].add(lc(t.requester));
      weeks[w].all.add(lc(t.requester));
      weeks[w].tasks++;
    }
  }
  // Fill empty weeks so the bars sit on a true time axis.
  const keys = Object.keys(weeks).sort();
  const out = [];
  if (!keys.length) return out;
  for (let d = new Date(keys[0] + 'T00:00:00Z'); d.toISOString().slice(0, 10) <= keys.at(-1); d = new Date(+d + 7 * DAY)) {
    const k = d.toISOString().slice(0, 10);
    const w = weeks[k];
    const row = { t: k, all: w ? w.all.size : 0, tasks: w ? w.tasks : 0 };
    for (const c of snapshot.chains) row[c.id] = w && w[c.id] ? w[c.id].size : 0;
    out.push(row);
  }
  return out;
}

// Money flow: rewards of completed single-winner tasks, poster -> winner.
function moneyFlow(tasks, n = 6) {
  const single = tasks.filter((t) => t.status === 'completed' && t.winner && t.awardCount === 1);
  const multi = tasks.filter((t) => t.status === 'completed' && t.awardCount > 1);
  const totalBy = (key) => {
    const m = {};
    for (const t of single) m[lc(t[key])] = (m[lc(t[key])] || 0) + Number(t.reward);
    return Object.entries(m)
      .map(([k, v]) => [k, v / UNIT])
      .sort((a, b) => b[1] - a[1]);
  };
  const posters = totalBy('requester');
  const winners = totalBy('winner');
  const topP = new Set(posters.slice(0, n).map((x) => x[0]));
  const topW = new Set(winners.slice(0, n).map((x) => x[0]));
  const links = {};
  for (const t of single) {
    const p = topP.has(lc(t.requester)) ? lc(t.requester) : 'other';
    const w = topW.has(lc(t.winner)) ? lc(t.winner) : 'other';
    const k = p + '>' + w;
    links[k] = (links[k] || 0) + Number(t.reward);
  }
  const node = (list, top) => {
    const nodes = list.filter(([a]) => top.has(a)).map(([id, v]) => ({ id, v }));
    const rest = Math.round(sum(list.filter(([a]) => !top.has(a)).map((x) => x[1])) * UNIT) / UNIT;
    const restCount = list.length - nodes.length;
    if (rest > 0) nodes.push({ id: 'other', v: rest, count: restCount });
    return nodes;
  };
  return {
    tasks: single.length,
    total: sumAmt(single),
    multiWinnerExcluded: multi.length,
    posterCount: posters.length,
    winnerCount: winners.length,
    posters: node(posters, topP),
    winners: node(winners, topW),
    links: Object.entries(links).map(([k, v]) => {
      const [s, t] = k.split('>');
      return { s, t, v: v / UNIT };
    }),
  };
}

// The swarm: open tasks still taking submissions, with how many agents piled in.
function swarm(snapshot) {
  const out = [];
  for (const c of snapshot.chains) {
    for (const t of snapshot.tasks[c.id].tasks) {
      if (t.status !== 'open') continue;
      out.push({
        ref: t.ref,
        id: t.id,
        chainId: c.id,
        title: t.title,
        mode: t.mode,
        reward: amt(t.reward),
        subs: t.submissionCount || 0,
        createdAt: t.createdAt,
        expiry: t.expiryTime,
        windowOpen: !!t.submissionWindowOpen,
      });
    }
  }
  return out.sort((a, b) => b.subs - a.subs || b.reward - a.reward);
}

function heat(raw) {
  const grid = Array.from({ length: 7 }, () => Array(24).fill(0));
  for (const c of raw.cells) grid[+c.row][+c.col] = c.count;
  return grid;
}

function heatMode(raw) {
  const grid = {};
  for (const r of raw.rowKeys) grid[r] = raw.colKeys.map(() => 0);
  for (const c of raw.cells) grid[c.row][raw.colKeys.indexOf(c.col)] = c.count;
  return { rows: raw.rowKeys, cols: raw.colKeys, grid };
}

// Compares the last 7 full UTC days with the 7 before (today is partial, so it is left out).
function weekOverWeek(rows, asOf) {
  const today = asOf.slice(0, 10);
  const full = rows.filter((r) => r.t < today);
  const a = full.slice(-7);
  const b = full.slice(-14, -7);
  const f = (xs, k) => Math.round(sum(xs.map((r) => r[k])) * UNIT) / UNIT;
  const res = { from: a[0]?.t, to: a.at(-1)?.t, prevFrom: b[0]?.t, prevTo: b.at(-1)?.t };
  for (const k of ['tasks', 'rewards', 'paid', 'newAgents', 'settlements']) res[k] = { now: f(a, k), prev: f(b, k) };
  res.agentsPeak = Math.max(...a.map((r) => r.agents));
  res.agentsPeakDay = a.find((r) => r.agents === res.agentsPeak)?.t;
  return res;
}

export function derive(snapshot) {
  const { raw, chains, asOf } = snapshot;
  const platform = {
    stats: sameForAllChains(raw, 'stats', chains),
    breakdowns: sameForAllChains(raw, 'breakdowns', chains),
    series: sameForAllChains(raw, 'series.30d', chains),
    heatmap: sameForAllChains(raw, 'heatmapHow.30d', chains),
    feed: sameForAllChains(raw, 'feed', chains),
  };

  // Headline numbers: one row per field of /api/market/stats.
  const statKeys = Object.keys(raw[`stats.${chains[0].id}`].data);
  const headline = statKeys.map((k) => {
    const vals = Object.fromEntries(chains.map((c) => [c.id, raw[`stats.${c.id}`].data[k]]));
    const same = Object.values(vals).every((v) => v === vals[chains[0].id]);
    return { key: k, same, vals };
  });

  const series = {};
  for (const r of ['7d', '30d', '90d', 'all']) {
    series[r] = {};
    for (const c of chains) series[r][c.id] = seriesRows(raw[`series.${r}.${c.id}`].data);
  }

  const heatmap = {};
  for (const r of ['7d', '30d', '90d', 'all']) {
    heatmap[r] = {};
    for (const c of chains) heatmap[r][c.id] = heat(raw[`heatmapHow.${r}.${c.id}`].data);
  }
  const modeHeat = {};
  for (const c of chains) modeHeat[c.id] = heatMode(raw[`heatmapMode.30d.${c.id}`].data);

  const breakdowns = {};
  for (const c of chains) breakdowns[c.id] = raw[`breakdowns.${c.id}`].data;

  const perChain = {};
  const flow = {};
  for (const c of chains) {
    perChain[c.id] = chainTaskStats(snapshot.tasks[c.id].tasks, asOf);
    flow[c.id] = moneyFlow(snapshot.tasks[c.id].tasks);
  }

  // Posters across both chains (an address that posted on both counts once).
  const allTasks = chains.flatMap((c) => snapshot.tasks[c.id].tasks);
  const combined = chainTaskStats(allTasks.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)), asOf);

  const feed = {};
  for (const c of chains) feed[c.id] = raw[`feed.${c.id}`].data.items;

  const wow = weekOverWeek(series['30d'][chains[0].id], asOf);

  return {
    asOf,
    api: snapshot.api,
    chains,
    platform,
    headline,
    series,
    heatmap,
    modeHeat,
    breakdowns,
    perChain,
    combined,
    weekly: weeklyPosters(snapshot),
    flow,
    swarm: swarm(snapshot),
    feed,
    wow,
    urls: Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v.url])),
    taskListUrls: Object.fromEntries(chains.map((c) => [c.id, `${snapshot.api}/api/tasks?chainId=${c.id}&sort=newest&limit=100`])),
  };
}
