import { vi } from 'vitest';
import {
  BandcampUnavailableError, ProfileNotFoundError, RateLimitedError, WishlistService, WishlistUnavailableError,
  normalizeBandcampName, parseWishlistPage
} from './wishlist.service';

const pageWithBlob = (fanId: number, count: number) =>
  `<html><body><div id="pagedata" data-blob="{&quot;fan_data&quot;:{&quot;fan_id&quot;:${fanId}},` +
  `&quot;wishlist_data&quot;:{&quot;item_count&quot;:${count}}}"></div></body></html>`;

const makeItems = (n: number, start = 0) =>
  Array.from({ length: n }, (_, i) => ({
    item_url: `https://artist.bandcamp.com/album/a${start + i}`,
    item_art_url: `https://f4.bcbits.com/img/a${start + i}_9.jpg`,
    item_title: `Album ${start + i}`,
    band_name: 'Band',
    tralbum_id: 1000 + start + i,
    tralbum_type: 'a',
  }));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('parseWishlistPage', () => {
  it('reads fan id and size from the embedded data blob', () => {
    expect(parseWishlistPage(pageWithBlob(8008529, 128))).toEqual({ fanId: '8008529', total: 128 });
  });

  it('falls back to the markup regexes', () => {
    const html = '<li data-tab="wishlist" class="active"><span class="tab-title">Wishlist ' +
      '<span class="count">42</span></span></li> ...fan_id&quot;:777,&quot;x';
    expect(parseWishlistPage(html)).toEqual({ fanId: '777', total: 42 });
  });

  it('reports empty or private wishlists', () => {
    expect(() => parseWishlistPage(pageWithBlob(1, 0))).toThrow(WishlistUnavailableError);
    expect(() => parseWishlistPage('<html></html>')).toThrow(WishlistUnavailableError);
  });
});

describe('normalizeBandcampName', () => {
  it('accepts plain names and profile links', () => {
    expect(normalizeBandcampName('  thedizzlingone ')).toBe('thedizzlingone');
    expect(normalizeBandcampName('https://bandcamp.com/nick_elliott?x=1')).toBe('nick_elliott');
  });

  it('rejects anything that is not a plain name', () => {
    expect(normalizeBandcampName('')).toBeNull();
    expect(normalizeBandcampName('a/b')).toBeNull();
    expect(normalizeBandcampName('name with spaces')).toBeNull();
    expect(normalizeBandcampName('x'.repeat(101))).toBeNull();
  });
});

describe('WishlistService', () => {
  let service: WishlistService;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    service = new WishlistService();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('returns the item at the random position and loads only up to it', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5); // position 5 of 10
    fetchMock
      .mockResolvedValueOnce(new Response(pageWithBlob(7, 10)))
      .mockResolvedValueOnce(json({ items: makeItems(10), more_available: false, last_token: 't' }));

    const item = await service.getRandomItem('someone');

    expect(item.item_title).toBe('Album 5');
    const body = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(body).toMatchObject({ fan_id: '7', count: 10 });
  });

  it('serves repeated spins from the cache', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(pageWithBlob(7, 10)))
      .mockResolvedValueOnce(json({ items: makeItems(10), more_available: false, last_token: 't' }));

    await service.getRandomItem('someone');
    await service.getRandomItem('SomeOne');
    await service.getRandomItem('someone');

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('pages through lists above the page size', async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(Math, 'random').mockReturnValue(0.99); // last position of 2500
      fetchMock
        .mockResolvedValueOnce(new Response(pageWithBlob(7, 2500)))
        .mockResolvedValueOnce(json({ items: makeItems(2000), more_available: true, last_token: 'tok-1' }))
        .mockResolvedValueOnce(json({ items: makeItems(500, 2000), more_available: false, last_token: 'tok-2' }));

      const promise = service.getRandomItem('big');
      await vi.runAllTimersAsync();
      const item = await promise;

      expect(item.item_title).toBe('Album 2475');
      expect(JSON.parse(fetchMock.mock.calls[2][1].body).older_than_token).toBe('tok-1');
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops items with non-https links', async () => {
    const items = makeItems(2);
    items[0].item_url = 'javascript:alert(1)';
    vi.spyOn(Math, 'random').mockReturnValue(0);
    fetchMock
      .mockResolvedValueOnce(new Response(pageWithBlob(7, 2)))
      .mockResolvedValueOnce(json({ items, more_available: false, last_token: 't' }));

    const item = await service.getRandomItem('someone');
    expect(item.item_url).toBe('https://artist.bandcamp.com/album/a1');
  });

  it('gives up after a single retry', async () => {
    vi.useFakeTimers();
    try {
      fetchMock
        .mockResolvedValueOnce(new Response('{}', { status: 503 }))
        .mockRejectedValueOnce(new TypeError('offline'));

      const promise = service.getRandomItem('flaky').catch(e => e);
      await vi.runAllTimersAsync();

      expect(await promise).toBeInstanceOf(BandcampUnavailableError);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('retries once on a temporary error (503) and on network errors, and succeeds', async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(Math, 'random').mockReturnValue(0);
      fetchMock
        .mockResolvedValueOnce(new Response('{}', { status: 503 }))
        .mockResolvedValueOnce(new Response(pageWithBlob(7, 2)))
        .mockRejectedValueOnce(new TypeError('offline'))
        .mockResolvedValueOnce(json({ items: makeItems(2), more_available: false, last_token: 't' }));

      const promise = service.getRandomItem('flaky');
      await vi.runAllTimersAsync();

      expect((await promise).item_title).toBe('Album 0');
      expect(fetchMock).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not retry 502 (blocked) or 429', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 502 }));
    await expect(service.getRandomItem('blocked')).rejects.toBeInstanceOf(BandcampUnavailableError);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 429, headers: { 'Retry-After': '45' } }));
    const error = await service.getRandomItem('busy').catch(e => e);
    expect(error).toBeInstanceOf(RateLimitedError);
    expect(error.retryAfterSeconds).toBe(45);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('maps proxy status codes to errors', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 404 }));
    await expect(service.getRandomItem('nobody')).rejects.toBeInstanceOf(ProfileNotFoundError);

    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 429 }));
    await expect(service.getRandomItem('nobody')).rejects.toBeInstanceOf(RateLimitedError);
  });
});
