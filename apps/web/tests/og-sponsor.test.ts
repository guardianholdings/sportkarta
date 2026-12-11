import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { renderOgCard, sponsorName, SPONSORED_IMAGE_HEADERS } from '../lib/og/card';
import { renderStoryCard } from '../lib/og/story';

/**
 * «С подкрепата на X» on share images (sponsor packages, step 4).
 *
 * Three rules, each of which fails silently if it breaks: a member's own image
 * never carries a company's name; an image that names a sponsor is not kept for
 * a year; and the sponsor reaches an image only through a reader that embeds
 * the renderability rule.
 */

const WEB_ROOT = path.join(__dirname, '..');
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const LINE = 'С подкрепата на Акме България';

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

const routes = walk(path.join(WEB_ROOT, 'app', 'og')).map((file) => ({
  file: path.relative(WEB_ROOT, file).split(path.sep).join('/'),
  source: readFileSync(file, 'utf8'),
}));
const personal = routes.filter(({ file }) => file.includes('/lichen/'));

async function png(response: unknown): Promise<Buffer> {
  return Buffer.from(await (response as Response).arrayBuffer());
}

describe('a member’s own image never names a sponsor', () => {
  it('finds the personal routes', () => {
    expect(personal.length).toBeGreaterThan(0);
  });

  it('passes no sponsor and reads no partner in any of them', () => {
    for (const { file, source } of personal) {
      expect(source, file).not.toMatch(/supportedBy|sponsor-line|Sponsor\b|lib\/partners/);
    }
  });
});

describe('which public images name one', () => {
  const sourceOf = (suffix: string): string => {
    const found = routes.find(({ file }) => file.endsWith(suffix));
    if (!found) throw new Error(`no route ${suffix}`);
    return found.source;
  };

  it('the campaign card and story, and the facility card', () => {
    expect(sourceOf('og/[locale]/[kind]/[slug]/card.png/route.tsx')).toContain(
      'campaignSponsorName(',
    );
    expect(sourceOf('og/[locale]/[kind]/[slug]/card.png/route.tsx')).toContain(
      'facilitySponsorName(',
    );
    expect(sourceOf('og/[locale]/story/[kind]/[slug]/story.png/route.tsx')).toContain(
      'campaignSponsorName(',
    );
  });

  it('not the site card, which every page without its own card inherits', () => {
    // Brand only, and immutable for a year: a sponsor on it would be a sponsor
    // on nearly every shared link, kept long after they had gone.
    for (const suffix of [
      'og/[locale]/site/card.png/route.tsx',
      'og/[locale]/site/klubove/card.png/route.tsx',
    ]) {
      expect(sourceOf(suffix), suffix).not.toMatch(/supportedBy|sponsor/i);
    }
  });

  it('reads the sponsor only through the readers that embed the renderability rule', () => {
    const reader = readFileSync(path.join(WEB_ROOT, 'lib', 'og', 'sponsor-line.ts'), 'utf8');
    expect(reader).toContain('campaignSponsor(');
    expect(reader).toContain('facilitySponsor(');
    // The admin reads answer for hidden and lapsed partners.
    expect(reader).not.toMatch(/partnerBySlug|listPartners|sponsorCandidates/);
    // And no public route reaches past it for a partner of its own.
    for (const { file, source } of routes) {
      expect(source, file).not.toMatch(/from '@\/lib\/partners'|from '@\/lib\/facility-sponsors'/);
    }
  });
});

describe('an image that names a sponsor', () => {
  it('is a real card, cached for an hour and not for a year', { timeout: 30_000 }, async () => {
    const response = renderOgCard({
      eyebrow: 'Кампания',
      title: 'Голямата проверка',
      subtitle: 'Проверете игрищата около Вас.',
      supportedBy: LINE,
      wordmark: 'Повече от просто спорт',
    }) as unknown as Response;
    expect(response.headers.get('cache-control')).toBe(SPONSORED_IMAGE_HEADERS['Cache-Control']);
    expect(response.headers.get('cache-control')).not.toMatch(/immutable|max-age=\d{7,}/);
    const bytes = await png(response);
    expect(bytes.subarray(0, 4).equals(PNG_MAGIC), 'not a PNG').toBe(true);
    expect(bytes.readUInt32BE(16)).toBe(1200);
  });

  it('is a real story with the same hour', { timeout: 30_000 }, async () => {
    const response = renderStoryCard({
      eyebrow: 'Кампания',
      title: 'Голямата проверка',
      supportedBy: LINE,
      wordmark: 'Повече от просто спорт',
      callToAction: 'Включете се на pops.bg',
    }) as unknown as Response;
    expect(response.headers.get('cache-control')).toBe(SPONSORED_IMAGE_HEADERS['Cache-Control']);
    const bytes = await png(response);
    expect(bytes.subarray(0, 4).equals(PNG_MAGIC), 'not a PNG').toBe(true);
    expect(bytes.readUInt32BE(16)).toBe(1080);
  });

  it('leaves the year-long default alone when there is no sponsor', () => {
    const plain = renderOgCard({ title: 'Кампания', wordmark: 'POPS' }) as unknown as Response;
    expect(plain.headers.get('cache-control') ?? '').toMatch(/max-age=\d{7,}/);
    const empty = renderOgCard({
      title: 'Кампания',
      wordmark: 'POPS',
      supportedBy: null,
    }) as unknown as Response;
    expect(empty.headers.get('cache-control') ?? '').toMatch(/max-age=\d{7,}/);
  });

  it('never loosens a private image', () => {
    // A headers override is how a person-scoped image says no-store; the
    // sponsor default must not replace it, whatever else is passed.
    const response = renderOgCard({
      title: 'Паспорт',
      wordmark: 'POPS',
      supportedBy: LINE,
      headers: { 'Cache-Control': 'private, no-store' },
    }) as unknown as Response;
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('keeps a long name to one line', () => {
    expect(sponsorName('  Акме  ')).toBe('Акме');
    const long = sponsorName('Много дълго наименование на дружество с ограничена отговорност');
    expect(long.length).toBeLessThanOrEqual(40);
    expect(long.endsWith('…')).toBe(true);
  });
});
