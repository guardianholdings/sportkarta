import { ImageResponse } from 'next/og';

import { OG_DISPLAY, OG_MONO, OG_SANS, ogFonts } from './fonts';
import { ogImageCache, ogImageKey } from './image-cache';
import { OG_PALETTE } from './palette';

/**
 * The shared 1200×630 card grammar (docs/ENGAGEMENT.md C2).
 *
 * One layout, parameterised — so the six surfaces read as a SET rather than six
 * separately-designed images, and so the rules below are stated once.
 *
 * SAFE AREA. 64px on every edge. Facebook crops roughly 5% on some surfaces and
 * Viber renders a 1.91:1 crop; 64px absorbs both, which matters because Viber is
 * the country's primary sharing surface (§1.1) and a title clipped in half is
 * worse than no card.
 *
 * TYPE IS IN LITERAL PX because no token resolves inside satori. The scale
 * mirrors the product's: eyebrow 24 mono, title 58 Unbounded 700, subtitle 30,
 * stat 56 mono, label 22.
 *
 * SATORI CONSTRAINTS, all silent failures if broken: every element with more
 * than one child needs `display: flex`; there are no CSS variables; no external
 * stylesheet; no `url()` beyond a data URI; and NO EMOJI — the design system
 * forbids emoji in product UI, and the emoji grid belongs to the C3 plain-TEXT
 * share, not to an image.
 *
 * A MISSING FIELD REMOVES ITS ROW. Never an empty band, never the word "null",
 * never a bare 0 — the same rule the reports catalogue applies (an absent figure
 * is an em dash, not a zero).
 */

export const OG_SIZE = { width: 1200, height: 630 } as const;

/** An em dash, for a stat whose value is genuinely unknown. */
export const OG_MISSING = '—';

/**
 * The cache header of an image that CAN NAME A SPONSOR: public, for one hour.
 *
 * `ImageResponse` defaults to a one-year immutable copy. WHERE THE COPIES ARE:
 * not at the CDN (deploy/Caddyfile tells Cloudflare to store nothing under
 * /og/) and not at the origin for long (the read is per request, and the
 * in-process cache is keyed by content, so the next request after a sponsor is
 * hidden draws the image without them). They are in the browsers and scrapers
 * that fetched the address — and those would otherwise keep it for a year.
 *
 * So the hour belongs to the SURFACE, not to whether a sponsor was found this
 * time (`sponsorable`): a campaign's image fetched before its sponsor was
 * attached must not be kept sponsor-less for a year either, and a failed read
 * must not buy the plain image a year. What a messenger has already put into a
 * sent message is outside anybody's reach, sponsor or not.
 */
export const SPONSORED_IMAGE_HEADERS = { 'Cache-Control': 'public, max-age=3600' } as const;

/**
 * A sponsor's name, trimmed and cut to a sane length BY CHARACTER (never
 * through the middle of one). The line it goes into is clipped by width in the
 * renderers; this only keeps a 120-character name from being laid out at all.
 */
export function sponsorName(name: string, max = 40): string {
  const characters = Array.from(name.trim());
  if (characters.length <= max) return characters.join('');
  return `${characters
    .slice(0, max - 1)
    .join('')
    .trimEnd()}…`;
}

/** A sponsor and a person-scoped image are never the same image. */
export function assertNoSponsorOnPrivateImage(input: {
  supportedBy?: string | null;
  sponsorable?: boolean;
  headers?: Record<string, string>;
}): void {
  if (input.headers && (input.supportedBy || input.sponsorable)) {
    throw new Error(
      'a headers override means a person-scoped image, and those never name a sponsor',
    );
  }
}

export interface OgStat {
  value: string;
  label: string;
}

export interface OgCardInput {
  /** Small uppercase line above the title. Omitted entirely when absent. */
  eyebrow?: string | null;
  title: string;
  subtitle?: string | null;
  stats?: OgStat[];
  /** Up to one line of footer detail beside the wordmark. */
  footnote?: string | null;
  /**
   * «С подкрепата на X», whole and already localised (sponsor packages, step 4).
   *
   * PUBLIC CARDS ONLY, and only from a reader that embeds the renderability
   * rule (`campaignSponsor`, `facilitySponsor`). The routes under
   * `app/og/lichen/` draw a member's own card and never pass it: a company's
   * name does not go on a picture of a person (tests/og-sponsor.test.ts).
   * The renderer REFUSES it together with a `headers` override.
   */
  supportedBy?: string | null;
  /**
   * This image is of a thing that can have a sponsor (a campaign, a facility),
   * whether or not it has one now: it is served for an hour instead of a year.
   * See SPONSORED_IMAGE_HEADERS.
   */
  sponsorable?: boolean;
  /**
   * OSM/Protomaps credit. REQUIRED on any card naming a mapped place — the
   * attribution rule applies to every map view and export, and a facility card
   * is an export of map data. Omitted on cards that render only campaign or
   * member data.
   */
  attribution?: string | null;
  /** The 12px full-bleed left rule. Defaults to brand. */
  accent?: string;
  /** Wordmark, from messages — never hardcoded (the Cyrillic gate is repo-wide). */
  wordmark: string;
  /**
   * Response headers to override.
   *
   * REQUIRED for any card that names a person. ImageResponse defaults to
   * `public, immutable, no-transform, max-age=31536000` — a ONE-YEAR immutable
   * public copy, which for a card carrying a member's name is functionally the
   * frozen named artifact migration 0012 forbids: a member who erases their
   * account or goes private cannot revoke it. Person-scoped routes pass
   * `private, no-store` here AND declare `dynamic = 'force-dynamic'`, so nothing
   * is written to the ISR cache either.
   */
  headers?: Record<string, string>;
}

export function renderOgCard(input: OgCardInput): ImageResponse {
  const accent = input.accent ?? OG_PALETTE.brand;
  const stats = input.stats ?? [];
  assertNoSponsorOnPrivateImage(input);
  const headers =
    input.headers ?? (input.sponsorable || input.supportedBy ? SPONSORED_IMAGE_HEADERS : undefined);

  return new ImageResponse(
    <div
      style={{
        width: '1200px',
        height: '630px',
        display: 'flex',
        background: OG_PALETTE.paper,
        fontFamily: OG_SANS,
      }}
    >
      {/* The one graphic constant that makes the six cards a set. */}
      <div style={{ width: '12px', height: '630px', background: accent, display: 'flex' }} />

      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          flex: 1,
          padding: '64px',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {input.eyebrow ? (
            <div
              style={{
                display: 'flex',
                fontFamily: OG_MONO,
                fontSize: 24,
                letterSpacing: '3.4px',
                color: OG_PALETTE.textMuted,
                marginBottom: '18px',
              }}
            >
              {input.eyebrow.toUpperCase()}
            </div>
          ) : null}

          <div
            style={{
              display: 'flex',
              // Unbounded (the display face) runs ~25% wider than a text
              // sans at the same size — 58px keeps roughly the char-per-line
              // budget the 68px Manrope title had.
              fontFamily: OG_DISPLAY,
              fontSize: 58,
              fontWeight: 700,
              lineHeight: 1.1,
              color: OG_PALETTE.ink,
              // Two lines, then clip: a third line would collide with the
              // stat row. 128 = ceil(2 lines × 58px × 1.1) — the old 150 was
              // sized for the retired 68px face and clipped glyph tops of a
              // third line.
              overflow: 'hidden',
              maxHeight: '128px',
            }}
          >
            {input.title}
          </div>

          {input.subtitle ? (
            <div
              style={{
                display: 'flex',
                fontSize: 30,
                fontWeight: 400,
                color: OG_PALETTE.inkSoft,
                marginTop: '16px',
              }}
            >
              {input.subtitle}
            </div>
          ) : null}
        </div>

        {stats.length > 0 ? (
          <div style={{ display: 'flex', gap: '56px' }}>
            {stats.map((stat) => (
              <div key={stat.label} style={{ display: 'flex', flexDirection: 'column' }}>
                <div
                  style={{
                    display: 'flex',
                    fontFamily: OG_MONO,
                    fontSize: 56,
                    color: OG_PALETTE.ink,
                  }}
                >
                  {stat.value}
                </div>
                <div style={{ display: 'flex', fontSize: 22, color: OG_PALETTE.textMuted }}>
                  {stat.label}
                </div>
              </div>
            ))}
          </div>
        ) : null}

        <div style={{ display: 'flex', alignItems: 'flex-end' }}>
          <div
            style={{
              display: 'flex',
              flex: 1,
              // The wordmark is the LOGOTYPE: always the display face.
              fontFamily: OG_DISPLAY,
              fontSize: 24,
              fontWeight: 800,
              // One line, with air before whatever stands to its right: next
              // to a sponsor line it must not read as one sentence with it.
              whiteSpace: 'nowrap',
              marginRight: '40px',
              color: OG_PALETTE.brand,
            }}
          >
            {input.wordmark}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
            {input.supportedBy ? (
              <div
                style={{
                  // `block`, not flex: a text box is what an ellipsis cuts.
                  display: 'block',
                  fontSize: 22,
                  fontWeight: 600,
                  color: OG_PALETTE.ink,
                  // Clipped by WIDTH: what is left of the row beside the
                  // wordmark at its widest («Повече от просто спорт»).
                  maxWidth: '560px',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {input.supportedBy}
              </div>
            ) : null}
            {input.footnote ? (
              <div style={{ display: 'flex', fontSize: 22, color: OG_PALETTE.inkSoft }}>
                {input.footnote}
              </div>
            ) : null}
            {input.attribution ? (
              <div style={{ display: 'flex', fontSize: 20, color: OG_PALETTE.textMuted }}>
                {input.attribution}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>,
    { ...OG_SIZE, fonts: ogFonts(), ...(headers ? { headers } : {}) },
  );
}

/** A card with the default, PUBLIC cache header — the only kind worth caching. */
export type PublicOgCardInput = Omit<OgCardInput, 'headers'>;

/**
 * `renderOgCard`, served from the in-process image cache (lib/og/image-cache.ts):
 * the first request for a given card rasterises it, every later one is a buffer
 * copy. For the PUBLIC card routes only.
 *
 * It takes no `headers`, and refuses them at runtime too. Overriding the
 * headers is how a person-scoped card marks itself `private, no-store`, and a
 * card that must not be stored by a CDN must not be stored here either — so
 * such a card cannot reach this function even through a cast.
 */
export function cachedOgCard(input: PublicOgCardInput): Promise<Response> {
  if ('headers' in input) {
    throw new Error('cachedOgCard is for public cards; a headers override means person-scoped');
  }
  return ogImageCache.get(ogImageKey('card', input), () => renderOgCard(input));
}
