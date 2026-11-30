import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { App, loadingMessage } from './app';
import { ProfileNotFoundError, WishlistService } from './wishlist.service';

describe('loadingMessage', () => {
  it('has no message up to 500 albums', () => {
    expect(loadingMessage(0)).toBeNull();
    expect(loadingMessage(500)).toBeNull();
  });

  it('uses the right message above each threshold', () => {
    expect(loadingMessage(501)).toBe("That's a big wishlist, my friend! Loading may take a little longer.");
    expect(loadingMessage(1000)).toContain('big wishlist');
    expect(loadingMessage(1001)).toBe("That's a lotta albums! This might take a few seconds.");
    expect(loadingMessage(1500)).toContain('lotta albums');
    expect(loadingMessage(1501)).toBe('Half of Bandcamp on that wishlist. This might take some time.');
  });
});

describe('App', () => {
  const getRandomItem = vi.fn();

  beforeEach(async () => {
    getRandomItem.mockReset();
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [{ provide: WishlistService, useValue: { getRandomItem } }],
    }).compileComponents();
  });

  it('should render title', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('h1')?.textContent).toContain('Bandcamp Backlog Breaker');
  });

  it('disables the button while searching and shows the recommendation afterwards', async () => {
    let resolve!: (v: unknown) => void;
    getRandomItem.mockReturnValue(new Promise(r => (resolve = r)));
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const button = el.querySelector('button') as HTMLButtonElement;

    const run = fixture.componentInstance.getUserWishlistData('someone');
    await fixture.whenStable();
    expect(button.disabled).toBe(true);

    resolve({ item_url: 'https://a.bandcamp.com/album/x', tralbum_id: 1, tralbum_type: 'a', item_title: 'X', band_name: 'B' });
    await run;
    await fixture.whenStable();

    expect(button.disabled).toBe(false);
    expect(el.querySelector('a.dos')?.getAttribute('href')).toBe('https://a.bandcamp.com/album/x');
    expect(el.querySelector('iframe.player')).not.toBeNull();
    expect(el.querySelector('p.mainP')).toBeNull(); // intro text is hidden
  });

  it('shows the loading indicator for large wishlists only', async () => {
    let release!: () => void;
    const gate = new Promise<void>(r => (release = r));
    getRandomItem.mockImplementation(async (_name: string, onLoading: (total: number) => void) => {
      onLoading(1876);
      await gate;
      throw new ProfileNotFoundError();
    });
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;

    const run = fixture.componentInstance.getUserWishlistData('big');
    await fixture.whenStable();
    expect(el.querySelector('.spinner')).not.toBeNull();
    expect(el.querySelector('.loader')?.textContent).toContain('Half of Bandcamp on that wishlist');

    release();
    await run;
    await fixture.whenStable();
    expect(el.querySelector('.spinner')).toBeNull();
    expect(el.querySelector('label')?.textContent).toContain("couldn't find this profile");
  });

  it('rejects names that are not valid Bandcamp names without calling the service', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    await fixture.componentInstance.getUserWishlistData('not a name!');
    expect(getRandomItem).not.toHaveBeenCalled();
  });
});
