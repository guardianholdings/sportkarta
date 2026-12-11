import { readFileSync } from 'node:fs';
import path from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { buildSponsorReport, parseSponsorScope, ReportScopeError } from '@/lib/reports';

/**
 * The sponsor report's shell in the web app (`/admin/otcheti`, sponsor packages
 * step 3): what scope it accepts and who it may be about.
 *
 * The figures and the document are the catalogue's — lib/src/reports/reports.test.ts
 * holds the rendering, db/src/reports/reconcile.test.ts the numbers.
 */

const h = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[] }));
vi.mock('@sportkarta/db', async (original) => ({
  ...(await original<typeof import('@sportkarta/db')>()),
  getDb: () => ({ execute: () => Promise.resolve({ rows: h.rows }) }),
  // Reached only if a refusal below failed to refuse.
  getPool: () => {
    throw new Error('the report ran for a partner it should have refused');
  },
}));

beforeEach(() => {
  h.rows = [];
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
    for (const partner of ['', 'all', '0', '-3', '4.5', '41; DROP']) {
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
