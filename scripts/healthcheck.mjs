// Health check for the live site. Exits with code 1 (and a message) if something is broken.
//
//   node scripts/healthcheck.mjs
//   BASE_URL=http://localhost:8788 BANDCAMP_NAME=someone node scripts/healthcheck.mjs
//
// It walks through the same two proxy calls the page makes for a recommendation, plus a few
// cheap checks that the static site and its security headers are being served. If Bandcamp
// changes its markup or API, or blocks the proxy, this is the first thing that notices.

const base = (process.env.BASE_URL || 'https://backlogbreaker.com').replace(/\/+$/, '');
const name = process.env.BANDCAMP_NAME || 'thedizzlingone';
const origin = new URL(base).origin;
const TIMEOUT_MS = 30_000;

const failures = [];
const fail = (msg) => { failures.push(msg); console.error(`FAIL  ${msg}`); };
const pass = (msg) => console.log(`ok    ${msg}`);

// The proxy only serves requests from its own origin.
async function call(path, init = {}) {
  const run = () => fetch(base + path, {
    ...init,
    headers: { Origin: origin, ...(init.headers || {}) },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  let res = await run().catch((e) => e);
  if (res instanceof Error || res.status === 503) { // one retry for temporary problems
    await new Promise((r) => setTimeout(r, 3000));
    res = await run().catch((e) => e);
  }
  if (res instanceof Error) { throw res; }
  return res;
}

function decodeEntities(s) {
  return s.replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

async function main() {
  // 1. static site and security headers
  const home = await call('/');
  const csp = home.headers.get('content-security-policy');
  if (home.status !== 200) { fail(`GET / returned ${home.status}`); }
  else if (!(await home.text()).includes('<app-root')) { fail('GET / does not contain <app-root>'); }
  else { pass('front page is served'); }
  csp ? pass('Content-Security-Policy header present') : fail('Content-Security-Policy header is missing');

  for (const page of ['/faq.html', '/privacy.html']) {
    const res = await call(page);
    res.status === 200 ? pass(`${page} is served`) : fail(`GET ${page} returned ${res.status}`);
  }

  for (const file of ['/robots.txt', '/sitemap.xml']) {
    const res = await call(file);
    res.status === 200 ? pass(`${file} is served`) : fail(`GET ${file} returned ${res.status}`);
  }

  // 2. wishlist page through the proxy
  const pageRes = await call(`/apirequest?name=${encodeURIComponent(name)}`);
  if (pageRes.status !== 200) {
    fail(`GET /apirequest?name=${name} returned ${pageRes.status} (Bandcamp blocked or changed?)`);
    return;
  }
  const html = await pageRes.text();
  const blobMatch = html.match(/id="pagedata"[^>]*data-blob="([^"]*)"/) || html.match(/data-blob="([^"]*)"[^>]*id="pagedata"/);
  let fanId; let total;
  try {
    const data = JSON.parse(decodeEntities(blobMatch[1]));
    fanId = data.fan_data.fan_id;
    total = data.wishlist_data.item_count;
  } catch {
    fail('could not read fan_id / wishlist size from the data-blob (Bandcamp markup changed?)');
    return;
  }
  Number.isInteger(fanId) && Number.isInteger(total) && total > 0
    ? pass(`wishlist page parsed (fan_id ${fanId}, ${total} albums)`)
    : fail(`unexpected values: fan_id=${fanId}, item_count=${total}`);
  if (!Number.isInteger(fanId)) { return; }

  // 3. wishlist API through the proxy
  const apiRes = await call('/apirequest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fan_id: String(fanId), count: 3, older_than_token: '9999999999:9999999999:a::' }),
  });
  if (apiRes.status !== 200) { fail(`POST /apirequest returned ${apiRes.status}`); return; }
  const api = await apiRes.json();
  const items = Array.isArray(api.items) ? api.items : [];
  const valid = items.length > 0 && items.every((i) =>
    typeof i.item_url === 'string' && i.item_url.startsWith('https://') && Number.isInteger(i.tralbum_id));
  valid ? pass(`wishlist API returned ${items.length} valid items`) : fail('wishlist API returned no valid items (API changed?)');
}

try {
  await main();
} catch (e) {
  fail(`unexpected error: ${e.message}`);
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed for ${base}`);
  process.exitCode = 1;
} else {
  console.log(`\nAll checks passed for ${base}`);
}
