import { Injectable } from '@angular/core';

/** The few fields of a wishlist entry the page needs (the proxy strips everything else). */
export interface WishlistItem {
  item_url: string;
  item_art_url?: string;
  item_title?: string;
  band_name?: string;
  tralbum_id: number;
  tralbum_type: string;
}

export interface WishlistPage {
  fanId: string;
  total: number;
}

export class ProfileNotFoundError extends Error {}
export class WishlistUnavailableError extends Error {}   // empty or private
export class BandcampUnavailableError extends Error {}
export class RateLimitedError extends Error {
  constructor(message: string, readonly retryAfterSeconds?: number) {
    super(message);
  }
}

const PAGE_SIZE = 2000;       // a typical wishlist needs a single request
const MAX_PAGES = 25;
const PAUSE_BETWEEN_PAGES_MS = 750;
const CACHE_TTL_MS = 10 * 60 * 1000;
const FIRST_PAGE_TOKEN = '9999999999:9999999999:a::';
const RETRY_DELAY_MS = 1500;
const MAX_RETRY_AFTER_SECONDS = 300;

/**
 * Reads fan id and wishlist size from the HTML of a Bandcamp wishlist page.
 * Primary source is the JSON blob Bandcamp embeds in `#pagedata[data-blob]`;
 * the older markup-based regexes are kept as a fallback.
 */
export function parseWishlistPage(html: string): WishlistPage {
  let fanId: string | undefined;
  let total: number | undefined;

  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const blob = doc.getElementById('pagedata')?.getAttribute('data-blob');
    if (blob) {
      const data = JSON.parse(blob);
      const id = data?.fan_data?.fan_id;
      const count = data?.wishlist_data?.item_count;
      if (Number.isInteger(id)) { fanId = String(id); }
      if (Number.isInteger(count)) { total = count; }
    }
  } catch {
    // fall through to the regexes
  }

  if (fanId === undefined) {
    const match = html.match(/fan_id&quot;:(\d+)/);
    if (match) { fanId = match[1]; }
  }
  if (total === undefined) {
    const match = html.match(/<li\s+data-tab="wishlist"[^>]*>\s*<span[^>]*>\s*[^<]*<span\s+class="count">(\d+)<\/span>\s*<\/span>\s*<\/li>/);
    if (match) { total = Number(match[1]); }
  }

  if (fanId === undefined || total === undefined || total < 1) {
    throw new WishlistUnavailableError('Wishlist is empty, private or could not be read');
  }
  return { fanId, total };
}

/** Accepts a plain name or a pasted profile link and returns the bare name, or null. */
export function normalizeBandcampName(input: string): string | null {
  let name = input.trim();
  const fromLink = name.match(/bandcamp\.com\/([^/?#\s]+)/i);
  if (fromLink) { name = fromLink[1]; }
  return /^[A-Za-z0-9_-]{1,100}$/.test(name) ? name : null;
}

/** Only accept https URLs from the API before they end up in links and images. */
function sanitizeItem(raw: any): WishlistItem | null {
  const isHttps = (u: unknown): u is string => {
    try { return typeof u === 'string' && new URL(u).protocol === 'https:'; } catch { return false; }
  };
  if (!raw || !isHttps(raw.item_url) || !Number.isInteger(raw.tralbum_id)) { return null; }
  return {
    item_url: raw.item_url,
    item_art_url: isHttps(raw.item_art_url) ? raw.item_art_url : undefined,
    item_title: typeof raw.item_title === 'string' ? raw.item_title : undefined,
    band_name: typeof raw.band_name === 'string' ? raw.band_name : undefined,
    tralbum_id: raw.tralbum_id,
    tralbum_type: raw.tralbum_type === 't' ? 't' : 'a',
  };
}

interface CacheEntry {
  fanId: string;
  total: number;
  items: WishlistItem[];
  token: string;
  done: boolean;
  loadedAt: number;
}

@Injectable({ providedIn: 'root' })
export class WishlistService {
  // In-memory only: repeated spins for the same name do not hit Bandcamp again.
  private cache = new Map<string, CacheEntry>();

  /**
   * Returns a uniformly random wishlist item. A random position is picked first and the
   * wishlist is only loaded up to that position (the API reads from the newest item down),
   * so on average only half of the data is requested.
   *
   * `onLoading` is called with the wishlist size before each network page is requested.
   */
  async getRandomItem(name: string, onLoading?: (total: number) => void): Promise<WishlistItem> {
    const key = name.toLowerCase();
    let entry = this.cache.get(key);
    if (!entry || Date.now() - entry.loadedAt > CACHE_TTL_MS) {
      entry = await this.loadProfile(name, onLoading);
      this.cache.set(key, entry);
    }

    const position = Math.floor(Math.random() * entry.total);
    let pagesThisCall = 0;
    while (entry.items.length <= position && !entry.done && pagesThisCall < MAX_PAGES) {
      if (pagesThisCall > 0) {
        await new Promise(resolve => setTimeout(resolve, PAUSE_BETWEEN_PAGES_MS));
      }
      onLoading?.(entry.total);
      await this.loadNextPage(entry);
      pagesThisCall++;
    }

    if (entry.items.length === 0) {
      throw new WishlistUnavailableError('No items returned');
    }
    return entry.items[Math.min(position, entry.items.length - 1)];
  }

  private async loadProfile(name: string, onLoading?: (total: number) => void): Promise<CacheEntry> {
    const res = await this.request(`/apirequest?name=${encodeURIComponent(name)}`);
    const { fanId, total } = parseWishlistPage(await res.text());
    onLoading?.(total);
    return { fanId, total, items: [], token: FIRST_PAGE_TOKEN, done: false, loadedAt: Date.now() };
  }

  private async loadNextPage(entry: CacheEntry): Promise<void> {
    const res = await this.request('/apirequest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fan_id: entry.fanId,
        count: Math.min(entry.total - entry.items.length, PAGE_SIZE),
        older_than_token: entry.token,
      }),
    });
    const response = await res.json();

    const received = (Array.isArray(response?.items) ? response.items : [])
      .map(sanitizeItem)
      .filter((i: WishlistItem | null): i is WishlistItem => i !== null);
    entry.items = entry.items.concat(received);

    const token = typeof response?.last_token === 'string' ? response.last_token : '';
    entry.done = !response?.more_available || !token || received.length === 0 || entry.items.length >= entry.total;
    entry.token = token || entry.token;
  }

  /**
   * One automatic retry for network errors and 503 (the proxy's "Bandcamp had a temporary
   * problem"). 429, 502 (e.g. blocked) and everything else are not retried, so a block or a
   * rate limit is never hammered.
   */
  private async request(url: string, init?: RequestInit): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      let res: Response | null = null;
      try {
        res = await fetch(url, init);
      } catch {
        res = null; // network error
      }

      const transient = res === null || res.status === 503;
      if (transient && attempt === 0) {
        await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
        continue;
      }
      if (res === null) { throw new BandcampUnavailableError('Network error'); }

      if (res.status === 404) { throw new ProfileNotFoundError('Profile not found'); }
      if (res.status === 429) {
        const seconds = Math.ceil(Number(res.headers.get('Retry-After')));
        throw new RateLimitedError('Too many requests',
          Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, MAX_RETRY_AFTER_SECONDS) : undefined);
      }
      if (!res.ok) { throw new BandcampUnavailableError(`Status ${res.status}`); }
      return res;
    }
  }
}
