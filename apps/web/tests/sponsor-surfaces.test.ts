import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Where a general sponsor may stand beside our own content, and when.
 *
 * The allowlist is "enforced by import sites" (headline-strip.tsx,
 * general-sponsors.tsx): neither component is mounted in a layout, each is
 * placed by hand. That only holds while somebody is looking, so the list is
 * written down here — adding a surface means editing this file and
 * docs/MONETISATION.md, on purpose.
 */

const h = vi.hoisted(() => ({
  headlinePartners: vi.fn<() => Promise<unknown[]>>(),
}));

vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.reject(new Error('nothing to translate for an empty section')),
}));
vi.mock('@/i18n/navigation', () => ({ Link: () => null }));
// The switched-on read hands the handle to `headlinePartners`, mocked below; no
// database is opened in this file.
vi.mock('@sportkarta/db', async (original) => ({
  ...(await original<typeof import('@sportkarta/db')>()),
  getDb: () => ({}),
}));
vi.mock('@/lib/partners', async (original) => ({
  ...(await original<typeof import('@/lib/partners')>()),
  headlinePartners: h.headlinePartners,
}));

const { sponsorSince, sponsorSurfacesEnabled } = await import('@/lib/partners');
const { generalSponsors } = await import('@/lib/home/sections');
const { GeneralSponsors } = await import('@/components/partners/general-sponsors');

const WEB_ROOT = process.cwd(); // vitest runs with cwd = apps/web

function sources(dir: string): { file: string; source: string }[] {
  const out: { file: string; source: string }[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sources(full));
    else if (/\.tsx$/.test(name)) {
      out.push({
        file: path.relative(WEB_ROOT, full).split(path.sep).join('/'),
        source: readFileSync(full, 'utf8'),
      });
    }
  }
  return out;
}

const ALL = [...sources(path.join(WEB_ROOT, 'app')), ...sources(path.join(WEB_ROOT, 'components'))];

function mountedIn(tag: string): string[] {
  return ALL.filter(({ source }) => new RegExp(`<${tag}\\b`).test(source))
    .map(({ file }) => file)
    .sort();
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('the surfaces that may name a general sponsor', () => {
  it('mounts the front-page section on the front page and nowhere else', () => {
    expect(mountedIn('GeneralSponsors')).toEqual(['app/[locale]/(home)/page.tsx']);
  });

  it('mounts the strip on its four allowlisted pages and nowhere else', () => {
    expect(mountedIn('HeadlineStrip')).toEqual([
      'app/[locale]/igri/page.tsx',
      'app/[locale]/igrishta/[city]/page.tsx',
      'app/[locale]/kampanii/page.tsx',
      'app/[locale]/sedmitsata/[city]/page.tsx',
    ]);
  });
});

describe('the operator switch', () => {
  it('is on only for exactly "true"', () => {
    for (const value of ['', 'false', '1', 'TRUE', 'yes']) {
      vi.stubEnv('PARTNER_STRIP_ENABLED', value);
      expect(sponsorSurfacesEnabled(), value).toBe(false);
    }
    vi.stubEnv('PARTNER_STRIP_ENABLED', 'true');
    expect(sponsorSurfacesEnabled()).toBe(true);
  });

  it('reads no sponsor for the front page while it is off', async () => {
    vi.stubEnv('PARTNER_STRIP_ENABLED', 'false');
    await expect(generalSponsors()).resolves.toEqual([]);
    expect(h.headlinePartners).not.toHaveBeenCalled();
  });

  it('reads the headline tier, and only it, while it is on', async () => {
    // The rows the front page names are exactly what `headlinePartners`
    // answers: the headline tier through the one renderability rule. A read of
    // its own here could list a category sponsor, or a hidden one.
    const rows = [{ id: 7, tier: 'headline' }];
    h.headlinePartners.mockResolvedValueOnce(rows);
    vi.stubEnv('PARTNER_STRIP_ENABLED', 'true');
    await expect(generalSponsors()).resolves.toBe(rows);
    expect(h.headlinePartners).toHaveBeenCalledTimes(1);
  });
});

describe('the front-page section', () => {
  it('renders nothing at all without a sponsor', async () => {
    // Not an empty frame and not a heading: the page is as it was before the
    // section existed. getTranslations rejects in this file, so reaching it
    // would fail the test rather than render an empty box.
    await expect(GeneralSponsors({ partners: [], locale: 'bg' })).resolves.toBeNull();
    await expect(GeneralSponsors({ partners: null, locale: 'bg' })).resolves.toBeNull();
    await expect(
      GeneralSponsors({ partners: [], locale: 'bg', compact: true }),
    ).resolves.toBeNull();
  });
});

describe('sponsorSince', () => {
  it('marks the two sponsor tiers with the year they first signed', () => {
    expect(sponsorSince({ tier: 'headline', startsOn: '2027-03-01' })).toEqual({
      year: 2027,
      founding: true,
    });
    expect(sponsorSince({ tier: 'category', startsOn: '2026-12-15' })).toEqual({
      year: 2026,
      founding: true,
    });
    expect(sponsorSince({ tier: 'category', startsOn: '2028-01-01' })).toEqual({
      year: 2028,
      founding: false,
    });
  });

  it('gives no mark to a listing, an institution, an advertiser or an undated sponsor', () => {
    expect(sponsorSince({ tier: 'supporter', startsOn: '2027-01-01' })).toBeNull();
    expect(sponsorSince({ tier: 'institutional', startsOn: '2027-01-01' })).toBeNull();
    expect(sponsorSince({ tier: 'advertiser', startsOn: '2027-01-01' })).toBeNull();
    expect(sponsorSince({ tier: 'headline', startsOn: null })).toBeNull();
  });
});
