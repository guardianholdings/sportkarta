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
  type CampaignTotals,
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

import { PARTNER_RENDERABLE, type PartnerRow } from '@/lib/partners';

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

/**
 * The sponsor report for one partner and one window. `tables` is for the
 * printed document; the public page shows figures only and leaves them out.
 */
export async function sponsorReportData(
  partnerId: number,
  period: SponsorPeriod,
  options: { tables?: boolean } = {},
): Promise<ReportData> {
  const { from, to } = dayRangePeriod(period.fromDay, period.toDay);
  return runReport(
    asQueryable(getPool()),
    SPONSOR_REPORT,
    { from, to, municipalityId: null, partnerId },
    null,
    new Date(),
    { tables: options.tables ?? false },
  );
}

export interface SponsorFigure {
  id: string;
  /** Null when withheld: a count of people below the disclosure floor. */
  value: number | null;
}

/**
 * What the PUBLIC page shows of the report: the figures that have happened.
 *
 * A zero is left off the page, and that is an editorial choice about a page
 * that says what a sponsorship has done so far — the printed report keeps every
 * row, zeros included, because there an absent row would read as "not
 * measured". A person-derived count below the floor keeps its place on the page
 * and LOSES ITS VALUE here, so the number cannot reach a template, a client
 * component or a log by way of this list.
 */
export function publicFigures(data: ReportData): SponsorFigure[] {
  const values = new Map(data.metrics.map((metric) => [metric.metricId, metric.value]));
  return allMetrics(SPONSOR_REPORT).flatMap(({ metric }) => {
    const value = values.get(metric.id) ?? null;
    if (value === null || value === 0) return [];
    return [{ id: metric.id, value: isSuppressed(SPONSOR_REPORT, metric, value) ? null : value }];
  });
}

export interface SponsorCampaign {
  campaign: CampaignRow;
  /**
   * Campaign points and the members behind them — or null when fewer than
   * MIN_DISCLOSED members scored. BOTH are withheld together: with one kind of
   * action in the rules, the points of three people are their attendance count.
   */
  totals: CampaignTotals | null;
  /** Somebody scored, but too few to say how many. */
  fewParticipants: boolean;
}

/**
 * The campaigns this sponsor's name is on, newest first, with their totals.
 *
 * Takes the row `publicSponsor` answered with, so the caller has already been
 * through the renderability rule. The partner is filtered in SQL, and the
 * totals run ONE AT A TIME: each is an aggregate over the points ledger, the
 * page is public and uncached, and the pool it shares has ten connections.
 */
export async function sponsorCampaigns(
  sponsor: Pick<PartnerRow, 'id'>,
): Promise<SponsorCampaign[]> {
  const db = getDb();
  const mine = await listCampaigns(db, {
    statuses: ['published', 'closed'],
    partnerId: sponsor.id,
  });
  const result: SponsorCampaign[] = [];
  for (const campaign of mine) {
    result.push({ campaign, ...disclosedTotals(await campaignTotals(db, campaign)) });
  }
  return result;
}

/** What of a campaign's totals a public page may print. See SponsorCampaign. */
export function disclosedTotals(
  totals: CampaignTotals,
): Pick<SponsorCampaign, 'totals' | 'fewParticipants'> {
  // The same floor as every public count of people (MIN_DISCLOSED).
  const few = totals.participants > 0 && totals.participants < MIN_DISCLOSED;
  return {
    totals: few || totals.participants === 0 ? null : totals,
    fewParticipants: few,
  };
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
 *
 * Two rules are in the statement, as on the facility page itself
 * (lib/facility-sponsors.ts): the public map's visibility rule, so a facility
 * the map would not show is not listed for a sponsor either, and the partner
 * renderability rule, so a hidden or lapsed sponsor has no adoptions to list
 * whoever calls this.
 */
export async function adoptedFacilities(
  sponsor: Pick<PartnerRow, 'id'>,
  locale: string,
  limit = 24,
): Promise<{ rows: AdoptedFacility[]; total: number }> {
  const result = await getDb().execute(sql`
    SELECT f.slug, f.name, f.sport_types, f.quarter,
           m.name_bg AS municipality_bg, m.name_en AS municipality_en,
           count(*) OVER ()::int AS total
      FROM facility_sponsorships fs
      JOIN partners p ON p.id = fs.partner_id
      JOIN facilities f ON f.id = fs.facility_id
      LEFT JOIN municipalities m ON m.id = f.municipality_id
     WHERE fs.partner_id = ${sponsor.id}
       AND ${PARTNER_RENDERABLE}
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
