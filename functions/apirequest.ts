// Cloudflare Pages Function: thin, locked-down proxy for two Bandcamp endpoints.
//
//   GET  /apirequest?name=<bandcamp-name>   -> HTML of https://bandcamp.com/<name>/wishlist
//   POST /apirequest  {fan_id, count, older_than_token}
//                                           -> slimmed JSON of the wishlist_items API
//
// The client never sends a URL: the target hosts and paths are fixed here, and every
// input is validated, so the function cannot be abused as a general-purpose proxy.

const BANDCAMP_PAGE = "https://bandcamp.com/";
const BANDCAMP_API = "https://bandcamp.com/api/fancollection/1/wishlist_items";

const NAME_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;
const FAN_ID_PATTERN = /^\d{1,15}$/;
const TOKEN_PATTERN = /^\d{1,15}:\d{1,15}:[a-z]::$/;
const MAX_COUNT = 2000;
const MAX_BODY_BYTES = 2048;

const RATE_LIMIT = 60;          // requests ...
const RATE_WINDOW_SECONDS = 60; // ... per IP and window (best effort, per Cloudflare location)

const bandcampHeaders = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Accept-Language": "en-US,en;q=0.9",
  "Referer": "https://bandcamp.com/",
};

const securityHeaders = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

function jsonError(status: number, message: string, extra: Record<string, unknown> = {}): Response {
  return new Response(JSON.stringify({ error: message, ...extra }), {
    status,
    headers: { ...securityHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}

// Only requests coming from our own pages are served. Browsers always send
// Sec-Fetch-Site; requests without it (curl, scripts) have no Origin we could trust either.
function isSameOrigin(request: Request): boolean {
  const site = request.headers.get("Sec-Fetch-Site");
  if (site) {
    return site === "same-origin";
  }
  const origin = request.headers.get("Origin");
  return origin !== null && origin === new URL(request.url).origin;
}

// Best-effort per-IP rate limit using the Cloudflare cache. It is not exact (counters are
// per data center and racy) but stops trivial abuse. A Cloudflare rate-limiting rule on
// /apirequest is the robust option (see README).
async function isRateLimited(request: Request): Promise<boolean> {
  const ip = request.headers.get("CF-Connecting-IP");
  if (!ip) {
    return false; // e.g. local development
  }
  const cache = (caches as any).default as Cache;
  const window = Math.floor(Date.now() / (RATE_WINDOW_SECONDS * 1000));
  const key = new Request(`https://ratelimit.invalid/${encodeURIComponent(ip)}/${window}`);

  const hit = await cache.match(key);
  const count = hit ? Number(await hit.text()) || 0 : 0;
  if (count >= RATE_LIMIT) {
    return true;
  }
  await cache.put(key, new Response(String(count + 1), {
    headers: { "Cache-Control": `max-age=${RATE_WINDOW_SECONDS}` },
  }));
  return false;
}

function upstreamError(status: number): Response {
  // 404 is passed through so the client can tell "profile not found" from "Bandcamp unreachable".
  // 503 marks a temporary Bandcamp problem (the client retries once); 502 is everything else
  // (for example a block) and is never retried.
  const mapped = status === 404 ? 404 : status >= 500 ? 503 : 502;
  return jsonError(mapped, `Bandcamp responded with ${status}`, { upstreamStatus: status });
}

async function guard(request: Request): Promise<Response | null> {
  if (!isSameOrigin(request)) {
    return jsonError(403, "Forbidden");
  }
  if (await isRateLimited(request)) {
    return new Response(JSON.stringify({ error: "Too many requests" }), {
      status: 429,
      headers: { ...securityHeaders, "Content-Type": "application/json; charset=utf-8", "Retry-After": String(RATE_WINDOW_SECONDS) },
    });
  }
  return null;
}

export async function onRequestGet({ request }: { request: Request }) {
  const blocked = await guard(request);
  if (blocked) { return blocked; }

  const name = new URL(request.url).searchParams.get("name");
  if (!name || !NAME_PATTERN.test(name)) {
    return jsonError(400, "Invalid name");
  }

  const fetchPage = (target: string) => fetch(target, {
    headers: { ...bandcampHeaders, "Accept": "text/html,application/xhtml+xml" },
    redirect: "manual", // redirects are handled below, never to other hosts
  });

  let upstream: Response;
  try {
    upstream = await fetchPage(`${BANDCAMP_PAGE}${name}/wishlist`);

    // follow at most one redirect, and only to a wishlist page on bandcamp.com
    // (e.g. a differently cased profile name)
    if (upstream.status >= 300 && upstream.status < 400) {
      const location = upstream.headers.get("Location");
      const next = location ? new URL(location, BANDCAMP_PAGE) : null;
      if (!next || next.protocol !== "https:" || next.hostname !== "bandcamp.com"
          || !/^\/[A-Za-z0-9_-]{1,100}\/wishlist\/?$/.test(next.pathname)) {
        return upstreamError(404);
      }
      upstream = await fetchPage(next.origin + next.pathname);
    }
  } catch {
    return jsonError(503, "Bandcamp is unreachable");
  }
  if (upstream.status >= 300 && upstream.status < 400) {
    return upstreamError(404);
  }
  if (!upstream.ok) {
    return upstreamError(upstream.status);
  }

  return new Response(await upstream.text(), {
    headers: { ...securityHeaders, "Content-Type": "text/html; charset=utf-8" },
  });
}

export async function onRequestPost({ request }: { request: Request }) {
  const blocked = await guard(request);
  if (blocked) { return blocked; }

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    return jsonError(413, "Request too large");
  }

  let body: any;
  try {
    body = JSON.parse(raw);
  } catch {
    return jsonError(400, "Invalid JSON");
  }

  const fanId = String(body?.fan_id ?? "");
  const token = String(body?.older_than_token ?? "");
  const count = Number(body?.count);
  if (!FAN_ID_PATTERN.test(fanId) || !TOKEN_PATTERN.test(token)
      || !Number.isInteger(count) || count < 1 || count > MAX_COUNT) {
    return jsonError(400, "Invalid parameters");
  }

  let upstream: Response;
  try {
    upstream = await fetch(BANDCAMP_API, {
      method: "POST",
      headers: {
        ...bandcampHeaders,
        "Accept": "application/json",
        "Content-Type": "application/json",
        "Origin": "https://bandcamp.com",
      },
      body: JSON.stringify({ count, fan_id: Number(fanId), older_than_token: token }),
      redirect: "manual",
    });
  } catch {
    return jsonError(503, "Bandcamp is unreachable");
  }
  if (!upstream.ok) {
    return upstreamError(upstream.status);
  }

  let response: any;
  try {
    response = await upstream.json();
  } catch {
    return jsonError(502, "Unexpected response from Bandcamp");
  }

  // Bandcamp returns ~2 KB per item; the client only needs a few fields.
  const slim = {
    items: (Array.isArray(response?.items) ? response.items : []).map((i: any) => ({
      item_url: i.item_url,
      item_art_url: i.item_art_url,
      item_title: i.item_title,
      band_name: i.band_name,
      tralbum_id: i.tralbum_id,
      tralbum_type: i.tralbum_type,
    })),
    more_available: response?.more_available === true,
    last_token: typeof response?.last_token === "string" ? response.last_token : null,
  };

  return new Response(JSON.stringify(slim), {
    headers: { ...securityHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}
