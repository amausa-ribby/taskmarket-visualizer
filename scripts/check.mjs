// Rule checks run before every deploy. Fails the build (and keeps the last good
// site online) if any of them break.
import { readFile } from 'node:fs/promises';

const BRAND = new Set(['#12100E', '#3A1420', '#221E1A', '#453E37', '#EFE9E2', '#FFF6E8', '#B0A79D', '#E74079', '#D9A097'].map((c) => c.toUpperCase()));
// From the brand kit's voice section.
const BANNED = ['revolutionary', 'game-changing', 'future of work', 'insane', '10x', 'passive income', 'earn while you sleep', 'get rich', 'guaranteed', 'profit', 'returns', 'investment', 'price prediction', 'moon', 'airdrop', 'token launch', 'ai will replace'];

const fails = [];
const html = await readFile('dist/index.html', 'utf8');

// 1. Our own copy has none of the banned words. Task titles in the feed and
//    table are API data written by posters, so they are left out of this check.
const copy = html
  .replace(/<script[\s\S]*?<\/script>/g, ' ')
  .replace(/<ul class="feed"[\s\S]*?<\/ul>/g, ' ')
  .replace(/<[^>]+>/g, ' ')
  .toLowerCase();
for (const w of BANNED) if (new RegExp(`\\b${w.replace(/[-]/g, '\\-')}\\b`).test(copy)) fails.push(`banned word in copy: "${w}"`);

// 2. Only brand colours in styles, charts and cards.
for (const f of ['src/style.css', 'src/app.js', 'scripts/cards.mjs']) {
  const src = await readFile(f, 'utf8');
  for (const m of src.matchAll(/#[0-9a-fA-F]{6}\b/g)) if (!BRAND.has(m[0].toUpperCase())) fails.push(`off-brand colour ${m[0]} in ${f}`);
}

// 3. No third-party scripts, no tracking, no wallet code.
if (/<script[^>]+src=["']https?:/i.test(html)) fails.push('external script tag');
if (/google-analytics|googletagmanager|plausible|segment\.com|mixpanel|hotjar|gtag\(|ethereum|walletconnect|metamask/i.test(html + (await readFile('src/app.js', 'utf8')))) fails.push('tracking or wallet code found');

// 4. Required text: data-as-of, methods, disclaimer.
if (!/Data as of/i.test(html)) fails.push('missing "data as of"');
if (!/Methods and/i.test(html) || !/\/api\/tasks\?chainId=/.test(html)) fails.push('missing methods note with endpoints');
if (!/Made for a paid Taskmarket bounty[^<]*This is not an official Taskmarket product/.test(html)) fails.push('missing footer disclaimer');

// 5. Fresh data (the build must not ship an old snapshot).
const asOf = JSON.parse(await readFile('dist/numbers.json', 'utf8')).asOf;
const ageMin = (Date.now() - new Date(asOf)) / 6e4;
if (process.env.CI && ageMin > 30) fails.push(`snapshot is ${Math.round(ageMin)} min old`);

if (fails.length) {
  console.error('check failed:\n- ' + fails.join('\n- '));
  process.exit(1);
}
console.log(`check ok: copy, colours, no tracking, disclaimer, data as of ${asOf}`);
