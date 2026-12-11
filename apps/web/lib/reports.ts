import { asQueryable, getDb, getPool, runReport, sql } from '@sportkarta/db';
import {
  dayRangePeriod,
  GRANT_REPORT,
  renderReportCsv,
  renderReportHtml,
  reportFilename,
  SPONSOR_TIER_LABEL_BG,
  type ReportData,
  type ReportDefinition,
  type ReportPartner,
  type SponsorTier,
} from '@sportkarta/lib/reports';

import { sponsorReportData } from '@/lib/sponsor-impact';

/**
 * The admin grant-report export (Stage 6.2). Server-only.
 *
 * Everything here is a thin shell around the catalogue: parse a scope the
 * operator typed, resolve the municipality's name, run the definition, render.
 * NO FIGURE IS COMPUTED IN THIS FILE, deliberately — the moment one were, it
 * would be a number with no printed definition, no SQL beside it and no
 * reconciliation test, in the one document where those matter most.
 *
 * The runner binds POSITIONAL parameters, because its SQL comes from a
 * catalogue rather than from a tagged template, so it takes the pg pool rather
 * than the drizzle handle. Same pool either way.
 */

export interface GrantScopeInput {
  /** `YYYY-MM-DD`, inclusive. */
  from: string;
  /** `YYYY-MM-DD`, INCLUSIVE as typed; converted to an exclusive bound. */
  to: string;
  /** Municipality id, or null for the national scope. */
  municipalityId: number | null;
}

export class ReportScopeError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'ReportScopeError';
  }
}

/** Longest period the form accepts, so one click cannot scan a decade. */
export const MAX_PERIOD_DAYS = 800;

/** The period every report form shares: two typed days, both inclusive. */
function parsePeriod(params: URLSearchParams): { from: string; to: string } {
  const from = (params.get('from') ?? '').trim();
  const to = (params.get('to') ?? '').trim();

  if (!from || !to) throw new ReportScopeError('missingPeriod');

  let period;
  try {
    period = dayRangePeriod(from, to);
  } catch {
    // dayRangePeriod refuses a malformed or reversed range; both are the same
    // thing to the operator — "check the dates" — so they share one message.
    throw new ReportScopeError('invalidPeriod');
  }
  const days = (period.to.getTime() - period.from.getTime()) / 86_400_000;
  if (days > MAX_PERIOD_DAYS) throw new ReportScopeError('periodTooLong');
  return { from, to };
}

export function parseGrantScope(params: URLSearchParams): GrantScopeInput {
  const { from, to } = parsePeriod(params);
  const rawMunicipality = (params.get('municipality') ?? '').trim();

  let municipalityId: number | null = null;
  if (rawMunicipality && rawMunicipality !== 'all') {
    const parsed = Number(rawMunicipality);
    if (!Number.isInteger(parsed) || parsed <= 0) throw new ReportScopeError('invalidMunicipality');
    municipalityId = parsed;
  }

  return { from, to, municipalityId };
}

async function municipalityName(municipalityId: number | null): Promise<string | null> {
  if (municipalityId === null) return null;
  const result = await getDb().execute(
    sql`SELECT name_bg FROM municipalities WHERE id = ${municipalityId}`,
  );
  const row = result.rows[0];
  // An unknown id is REFUSED rather than quietly treated as national scope: an
  // annex whose header says "Национален обхват" over one municipality's figures
  // is the kind of error nobody catches until after it is filed.
  if (!row) throw new ReportScopeError('invalidMunicipality');
  return String(row.name_bg);
}

export async function buildGrantReport(scope: GrantScopeInput): Promise<ReportData> {
  const period = dayRangePeriod(scope.from, scope.to);
  const name = await municipalityName(scope.municipalityId);
  return runReport(
    asQueryable(getPool()),
    GRANT_REPORT,
    { from: period.from, to: period.to, municipalityId: scope.municipalityId },
    name,
  );
}

/**
 * The sponsor report (sponsor packages, step 3): one sponsor, one period.
 *
 * The same thin shell as the grant annex, around the same catalogue the
 * sponsor's public page reads (lib/sponsor-impact.ts) — so the document a
 * company files and the page it links to cannot disagree.
 */
export interface SponsorScopeInput {
  /** `YYYY-MM-DD`, inclusive. */
  from: string;
  /** `YYYY-MM-DD`, inclusive as typed. */
  to: string;
  partnerId: number;
}

export function parseSponsorScope(params: URLSearchParams): SponsorScopeInput {
  const { from, to } = parsePeriod(params);
  const parsed = Number((params.get('partner') ?? '').trim());
  // Safe, not merely integer: twenty digits parse to a float Postgres then
  // refuses as out of range for bigint, which is a 500 instead of a message.
  if (!Number.isSafeInteger(parsed) || parsed <= 0) throw new ReportScopeError('invalidPartner');
  return { from, to, partnerId: parsed };
}

/**
 * Who the report is about. NOT filtered by renderability: a report on last
 * year's sponsor is written after their dates have lapsed, which is exactly
 * when the listing is gone.
 *
 * An unknown id, or a partner of another tier, is REFUSED rather than given an
 * empty document: a supporter, an institution or an advertiser was not sold
 * what this report accounts for.
 */
async function reportPartner(partnerId: number): Promise<ReportPartner> {
  const result = await getDb().execute(sql`
    SELECT slug, name_bg, tier,
           to_char(starts_on, 'YYYY-MM-DD') AS starts_on,
           to_char(ends_on, 'YYYY-MM-DD') AS ends_on
      FROM partners
     WHERE id = ${partnerId}
  `);
  const row = result.rows[0];
  const tier = row ? String(row.tier) : '';
  if (!row || !Object.hasOwn(SPONSOR_TIER_LABEL_BG, tier)) {
    throw new ReportScopeError('invalidPartner');
  }
  return {
    slug: String(row.slug),
    nameBg: String(row.name_bg),
    tierBg: SPONSOR_TIER_LABEL_BG[tier as SponsorTier],
    startsOn: row.starts_on === null ? null : String(row.starts_on),
    endsOn: row.ends_on === null ? null : String(row.ends_on),
  };
}

export async function buildSponsorReport(scope: SponsorScopeInput): Promise<ReportData> {
  const partner = await reportPartner(scope.partnerId);
  const data = await sponsorReportData(
    scope.partnerId,
    { fromDay: scope.from, toDay: scope.to },
    { tables: true },
  );
  return { ...data, scope: { ...data.scope, partner } };
}

/** A report as a file: the body and the name to save it under. */
export function reportFile(
  definition: ReportDefinition,
  data: ReportData,
  format: 'csv' | 'html',
): { body: string; filename: string } {
  const stem = reportFilename(definition, data.scope);
  return format === 'html'
    ? { body: renderReportHtml(definition, data), filename: `${stem}.html` }
    : { body: renderReportCsv(definition, data), filename: `${stem}.csv` };
}
