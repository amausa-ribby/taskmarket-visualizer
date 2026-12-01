// Client-side drawing only. Every value comes from the JSON embedded in the page
// at build time (no API calls from the browser). No dependencies, no tracking.
(() => {
  const D = JSON.parse(document.getElementById('data').textContent);
  const NS = 'http://www.w3.org/2000/svg';
  const C = { cream: '#EFE9E2', muted: '#B0A79D', line: '#453E37', panel: '#221E1A', ground: '#12100E', magenta: '#E74079', salmon: '#D9A097', paper: '#FFF6E8' };
  const CHAIN = Object.fromEntries(D.chains.map((c) => [c.id, c]));

  const fmtN = (n) => Math.round(n).toLocaleString('en-US');
  const fmtA = (n) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const short = (a) => (a && a.startsWith('0x') ? a.slice(0, 6) + '…' + a.slice(-4) : a);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  function el(tag, attrs = {}, parent) {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  }
  function svg(host, w, h) {
    host.innerHTML = '';
    const s = el('svg', { viewBox: `0 0 ${w} ${h}`, role: 'img' }, host);
    const defs = el('defs', {}, s);
    const p = el('pattern', { id: 'hatch-' + host.id, width: 5, height: 5, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, defs);
    el('rect', { width: 5, height: 5, fill: C.panel }, p);
    el('rect', { width: 3, height: 5, fill: C.salmon }, p);
    return s;
  }
  // Rounded-top bar anchored to the baseline (4px data-end radius).
  function barPath(x, y, w, h, r = 4) {
    r = Math.min(r, w / 2, h);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }
  const dataKey = (flag, id) => (flag ? 'all' : id);
  // Phones get a narrower drawing canvas so labels stay readable.
  const CW = () => (innerWidth < 640 ? 520 : 900);

  // ---------- tooltip ----------
  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.setAttribute('role', 'status');
  document.body.appendChild(tip);
  function showTip(evt, html) {
    tip.innerHTML = html;
    tip.classList.add('on');
    const pt = evt.touches ? evt.touches[0] : evt;
    const r = tip.getBoundingClientRect();
    let x = pt.clientX + 14;
    let y = pt.clientY + 14;
    if (x + r.width > innerWidth - 8) x = pt.clientX - r.width - 14;
    if (y + r.height > innerHeight - 8) y = pt.clientY - r.height - 14;
    tip.style.left = Math.max(8, x) + 'px';
    tip.style.top = Math.max(8, y) + 'px';
  }
  const hideTip = () => tip.classList.remove('on');
  function hover(node, html) {
    node.addEventListener('pointermove', (e) => showTip(e, html()));
    node.addEventListener('pointerleave', hideTip);
    node.style.cursor = 'default';
  }
  addEventListener('scroll', hideTip, { passive: true });

  // ---------- chips ----------
  function chips(container, onChange) {
    const btns = [...container.querySelectorAll('.chip')];
    btns.forEach((b) =>
      b.addEventListener('click', () => {
        btns.forEach((x) => x.setAttribute('aria-pressed', x === b ? 'true' : 'false'));
        onChange(b.dataset.v);
      }),
    );
    return () => btns.find((b) => b.getAttribute('aria-pressed') === 'true').dataset.v;
  }

  // ---------- over time ----------
  const METRICS = {
    agents: { label: 'Active agents', unit: '', fmt: fmtN },
    tasks: { label: 'Tasks posted', unit: '', fmt: fmtN },
    rewards: { label: 'Rewards put up', unit: ' OUSD+USDC', fmt: fmtA },
    paid: { label: 'Rewards paid', unit: ' OUSD+USDC', fmt: fmtA },
  };
  function niceMax(v) {
    if (v <= 0) return 1;
    const p = 10 ** Math.floor(Math.log10(v));
    for (const m of [1, 2, 4, 6, 8, 10]) if (m * p >= v) return m * p;
    return 10 * p;
  }
  function axisY(s, W, H, L, T, max, fmt) {
    for (let i = 0; i <= 4; i++) {
      const v = (max * i) / 4;
      const y = T + H - (H * i) / 4;
      el('line', { x1: L, x2: W, y1: y, y2: y, stroke: C.line, 'stroke-width': 1, 'stroke-dasharray': i ? '2 4' : null }, s);
      el('text', { x: L - 8, y: y + 4, 'text-anchor': 'end' }, s).textContent = fmt(v);
    }
  }
  function drawBars(host, rows, key, opts = {}) {
    const W = CW(), H = opts.h || 300, L = 64, T = 14, B = 28;
    const s = svg(host, W, H);
    const ih = H - T - B;
    const vals = rows.map((r) => r[key]);
    const max = niceMax(Math.max(...vals, 0));
    const fmtAxis = (v) => (v >= 1000 ? (v / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 }) + 'k' : fmtN(v));
    axisY(s, W, ih, L, T, max, fmtAxis);
    const n = rows.length;
    const step = (W - L) / n;
    const gap = Math.max(2, Math.min(step * 0.25, 8));
    const bw = Math.max(1.5, step - gap);
    const peak = vals.indexOf(Math.max(...vals));
    rows.forEach((r, i) => {
      const v = r[key];
      const h = max ? (ih * v) / max : 0;
      const x = L + i * step + gap / 2;
      if (h > 0) el('path', { d: barPath(x, T + ih - h, bw, h, Math.min(4, bw / 2)), fill: i === peak ? C.magenta : C.cream, opacity: i === peak ? 1 : 0.85 }, s);
      const hit = el('rect', { x: L + i * step, y: T, width: step, height: ih, fill: 'transparent' }, s);
      hover(hit, () => `<div class="s">${esc(opts.label(r))}</div><b>${opts.fmt(v)}</b>${opts.unit ? `<span class="s">${opts.unit}</span>` : ''}${opts.extra ? opts.extra(r) : ''}`);
    });
    // Selective x labels: about 6 across.
    const every = Math.max(1, Math.ceil(n / 6));
    rows.forEach((r, i) => {
      if (i % every && i !== n - 1) return;
      if (i !== n - 1 && n - 1 - i < every / 2) return;
      el('text', { x: L + i * step + step / 2, y: H - 8, 'text-anchor': 'middle' }, s).textContent = opts.tick(r);
    });
    if (vals[peak] > 0) {
      const px = L + peak * step + step / 2;
      const py = T + ih - (ih * vals[peak]) / max - 6;
      const t = el('text', { x: Math.min(Math.max(px, L + 30), W - 30), y: Math.max(py, 10), 'text-anchor': 'middle' }, s);
      t.textContent = 'peak ' + opts.fmt(vals[peak]);
      t.style.fill = C.cream;
    }
  }
  const md = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

  function initSeries() {
    const host = document.getElementById('series-chart');
    if (!host) return;
    let metric = 'agents';
    let range = '30d';
    const total = document.getElementById('series-total');
    const draw = () => {
      const rows = D.series[range][dataKey(D.platform.series, D.chains[0].id)];
      const m = METRICS[metric];
      const weekly = range === 'all';
      drawBars(host, rows, metric, {
        fmt: m.fmt,
        unit: m.unit,
        label: (r) => (weekly ? 'Week of ' : '') + md(r.t) + (r.t === D.asOf.slice(0, 10) ? ' (so far today)' : ''),
        tick: (r) => md(r.t),
      });
      const sum = rows.reduce((a, r) => a + r[metric], 0);
      total.textContent =
        metric === 'agents'
          ? `Peak ${fmtN(Math.max(...rows.map((r) => r.agents)))} active agents in one ${weekly ? 'week' : 'day'} in this range.`
          : `${m.fmt(sum)}${m.unit} in this range (${rows.length} ${weekly ? 'weeks' : 'days'}).`;
      document.getElementById('series-table').innerHTML =
        '<table><thead><tr><th>' + (weekly ? 'Week of' : 'Day') + '</th>' + Object.values(METRICS).map((x) => `<th class="r">${x.label}</th>`).join('') + '</tr></thead><tbody>' +
        rows.map((r) => `<tr><td class="mono">${r.t}</td><td class="r mono">${fmtN(r.agents)}</td><td class="r mono">${fmtN(r.tasks)}</td><td class="r mono">${fmtA(r.rewards)}</td><td class="r mono">${fmtA(r.paid)}</td></tr>`).join('') +
        '</tbody></table>';
    };
    chips(document.getElementById('series-metric'), (v) => ((metric = v), draw()));
    chips(document.getElementById('series-range'), (v) => ((range = v), draw()));
    draw();
  }

  // ---------- heatmap ----------
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function initHeat() {
    const host = document.getElementById('heat-chart');
    if (!host) return;
    let range = '30d';
    const draw = () => {
      const g = D.heatmap[range][dataKey(D.platform.heatmap, D.chains[0].id)];
      const W = CW(), L = 40, T = 22, cw = (W - L) / 24, ch = 30, H = T + ch * 7 + 6;
      const s = svg(host, W, H);
      const max = Math.max(...g.flat(), 1);
      let best = [0, 0];
      g.forEach((row, d) => row.forEach((v, h) => v > g[best[0]][best[1]] && (best = [d, h])));
      for (let h = 0; h < 24; h += 3) el('text', { x: L + h * cw + cw / 2, y: 12, 'text-anchor': 'middle' }, s).textContent = String(h).padStart(2, '0');
      g.forEach((row, d) => {
        el('text', { x: L - 8, y: T + d * ch + ch / 2 + 4, 'text-anchor': 'end' }, s).textContent = DOW[d];
        row.forEach((v, h) => {
          const isBest = d === best[0] && h === best[1];
          const r = el('rect', {
            x: L + h * cw + 1, y: T + d * ch + 1, width: cw - 2, height: ch - 2, rx: 4,
            fill: isBest ? C.magenta : C.cream,
            'fill-opacity': isBest ? 1 : v ? 0.06 + 0.84 * Math.sqrt(v / max) : 0.03,
          }, s);
          hover(r, () => `<div class="s">${DOW[d]} ${String(h).padStart(2, '0')}:00–${String(h).padStart(2, '0')}:59 UTC</div><b>${fmtN(v)}</b> <span class="s">events</span>`);
        });
      });
      const total = g.flat().reduce((a, b) => a + b, 0);
      document.getElementById('heat-note').textContent = `${fmtN(total)} events in this range. Busiest hour: ${DOW[best[0]]} ${String(best[1]).padStart(2, '0')}:00 UTC with ${fmtN(g[best[0]][best[1]])} (highlighted).`;
    };
    chips(document.getElementById('heat-range'), (v) => ((range = v), draw()));
    draw();
  }

  function initModeHeat() {
    const host = document.getElementById('modeheat-chart');
    if (!host) return;
    const m = D.modeHeat[dataKey(D.platform.heatmap, D.chains[0].id)];
    const W = CW(), L = 86, T = 8, n = m.cols.length, cw = (W - L) / n, ch = 28, H = T + ch * m.rows.length + 24;
    const s = svg(host, W, H);
    const max = Math.max(...Object.values(m.grid).flat(), 1);
    m.rows.forEach((row, ri) => {
      el('text', { x: L - 8, y: T + ri * ch + ch / 2 + 4, 'text-anchor': 'end' }, s).textContent = row;
      m.grid[row].forEach((v, ci) => {
        const r = el('rect', { x: L + ci * cw + 1, y: T + ri * ch + 1, width: Math.max(1, cw - 2), height: ch - 2, rx: 3, fill: C.cream, 'fill-opacity': v ? 0.08 + 0.82 * Math.sqrt(v / max) : 0.03 }, s);
        hover(r, () => `<div class="s">${esc(row)} · ${md(m.cols[ci])}</div><b>${fmtN(v)}</b> <span class="s">tasks</span>`);
      });
    });
    [0, Math.floor(n / 2), n - 1].forEach((ci) => {
      el('text', { x: L + ci * cw + cw / 2, y: H - 6, 'text-anchor': ci === 0 ? 'start' : ci === n - 1 ? 'end' : 'middle' }, s).textContent = md(m.cols[ci]);
    });
  }

  // ---------- money flow (poster -> winner) ----------
  function initFlow() {
    const host = document.getElementById('flow-chart');
    if (!host) return;
    const draw = (chainId) => {
      const f = D.flow[chainId];
      const tok = CHAIN[chainId].token;
      const W = CW(), H = W < 900 ? 520 : 440, T = 26, gap = 8, nw = 14, xL = W < 900 ? 112 : 150, xR = W - xL - nw;
      const s = svg(host, W, H);
      const total = f.total || 1;
      const avail = (side) => H - T - 8 - gap * (side.length - 1);
      const layout = (nodes, x) => {
        let y = T;
        const sc = avail(nodes) / total;
        return Object.fromEntries(nodes.map((n) => { const h = Math.max(2, n.v * sc); const o = { ...n, x, y, h, used: 0 }; y += h + gap; return [n.id, o]; }));
      };
      const P = layout(f.posters, xL);
      const Wn = layout(f.winners, xR);
      el('text', { x: xL + nw, y: 12, 'text-anchor': 'end' }, s).textContent = 'Posters';
      el('text', { x: xR, y: 12 }, s).textContent = 'Winners';
      const links = [...f.links].sort((a, b) => b.v - a.v);
      const biggest = links[0];
      // Stable ordering so ribbons do not cross more than needed.
      const order = (ids) => Object.keys(ids);
      const pIdx = Object.fromEntries(order(P).map((k, i) => [k, i]));
      const wIdx = Object.fromEntries(order(Wn).map((k, i) => [k, i]));
      const sorted = [...f.links].sort((a, b) => pIdx[a.s] - pIdx[b.s] || wIdx[a.t] - wIdx[b.t]);
      const sc = avail(f.posters) / total;
      const wsc = avail(f.winners) / total;
      const tOff = {};
      const sortedT = [...f.links].sort((a, b) => wIdx[a.t] - wIdx[b.t] || pIdx[a.s] - pIdx[b.s]);
      sortedT.forEach((l) => { const n = Wn[l.t]; tOff[l.s + '>' + l.t] = n.y + n.used; n.used += l.v * wsc; });
      sorted.forEach((l) => {
        const a = P[l.s];
        const y0 = a.y + a.used + (l.v * sc) / 2;
        a.used += l.v * sc;
        const y1 = tOff[l.s + '>' + l.t] + (l.v * wsc) / 2;
        const x0 = xL + nw, x1 = xR, mx = (x0 + x1) / 2;
        const isBig = l === biggest;
        const p = el('path', {
          d: `M${x0},${y0}C${mx},${y0} ${mx},${y1} ${x1},${y1}`,
          fill: 'none', stroke: isBig ? C.magenta : C.cream,
          'stroke-opacity': isBig ? 0.85 : 0.22, 'stroke-width': Math.max(1, (l.v * (sc + wsc)) / 2),
        }, s);
        hover(p, () => `<div class="s">${l.s === 'other' ? 'Other posters' : short(l.s)} → ${l.t === 'other' ? 'other winners' : short(l.t)}</div><b>${fmtA(l.v)}</b> <span class="s">${tok}</span>`);
        p.addEventListener('pointerenter', () => p.setAttribute('stroke-opacity', isBig ? 1 : 0.5));
        p.addEventListener('pointerleave', () => p.setAttribute('stroke-opacity', isBig ? 0.85 : 0.22));
      });
      // Labels sit at each node's centre, pushed apart so they never overlap.
      const labels = (nodes, side) => {
        const LH = 28;
        const ys = nodes.map((n) => n.y + n.h / 2);
        for (let i = 1; i < ys.length; i++) ys[i] = Math.max(ys[i], ys[i - 1] + LH);
        const over = ys.length ? ys.at(-1) - (H - 14) : 0;
        if (over > 0) for (let i = ys.length - 1; i >= 0; i--) ys[i] = Math.min(ys[i] - (i === ys.length - 1 ? over : 0), i < ys.length - 1 ? ys[i + 1] - LH : Infinity);
        nodes.forEach((n, i) => {
          el('rect', { x: n.x, y: n.y, width: nw, height: n.h, rx: 3, fill: C.paper }, s);
          const name = n.id === 'other' ? `${fmtN(n.count)} others` : short(n.id);
          const tx = side === 'L' ? n.x - 8 : n.x + nw + 8;
          const anchor = side === 'L' ? 'end' : 'start';
          const t1 = el('text', { x: tx, y: ys[i] - 1, 'text-anchor': anchor }, s);
          t1.textContent = name;
          t1.style.fill = C.cream;
          el('text', { x: tx, y: ys[i] + 12, 'text-anchor': anchor }, s).textContent = fmtA(n.v) + ' ' + tok;
        });
      };
      labels(Object.values(P), 'L');
      labels(Object.values(Wn), 'R');
      document.getElementById('flow-note').innerHTML =
        `${fmtA(f.total)} ${tok} across ${fmtN(f.tasks)} completed single-winner tasks on ${CHAIN[chainId].name}, from ${fmtN(f.posterCount)} posters to ${fmtN(f.winnerCount)} winners. ` +
        `The brightest ribbon is the largest single poster → winner pair (${fmtA(biggest.v)} ${tok}). ` +
        `${fmtN(f.multiWinnerExcluded)} completed tasks with more than one winner are left out, because the task list names only the primary winner.`;
    };
    chips(document.getElementById('flow-chain'), (v) => draw(+v));
    draw(D.chains[0].id);
  }

  // ---------- the swarm: open tasks, sized by reward, raised by entries ----------
  function initSwarm() {
    const host = document.getElementById('swarm-chart');
    if (!host) return;
    const asOf = new Date(D.asOf);
    let which = 'all';
    const draw = () => {
      const items = D.swarm.filter((t) => t.windowOpen && (which === 'all' || String(t.chainId) === which));
      const W = CW(), H = 380, L = 54, T = 16, B = 30;
      const s = svg(host, W, H);
      const hrs = items.map((t) => Math.max(0, (new Date(t.expiry) - asOf) / 36e5));
      const maxH = niceMax(Math.max(24, ...hrs));
      const maxS = niceMax(Math.max(5, ...items.map((t) => t.subs)));
      const maxR = Math.max(1, ...items.map((t) => t.reward));
      const ih = H - T - B;
      const ys = (v) => T + ih - ih * Math.sqrt(v / maxS);
      for (const f of [0, 0.25, 0.5, 0.75, 1]) {
        const v = Math.round(maxS * f * f);
        const y = ys(v);
        el('line', { x1: L, x2: W, y1: y, y2: y, stroke: C.line, 'stroke-dasharray': f ? '2 4' : null }, s);
        el('text', { x: L - 8, y: y + 4, 'text-anchor': 'end' }, s).textContent = fmtN(v);
      }
      for (const f of [0, 0.25, 0.5, 0.75, 1]) {
        const v = maxH * f;
        el('text', { x: L + (W - L - 10) * f, y: H - 8, 'text-anchor': f === 0 ? 'start' : f === 1 ? 'end' : 'middle' }, s).textContent = v === 0 ? 'closing now' : v >= 48 ? `${Math.round(v / 24)}d left` : `${Math.round(v)}h left`;
      }
      const top = items[0];
      [...items].sort((a, b) => b.reward - a.reward).forEach((t, i) => {
        const h = Math.max(0, (new Date(t.expiry) - asOf) / 36e5);
        const x = L + (W - L - 10) * (h / maxH);
        const y = ys(t.subs);
        const r = 4 + 22 * Math.sqrt(t.reward / maxR);
        const isTop = t === top;
        const base = t.chainId === 8453;
        const c = el('circle', {
          cx: x, cy: y, r,
          fill: isTop ? C.magenta : base ? `url(#hatch-${host.id})` : C.cream,
          'fill-opacity': isTop ? 0.95 : base ? 0.9 : 0.55,
          stroke: isTop ? C.magenta : base ? C.salmon : C.ground, 'stroke-width': isTop || base ? 1.5 : 2,
        }, s);
        hover(c, () => `<div class="s">${esc(t.ref)} · ${CHAIN[t.chainId].name} · ${esc(t.mode)}</div>${esc(t.title)}<br><b>${fmtN(t.subs)}</b> <span class="s">entries</span> · <b>${fmtA(t.reward)}</b> <span class="s">${CHAIN[t.chainId].token}</span><br><span class="s">closes ${h >= 48 ? Math.round(h / 24) + ' days' : h.toFixed(1) + ' h'} after data as of</span>`);
      });
      if (top) {
        const h = Math.max(0, (new Date(top.expiry) - asOf) / 36e5);
        const x = L + (W - L - 10) * (h / maxH);
        const t = el('text', { x: Math.min(x + 30, W - 4), y: ys(top.subs) + 4, 'text-anchor': x + 30 > W - 200 ? 'end' : 'start' }, s);
        t.textContent = `${top.ref}: ${fmtN(top.subs)} entries`;
        t.style.fill = C.cream;
      }
      const list = document.getElementById('swarm-list');
      list.innerHTML = items.slice(0, 8).map((t) => `<tr><td><span class="tag">${CHAIN[t.chainId].name}</span><span class="mono">${esc(t.ref)}</span><br><span class="muted">${esc(t.title)}</span></td><td class="r mono">${fmtN(t.subs)}</td><td class="r mono">${fmtA(t.reward)} ${CHAIN[t.chainId].token}</td></tr>`).join('');
      document.getElementById('swarm-count').textContent = `${fmtN(items.length)} tasks taking entries`;
    };
    chips(document.getElementById('swarm-chain'), (v) => ((which = v), draw()));
    draw();
  }

  // ---------- distinct posters per week ----------
  function initPosters() {
    const host = document.getElementById('posters-chart');
    if (!host) return;
    let which = 'all';
    let range = '26';
    const draw = () => {
      const rows = range === 'all' ? D.weekly : D.weekly.slice(-+range);
      const label = which === 'all' ? 'Distinct posters, both chains' : `Distinct posters on ${CHAIN[which].name}`;
      drawBars(host, rows, which, {
        h: 260, fmt: fmtN, unit: ' posters',
        label: (r) => `Week of ${md(r.t)} (Mon–Sun UTC)` + (r.t === D.weekly.at(-1).t ? ', so far' : ''),
        tick: (r) => md(r.t),
        extra: (r) => `<div class="s">${D.chains.map((c) => `${c.name} ${fmtN(r[c.id])}`).join(' · ')} · ${fmtN(r.tasks)} tasks</div>`,
      });
      document.getElementById('posters-label').textContent = label;
    };
    chips(document.getElementById('posters-chain'), (v) => ((which = v), draw()));
    chips(document.getElementById('posters-range'), (v) => ((range = v), draw()));
    draw();
  }

  // ---------- feed filter + relative times ----------
  function initFeed() {
    const box = document.getElementById('feed-chain');
    if (!box) return;
    chips(box, (v) => document.querySelectorAll('#feed-list li').forEach((li) => (li.hidden = v !== 'all' && li.dataset.chain !== v)));
  }
  function rel() {
    const a = new Date(D.asOf);
    const mins = Math.round((Date.now() - a) / 6e4);
    const txt = mins < 1 ? 'just now' : mins < 90 ? `${mins} min ago` : `${Math.round(mins / 60)} h ago`;
    document.querySelectorAll('[data-rel]').forEach((e) => (e.textContent = txt));
  }

  // ---------- share ----------
  const toast = document.createElement('div');
  toast.className = 'toast';
  document.body.appendChild(toast);
  document.querySelectorAll('[data-share]').forEach((b) =>
    b.addEventListener('click', async () => {
      const url = new URL(b.dataset.share, document.baseURI).href;
      const title = b.dataset.title;
      try {
        if (navigator.share && matchMedia('(pointer: coarse)').matches) return await navigator.share({ title, url });
        await navigator.clipboard.writeText(url);
        toast.textContent = 'Link copied';
      } catch {
        toast.textContent = url;
      }
      toast.classList.add('on');
      setTimeout(() => toast.classList.remove('on'), 1800);
    }),
  );

  initSeries();
  initHeat();
  initModeHeat();
  initFlow();
  initSwarm();
  initPosters();
  initFeed();
  rel();
  setInterval(rel, 60_000);
  const v = document.body.dataset.view;
  if (v && v !== 'overview' && !location.hash) document.getElementById(v)?.scrollIntoView();
})();
