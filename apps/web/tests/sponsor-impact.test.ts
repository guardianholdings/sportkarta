import { readFileSync } from 'node:fs';
import path from 'node:path';

import { renderSql, type SQL } from '@sportkarta/db';
import {
  allMetrics,
  MIN_DISCLOSED,
  SPONSOR_REPORT,
  type ReportData,
} from '@sportkarta/lib/reports';
import { describe, expect, it } from 'vitest';

import { hasSponsorPage, publicSponsor, sponsorPageSlugs } from '@/lib/partners';
import { publicFigures, sponsorPagePeriod } from '@/lib/sponsor-impact';

/**
 * A sponsor's public page (`/partnyori/[slug]`): who gets one, when it exists,
 * and what of the sponsor report it shows.
 *
 * The figures themselves are the SPONSOR_REPORT catalogue's and are held to the
 * fixture in db/src/reports/reconcile.test.ts; what is checked here is the part
 * that lives in the web app.
 */

function fakeDb(rows: Record<string, unknown>[] = []) {
  const statements: { sql: string; params: unknown[] }[] = [];
  return {
    statements,
    execute: (query: SQL) => {
      statements.push(renderSql(query));
      return Promise.resolve({ rows });
    },
  };
}

function reportData(values: Record<string, number | null>): ReportData {
  return {
    scope: {
      from: '2026-12-01T00:00:00.000Z',
      to: '2027-01-01T00:00:00.000Z',
      municipalityNameBg: null,
      generatedAt: '2026-12-11T10:00:00.000Z',
    },
    metrics: Object.entries(values).map(([metricId, value]) => ({ metricId, value })),
    tables: [],
  };
}

describe('publicSponsor', () => {
  it('answers only for a sponsor tier that is renderable today', async () => {
    const db = fakeDb();
    expect(await publicSponsor(db, 'acme')).toBeNull();
    const statement = db.statements[0]?.sql ?? '';
    // The one renderability rule: hidden or lapsed is a 404, the moment
    // /partnyori stops listing them.
    expect(statement).toContain('p.visible');
    expect(statement).toContain('p.starts_on');
    expect(statement).toContain('p.ends_on');
    // A listing, an institution and an advertiser were not sold a page.
    expect(statement).toContain("p.tier IN ('headline', 'category')");
    expect(db.statements[0]?.params).toContain('acme');
  });

  it('reads nothing about the viewer', async () => {
    const db = fakeDb();
    await publicSponsor(db, 'acme');
    const statement = (db.statements[0]?.sql ?? '').toLowerCase();
    for (const forbidden of ['user', 'session', 'ip_address', 'cookie', 'referer']) {
      expect(statement, `publicSponsor looked at ${forbidden}`).not.toContain(forbidden);
    }
  });

  it('gives a page to the two sponsor tiers and to nobody else', () => {
    expect(hasSponsorPage({ tier: 'headline' })).toBe(true);
    expect(hasSponsorPage({ tier: 'category' })).toBe(true);
    for (const tier of ['supporter', 'institutional', 'advertiser'] as const) {
      expect(hasSponsorPage({ tier }), tier).toBe(false);
    }
  });

  it('lists in the sitemap exactly the pages that would answer', async () => {
    const db = fakeDb([{ slug: 'acme' }, { slug: 'zeta' }]);
    expect(await sponsorPageSlugs(db)).toEqual(['acme', 'zeta']);
    const statement = db.statements[0]?.sql ?? '';
    expect(statement).toContain('p.visible');
    expect(statement).toContain('p.ends_on');
    expect(statement).toContain("p.tier IN ('headline', 'category')");
  });
});

describe('the figures a sponsor page shows', () => {
  it('leaves a zero and an unmeasured figure off the page, in the catalogue order', () => {
    const figures = publicFigures(
      reportData({
        campaigns_sponsored: 1,
        adopted_facilities: 12,
        adopted_verified: 0,
        adopted_condition_reports: null,
        adopted_sessions_held: 7,
      }),
    );
    expect(figures.map((figure) => figure.id)).toEqual([
      'adopted_facilities',
      'adopted_sessions_held',
      'campaigns_sponsored',
    ]);
    expect(figures.every((figure) => !figure.suppressed)).toBe(true);
  });

  it('marks a count of people below the floor, and never prints it', () => {
    const below = publicFigures(reportData({ adopted_attendance_qr: MIN_DISCLOSED - 1 }));
    expect(below).toEqual([
      { id: 'adopted_attendance_qr', value: MIN_DISCLOSED - 1, suppressed: true },
    ]);
    const at = publicFigures(reportData({ adopted_attendance_qr: MIN_DISCLOSED }));
    expect(at[0]?.suppressed).toBe(false);
    // A count of places is never withheld, however small.
    expect(publicFigures(reportData({ adopted_facilities: 1 }))[0]?.suppressed).toBe(false);
  });

  it('has a label in both languages for every figure of the report', () => {
    // The page looks a label up by the metric id. A figure added to the
    // catalogue without one would print a raw key on a sponsor's public page.
    for (const locale of ['bg', 'en']) {
      const file = path.join(process.cwd(), 'messages', `${locale}.json`);
      const messages = JSON.parse(readFileSync(file, 'utf8')) as {
        Partners: { sponsorPage: { figure: Record<string, string> } };
      };
      const labels = messages.Partners.sponsorPage.figure;
      for (const { metric } of allMetrics(SPONSOR_REPORT)) {
        expect(labels[metric.id]?.trim(), `${locale}: ${metric.id}`).toBeTruthy();
      }
      expect(Object.keys(labels).sort()).toEqual(
        allMetrics(SPONSOR_REPORT)
          .map(({ metric }) => metric.id)
          .sort(),
      );
    }
  });
});

describe('the window a sponsor page covers', () => {
  it('runs from the day the sponsorship began through today, on the Sofia calendar', () => {
    // 22:30 UTC on the 10th is already the 11th in Sofia.
    const now = new Date('2026-12-10T22:30:00Z');
    expect(sponsorPagePeriod({ startsOn: '2026-12-01' }, now)).toEqual({
      fromDay: '2026-12-01',
      toDay: '2026-12-11',
    });
  });

  it('starts before the platform had activity when the row carries no start date', () => {
    const period = sponsorPagePeriod({ startsOn: null }, new Date('2026-12-11T10:00:00Z'));
    expect(period.fromDay < '2025-01-01').toBe(true);
    expect(period.toDay).toBe('2026-12-11');
  });
});
