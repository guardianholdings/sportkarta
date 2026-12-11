import { getDb } from '@sportkarta/db';
import { campaignPhase } from '@sportkarta/lib/campaigns';
import { ArrowUpRight } from 'lucide-react';
import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { cache } from 'react';

import { facilityTitle, type LabelStrings } from '@/components/map/facility-label';
import { AppShell } from '@/components/shell/app-shell';
import { buttonVariants } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import { campaignWindowLabel } from '@/lib/campaign-window';
import { localizedText } from '@/lib/campaigns';
import { formatDate, formatNumber } from '@/lib/format';
import { placeLabel } from '@/lib/geo';
import { partnerText, publicSponsor, sponsorSince } from '@/lib/partners';
import { buildAlternates } from '@/lib/seo';
import {
  adoptedFacilities,
  publicFigures,
  sponsorCampaigns,
  sponsorPagePeriod,
  sponsorReportData,
} from '@/lib/sponsor-impact';
import { cn } from '@/lib/utils';

/**
 * A sponsor's own public page: who they are, what their support is attached
 * to, and what has happened there — in numbers (sponsor packages, operator
 * decision 2026-12-11).
 *
 * THE PAGE A SPONSOR LINKS TO FROM THEIR OWN SITE, and the proof side of the
 * transparency `/partnyori` promises («публикуваме всяко партньорство и как
 * точно си партнираме»). Every number comes from the SPONSOR_REPORT catalogue
 * (lib/src/reports/sponsor.ts) through lib/sponsor-impact.ts, so it is the
 * number the printed sponsor report carries, with a definition and its SQL.
 *
 * IT EXISTS ONLY WHILE THE SPONSOR IS LISTED. `publicSponsor` embeds the one
 * renderability rule and the two sponsor tiers, so hiding a sponsor or letting
 * their dates lapse turns this page into a 404 at once — per request, never
 * cached.
 *
 * NOTHING HERE DEPENDS ON WHO IS READING, nothing is counted, and no name of a
 * member appears: campaigns are shown by their totals, people-counts below five
 * are withheld, and the adopted facilities are places.
 *
 * The outbound link carries rel="sponsored noopener", like every sponsor link.
 */
export const dynamic = 'force-dynamic';

type PageParams = Promise<{ locale: string; slug: string }>;

/** generateMetadata and the page both need the row; one read per request. */
const sponsorBySlug = cache((slug: string) => publicSponsor(getDb(), slug));

export async function generateMetadata({ params }: { params: PageParams }): Promise<Metadata> {
  const { locale, slug } = await params;
  const sponsor = await sponsorBySlug(slug);
  if (!sponsor) return {};
  const t = await getTranslations({ locale, namespace: 'Partners' });
  const name = partnerText(sponsor.nameBg, sponsor.nameEn, locale) ?? sponsor.nameBg;
  const role = t(`sponsorPage.role_${sponsor.tier}`);
  return {
    title: t('sponsorPage.metaTitle', { name, role }),
    description: t('sponsorPage.metaDescription', { name }),
    alternates: buildAlternates(`/partnyori/${sponsor.slug}`, locale),
  };
}

export default async function SponsorPage({ params }: { params: PageParams }) {
  const { locale, slug } = await params;
  setRequestLocale(locale);

  const sponsor = await sponsorBySlug(slug);
  if (!sponsor) notFound();

  const period = sponsorPagePeriod(sponsor);
  const [t, tCampaign, tFacility, tSport, data, campaigns, adopted] = await Promise.all([
    getTranslations('Partners'),
    getTranslations('Campaign'),
    getTranslations('Facility'),
    getTranslations('Sport'),
    sponsorReportData(sponsor.id, period),
    sponsorCampaigns(sponsor),
    adoptedFacilities(sponsor, locale),
  ]);

  const name = partnerText(sponsor.nameBg, sponsor.nameEn, locale) ?? sponsor.nameBg;
  const blurb = partnerText(sponsor.blurbBg, sponsor.blurbEn, locale);
  const since = sponsorSince(sponsor);
  const figures = publicFigures(data);
  const labels: LabelStrings = {
    locale,
    unnamed: tFacility('unnamed'),
    sport: (sport) => tSport(sport),
    unnamedAt: (what, place) => tFacility('unnamedAt', { what, place }),
  };
  const now = new Date();
  const nothingYet = figures.length === 0 && campaigns.length === 0 && adopted.total === 0;

  return (
    <AppShell>
      <main className="mx-auto max-w-3xl space-y-10 p-4">
        <header className="space-y-5">
          <Link
            href="/partnyori"
            className="text-body-sm font-medium text-link hover:text-link-hover"
          >
            {t('sponsorPage.back')}
          </Link>
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
            {sponsor.logoPath && (
              <span className="block h-24 w-48 shrink-0 rounded-lg border border-line bg-surface p-3">
                {/* The picture fills the tile's inner box and object-contain
                    fits a logo of any shape inside it (general-sponsors.tsx). */}
                {/* eslint-disable-next-line @next/next/no-img-element -- row-decides
                    route on our own origin; a logo in a fixed tile gains nothing
                    from next/image */}
                <img
                  src={`/api/partners/logo/${String(sponsor.id)}`}
                  // Decorative: the heading beside it is the name.
                  alt=""
                  className="block size-full object-contain"
                />
              </span>
            )}
            <div className="min-w-0 space-y-1">
              <h1 className="text-h2 font-extrabold tracking-tight text-ink">{name}</h1>
              {/* The package is always said — it is what the company bought,
                  and «Спонсор-основател» alone reads the same for both tiers. */}
              <p className="text-body font-semibold text-ink">
                {t(`sponsorPage.role_${sponsor.tier}`)}
              </p>
              {since && (
                <p className="text-body-sm text-text-muted">
                  {t(since.founding ? 'founding' : 'since', { year: since.year })}
                </p>
              )}
            </div>
          </div>
          {blurb && <p className="text-ink-soft">{blurb}</p>}
          {sponsor.url && (
            <a
              href={sponsor.url}
              target="_blank"
              // sponsored: a paid placement must not pass PageRank.
              rel="sponsored noopener"
              className={buttonVariants({ variant: 'secondary', size: 'sm' })}
            >
              {t('sponsorPage.visit', { name })}
              <ArrowUpRight size={16} aria-hidden="true" />
            </a>
          )}
        </header>

        {figures.length > 0 && (
          <section
            aria-labelledby="sponsor-figures"
            className="space-y-5 border-t border-line pt-8"
          >
            <h2 id="sponsor-figures" className="text-h4 font-bold text-ink">
              {t('sponsorPage.figuresTitle')}
            </h2>
            {/* dt before dd, as the dl content model asks; the CSS order flips
                the visual, as on the front page's numbers band. */}
            <dl className="grid grid-cols-2 gap-x-6 gap-y-7 sm:grid-cols-3">
              {figures.map((figure) => (
                <div key={figure.id} className="flex flex-col gap-1">
                  <dt className="order-2 text-body-sm text-ink-soft">
                    {t(`sponsorPage.figure.${figure.id}`)}
                  </dt>
                  <dd
                    className={cn(
                      'order-1 font-mono text-h1 font-bold tabular-nums leading-none text-ink',
                      // Two words in a monospace face: its full-width space
                      // reads as a gap, so the pair is drawn closer.
                      figure.value === null && '[word-spacing:-0.3em]',
                    )}
                  >
                    {figure.value === null
                      ? t('sponsorPage.underFive')
                      : formatNumber(figure.value, locale)}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="text-caption text-text-muted">
              {/* Without a start date on the row there is no date to print:
                  the window's own floor is not a fact about this sponsor. */}
              {sponsor.startsOn
                ? t('sponsorPage.figuresNote', { date: formatDate(period.fromDay, locale) })
                : t('sponsorPage.figuresNoteOpen')}
            </p>
          </section>
        )}

        {campaigns.length > 0 && (
          <section
            aria-labelledby="sponsor-campaigns"
            className="space-y-4 border-t border-line pt-8"
          >
            <h2 id="sponsor-campaigns" className="text-h4 font-bold text-ink">
              {t('sponsorPage.campaignsTitle')}
            </h2>
            <ul className="divide-y divide-line">
              {campaigns.map(({ campaign, totals, fewParticipants }) => {
                const phase = campaignPhase(campaign.status, campaign.window, now);
                // Points and people together, or neither: see SponsorCampaign.
                const facts = totals
                  ? [
                      t('sponsorPage.campaignPoints', { count: totals.score }),
                      t('sponsorPage.campaignParticipants', { count: totals.participants }),
                    ]
                  : fewParticipants
                    ? [t('sponsorPage.campaignFewParticipants')]
                    : [];
                return (
                  <li key={campaign.id} className="space-y-1 py-4 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <Link
                        href={`/kampanii/${campaign.slug}`}
                        className="text-body font-semibold text-link hover:text-link-hover"
                      >
                        {localizedText(campaign.titleBg, campaign.titleEn, locale)}
                      </Link>
                      <span className="rounded-pill bg-paper-sunk px-2.5 py-0.5 text-caption">
                        {tCampaign(`phase_${phase}`)}
                      </span>
                    </div>
                    <p className="text-body-sm text-ink-soft">
                      {campaignWindowLabel(locale, campaign.window)}
                    </p>
                    {facts.length > 0 && (
                      <p className="font-mono text-body-sm text-ink">{facts.join(' · ')}</p>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {adopted.total > 0 && (
          <section
            aria-labelledby="sponsor-adopted"
            className="space-y-4 border-t border-line pt-8"
          >
            <div className="space-y-1">
              <h2 id="sponsor-adopted" className="text-h4 font-bold text-ink">
                {t('sponsorPage.adoptedTitle')}
              </h2>
              <p className="text-body-sm text-ink-soft">{t('sponsorPage.adoptedLead')}</p>
            </div>
            <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
              {adopted.rows.map((facility) => (
                <li key={facility.slug}>
                  <Link
                    href={`/obekt/${facility.slug}`}
                    className="text-body-sm font-medium text-link hover:text-link-hover"
                  >
                    {facilityTitle(
                      {
                        name: facility.name,
                        sports: facility.sportTypes,
                        place: placeLabel(facility.quarter, facility.municipalityName),
                      },
                      labels,
                    )}
                  </Link>
                </li>
              ))}
            </ul>
            {adopted.total > adopted.rows.length && (
              <p className="text-body-sm text-text-muted">
                {t('sponsorPage.adoptedMore', { count: adopted.total - adopted.rows.length })}
              </p>
            )}
          </section>
        )}

        {nothingYet && (
          <p className="border-t border-line pt-8 text-ink-soft">
            {t('sponsorPage.wholePlatform')}
          </p>
        )}

        <p className="border-t border-line pt-6 text-caption text-text-muted">
          {t('sponsorPage.disclosure')}
        </p>
      </main>
    </AppShell>
  );
}
