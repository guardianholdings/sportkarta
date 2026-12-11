import {
  allMetrics,
  dayRangePeriod,
  GRANT_REPORT,
  QUARTERLY_REPORT,
  SPONSOR_REPORT,
} from '@sportkarta/lib/reports';
import { PUBLIC_FACILITY_PREDICATE } from '@sportkarta/lib/opendata';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { assertReportSafe, asQueryable, compileMetric, runReport } from './run.js';
import { refreshStats } from '../stats.js';

/**
 * THE RECONCILIATION STANDARD for reports (Stage 6.2).
 *
 * db/src/stats-reconcile.test.ts sets the bar for /statistika: every published
 * aggregate provably EQUALS an independently written query on the base tables.
 * This file holds report figures to the same bar, and has to work harder for it
 * — because a report metric's SQL is its own definition, so "run the metric,
 * then run the metric again" would be a tautology dressed as a test.
 *
 * Four things are checked, and only the first is cheap:
 *
 *  1. The catalogue compiles safely and binds only known placeholders.
 *  2. FIXTURE EXACTNESS. A known world is built inside a transaction — one
 *     municipality, two facilities, sessions, RSVPs, check-ins of each method —
 *     the report is run against it, and every figure is asserted against a
 *     number computed by hand from the fixture. This is what proves a metric
 *     means what its Bulgarian label says, rather than merely being stable.
 *  3. ADDITIVITY. Metrics declared `additive` must sum across municipalities to
 *     the national figure; those declared non-additive must not be summable,
 *     and the test asserts the national distinct count is at most the sum of
 *     the municipal ones — the property that makes summing them wrong.
 *  4. AGREEMENT WITH /statistika. The quarterly report's coverage figures must
 *     equal a direct query on `facilities`, so the report, the statistics page
 *     and the open-data API cannot show a municipality three different numbers.
 *
 * Everything runs inside a transaction that is rolled back.
 */

const url = process.env.DATABASE_URL;

describe('report catalogues compile safely (no database required)', () => {
  it('every metric and table compiles with bound parameters only', () => {
    expect(() => {
      assertReportSafe(GRANT_REPORT);
    }).not.toThrow();
    expect(() => {
      assertReportSafe(QUARTERLY_REPORT);
    }).not.toThrow();
    expect(() => {
      assertReportSafe(SPONSOR_REPORT);
    }).not.toThrow();
  });

  it('compiles named placeholders to positional parameters, reusing them', () => {
    const { text, order } = compileMetric(GRANT_REPORT, 'sessions_held');
    expect(order).toEqual(['from', 'to', 'municipality']);
    expect(text).toContain('$1');
    expect(text).toContain('$2');
    // `:municipality` appears twice in the scope predicate and must bind to the
    // SAME parameter — two placeholders would shift every later index by one
    // and silently compare a date against a municipality id.
    expect(text.match(/\$3/g)?.length).toBe(2);
    expect(text).not.toContain(':municipality');
    // Casts survive as casts.
    expect(text).toContain('::int');
  });
});

describe.skipIf(!url)('report figures against the real database', () => {
  let client: pg.Client;

  beforeAll(async () => {
    client = new pg.Client({ connectionString: url });
    await client.connect();
    await refreshStats(client, { concurrently: false });
  });

  afterAll(async () => {
    await client.end();
  });

  /**
   * Run `insert` as if it happened while the occurrences were still ahead —
   * which is when a real RSVP is made. The report period is fixed in the past,
   * and 0008's trigger rightly refuses to join an occurrence that has started,
   * so the occurrences are moved a day past now() for the insert and then put
   * back exactly as they were. The local wall clock moves with the instant:
   * 0008 also checks that the two agree.
   */
  async function whileUpcoming(
    occurrenceIds: string[],
    insert: () => Promise<void>,
  ): Promise<void> {
    const saved = await client.query<{
      id: string;
      starts_at: Date;
      ends_at: Date;
      starts_at_local: string;
    }>(
      `SELECT id, starts_at, ends_at, starts_at_local::text AS starts_at_local
         FROM play_session_occurrences WHERE id = ANY($1::uuid[])`,
      [occurrenceIds],
    );
    await client.query(
      `UPDATE play_session_occurrences
          SET starts_at = now() + interval '1 day',
              ends_at = now() + interval '1 day' + (ends_at - starts_at),
              starts_at_local = (now() + interval '1 day') AT TIME ZONE 'Europe/Sofia'
        WHERE id = ANY($1::uuid[])`,
      [occurrenceIds],
    );
    await insert();
    for (const row of saved.rows) {
      await client.query(
        `UPDATE play_session_occurrences
            SET starts_at = $2, ends_at = $3, starts_at_local = $4::timestamp
          WHERE id = $1::uuid`,
        [row.id, row.starts_at, row.ends_at, row.starts_at_local],
      );
    }
  }

  /**
   * A known world, built inside the caller's transaction.
   *
   * Deliberately lopsided so a metric that confuses two concepts fails: three
   * distinct people but four RSVPs (one person joins two sessions), one QR
   * check-in, one organiser-marked and one self-attested, and a cancelled
   * occurrence that must be counted as cancelled and excluded from everything
   * else.
   */
  async function buildFixture(stamp: string): Promise<{ municipalityId: number }> {
    const muni = await client.query<{ id: number }>(
      `INSERT INTO municipalities (ekatte_code, name_bg, name_en, geom)
       VALUES ($1, $2, $3, ST_SetSRID(ST_GeomFromText('MULTIPOLYGON(((23 42, 24 42, 24 43, 23 43, 23 42)))'), 4326))
       RETURNING id`,
      [`RPT${stamp}`, `Отчетна ${stamp}`, `Report ${stamp}`],
    );
    const municipalityId = muni.rows[0]?.id;
    if (municipalityId === undefined) throw new Error('fixture municipality not created');

    const facilityIds: string[] = [];
    for (let i = 0; i < 2; i += 1) {
      const facility = await client.query<{ id: string }>(
        `INSERT INTO facilities (geom, name, slug, sport_types, access, source, municipality_id, created_at)
         VALUES (ST_SetSRID(ST_MakePoint(23.5, 42.5), 4326), $1, $2, '{football}', 'free', 'crowd', $3, '2025-09-10T09:00:00Z')
         RETURNING id`,
        [`Отчетна площадка ${String(i)}`, `rpt-${stamp}-${String(i)}`, municipalityId],
      );
      const id = facility.rows[0]?.id;
      if (!id) throw new Error('fixture facility not created');
      facilityIds.push(id);
    }

    const userIds: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const id = `rpt-user-${stamp}-${String(i)}`;
      await client.query(`INSERT INTO users (id, display_name, email) VALUES ($1, $2, $3)`, [
        id,
        `Участник ${String(i)}`,
        `rpt-${stamp}-${String(i)}@example.org`,
      ]);
      userIds.push(id);
    }

    // Two series, one occurrence each, plus a cancelled occurrence.
    const occurrenceIds: string[] = [];
    for (let i = 0; i < 2; i += 1) {
      const session = await client.query<{ id: string }>(
        `INSERT INTO play_sessions (facility_id, sport, organizer_id, title, starts_at_local, duration_minutes)
         VALUES ($1, 'football', $2, $3, '2025-09-15 18:00:00', 90) RETURNING id`,
        [facilityIds[i], userIds[0], `Тренировка ${String(i)}`],
      );
      const sessionId = session.rows[0]?.id;
      if (!sessionId) throw new Error('fixture session not created');
      const occurrence = await client.query<{ id: string }>(
        `INSERT INTO play_session_occurrences (session_id, starts_at, ends_at, starts_at_local)
         VALUES ($1, '2025-09-15T15:00:00Z', '2025-09-15T16:30:00Z', '2025-09-15 18:00:00')
         RETURNING id`,
        [sessionId],
      );
      const occurrenceId = occurrence.rows[0]?.id;
      if (!occurrenceId) throw new Error('fixture occurrence not created');
      occurrenceIds.push(occurrenceId);
    }
    // A cancelled occurrence on the first series.
    const cancelledSession = await client.query<{ id: string }>(
      `INSERT INTO play_sessions (facility_id, sport, organizer_id, title, starts_at_local, duration_minutes)
       VALUES ($1, 'football', $2, 'Отменена', '2025-09-22 18:00:00', 90) RETURNING id`,
      [facilityIds[0], userIds[0]],
    );
    await client.query(
      `INSERT INTO play_session_occurrences
         (session_id, starts_at, ends_at, starts_at_local, status, cancelled_at, cancellation_scope)
       VALUES ($1, '2025-09-22T15:00:00Z', '2025-09-22T16:30:00Z', '2025-09-22 18:00:00',
               'cancelled', now(), 'occurrence')`,
      [cancelledSession.rows[0]?.id],
    );

    // Four active RSVPs across three distinct people: user 0 joins both.
    await whileUpcoming(occurrenceIds, async () => {
      for (const [occurrenceIndex, users] of [
        [0, [0, 1]],
        [1, [0, 2]],
      ] as [number, number[]][]) {
        for (const userIndex of users) {
          await client.query(
            `INSERT INTO play_session_rsvps (occurrence_id, user_id) VALUES ($1, $2)`,
            [occurrenceIds[occurrenceIndex], userIds[userIndex]],
          );
        }
      }
    });

    // One check-in of each method, across two distinct people.
    await client.query(
      `INSERT INTO play_session_checkins (occurrence_id, user_id, method, scored)
       VALUES ($1, $2, 'qr', true)`,
      [occurrenceIds[0], userIds[0]],
    );
    await client.query(
      `INSERT INTO play_session_checkins (occurrence_id, user_id, method, recorded_by)
       VALUES ($1, $2, 'organizer', $3)`,
      [occurrenceIds[0], userIds[1], userIds[0]],
    );
    await client.query(
      `INSERT INTO play_session_checkins (occurrence_id, user_id, method)
       VALUES ($1, $2, 'self')`,
      [occurrenceIds[1], userIds[2]],
    );

    // One crowd verification and one condition report, inside the period.
    await client.query(
      `INSERT INTO facility_edits (facility_id, actor, source, field, new_value, created_at)
       VALUES ($1, $2, 'crowd', 'verified', 'true'::jsonb, '2025-09-14T10:00:00Z')`,
      [facilityIds[0], userIds[1]],
    );
    await client.query(
      `INSERT INTO facility_condition_reports (facility_id, reporter_id, state, created_at)
       VALUES ($1, $2, 'good', '2025-09-16T10:00:00Z')`,
      [facilityIds[1], userIds[2]],
    );

    return { municipalityId };
  }

  async function grantValues(municipalityId: number | null): Promise<Map<string, number | null>> {
    const period = dayRangePeriod('2025-09-01', '2025-09-30');
    const data = await runReport(
      asQueryable(client),
      GRANT_REPORT,
      { from: period.from, to: period.to, municipalityId },
      null,
    );
    return new Map(data.metrics.map((m) => [m.metricId, m.value]));
  }

  it('every grant figure equals the number the fixture implies', async () => {
    await client.query('BEGIN');
    try {
      const stamp = String(Date.now()).slice(-8);
      const { municipalityId } = await buildFixture(stamp);
      const values = await grantValues(municipalityId);

      // Sessions: two held, one cancelled, across two facilities.
      expect(values.get('sessions_held'), 'sessions_held').toBe(2);
      expect(values.get('sessions_cancelled'), 'sessions_cancelled').toBe(1);
      expect(values.get('facilities_used'), 'facilities_used').toBe(2);

      // Four RSVPs but only three distinct people — the difference between an
      // event count and a person count, which is the whole reason both exist.
      expect(values.get('signups'), 'signups').toBe(4);
      expect(values.get('distinct_participants'), 'distinct_participants').toBe(3);

      // Attendance: one of each method, never summed.
      expect(values.get('attendance_qr'), 'attendance_qr').toBe(1);
      expect(values.get('attendance_organizer'), 'attendance_organizer').toBe(1);
      expect(values.get('attendance_self'), 'attendance_self').toBe(1);
      // Only the QR one counts as verified attendance.
      expect(values.get('distinct_attendees_verified'), 'distinct_attendees_verified').toBe(1);

      // Facilities: two created in the period, one verified, one condition report.
      expect(values.get('facilities_in_scope'), 'facilities_in_scope').toBe(2);
      expect(values.get('facilities_added'), 'facilities_added').toBe(2);
      expect(values.get('facilities_verified'), 'facilities_verified').toBe(1);
      expect(values.get('condition_reports'), 'condition_reports').toBe(1);
      expect(values.get('contributors_active'), 'contributors_active').toBe(1);
    } finally {
      await client.query('ROLLBACK');
    }
  });

  it('credits a sponsor with an adopted facility only for the days of the adoption', async () => {
    await client.query('BEGIN');
    try {
      const stamp = String(Date.now()).slice(-8);
      await buildFixture(stamp);
      const facilities = await client.query<{ id: string; slug: string }>(
        `SELECT id, slug FROM facilities WHERE slug = ANY($1::text[]) ORDER BY slug`,
        [[`rpt-${stamp}-0`, `rpt-${stamp}-1`]],
      );
      const [first, second] = facilities.rows;
      if (!first || !second) throw new Error('fixture facilities not found');

      const partners: number[] = [];
      for (const suffix of ['a', 'b']) {
        const partner = await client.query<{ id: string }>(
          `INSERT INTO partners (slug, tier, name_bg, visible)
           VALUES ($1, 'category', $2, true) RETURNING id`,
          [`rpt-sponsor-${stamp}-${suffix}`, `Отчетен спонсор ${suffix}`],
        );
        partners.push(Number(partner.rows[0]?.id));
      }
      const [sponsor, bystander] = partners;
      if (sponsor === undefined || bystander === undefined) throw new Error('fixture partners');

      // The fixture: at facility 0 a crowd edit on the 14th, a game with one QR
      // check-in on the 15th and a cancelled game on the 22nd; at facility 1 a
      // game on the 15th and a condition report on the 16th.
      //   facility 0 is adopted from the 15th — the edit on the 14th is before it;
      //   facility 1 is adopted until the 15th — the report on the 16th is after it.
      const adoption = await client.query<{ id: string }>(
        `INSERT INTO facility_sponsorships (facility_id, partner_id, starts_on, ends_on)
         VALUES ($1, $2, '2025-09-15', '2025-09-30') RETURNING id`,
        [first.id, sponsor],
      );
      await client.query(
        `INSERT INTO facility_sponsorships (facility_id, partner_id, starts_on, ends_on)
         VALUES ($1, $2, '2025-09-01', '2025-09-15')`,
        [second.id, sponsor],
      );

      const period = dayRangePeriod('2025-09-01', '2025-09-30');
      const valuesFor = async (partnerId: number | null): Promise<Map<string, number | null>> => {
        const data = await runReport(
          asQueryable(client),
          SPONSOR_REPORT,
          { from: period.from, to: period.to, municipalityId: null, partnerId },
          null,
        );
        return new Map(data.metrics.map((m) => [m.metricId, m.value]));
      };

      const values = await valuesFor(sponsor);
      expect(values.get('adopted_facilities'), 'adopted_facilities').toBe(2);
      // Both games on the 15th count: the first day of one adoption and the
      // last day of the other are both inside. The cancelled game does not.
      expect(values.get('adopted_sessions_held'), 'adopted_sessions_held').toBe(2);
      // One QR check-in; the organiser-marked and the self-attested are not evidence.
      expect(values.get('adopted_attendance_qr'), 'adopted_attendance_qr').toBe(1);
      // The day before an adoption and the day after one are not the sponsor's.
      expect(values.get('adopted_verified'), 'adopted_verified').toBe(0);
      expect(values.get('adopted_condition_reports'), 'adopted_condition_reports').toBe(0);
      expect(values.get('campaigns_sponsored'), 'campaigns_sponsored').toBe(0);

      // WHAT COUNTS AS CHECKED ON SITE. One step at a time, so each rule can
      // fail on its own.
      const member = await client.query<{ actor: string }>(
        `SELECT actor FROM facility_edits WHERE facility_id = $1 AND actor IS NOT NULL LIMIT 1`,
        [first.id],
      );
      const actor = member.rows[0]?.actor;
      if (!actor) throw new Error('fixture member not found');
      const edit = async (
        facilityId: string,
        field: string,
        at: string,
        distanceM: number | null,
      ): Promise<void> => {
        await client.query(
          `INSERT INTO facility_edits (facility_id, actor, source, field, new_value, created_at, distance_m)
           VALUES ($1, $2, 'crowd', $3, 'true'::jsonb, $4, $5)`,
          [facilityId, actor, field, at, distanceM],
        );
      };
      const verified = async (): Promise<number | null | undefined> =>
        (await valuesFor(sponsor)).get('adopted_verified');

      // An edit with no position — an admin's desk edit, a moderation decision
      // — inside the adoption, and one made four kilometres away.
      await edit(first.id, 'status', '2025-09-20T10:00:00Z', null);
      await edit(first.id, 'verified', '2025-09-21T10:00:00Z', 4000);
      expect(await verified(), 'desk and remote edits').toBe(0);

      // The second adoption runs 1–15 September ON THE SOFIA CALENDAR (UTC+3 in
      // September). 21:30Z on the 15th is already the 16th there: after it.
      await edit(second.id, 'verified', '2025-09-15T21:30:00Z', 40);
      expect(await verified(), 'the night after the last day').toBe(0);
      // 21:30Z on 31 August is 00:30 on 1 September in Sofia: the first day.
      await edit(second.id, 'verified', '2025-08-31T21:30:00Z', 40);
      expect(await verified(), 'the first half hour of the first day').toBe(1);

      // A correction made at the facility is an on-site check too, whatever
      // field it changed; and the figure counts facilities, not checks.
      await edit(first.id, 'lighting', '2025-09-22T10:00:00Z', 250);
      await edit(first.id, 'verified', '2025-09-23T10:00:00Z', 12);
      expect(await verified(), 'two checks at one facility').toBe(2);

      // The fixture's own verification on the 14th carries no position, so
      // moving the adoption back over it changes nothing.
      await client.query(
        `UPDATE facility_sponsorships SET starts_on = '2025-09-01' WHERE id = $1`,
        [adoption.rows[0]?.id],
      );
      expect(await verified(), 'a check with no position').toBe(2);

      // Another partner, and no partner at all, are credited with none of it.
      for (const other of [bystander, null]) {
        const none = await valuesFor(other);
        for (const [id, value] of none) expect(value, `${String(other)} ${id}`).toBe(0);
      }

      // A period before the adoptions sees no adopted facility.
      const earlier = dayRangePeriod('2025-08-01', '2025-08-31');
      const before = await runReport(
        asQueryable(client),
        SPONSOR_REPORT,
        { from: earlier.from, to: earlier.to, municipalityId: null, partnerId: sponsor },
        null,
      );
      expect(before.metrics.find((m) => m.metricId === 'adopted_facilities')?.value).toBe(0);

      // The document's tables list the same adoptions, each with its own term
      // as a Bulgarian document writes a date, and nothing for another partner.
      const listed = async (partnerId: number, tableId: string) => {
        const data = await runReport(
          asQueryable(client),
          SPONSOR_REPORT,
          { from: period.from, to: period.to, municipalityId: null, partnerId },
          null,
        );
        return data.tables.find((table) => table.tableId === tableId)?.rows ?? null;
      };
      const adoptions = await listed(sponsor, 'adoption_list');
      expect(adoptions?.map((row) => row.ends_on).sort()).toEqual(['15.09.2025', '30.09.2025']);
      expect(adoptions?.every((row) => typeof row.facility === 'string')).toBe(true);
      expect(await listed(sponsor, 'campaign_list')).toEqual([]);
      expect(await listed(bystander, 'adoption_list')).toEqual([]);

      // A campaign of the sponsor's that overlaps the period is counted and
      // listed, by the same rule; a draft and one that ended before it are not.
      for (const [suffix, status, startsOn, endsOn] of [
        ['in', 'published', '2025-09-20', '2025-10-20'],
        ['draft', 'draft', '2025-09-20', '2025-10-20'],
        ['before', 'published', '2025-08-01', '2025-08-31'],
      ] as const) {
        await client.query(
          `INSERT INTO campaigns (slug, status, scope_kind, starts_on, ends_on, leaderboard_type,
                                  template, rules, title_bg, partner_id)
           VALUES ($1, $2::campaign_status, 'national', $3::date, $4::date, 'individual',
                   'standard', $5::jsonb, $6, $7)`,
          [
            `rpt-campaign-${stamp}-${suffix}`,
            status,
            startsOn,
            endsOn,
            JSON.stringify({ events: [{ kind: 'facility_verified', weight: 1 }] }),
            `Отчетна кампания ${suffix}`,
            sponsor,
          ],
        );
      }
      expect(await listed(sponsor, 'campaign_list')).toEqual([
        { title: 'Отчетна кампания in', starts_on: '20.09.2025', ends_on: '20.10.2025' },
      ]);
      expect((await valuesFor(sponsor)).get('campaigns_sponsored')).toBe(1);
    } finally {
      await client.query('ROLLBACK');
    }
  });

  it('excludes anything outside the period, at both ends', async () => {
    await client.query('BEGIN');
    try {
      const stamp = String(Date.now()).slice(-8);
      const { municipalityId } = await buildFixture(stamp);

      // The fixture's sessions are on 15 September. A period ending on the 14th
      // must see none of them; one ending on the 15th must see both.
      const before = dayRangePeriod('2025-09-01', '2025-09-14');
      const including = dayRangePeriod('2025-09-01', '2025-09-15');

      const runFor = async (period: { from: Date; to: Date }): Promise<number | null> => {
        const data = await runReport(
          asQueryable(client),
          GRANT_REPORT,
          { from: period.from, to: period.to, municipalityId },
          null,
        );
        return data.metrics.find((m) => m.metricId === 'sessions_held')?.value ?? null;
      };

      expect(await runFor(before)).toBe(0);
      // THE INCLUSIVE LAST DAY: the session starts at 18:00 Sofia on the 15th,
      // and a period whose end day is the 15th must contain it. An exclusive
      // bound set to midnight ON the 15th would drop it — the off-by-one this
      // whole period model exists to prevent.
      expect(await runFor(including)).toBe(2);
    } finally {
      await client.query('ROLLBACK');
    }
  });

  it('scopes to the municipality: another municipality sees none of it', async () => {
    await client.query('BEGIN');
    try {
      const stamp = String(Date.now()).slice(-8);
      const { municipalityId } = await buildFixture(stamp);
      const other = await client.query<{ id: number }>(
        `SELECT id FROM municipalities WHERE id <> $1 LIMIT 1`,
        [municipalityId],
      );
      const otherId = other.rows[0]?.id;
      if (otherId === undefined) throw new Error('need a second municipality');

      const mine = await grantValues(municipalityId);
      const theirs = await grantValues(otherId);
      expect(mine.get('sessions_held')).toBe(2);
      // The fixture's sessions must not appear in a different municipality's
      // annex. A scope predicate that silently matched everything would show up
      // here and nowhere else.
      expect(theirs.get('facilities_used')).toBe(0);
    } finally {
      await client.query('ROLLBACK');
    }
  });

  it('additive figures sum across municipalities to the national figure', async () => {
    await client.query('BEGIN');
    try {
      const stamp = String(Date.now()).slice(-8);
      await buildFixture(stamp);

      const period = dayRangePeriod('2025-09-01', '2025-09-30');
      const national = await grantValues(null);

      const municipalities = await client.query<{ id: number }>(`SELECT id FROM municipalities`);
      const additive = allMetrics(GRANT_REPORT)
        .map(({ metric }) => metric)
        // `facilities_in_scope` is a state-of-today figure over ALL facilities,
        // including those with no municipality at all, so it needs the
        // no-municipality bucket accounted for exactly as stats-reconcile does.
        .filter((metric) => metric.additive && metric.id !== 'facilities_in_scope');

      const sums = new Map<string, number>();
      for (const row of municipalities.rows) {
        const values = await grantValues(row.id);
        for (const metric of additive) {
          sums.set(metric.id, (sums.get(metric.id) ?? 0) + (values.get(metric.id) ?? 0));
        }
      }

      for (const metric of additive) {
        // Moderation figures are scoped by the decision's own municipality,
        // which is NULL when the facility had none — the same bucket problem.
        if (metric.id === 'moderation_decisions') continue;
        expect(sums.get(metric.id) ?? 0, `${metric.id} does not sum to the national figure`).toBe(
          national.get(metric.id) ?? 0,
        );
      }
      void period;
    } finally {
      await client.query('ROLLBACK');
    }
    // This runs the whole grant report once PER municipality (the seed has the
    // full national list), so it is legitimately heavier than the 5 s default —
    // and a timeout here is not just its own failure: it aborts before the
    // ROLLBACK, leaving the shared client's transaction open so the next test
    // sees these fixtures too. Give it real headroom.
  }, 60_000);

  it('non-additive figures must NOT be summed — the national total is smaller', async () => {
    await client.query('BEGIN');
    try {
      const stamp = String(Date.now()).slice(-8);
      const { municipalityId } = await buildFixture(stamp);

      // Give the same person activity in a second municipality, which is
      // exactly the situation that makes a distinct-person count non-additive.
      const second = await buildFixture(`${stamp}b`);
      const target = await client.query<{ id: string }>(
        `SELECT o.id
         FROM play_session_occurrences o
         JOIN play_sessions s ON s.id = o.session_id
         JOIN facilities f ON f.id = s.facility_id
         WHERE f.municipality_id = $1 AND o.status <> 'cancelled'
         LIMIT 1`,
        [second.municipalityId],
      );
      const targetId = target.rows[0]?.id;
      if (!targetId) throw new Error('second fixture has no open occurrence');
      await whileUpcoming([targetId], async () => {
        await client.query(
          `INSERT INTO play_session_rsvps (occurrence_id, user_id) VALUES ($1, $2)`,
          [targetId, `rpt-user-${stamp}-0`],
        );
      });

      const a = await grantValues(municipalityId);
      const b = await grantValues(second.municipalityId);
      const national = await grantValues(null);

      const sumOfParts =
        (a.get('distinct_participants') ?? 0) + (b.get('distinct_participants') ?? 0);
      const nationalValue = national.get('distinct_participants') ?? 0;

      // The invariant that makes the `additive: false` flag necessary: summing
      // the annexes OVERSTATES the national figure, because one person appears
      // in both. If this ever became an equality, the flag would be wrong.
      expect(nationalValue).toBeLessThan(sumOfParts);
    } finally {
      await client.query('ROLLBACK');
    }
  });

  it('quarterly coverage figures equal a direct query on facilities', async () => {
    // The /statistika standard: the report must not be able to show a third
    // number for something the statistics page and the open-data API agree on.
    const period = dayRangePeriod('2026-01-01', '2026-12-31');
    const data = await runReport(
      asQueryable(client),
      QUARTERLY_REPORT,
      { from: period.from, to: period.to, municipalityId: null },
      null,
    );
    const values = new Map(data.metrics.map((m) => [m.metricId, m.value]));

    const direct = (
      await client.query<{ total: number; covered: number; unusable: number }>(`
        SELECT count(*)::int AS total,
               count(DISTINCT municipality_id) FILTER (WHERE municipality_id IS NOT NULL)::int AS covered,
               count(*) FILTER (WHERE condition = 'unusable')::int AS unusable
        FROM facilities f WHERE ${PUBLIC_FACILITY_PREDICATE}
      `)
    ).rows[0];
    if (!direct) throw new Error('direct query returned no row');

    expect(values.get('facilities_total'), 'facilities_total').toBe(direct.total);
    expect(values.get('municipalities_covered'), 'municipalities_covered').toBe(direct.covered);
    expect(values.get('facilities_unusable'), 'facilities_unusable').toBe(direct.unusable);
  });

  it('the coverage-gaps table includes municipalities with no facilities at all', async () => {
    await client.query('BEGIN');
    try {
      // The trap: mv_municipality_stats is built with a JOIN onto facilities,
      // so a municipality with zero public facilities is ABSENT from it — and a
      // gaps table built from that view would omit precisely the worst gaps
      // while looking complete.
      const stamp = String(Date.now()).slice(-8);
      const muni = await client.query<{ id: number }>(
        `INSERT INTO municipalities (ekatte_code, name_bg, name_en, geom)
         VALUES ($1, $2, $3, ST_SetSRID(ST_GeomFromText('MULTIPOLYGON(((25 42, 26 42, 26 43, 25 43, 25 42)))'), 4326))
         RETURNING id`,
        [`GAP${stamp}`, `Празна ${stamp}`, `Empty ${stamp}`],
      );
      void muni;
      await client.query(
        `INSERT INTO municipality_population (ekatte_code, population, source)
         VALUES ($1, 50000, 'test')`,
        [`GAP${stamp}`],
      );

      const period = dayRangePeriod('2026-01-01', '2026-12-31');
      const data = await runReport(
        asQueryable(client),
        QUARTERLY_REPORT,
        { from: period.from, to: period.to, municipalityId: null },
        null,
      );
      const gaps = data.tables.find((t) => t.tableId === 'coverage_gaps')?.rows ?? [];
      const names = gaps.map((row) => String(row.name_bg));
      expect(names, 'a zero-facility municipality is the biggest gap and must appear').toContain(
        `Празна ${stamp}`,
      );
      const row = gaps.find((r) => String(r.name_bg) === `Празна ${stamp}`);
      expect(Number(row?.facilities)).toBe(0);
      expect(Number(row?.per_10k)).toBe(0);
    } finally {
      await client.query('ROLLBACK');
    }
  });

  it('a period with no activity reports zero, never null', async () => {
    // A blank cell in an annex reads as "we did not measure", which is a
    // different claim from "it was zero" — and the wrong one to file.
    const period = dayRangePeriod('1999-01-01', '1999-01-31');
    const data = await runReport(
      asQueryable(client),
      GRANT_REPORT,
      { from: period.from, to: period.to, municipalityId: null },
      null,
    );
    const counts = data.metrics.filter((m) => m.metricId !== 'facilities_in_scope');
    for (const metric of counts) {
      expect(metric.value, `${metric.metricId} returned null for an empty period`).not.toBeNull();
    }
    expect(data.metrics.find((m) => m.metricId === 'sessions_held')?.value).toBe(0);
  });
});
