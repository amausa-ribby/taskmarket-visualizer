// Fetches every endpoint the dashboard uses from https://api.taskmarket.dev and
// writes one snapshot file (data/snapshot.json). Each response is stored next to
// the exact URL it came from, so any number on the page can be traced back.
//
// Usage: node scripts/fetch.mjs [--out data/snapshot.json]

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export const API = process.env.TASKMARKET_API || 'https://api.taskmarket.dev';
export const CHAINS = [
  { id: 4217, name: 'Tempo', token: 'OUSD' },
  { id: 8453, name: 'Base', token: 'USDC' },
];
export const SERIES_RANGES = [
  { range: '7d', bucket: 'day' },
  { range: '30d', bucket: 'day' },
  { range: '90d', bucket: 'day' },
  { range: 'all', bucket: 'week' },
];
export const HEATMAP_RANGES = ['7d', '30d', '90d', 'all'];
export const FEED_LIMIT = 50; // the API maximum

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function getJson(path, { tries = 4 } = {}) {
  const url = API + path;
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, {
        headers: { accept: 'application/json', 'user-agent': 'taskmarket-visualizer (+github.com/amausa-ribby/taskmarket-visualizer)' },
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}: ${(await res.text()).slice(0, 200)}`);
      return await res.json();
    } catch (err) {
      lastErr = err;
      await sleep(800 * 2 ** i);
    }
  }
  throw lastErr;
}

// Runs async jobs with a small concurrency cap so we stay polite to the API.
async function pool(jobs, limit = 4) {
  const out = new Array(jobs.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (next < jobs.length) {
        const i = next++;
        out[i] = await jobs[i]();
      }
    }),
  );
  return out;
}

// First line of the description, without markdown heading marks.
function taskTitle(desc) {
  const line = String(desc || '').split(/\n|\\n/).find((l) => l.trim()) || '';
  return line.replace(/^#+\s*/, '').trim().slice(0, 140);
}

async function allTasks(chainId) {
  const tasks = [];
  let cursor = null;
  let pages = 0;
  do {
    const path = `/api/tasks?chainId=${chainId}&sort=newest&limit=100` + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : '');
    const page = await getJson(path);
    pages++;
    for (const t of page.tasks) {
      // Keep only the fields the dashboard reads; descriptions are trimmed to a title line.
      tasks.push({
        id: t.id,
        ref: t.referenceCode,
        chainId: t.chainId,
        requester: t.requester,
        title: taskTitle(t.description),
        reward: t.reward,
        createdAt: t.createdAt,
        expiryTime: t.expiryTime,
        status: t.status,
        mode: t.mode,
        submissionCount: t.submissionCount,
        awardCount: t.awardCount,
        winner: t.primaryAward ? t.primaryAward.workerAddress : null,
        submissionWindowOpen: t.submissionWindowOpen,
        phase: t.phase,
      });
    }
    cursor = page.hasMore ? page.nextCursor : null;
    if (pages > 500) throw new Error('task pagination did not end');
  } while (cursor);
  return { path: `/api/tasks?chainId=${chainId}&sort=newest&limit=100&cursor=…`, pages, tasks };
}

export async function fetchSnapshot() {
  const startedAt = new Date();
  const endpoints = [];
  for (const c of CHAINS) {
    endpoints.push({ key: `stats.${c.id}`, path: `/api/market/stats?chainId=${c.id}` });
    endpoints.push({ key: `breakdowns.${c.id}`, path: `/api/stats/breakdowns?chainId=${c.id}` });
    for (const s of SERIES_RANGES)
      endpoints.push({ key: `series.${s.range}.${c.id}`, path: `/api/stats/platform-time-series?chainId=${c.id}&range=${s.range}&bucket=${s.bucket}` });
    for (const r of HEATMAP_RANGES)
      endpoints.push({ key: `heatmapHow.${r}.${c.id}`, path: `/api/stats/activity-heatmap?chainId=${c.id}&range=${r}&dimension=hourOfWeek` });
    endpoints.push({ key: `heatmapMode.30d.${c.id}`, path: `/api/stats/activity-heatmap?chainId=${c.id}&range=30d&dimension=mode` });
    endpoints.push({ key: `feed.${c.id}`, path: `/api/stats/activity-feed?chainId=${c.id}&limit=${FEED_LIMIT}` });
  }

  const responses = await pool(endpoints.map((e) => () => getJson(e.path)));
  const raw = {};
  endpoints.forEach((e, i) => (raw[e.key] = { url: API + e.path, data: responses[i] }));

  const tasks = {};
  for (const c of CHAINS) tasks[c.id] = await allTasks(c.id);

  const finishedAt = new Date();
  return {
    api: API,
    chains: CHAINS,
    // "data as of" = the moment the last request finished.
    asOf: finishedAt.toISOString(),
    fetchStartedAt: startedAt.toISOString(),
    raw,
    tasks,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const outIdx = process.argv.indexOf('--out');
  const out = outIdx > -1 ? process.argv[outIdx + 1] : 'data/snapshot.json';
  const snap = await fetchSnapshot();
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, JSON.stringify(snap));
  const n = Object.values(snap.tasks).reduce((a, t) => a + t.tasks.length, 0);
  console.log(`snapshot ${snap.asOf}: ${Object.keys(snap.raw).length} endpoint responses, ${n} tasks -> ${out}`);
}
