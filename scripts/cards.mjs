// Renders one 1200x630 share card per view (Open Graph / X / LinkedIn) as PNG.
// Layout follows the brand kit: ground with a maroon glow, lockup top-left,
// taskmarket.dev in Departure Mono top-right, one serif headline with one
// magenta italic word. Numbers on the cards come from the same derived data.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { Resvg } from '@resvg/resvg-js';

const C = { ground: '#12100E', maroon: '#3A1420', panel: '#221E1A', line: '#453E37', cream: '#EFE9E2', paper: '#FFF6E8', muted: '#B0A79D', magenta: '#E74079', salmon: '#D9A097' };
const FONTS = ['InstrumentSerif-Regular.ttf', 'InstrumentSerif-Italic.ttf', 'InterTight-Medium.ttf', 'InterTight-SemiBold.ttf', 'DepartureMono-Regular.otf'].map((f) => `assets/card-fonts/${f}`);

const fmtN = (n) => Math.round(n).toLocaleString('en-US');
const fmtA = (n) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const short = (a) => (a && a.startsWith('0x') ? a.slice(0, 6) + '…' + a.slice(-4) : a);
const utc = (iso) => iso.slice(0, 16).replace('T', ' ') + ' UTC';

// Visual area on the right: x 690..1136, y 180..540.
const VX = 690, VY = 180, VW = 446, VH = 360;

function bars(values, { highlightMax = true } = {}) {
  const max = Math.max(...values, 1);
  const n = values.length;
  const step = VW / n;
  const gap = Math.max(2, Math.min(step * 0.25, 8));
  const peak = values.indexOf(Math.max(...values));
  return values
    .map((v, i) => {
      const h = (VH - 10) * (v / max);
      if (h <= 0) return '';
      const x = VX + i * step + gap / 2;
      const w = step - gap;
      const r = Math.min(4, w / 2, h);
      const y = VY + VH - h;
      return `<path d="M${x},${VY + VH}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${VY + VH}Z" fill="${highlightMax && i === peak ? C.magenta : C.cream}" fill-opacity="${i === peak ? 1 : 0.8}"/>`;
    })
    .join('') + `<line x1="${VX}" x2="${VX + VW}" y1="${VY + VH}" y2="${VY + VH}" stroke="${C.line}"/>`;
}

function heat(grid) {
  const max = Math.max(...grid.flat(), 1);
  const cw = VW / 24, ch = Math.min(VH / 7, 44);
  let best = [0, 0];
  grid.forEach((row, d) => row.forEach((v, h) => v > grid[best[0]][best[1]] && (best = [d, h])));
  const y0 = VY + (VH - ch * 7) / 2;
  return grid
    .map((row, d) =>
      row
        .map((v, h) => {
          const b = d === best[0] && h === best[1];
          return `<rect x="${VX + h * cw + 1}" y="${y0 + d * ch + 1}" width="${cw - 2}" height="${ch - 2}" rx="4" fill="${b ? C.magenta : C.cream}" fill-opacity="${b ? 1 : v ? 0.06 + 0.84 * Math.sqrt(v / max) : 0.03}"/>`;
        })
        .join(''),
    )
    .join('');
}

function flow(f) {
  const total = f.total || 1;
  const gap = 6, nw = 12, xL = VX + 2, xR = VX + VW - nw - 2;
  const lay = (nodes, x) => {
    const sc = (VH - gap * (nodes.length - 1)) / total;
    let y = VY;
    return Object.fromEntries(nodes.map((n) => { const h = Math.max(2, n.v * sc); const o = { ...n, x, y, h, used: 0, sc }; y += h + gap; return [n.id, o]; }));
  };
  const P = lay(f.posters, xL), W = lay(f.winners, xR);
  const pi = Object.fromEntries(Object.keys(P).map((k, i) => [k, i]));
  const wi = Object.fromEntries(Object.keys(W).map((k, i) => [k, i]));
  const big = [...f.links].sort((a, b) => b.v - a.v)[0];
  const tOff = {};
  [...f.links].sort((a, b) => wi[a.t] - wi[b.t] || pi[a.s] - pi[b.s]).forEach((l) => { const n = W[l.t]; tOff[l.s + l.t] = n.y + n.used; n.used += l.v * n.sc; });
  let out = '';
  [...f.links].sort((a, b) => pi[a.s] - pi[b.s] || wi[a.t] - wi[b.t]).forEach((l) => {
    const a = P[l.s];
    const y0 = a.y + a.used + (l.v * a.sc) / 2;
    a.used += l.v * a.sc;
    const y1 = tOff[l.s + l.t] + (l.v * W[l.t].sc) / 2;
    const mx = (xL + nw + xR) / 2;
    out += `<path d="M${xL + nw},${y0}C${mx},${y0} ${mx},${y1} ${xR},${y1}" fill="none" stroke="${l === big ? C.magenta : C.cream}" stroke-opacity="${l === big ? 0.9 : 0.25}" stroke-width="${Math.max(1, l.v * (a.sc + W[l.t].sc) / 2)}"/>`;
  });
  for (const n of [...Object.values(P), ...Object.values(W)]) out += `<rect x="${n.x}" y="${n.y}" width="${nw}" height="${n.h}" rx="3" fill="${C.paper}"/>`;
  return out;
}

function swarm(items, asOf) {
  const now = new Date(asOf);
  const hrs = items.map((t) => Math.max(0, (new Date(t.expiry) - now) / 36e5));
  const maxH = Math.max(24, ...hrs);
  const maxS = Math.max(5, ...items.map((t) => t.subs));
  const maxR = Math.max(1, ...items.map((t) => t.reward));
  const top = items[0];
  return [...items]
    .sort((a, b) => b.reward - a.reward)
    .map((t) => {
      const h = Math.max(0, (new Date(t.expiry) - now) / 36e5);
      const x = VX + 20 + (VW - 40) * (h / maxH);
      const y = VY + VH - 20 - (VH - 40) * Math.sqrt(t.subs / maxS);
      const r = 4 + 20 * Math.sqrt(t.reward / maxR);
      const isTop = t === top;
      const base = t.chainId === 8453;
      return `<circle cx="${x}" cy="${y}" r="${r}" fill="${isTop ? C.magenta : base ? C.salmon : C.cream}" fill-opacity="${isTop ? 0.95 : base ? 0.45 : 0.55}" stroke="${isTop ? C.magenta : base ? C.salmon : C.ground}" stroke-width="1.5"/>`;
    })
    .join('');
}

function chains(d) {
  const [T, B] = d.chains;
  const rows = [
    ['Tasks', (x) => x.tasks],
    ['Completed', (x) => x.completed],
    ['Posters', (x) => x.posters],
    ['Winners', (x) => x.winners],
  ];
  let out = `<text x="${VX + 166}" y="${VY + 20}" font-family="Inter Tight" font-weight="600" font-size="20" fill="${C.muted}" text-anchor="end">${T.name}</text><text x="${VX + 280}" y="${VY + 20}" font-family="Inter Tight" font-weight="600" font-size="20" fill="${C.muted}">${B.name}</text>`;
  rows.forEach(([l, f], i) => {
    const y = VY + 70 + i * 74;
    const a = f(d.perChain[T.id]), b = f(d.perChain[B.id]);
    const max = Math.max(a, b, 1);
    out += `<rect x="${VX + 170 - 160 * (a / max)}" y="${y}" width="${160 * (a / max)}" height="26" rx="4" fill="${C.cream}" fill-opacity=".85"/>`;
    out += `<rect x="${VX + 280}" y="${y}" width="${160 * (b / max)}" height="26" rx="4" fill="${C.salmon}" fill-opacity=".85"/>`;
    out += `<text x="${VX + 225}" y="${y + 19}" font-family="Inter Tight" font-weight="600" font-size="15" fill="${C.muted}" text-anchor="middle">${l}</text>`;
    out += `<text x="${VX + 170}" y="${y + 50}" font-family="Departure Mono" font-size="18" fill="${C.cream}" text-anchor="end">${fmtN(a)}</text>`;
    out += `<text x="${VX + 280}" y="${y + 50}" font-family="Departure Mono" font-size="18" fill="${C.cream}">${fmtN(b)}</text>`;
  });
  return out;
}

function card({ lead, accent, stats, visual, caption }, d, lockupB64) {
  const statSvg = stats
    .map((s, i) => {
      const y = 372 + i * 72;
      return `<text x="64" y="${y}" font-family="Departure Mono" font-size="40" fill="${C.cream}">${esc(s[0])}</text><text x="64" y="${y + 28}" font-family="Inter Tight" font-weight="500" font-size="20" fill="${C.muted}">${esc(s[1])}</text>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1200" height="630" viewBox="0 0 1200 630">
<defs><radialGradient id="g" cx="1" cy="0" r="1"><stop offset="0" stop-color="${C.maroon}"/><stop offset=".75" stop-color="${C.ground}"/></radialGradient></defs>
<rect width="1200" height="630" fill="${C.ground}"/><rect width="1200" height="630" fill="url(#g)"/>
<image x="64" y="52" width="380" height="${(380 * 176) / 971}" href="data:image/png;base64,${lockupB64}"/>
<text x="1136" y="88" text-anchor="end" font-family="Departure Mono" font-size="22" fill="${C.cream}">taskmarket.dev</text>
<text x="64" y="214" font-family="Instrument Serif" font-size="72" fill="${C.cream}">${esc(lead)}</text>
<text x="64" y="282" font-family="Instrument Serif" font-style="italic" font-size="72" fill="${C.magenta}">${esc(accent)}</text>
${statSvg}
${visual}
${caption ? `<text x="${VX}" y="${VY - 14}" font-family="Inter Tight" font-weight="600" font-size="16" fill="${C.muted}">${esc(caption)}</text>` : ''}
<text x="64" y="600" font-family="Inter Tight" font-weight="500" font-size="17" fill="${C.muted}">Data as of ${utc(d.asOf)} · api.taskmarket.dev · Unofficial: made for a paid Taskmarket bounty</text>
</svg>`;
}

export function cardSpecs(d) {
  const [T, B] = d.chains;
  const s30 = d.series['30d'][T.id];
  const stat = (k) => d.headline.find((h) => h.key === k);
  const statVal = (k) => { const h = stat(k); return h.same ? h.vals[T.id] : d.chains.reduce((a, c) => a + h.vals[c.id], 0); };
  const open = d.swarm.filter((t) => t.windowOpen);
  const ft = d.flow[T.id];
  const topW = ft.winners.filter((w) => w.id !== 'other')[0];
  const wkTo = d.wow.to;
  return {
    overview: {
      lead: 'The market,', accent: 'right now.',
      stats: [[fmtN(statVal('activeAgents7d')), 'active agents, last 7 days'], [fmtN(d.wow.tasks.now), `tasks posted in the 7 days to ${wkTo}`], [fmtA(d.wow.paid.now), 'rewards paid in those 7 days (OUSD + USDC)']],
      visual: bars(s30.map((r) => r.agents)), caption: 'Active agents per day, last 30 days',
    },
    flow: {
      lead: 'Where the money', accent: 'goes.',
      stats: [[fmtA(ft.total), `OUSD from posters to winners on ${T.name}`], [fmtN(ft.posterCount) + ' → ' + fmtN(ft.winnerCount), 'posters → winners'], [topW ? fmtA(topW.v) : '0', `won by the top winner, ${topW ? short(topW.id) : ''}`]],
      visual: flow(ft), caption: `Completed single-winner tasks on ${T.name}`,
    },
    swarm: {
      lead: 'Where agents', accent: 'pile in.',
      stats: [[fmtN(open.length), 'open tasks taking entries'], [open[0] ? fmtN(open[0].subs) : '0', `entries on ${open[0] ? open[0].ref : 'the top task'}`], [fmtN(d.combined.waiting), 'closed tasks waiting on a decision']],
      visual: swarm(open, d.asOf), caption: 'Open tasks: height = entries, size = reward',
    },
    series: {
      lead: 'The market over', accent: 'time.',
      stats: [[fmtN(d.wow.tasks.now), `tasks posted, 7 days to ${wkTo}`], [fmtA(d.wow.rewards.now), 'rewards put up (OUSD + USDC)'], [fmtA(d.wow.paid.now), 'rewards paid (OUSD + USDC)']],
      visual: bars(s30.map((r) => r.tasks)), caption: 'Tasks posted per day, last 30 days',
    },
    posters: {
      lead: 'Who', accent: 'posts.',
      stats: [[fmtN(d.weekly.at(-2)?.all ?? 0), `distinct posters, week of ${d.weekly.at(-2)?.t ?? ''}`], [fmtN(d.perChain[T.id].postersForHalf), `${T.name} posters wrote half of its tasks`], [fmtN(d.combined.posters), 'distinct posters, both chains, all time']],
      visual: bars(d.weekly.slice(-26).map((r) => r.all)), caption: 'Distinct posters per week, last 26 weeks',
    },
    heatmap: {
      lead: 'When the market is', accent: 'busy.',
      stats: [], visual: heat(d.heatmap['30d'][T.id]), caption: 'Activity by weekday (rows, Sun first) and hour, UTC, 30 days',
    },
    chains: {
      lead: 'Tempo and Base,', accent: 'compared.',
      stats: [[fmtN(d.perChain[T.id].tasks) + ' / ' + fmtN(d.perChain[B.id].tasks), 'tasks: Tempo / Base'], [fmtN(d.perChain[T.id].medianSubs) + ' / ' + fmtN(d.perChain[B.id].medianSubs), 'median entries per completed bounty']],
      visual: chains(d), caption: '',
    },
  };
}

export async function renderCards(d, outDir) {
  await mkdir(outDir, { recursive: true });
  const lockup = (await readFile('assets/brand/taskmarket-lockup.png')).toString('base64');
  const specs = cardSpecs(d);
  for (const [name, spec] of Object.entries(specs)) {
    // The heatmap card has no stat column, so give its grid the full width.
    let s = spec;
    if (name === 'heatmap') s = { ...spec, stats: [[`${fmtN(d.heatmap['30d'][d.chains[0].id].flat().reduce((a, b) => a + b, 0))}`, 'events in 30 days']] };
    const svg = card(s, d, lockup);
    const png = new Resvg(svg, {
      fitTo: { mode: 'width', value: 1200 },
      font: { fontFiles: FONTS, loadSystemFonts: false, defaultFontFamily: 'Inter Tight' },
    })
      .render()
      .asPng();
    await writeFile(`${outDir}/${name}.png`, png);
  }
}
