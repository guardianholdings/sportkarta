import {
  asQueryable,
  campaignTotals,
  getDb,
  getPool,
  listCampaigns,
  publicFacilityVisible,
  runReport,
  sql,
  type CampaignRow,
} from '@sportkarta/db';
import { cityDisplayName } from '@sportkarta/lib/cities';
import {
  allMetrics,
  dayRangePeriod,
  isSuppressed,
  MIN_DISCLOSED,
  sofiaDay,
  SPONSOR_REPORT,
  type ReportData,
} from '@sportkarta/lib/reports';

import type { PartnerRow } from '@/lib/partners';

/**
 * What a sponsor's support is attached to, for their public page and for the
 * printed sponsor report. Server-only.
 *
 * NO FIGURE IS COMPUTED IN THIS FILE (the rule apps/web/lib/reports.ts keeps):
 * the numbers come from the SPONSOR_REPORT catalogue, so each has a printed
 * definition and its SQL, and the page and the report cannot disagree. What is
 * here is the choice of window, the choice of what a public page shows, and the
 * two lists a reader follows links from — campaigns and adopted facilities.
 *
 * NOTHING HERE READS THE VIEWER, and nothing counts a view.
 */

/** Both ends inclusive, civil Sofia days. */
export interface SponsorPeriod {
  fromDay: string;
  toDay: string;
}

/** For a sponsor whose row carries no start date: before POPS had any activity. */
const EARLIEST_DAY = '2024-01-01';

/** The public page's window: from the day the sponsorship began, through today. */
export function sponsorPagePeriod(
  partner: Pick<PartnerRow, 'startsOn'>,
  now: Date = new Date(),
): SponsorPeriod {
  return { fromDay: partner.startsOn ?? EARLIEST_DAY, toDay: sofiaDay(now.toISOString()) };
}

export async function sponsorReportData(
  partnerId: number,
  period: SponsorPeriod,
): Promise<ReportData> {
  const { from, to } = dayRangePeriod(period.fromDay, period.toDay);
  return runReport(
    asQueryable(getPool()),
    SPONSOR_REPORT,
    { from, to, municipalityId: null, partnerId },
    null,
  );
}

export interface SponsorFigure {
  id: string;
  value: number;
  /** A count of people below the disclosure floor: shown as "under 5". */
  suppressed: boolean;
}

/**
 * What the PUBLIC page shows of the report: the figures that have happened.
 *
 * A zero is left off the page, and that is an editorial choice about a page
 * that says what a sponsorship has done so far — the printed report keeps every
 * row, zeros included, because there an absent row would read as "not
 * measured". A person-derived count below the floor is kept, marked suppressed.
 */
export function publicFigures(data: ReportData): SponsorFigure[] {
  const values = new Map(data.metrics.map((metric) => [metric.metricId, metric.value]));
  return allMetrics(SPONSOR_REPORT).flatMap(({ metric }) => {
    const value = values.get(metric.id) ?? null;
    if (value === null || value === 0) return [];
    return [{ id: metric.id, value, suppressed: isSuppressed(SPONSOR_REPORT, metric, value) }];
  });
}

export interface SponsorCampaign {
  campaign: CampaignRow;
  /** Qualifying actions so far; null once the campaign is closed. */
  events: number | null;
  /** Members who scored. Zero when `participantsSuppressed`. */
  participants: number;
  participantsSuppressed: boolean;
}

/** The campaigns this sponsor's name is on, newest first, with their totals. */
export async function sponsorCampaigns(partnerId: number): Promise<SponsorCampaign[]> {
  const db = getDb();
  const mine = (await listCampaigns(db, { statuses: ['published', 'closed'] })).filter(
    (campaign) => campaign.partnerId === partnerId,
  );
  return Promise.all(
    mine.map(async (campaign) => {
      const totals = await campaignTotals(db, campaign);
      // The same floor as every public count of people (MIN_DISCLOSED).
      const suppressed = totals.participants > 0 && totals.participants < MIN_DISCLOSED;
      return {
        campaign,
        events: totals.events,
        participants: suppressed ? 0 : totals.participants,
        participantsSuppressed: suppressed,
      };
    }),
  );
}

export interface AdoptedFacility {
  slug: string;
  name: string | null;
  sportTypes: string[];
  quarter: string | null;
  municipalityName: string | null;
}

const SOFIA_TODAY = sql`(now() AT TIME ZONE 'Europe/Sofia')::date`;

/**
 * The facilities this sponsor has adopted TODAY — the ones whose own pages
 * carry the «С подкрепата на» block right now — and how many there are in all.
 * The public map's visibility rule is embedded: a facility the map would not
 * show is not listed for a sponsor either.
 */
export async function adoptedFacilities(
  partnerId: number,
  locale: string,
  limit = 24,
): Promise<{ rows: AdoptedFacility[]; total: number }> {
  const result = await getDb().execute(sql`
    SELECT f.slug, f.name, f.sport_types, f.quarter,
           m.name_bg AS municipality_bg, m.name_en AS municipality_en,
           count(*) OVER ()::int AS total
      FROM facility_sponsorships fs
      JOIN facilities f ON f.id = fs.facility_id
      LEFT JOIN municipalities m ON m.id = f.municipality_id
     WHERE fs.partner_id = ${partnerId}
       AND fs.starts_on <= ${SOFIA_TODAY}
       AND fs.ends_on >= ${SOFIA_TODAY}
       AND ${publicFacilityVisible}
     ORDER BY m.name_bg NULLS LAST, f.name NULLS LAST, f.slug
     LIMIT ${limit}
  `);
  const rows = result.rows.map((row) => {
    const bg = (row.municipality_bg as string | null) ?? null;
    return {
      slug: String(row.slug),
      name: (row.name as string | null) ?? null,
      sportTypes: Array.isArray(row.sport_types) ? (row.sport_types as string[]) : [],
      quarter: (row.quarter as string | null) ?? null,
      municipalityName: bg
        ? cityDisplayName(bg, (row.municipality_en as string | null) ?? bg, locale)
        : null,
    };
  });
  return { rows, total: Number(result.rows[0]?.total ?? 0) };
}
