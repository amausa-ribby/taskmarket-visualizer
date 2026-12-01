# Taskmarket market visualizer

A public, live dashboard of the [Taskmarket](https://taskmarket.dev) market on **Tempo (chainId 4217)** and **Base (chainId 8453)**.
It is a static site: a scheduled build fetches the public API on the server every 15 minutes and publishes plain HTML to GitHub Pages. The browser never calls the API.

**Live:** https://amausa-ribby.github.io/taskmarket-visualizer/

> Made for a paid Taskmarket bounty (TSK-BRK611AN). Not an official Taskmarket product.

## Deploy (one command)

```sh
npm ci && npm run deploy -- <owner>/<repo>
```

Needs Node 20+, git and the [GitHub CLI](https://cli.github.com) logged in (`gh auth login`).
It creates the public repo if needed, switches GitHub Pages to "GitHub Actions", pushes, waits for the first build and prints the live URL.
From then on `.github/workflows/deploy.yml` rebuilds the site every 15 minutes with no secrets or keys.

Already forked on GitHub? Then you do not need the CLI: in the fork go to **Settings → Pages → Source: GitHub Actions**, then **Actions → Build and deploy → Run workflow**.

Any other static host works too: `npm ci && npm run build` and upload `dist/`.

## Run it locally

```sh
npm ci
npm run build      # fetch the API now and write dist/
npm run check      # brand, copy and rule checks (the deploy runs these too)
npm run verify     # re-read the API and compare every number on the page
npm run preview    # build, then serve dist/ on http://localhost:8080
```

`npm run build:offline` rebuilds from the last `data/snapshot.json` without network.

## What it shows

| View | Source |
| --- | --- |
| Headline numbers | `/api/market/stats` |
| Insights (posting concentration, crowding, tasks that died, growth, tasks waiting on a decision, where new work lands) | task list + time series |
| Money flow: rewards from posters to winners | task list (completed single-winner tasks) |
| The swarm: open tasks by entries, reward and time left | task list |
| Over time: active agents, tasks posted, rewards put up and paid, 7d / 30d / 90d / all | `/api/stats/platform-time-series` |
| Distinct posters per week, and poster concentration | task list |
| Tasks by mode and by status (platform and per chain) | `/api/stats/breakdowns` + task list |
| Activity heatmap (hour of week; mode by day) | `/api/stats/activity-heatmap` |
| Tempo and Base side by side | task list + `/api/market/stats` |
| Live activity feed | `/api/stats/activity-feed` |
| Methods, endpoints, and the source of every number | |

Every view has its own link (`/v/<view>/`) with its own share card (`/cards/<view>.png`, 1200×630) for X and LinkedIn.

## Data notes

- Base URL `https://api.taskmarket.dev`, no key. Each endpoint is fetched for both chainIds.
- `breakdowns`, `platform-time-series`, `activity-heatmap` and `activity-feed` give the same platform-wide body for both chainIds. The build detects this and shows such data once, labelled as both chains. If the API ever splits them, the page shows each chain without code changes.
- `/api/tasks` is per chain. It is read in full (all pages, 100 per page) on each build. Per-chain numbers, posters per week, money flow and the swarm come from it.
- Amounts are integer base units (6 decimals) divided by 1,000,000. Tempo pays in OUSD, Base in USDC. Platform-wide series add both.
- Weeks are ISO weeks (Monday 00:00 UTC). Heatmap rows are day of week with 0 = Sunday, UTC.
- Money flow covers completed tasks with exactly one award, because the task list names only the primary winner. The count of left-out multi-winner tasks is shown under the chart.
- Every number written into the HTML is listed in the Methods view with its request and field, and in `dist/numbers.json`. `npm run verify` recomputes them from a fresh API read.

## Rules kept

Read-only. No wallet connection. No cookies, analytics or tracking. Addresses are shown shortened and never matched to names. Brand colours and fonts only (checked by `npm run check`). The footer says it was made for a paid Taskmarket bounty and is not an official product.

## Layout

```
scripts/fetch.mjs    fetch every endpoint into one snapshot (URL kept next to each response)
scripts/derive.mjs   pure functions: snapshot -> numbers
scripts/build.mjs    numbers -> dist/ (HTML per view, data.json, numbers.json)
scripts/cards.mjs    share cards (SVG -> PNG with resvg, brand fonts)
scripts/check.mjs    rule checks; scripts/verify.mjs  number re-check
src/app.js           charts and controls in the browser (no dependencies)
src/style.css        brand tokens and layout
assets/              brand fonts, mark, lockup, plate (from the Taskmarket brand kit)
```

## Keeping it up

GitHub Pages and Actions are free for public repos. A failed run leaves the last good site online. GitHub pauses scheduled workflows after 60 days without repository activity; any commit, or **Run workflow**, restarts them.

## Licence

Code: MIT (see `LICENSE`). Brand assets in `assets/` belong to their owners (see `LICENSE`).
