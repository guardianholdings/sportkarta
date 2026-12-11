import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { renderOgCard } from '../lib/og/card';
import { renderStoryCard } from '../lib/og/story';

/**
 * A share image is drawn from the fonts in the bundle and asks nobody for one.
 *
 * WHAT THIS HOLDS. @vercel/og has a dynamic loader: for a character no
 * registered font can draw it FETCHES Noto Sans from fonts.googleapis.com, with
 * the missing characters in the request, and prints them in the log when the
 * fetch fails. The Latin subsets used to be registered under the same family
 * names as the Cyrillic ones, and satori keeps one file per family and weight —
 * so «POPS», every digit and every name in Latin letters went that way. On a
 * sponsored image that is a company's name; on a member's own card it is the
 * member's display name, to a third party and into a log (lib/og/fonts.ts).
 *
 * `fetch` is replaced for the whole file, so a regression shows as a recorded
 * request rather than as a slow test on a machine with a network.
 */

const requests: string[] = [];

beforeAll(() => {
  vi.spyOn(globalThis, 'fetch').mockImplementation((input: RequestInfo | URL) => {
    requests.push(String(input instanceof Request ? input.url : input));
    return Promise.reject(new Error('no network in an image render'));
  });
});

afterAll(() => {
  vi.restoreAllMocks();
});

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

async function bytesOf(response: unknown): Promise<Buffer> {
  return Buffer.from(await (response as Response).arrayBuffer());
}

describe('a share image asks nobody for a font', () => {
  it(
    'draws Latin letters and digits on a card from the bundled files',
    { timeout: 30_000 },
    async () => {
      const png = await bytesOf(
        renderOgCard({
          eyebrow: 'Кампания',
          title: 'Голямата проверка 2027',
          subtitle: 'Ivan Petrov · Decathlon Bulgaria',
          stats: [{ value: '18:30', label: 'начало' }],
          supportedBy: 'С подкрепата на Decathlon Bulgaria',
          footnote: 'pops.bg',
          attribution: '© OpenStreetMap · Protomaps',
          wordmark: 'POPS',
        }),
      );
      expect(requests).toEqual([]);
      expect(png.subarray(0, 4).equals(PNG_MAGIC)).toBe(true);
      expect(png.length).toBeGreaterThan(8_000);
    },
  );

  it('and on a story', { timeout: 30_000 }, async () => {
    const png = await bytesOf(
      renderStoryCard({
        eyebrow: 'Passport',
        hero: '128',
        heroLabel: 'points',
        title: 'Ivan Petrov',
        subtitle: 'Member since October 2026',
        stats: [{ value: '12', label: 'check-ins' }],
        wordmark: 'POPS',
        callToAction: 'pops.bg',
        headers: { 'Cache-Control': 'private, no-store' },
      }),
    );
    expect(requests).toEqual([]);
    expect(png.subarray(0, 4).equals(PNG_MAGIC)).toBe(true);
  });
});
