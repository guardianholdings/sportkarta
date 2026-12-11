import { readFileSync } from 'node:fs';
import path from 'node:path';

import { renderSql, type SQL } from '@sportkarta/db';
import {
  allMetrics,
  MIN_DISCLOSED,
  ON_SITE_RADIUS_M,
  SPONSOR_REPORT,
  type ReportData,
} from '@sportkarta/lib/reports';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CONTRIBUTION_RADIUS_M } from '@/lib/contributions/proximity';
import { hasSponsorPage, publicSponsor } from '@/lib/partners';
import {
  adoptedFacilities,
  disclosedTotals,
  publicFigures,
  sponsorCampaigns,
  sponsorPagePeriod,
} from '@/lib/sponsor-impact';

/**
 * A sponsor's public page (`/partnyori/[slug]`): who gets one, when it exists,
 * and what of the sponsor report it shows.
 *
 * The figures themselves are the SPONSOR_REPORT catalogue's and are held to the
 * fixture in db/src/reports/reconcile.test.ts; what is checked here is the part
 * that lives in the web app.
 */

interface Statement {
  sql: string;
  params: unknown[];
}

function fakeDb(rows: Record<string, unknown>[] = []) {
  const statements: Statement[] = [];
  return {
    statements,
    execute: (query: SQL) => {
      statements.push(renderSql(query));
      return Promise.resolve({ rows });
    },
  };
}

// The two readers in lib/sponsor-impact.ts open the handle themselves; this is
// the one they are given. No database is opened in this file.
const h = vi.hoisted(() => ({ db: null as ReturnType<typeof fakeDb> | null }));
vi.mock('@sportkarta/db', async (original) => ({
  ...(await original<typeof import('@sportkarta/db')>()),
  getDb: () => h.db,
}));

beforeEach(() => {
  h.db = fakeDb();
});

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

describe('who has a sponsor page', () => {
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

  it('gives a page to the two sponsor tiers and to nobody else', () => {
    expect(hasSponsorPage({ tier: 'headline' })).toBe(true);
    expect(hasSponsorPage({ tier: 'category' })).toBe(true);
    for (const tier of ['supporter', 'institutional', 'advertiser'] as const) {
      expect(hasSponsorPage({ tier }), tier).toBe(false);
    }
  });

  it('is read by the page through the public reader, never the admin one', () => {
    // `partnerBySlug` answers for drafts and lapsed rows: on this page it would
    // publish a sponsor nobody had made visible.
    const page = readFileSync(
      path.join(process.cwd(), 'app', '[locale]', 'partnyori', '[slug]', 'page.tsx'),
      'utf8',
    );
    expect(page).toContain('publicSponsor(');
    expect(page).not.toContain('partnerBySlug');
    expect(page).toContain('rel="sponsored noopener"');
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
    expect(figures).toEqual([
      { id: 'adopted_facilities', value: 12 },
      { id: 'adopted_sessions_held', value: 7 },
      { id: 'campaigns_sponsored', value: 1 },
    ]);
  });

  it('keeps the place of a small count of people and drops its value', () => {
    // The number itself must not leave this function: a template, a client
    // component or a log line downstream cannot print what it was never given.
    expect(publicFigures(reportData({ adopted_attendance_qr: MIN_DISCLOSED - 1 }))).toEqual([
      { id: 'adopted_attendance_qr', value: null },
    ]);
    expect(publicFigures(reportData({ adopted_attendance_qr: MIN_DISCLOSED }))).toEqual([
      { id: 'adopted_attendance_qr', value: MIN_DISCLOSED },
    ]);
    // A count of places is never withheld, however small.
    expect(publicFigures(reportData({ adopted_facilities: 1 }))).toEqual([
      { id: 'adopted_facilities', value: 1 },
    ]);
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

  it('calls a facility checked on site only within the contribution radius', () => {
    // The catalogue cannot import the web app's constant, so the two are held
    // equal here: the page must not call "on site" what the contribution flow
    // would not.
    expect(ON_SITE_RADIUS_M).toBe(CONTRIBUTION_RADIUS_M);
    const verified = allMetrics(SPONSOR_REPORT).find(
      ({ metric }) => metric.id === 'adopted_verified',
    );
    expect(verified?.metric.sql).toContain(`e.distance_m <= ${String(CONTRIBUTION_RADIUS_M)}`);
  });
});

describe('what a campaign line may say', () => {
  it('prints points and participants together, or neither', () => {
    // With one kind of action in the rules, the points of three people ARE
    // their attendance count — the figure the row above withholds.
    expect(disclosedTotals({ score: 9, participants: MIN_DISCLOSED - 1 })).toEqual({
      totals: null,
      fewParticipants: true,
    });
    expect(disclosedTotals({ score: 40, participants: MIN_DISCLOSED })).toEqual({
      totals: { score: 40, participants: MIN_DISCLOSED },
      fewParticipants: false,
    });
    // Nobody has scored yet: nothing to say, and nothing withheld.
    expect(disclosedTotals({ score: 0, participants: 0 })).toEqual({
      totals: null,
      fewParticipants: false,
    });
  });

  it('asks for this sponsor’s announced and closed campaigns only, in SQL', async () => {
    expect(await sponsorCampaigns({ id: 41 })).toEqual([]);
    const statement = h.db?.statements[0];
    expect(statement?.sql).toContain('partner_id =');
    expect(statement?.params).toContain(41);
    // A draft or a cancelled campaign is never listed.
    expect(statement?.params).toContainEqual(['published', 'closed']);
  });
});

describe('the facilities a sponsor page lists', () => {
  it('lists today’s adoptions of a renderable sponsor, on the public map only', async () => {
    expect(await adoptedFacilities({ id: 41 }, 'bg')).toEqual({ rows: [], total: 0 });
    const statement = h.db?.statements[0];
    const text = statement?.sql ?? '';
    expect(statement?.params).toContain(41);
    // The renderability rule is in the statement, whoever calls it.
    expect(text).toContain('JOIN partners p');
    expect(text).toContain('p.visible');
    // Today, both ends inclusive: a lapsed adoption leaves the list.
    expect(text).toMatch(/fs\.starts_on <= \(now\(\) AT TIME ZONE 'Europe\/Sofia'\)::date/);
    expect(text).toMatch(/fs\.ends_on >= \(now\(\) AT TIME ZONE 'Europe\/Sofia'\)::date/);
    // A facility the map would not show is not listed for a sponsor either.
    expect(text).toContain("f.status <> 'gone'");
  });

  it('reads a row into a place, and the count beside it', async () => {
    h.db = fakeDb([
      {
        slug: 'igrishte-iztok',
        name: null,
        sport_types: ['basketball'],
        quarter: 'Изток',
        municipality_bg: 'Столична',
        municipality_en: 'Sofia',
        total: 30,
      },
    ]);
    const adopted = await adoptedFacilities({ id: 41 }, 'en');
    expect(adopted.total).toBe(30);
    expect(adopted.rows).toEqual([
      {
        slug: 'igrishte-iztok',
        name: null,
        sportTypes: ['basketball'],
        quarter: 'Изток',
        municipalityName: 'Sofia',
      },
    ]);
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
