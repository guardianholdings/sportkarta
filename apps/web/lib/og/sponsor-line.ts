import { getDb } from '@sportkarta/db';

import { facilitySponsor } from '@/lib/facility-sponsors';
import { campaignSponsor, partnerText } from '@/lib/partners';

import { sponsorName } from './card';

/**
 * The sponsor a PUBLIC share image names, as a display name ready for the
 * «С подкрепата на {name}» line — or null (sponsor packages, step 4).
 *
 * BOTH READERS EMBED THE RENDERABILITY RULE (`campaignSponsor`,
 * `facilitySponsor`), so a hidden or lapsed sponsor leaves the next image
 * drawn, exactly as they leave the page the image is a preview of.
 *
 * CHOSEN BY WHAT THE IMAGE SHOWS — a campaign, a facility — never by who asks
 * for it: an image route has no viewer at all.
 *
 * A failed read draws the image WITHOUT a sponsor rather than failing it: a
 * link preview that 500s is a broken share for everybody, and a missing line
 * claims nothing. It is LOGGED — the message only, never a name — because a
 * broken partners query would otherwise take every sponsor off every image
 * without a sound.
 */
function readFailed(what: string, error: unknown): null {
  console.error(
    `[og] ${what} sponsor read failed:`,
    error instanceof Error ? error.message : 'unknown error',
  );
  return null;
}

export async function campaignSponsorName(
  partnerId: number | null,
  locale: string,
): Promise<string | null> {
  if (partnerId === null) return null;
  try {
    const sponsor = await campaignSponsor(getDb(), partnerId);
    if (!sponsor) return null;
    return sponsorName(partnerText(sponsor.nameBg, sponsor.nameEn, locale) ?? sponsor.nameBg);
  } catch (error) {
    return readFailed('campaign', error);
  }
}

export async function facilitySponsorName(
  facilityId: string,
  locale: string,
): Promise<string | null> {
  try {
    const sponsor = await facilitySponsor(getDb(), facilityId);
    if (!sponsor) return null;
    return sponsorName(partnerText(sponsor.nameBg, sponsor.nameEn, locale) ?? sponsor.nameBg);
  } catch (error) {
    return readFailed('facility', error);
  }
}
