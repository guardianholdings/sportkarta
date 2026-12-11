import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { cachedOgCard, renderOgCard, sponsorName, SPONSORED_IMAGE_HEADERS } from '../lib/og/card';
import { campaignSponsorName, facilitySponsorName } from '../lib/og/sponsor-line';
import { renderStoryCard } from '../lib/og/story';

/**
 * «С подкрепата на X» on share images (sponsor packages, step 4).
 *
 * Three rules, each of which fails silently if it breaks: a member's own image
 * never carries a company's name; an image of a thing that can have a sponsor
 * is not kept for a year; and the sponsor reaches an image only through a
 * reader that embeds the renderability rule.
 */

const h = vi.hoisted(() => ({
  campaignSponsor: vi.fn<(db: unknown, id: number) => Promise<unknown>>(),
  facilitySponsor: vi.fn<(db: unknown, id: string) => Promise<unknown>>(),
}));
vi.mock('@sportkarta/db', async (original) => ({
  ...(await original<typeof import('@sportkarta/db')>()),
  getDb: () => ({}),
}));
vi.mock('@/lib/partners', async (original) => ({
  ...(await original<typeof import('@/lib/partners')>()),
  campaignSponsor: h.campaignSponsor,
}));
vi.mock('@/lib/facility-sponsors', async (original) => ({
  ...(await original<typeof import('@/lib/facility-sponsors')>()),
  facilitySponsor: h.facilitySponsor,
}));

const WEB_ROOT = path.join(__dirname, '..');
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const LINE = 'С подкрепата на Акме България';
const HOUR = SPONSORED_IMAGE_HEADERS['Cache-Control'];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

/** Code only: a word in a comment must neither satisfy nor fail a check. */
function code(file: string): string {
  return readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

const routes = walk(path.join(WEB_ROOT, 'app', 'og')).map((file) => ({
  file: path.relative(WEB_ROOT, file).split(path.sep).join('/'),
  source: code(file),
}));
const personal = routes.filter(({ file }) => file.includes('/lichen/'));

async function png(response: unknown): Promise<Buffer> {
  return Buffer.from(await (response as Response).arrayBuffer());
}

const CARD = {
  eyebrow: 'Кампания',
  title: 'Голямата проверка',
  subtitle: 'Проверете игрищата около Вас.',
  wordmark: 'Повече от просто спорт',
};
const STORY = {
  eyebrow: 'Кампания',
  title: 'Голямата проверка',
  wordmark: 'Повече от просто спорт',
  callToAction: 'Включете се на pops.bg',
};

beforeEach(() => {
  h.campaignSponsor.mockReset();
  h.facilitySponsor.mockReset();
});

describe('a member’s own image never names a sponsor', () => {
  it('finds the personal routes', () => {
    expect(personal.length).toBeGreaterThan(0);
  });

  it('passes no sponsor and reads no partner in any of them', () => {
    for (const { file, source } of personal) {
      expect(source, file).not.toMatch(/sponsor|partner/i);
    }
  });

  it('is refused by the renderers themselves, whatever a route passes', () => {
    // A headers override is how a person-scoped image says no-store. The
    // source check above reads three files; this holds for a field spread in
    // from anywhere.
    const privately = { headers: { 'Cache-Control': 'private, no-store' } };
    expect(() => renderOgCard({ ...CARD, ...privately, supportedBy: LINE })).toThrow(
      /person-scoped/,
    );
    expect(() => renderOgCard({ ...CARD, ...privately, sponsorable: true })).toThrow(
      /person-scoped/,
    );
    expect(() => renderStoryCard({ ...STORY, ...privately, supportedBy: LINE })).toThrow(
      /person-scoped/,
    );
    // A private image with no sponsor is what those routes draw every day.
    const plain = renderOgCard({ ...CARD, ...privately }) as unknown as Response;
    expect(plain.headers.get('cache-control')).toBe('private, no-store');
  });
});

describe('which public images name one', () => {
  const sourceOf = (suffix: string): string => {
    const found = routes.find(({ file }) => file.endsWith(suffix));
    if (!found) throw new Error(`no route ${suffix}`);
    return found.source;
  };

  it('the campaign card and story, and the facility card — each for an hour', () => {
    const card = sourceOf('og/[locale]/[kind]/[slug]/card.png/route.tsx');
    const story = sourceOf('og/[locale]/story/[kind]/[slug]/story.png/route.tsx');
    expect(card).toContain('campaignSponsorName(');
    expect(card).toContain('facilitySponsorName(');
    expect(story).toContain('campaignSponsorName(');
    // The hour belongs to the surface, sponsor found or not: as many
    // `sponsorable: true` as there are places a sponsor is passed.
    expect(card.match(/sponsorable: true/g)).toHaveLength(card.match(/supportedBy:/g)?.length ?? 0);
    expect(story.match(/sponsorable: true/g)).toHaveLength(
      story.match(/supportedBy:/g)?.length ?? 0,
    );
  });

  it('not the site card, which every page without its own card inherits', () => {
    // Brand only, and immutable for a year: a sponsor on it would be a sponsor
    // on nearly every shared link, kept long after they had gone.
    for (const suffix of [
      'og/[locale]/site/card.png/route.tsx',
      'og/[locale]/site/klubove/card.png/route.tsx',
    ]) {
      expect(sourceOf(suffix), suffix).not.toMatch(/sponsor/i);
    }
  });

  it('reads the sponsor only through the readers that embed the renderability rule', () => {
    const reader = code(path.join(WEB_ROOT, 'lib', 'og', 'sponsor-line.ts'));
    expect(reader).toContain('campaignSponsor(');
    expect(reader).toContain('facilitySponsor(');
    // The admin reads answer for hidden and lapsed partners.
    expect(reader).not.toMatch(/partnerBySlug|listPartners|sponsorCandidates|lib\/reports/);
    // And no image route reaches past it for a partner of its own.
    for (const { file, source } of routes) {
      expect(source, file).not.toMatch(/lib\/partners|lib\/facility-sponsors|lib\/reports/);
    }
  });
});

describe('the sponsor an image names', () => {
  const partner = { nameBg: 'Акме България', nameEn: 'Acme Bulgaria' };

  it('is nobody for a campaign without one, and no question is asked', async () => {
    expect(await campaignSponsorName(null, 'bg')).toBeNull();
    expect(h.campaignSponsor).not.toHaveBeenCalled();
  });

  it('is nobody when the reader answers nobody — hidden, lapsed, not adopted', async () => {
    h.campaignSponsor.mockResolvedValue(null);
    h.facilitySponsor.mockResolvedValue(null);
    expect(await campaignSponsorName(7, 'bg')).toBeNull();
    expect(await facilitySponsorName('00000000-0000-4000-8000-000000000001', 'bg')).toBeNull();
  });

  it('is the partner’s name in the image’s language', async () => {
    h.campaignSponsor.mockResolvedValue(partner);
    h.facilitySponsor.mockResolvedValue(partner);
    expect(await campaignSponsorName(7, 'bg')).toBe('Акме България');
    expect(await campaignSponsorName(7, 'en')).toBe('Acme Bulgaria');
    expect(await facilitySponsorName('00000000-0000-4000-8000-000000000001', 'en')).toBe(
      'Acme Bulgaria',
    );
  });

  it('draws the image without a sponsor when the read fails, and says so', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    h.campaignSponsor.mockRejectedValue(new Error('connection refused'));
    expect(await campaignSponsorName(7, 'bg')).toBeNull();
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls[0]?.join(' ')).toContain('connection refused');
    logged.mockRestore();
  });

  it('cuts a long name by character, never through one', () => {
    expect(sponsorName('  Акме  ')).toBe('Акме');
    const long = sponsorName('Много дълго наименование на дружество с ограничена отговорност');
    expect(Array.from(long)).toHaveLength(40);
    expect(long.endsWith('…')).toBe(true);
    // An astral character at the cut stays whole.
    const astral = sponsorName(`${'а'.repeat(38)}𝔸𝔸𝔸`);
    expect(Array.from(astral)).toHaveLength(40);
    expect(astral).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });
});

describe('an image of a thing that can have a sponsor', () => {
  it(
    'draws the line, and is kept for an hour and not for a year',
    { timeout: 30_000 },
    async () => {
      const sponsored = renderOgCard({ ...CARD, supportedBy: LINE, sponsorable: true });
      expect((sponsored as unknown as Response).headers.get('cache-control')).toBe(HOUR);
      const bytes = await png(sponsored);
      expect(bytes.subarray(0, 4).equals(PNG_MAGIC), 'not a PNG').toBe(true);
      expect(bytes.readUInt32BE(16)).toBe(1200);
      // The line is really drawn: the same card without it is a different image.
      const plain = await png(renderOgCard({ ...CARD, sponsorable: true }));
      expect(bytes.equals(plain)).toBe(false);
    },
  );

  it('is kept for an hour even while it has no sponsor', () => {
    // Fetched before the sponsor was attached, or on a failed read, the plain
    // image must not be kept sponsor-less for a year.
    const card = renderOgCard({ ...CARD, supportedBy: null, sponsorable: true });
    expect((card as unknown as Response).headers.get('cache-control')).toBe(HOUR);
    const story = renderStoryCard({ ...STORY, supportedBy: null, sponsorable: true });
    expect((story as unknown as Response).headers.get('cache-control')).toBe(HOUR);
  });

  it('is a real story with the line', { timeout: 30_000 }, async () => {
    const response = renderStoryCard({ ...STORY, supportedBy: LINE, sponsorable: true });
    expect((response as unknown as Response).headers.get('cache-control')).toBe(HOUR);
    const bytes = await png(response);
    expect(bytes.subarray(0, 4).equals(PNG_MAGIC), 'not a PNG').toBe(true);
    expect(bytes.readUInt32BE(16)).toBe(1080);
    const plain = await png(renderStoryCard({ ...STORY, sponsorable: true }));
    expect(bytes.equals(plain)).toBe(false);
  });

  it('still renders with a line far longer than its row', { timeout: 30_000 }, async () => {
    const line = `С подкрепата на ${'МНОГО ДЪЛГО ИМЕ '.repeat(8)}`;
    for (const bytes of [
      await png(renderOgCard({ ...CARD, supportedBy: line, sponsorable: true })),
      await png(renderStoryCard({ ...STORY, supportedBy: line, sponsorable: true })),
    ]) {
      expect(bytes.subarray(0, 4).equals(PNG_MAGIC)).toBe(true);
    }
  });

  it('leaves the year-long default alone on a card that never has one', () => {
    const plain = renderOgCard(CARD) as unknown as Response;
    expect(plain.headers.get('cache-control') ?? '').toMatch(/max-age=\d{7,}/);
  });

  it(
    'is served from the image cache as itself, never as its plain twin',
    { timeout: 30_000 },
    async () => {
      const plain = await cachedOgCard({ ...CARD, title: 'Кеш' });
      const sponsored = await cachedOgCard({ ...CARD, title: 'Кеш', supportedBy: LINE });
      const again = await cachedOgCard({ ...CARD, title: 'Кеш', supportedBy: LINE });
      expect(plain.headers.get('cache-control') ?? '').toMatch(/max-age=\d{7,}/);
      expect(sponsored.headers.get('cache-control')).toBe(HOUR);
      // A hit keeps the header it was stored with, and the bytes of its own key.
      expect(again.headers.get('cache-control')).toBe(HOUR);
      const [a, b, c] = await Promise.all([png(plain), png(sponsored), png(again)]);
      expect(b.equals(c)).toBe(true);
      expect(a.equals(b)).toBe(false);
    },
  );
});
