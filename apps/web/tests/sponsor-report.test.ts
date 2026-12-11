import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  allMetrics,
  allTables,
  SPONSOR_REPORT,
  SPONSOR_TIER_LABEL_BG,
} from '@sportkarta/lib/reports';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SPONSOR_TIERS } from '@/lib/partners';
import { buildSponsorReport, parseSponsorScope, ReportScopeError } from '@/lib/reports';
import { sponsorReportData } from '@/lib/sponsor-impact';

/**
 * The sponsor report's shell in the web app (`/admin/otcheti`, sponsor packages
 * step 3): what scope it accepts and who it may be about.
 *
 * The figures and the document are the catalogue's — lib/src/reports/reports.test.ts
 * holds the rendering, db/src/reports/reconcile.test.ts the numbers.
 */

const h = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  /** Off, the pool throws: a refusal must refuse before any figure is run. */
  pool: false,
  queries: 0,
}));
vi.mock('@sportkarta/db', async (original) => ({
  ...(await original<typeof import('@sportkarta/db')>()),
  getDb: () => ({ execute: () => Promise.resolve({ rows: h.rows }) }),
  getPool: () => {
    if (!h.pool) throw new Error('the report ran for a partner it should have refused');
    return {
      query: () => {
        h.queries += 1;
        return Promise.resolve({ rows: [{ value: 0 }] });
      },
    };
  },
}));

beforeEach(() => {
  h.rows = [];
  h.pool = false;
  h.queries = 0;
});

function codeOf(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (error) {
    if (error instanceof ReportScopeError) return error.code;
    throw error;
  }
}

describe('the scope a sponsor report accepts', () => {
  const query = (values: Record<string, string>): URLSearchParams => new URLSearchParams(values);

  it('takes a sponsor and two inclusive days', () => {
    expect(
      parseSponsorScope(query({ partner: '41', from: '2026-12-01', to: '2026-12-31' })),
    ).toEqual({ partnerId: 41, from: '2026-12-01', to: '2026-12-31' });
  });

  it('refuses a missing or malformed sponsor, and the same bad periods as the annex', () => {
    const period = { from: '2026-12-01', to: '2026-12-31' };
    for (const partner of ['', 'all', '0', '-3', '4.5', '41; DROP', '99999999999999999999']) {
      expect(
        codeOf(() => parseSponsorScope(query({ ...period, partner }))),
        partner,
      ).toBe('invalidPartner');
    }
    expect(codeOf(() => parseSponsorScope(query({ partner: '41' })))).toBe('missingPeriod');
    expect(
      codeOf(() =>
        parseSponsorScope(query({ partner: '41', from: '2026-12-31', to: '2026-12-01' })),
      ),
    ).toBe('invalidPeriod');
    expect(
      codeOf(() =>
        parseSponsorScope(query({ partner: '41', from: '2020-01-01', to: '2026-12-31' })),
      ),
    ).toBe('periodTooLong');
  });
});

describe('who a sponsor report may be about', () => {
  const scope = { partnerId: 41, from: '2026-12-01', to: '2026-12-31' };

  it('refuses an unknown partner rather than printing an empty document', async () => {
    await expect(buildSponsorReport(scope)).rejects.toMatchObject({ code: 'invalidPartner' });
  });

  it('refuses a partner who is not a sponsor', async () => {
    // A supporter bought a listing, an institution is never invoiced, an
    // advertiser bought a slot: none was sold what this report accounts for.
    for (const tier of ['supporter', 'institutional', 'advertiser']) {
      h.rows = [{ slug: 'acme', name_bg: 'Акме', tier, starts_on: null, ends_on: null }];
      await expect(buildSponsorReport(scope), tier).rejects.toMatchObject({
        code: 'invalidPartner',
      });
    }
  });
});

describe('what a sponsor report is built from', () => {
  const scope = { partnerId: 41, from: '2026-12-01', to: '2026-12-31' };

  it('accepts the two sponsor tiers and names the package and the term', async () => {
    h.pool = true;
    for (const [tier, label] of Object.entries(SPONSOR_TIER_LABEL_BG)) {
      h.rows = [{ slug: 'acme', name_bg: 'Акме', tier, starts_on: '2026-12-01', ends_on: null }];
      const data = await buildSponsorReport(scope);
      expect(data.scope.partner, tier).toEqual({
        slug: 'acme',
        nameBg: 'Акме',
        tierBg: label,
        startsOn: '2026-12-01',
        endsOn: null,
      });
      // The printed document carries its two lists.
      expect(data.tables.map((table) => table.tableId)).toEqual(['adoption_list', 'campaign_list']);
    }
  });

  it('means the same two tiers as the site, under the names the site prints', () => {
    // The catalogue cannot import the web app, so the pair is written there a
    // second time; a third sponsor tier added on one side only would be offered
    // by the form and refused by the report.
    expect(Object.keys(SPONSOR_TIER_LABEL_BG).sort()).toEqual([...SPONSOR_TIERS].sort());
    const bg = JSON.parse(
      readFileSync(path.join(process.cwd(), 'messages', 'bg.json'), 'utf8'),
    ) as { Partners: { sponsorPage: Record<string, string> } };
    expect(SPONSOR_TIER_LABEL_BG.headline).toBe(bg.Partners.sponsorPage.role_headline);
    expect(SPONSOR_TIER_LABEL_BG.category).toBe(bg.Partners.sponsorPage.role_category);
  });

  it('runs the lists for the document only, never for the public page', async () => {
    h.pool = true;
    const period = { fromDay: '2026-12-01', toDay: '2026-12-31' };
    const figures = allMetrics(SPONSOR_REPORT).length;
    // The page shows figures: its request must not pay for rows it throws away.
    const page = await sponsorReportData(41, period);
    expect(h.queries).toBe(figures);
    expect(page.tables).toEqual([]);

    h.queries = 0;
    await sponsorReportData(41, period, { tables: true });
    expect(h.queries).toBe(figures + allTables(SPONSOR_REPORT).length);
  });
});

describe('the download route', () => {
  it('gates before it reads anything, for both reports', () => {
    const route = readFileSync(
      path.join(process.cwd(), 'app', 'api', 'admin', 'otcheti', 'route.ts'),
      'utf8',
    );
    const gate = route.indexOf("await requireRole('admin')");
    expect(gate).toBeGreaterThan(-1);
    expect(route.indexOf('searchParams')).toBeGreaterThan(gate);
    expect(route.indexOf('buildSponsorReport(')).toBeGreaterThan(gate);
    expect(route).toContain("'Cache-Control': 'private, no-store'");
  });
});
