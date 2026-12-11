import { readFileSync } from 'node:fs';
import path from 'node:path';

import { POINTS_BY_EVENT } from '@sportkarta/lib/points';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { config } from 'dotenv';
import { createTranslator } from 'next-intl';
import pg from 'pg';

import bg from '../messages/bg.json';

import { signIn } from './auth';

// Repo-root .env (Playwright runs with cwd = apps/web).
config({ path: '../../.env' });

/** A distinct account per test: contributions are rate-limited per account. */
function contributorEmail(testInfo: { title: string }): string {
  const slug = testInfo.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40);
  return `e2e-contrib-${slug}@example.org`;
}

function dbClient(): pg.Client {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL required for the contributions e2e suite');
  return new pg.Client({ connectionString: url });
}

async function query<T extends Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const client = dbClient();
  await client.connect();
  try {
    return (await client.query<T>(sql, params)).rows;
  } finally {
    await client.end();
  }
}

/** A real 1×1 JPEG, so the photo pipeline (sharp) has something valid to chew. */
const PIXEL_JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0a' +
    'HBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAA' +
    'AAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==',
  'base64',
);

/**
 * Wait for the form's own position fix before submitting.
 *
 * The forms never ask on load any more (a visitor is never prompted before a
 * tap); where location is already allowed, as here, each form fetches it
 * silently a beat after hydration. These specs assert the ON-SITE award, so a
 * click that beat the fix would post no position and — correctly — earn
 * nothing. Scoped to the form by its submit button: a facility page carries
 * both the verify and the condition form, each with its own fix.
 */
async function waitForPosition(page: Page, submit: RegExp): Promise<void> {
  await expect(formWith(page, submit).getByText(bg.Contribute.locationGranted)).toBeVisible();
}

/** One of the page's forms, told apart by its submit button. */
function formWith(page: Page, submit: RegExp): Locator {
  return page.locator('form').filter({ has: page.getByRole('button', { name: submit }) });
}

/** The condition form's submit button. */
const SEND_CONDITION = /^(изпрати|send)$/i;

/**
 * Tick a state or a tag the way a member does: on its label.
 *
 * The input is sr-only, a clipped 1 px box under a styled span, and this suite
 * used to `check({ force: true })` it: a click sent to where the input had
 * been measured a moment before, with none of Playwright's own checks. When
 * the form moved in between, the click landed further down, on a tag or on the
 * photo field, and the test needed its retry in 5 of 25 CI runs up to
 * 2026-12-11 (the form moved because the position notice above it lost 90 px
 * as the fix arrived; position-fields.tsx now holds that height).
 *
 * A label has a real box. Playwright waits for it to stand still, checks what
 * the pointer really hits at the moment of the click, and `check()` then
 * confirms that the input behind the label took the tick.
 */
async function tick(form: Locator, label: RegExp): Promise<void> {
  await form.locator('label').filter({ hasText: label }).check();
}

test.describe('authenticated contributions', () => {
  // Proximity gates POINTS (never the contribution itself): a member who
  // shares no position files into the queue but earns nothing. These specs
  // assert the full award path, so each test stands its browser AT its
  // facility with setGeolocation before acting.
  test.use({ permissions: ['geolocation'] });
  // eslint-disable-next-line no-empty-pattern -- Playwright passes testInfo second
  test.beforeEach(async ({}, testInfo) => {
    await query(`DELETE FROM users WHERE email = $1`, [contributorEmail(testInfo)]);
  });

  test('anonymous visitors are offered sign-in, not the forms', async ({ page }) => {
    const facility = (
      await query<{ slug: string }>(
        `SELECT slug FROM facilities WHERE slug IS NOT NULL ORDER BY created_at LIMIT 1`,
      )
    )[0];
    await page.goto(`/obekt/${facility?.slug ?? ''}`);

    await expect(page.getByRole('button', { name: /потвърди|confirm/i })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /влезте|sign in/i })).toBeVisible();

    // Adding a facility is gated before anything renders: the middleware sends
    // an anonymous visitor to sign in and carries the destination along.
    await page.goto('/dobavi');
    await expect(page).toHaveURL(/\/vhod/);

    // A hand-rolled POST cannot smuggle a contribution past the missing UI
    // either. (This posts a plain form, which Next does not dispatch as a
    // server action — the real `requireUser` boundary is asserted directly in
    // apps/web/tests/contribution-authz.test.ts.)
    const before = await query(`SELECT count(*)::int AS n FROM facility_condition_reports`);
    await page.request.post(`/obekt/${facility?.slug ?? ''}`, {
      form: { slug: facility?.slug ?? '', state: 'poor' },
    });
    const after = await query(`SELECT count(*)::int AS n FROM facility_condition_reports`);
    expect(after[0]?.n).toBe(before[0]?.n);
  });

  test('adding a facility lands as needs_verification with a photo and an award', async ({
    page,
  }, testInfo) => {
    const email = contributorEmail(testInfo);
    await signIn(page, email, /\/profil/);

    // A unique name per run: a facility added here can never be cleaned up
    // afterwards, because facility_edits is append-only and references it
    // ON DELETE RESTRICT. CI databases are ephemeral; a dev one accumulates.
    const stamp = Date.now();
    const facilityName = `E2E тестово игрище ${stamp}`;
    // A fresh point per run, well away from the seeded Sofia facilities: the
    // duplicate guard would otherwise (correctly) reject a repeat run against
    // the facility the previous one created.
    const lon = (23.4 + (stamp % 5000) / 100000).toFixed(5);
    const lat = (42.6 + (Math.floor(stamp / 5000) % 5000) / 100000).toFixed(5);
    // Standing at the pin: proximity awards points only on site (≤250 m).
    await page.context().setGeolocation({ longitude: Number(lon), latitude: Number(lat) });
    await page.goto(`/dobavi?lon=${lon}&lat=${lat}`);
    await page.locator('input[name="photo"]').setInputFiles({
      name: 'pitch.jpg',
      mimeType: 'image/jpeg',
      buffer: PIXEL_JPEG,
    });
    // Sports are selectable toggle chips (role=button, aria-pressed), not native checkboxes.
    await page.getByRole('button', { name: /баскетбол|basketball/i }).click();
    await page.getByLabel(/име|name/i).fill(facilityName);
    await waitForPosition(page, /добави съоръжението|add facility/i);
    await page.getByRole('button', { name: /добави съоръжението|add facility/i }).click();

    // Redirected to the new facility page, carrying the POINTS awarded (A2).
    // The old pattern here was /\?added=1/, which is unanchored and therefore
    // still matches "?added=10" — it would have passed without testing
    // anything. Anchored to the exact award, so a silent change to either the
    // redirect or POINTS_BY_EVENT fails here.
    await page.waitForURL(
      new RegExp(`/obekt/[a-z0-9-]+\\?added=${String(POINTS_BY_EVENT.facility_added)}$`),
    );

    // …and the member is actually told, rather than being redirected with a
    // number nothing reads. This is the whole point of A2.
    // Formatted as the app formats it: the message is an ICU plural now, so
    // a plain «{points}» replace no longer produces what the page says.
    const tContribute = createTranslator({ locale: 'bg', messages: bg, namespace: 'Contribute' });
    await expect(
      page.getByText(tContribute('thanksWithPoints', { points: POINTS_BY_EVENT.facility_added })),
    ).toBeVisible();

    const rows = await query<{ status: string; source: string; id: string }>(
      `SELECT id, status, source FROM facilities WHERE name = $1`,
      [facilityName],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe('needs_verification');
    expect(rows[0]?.source).toBe('crowd');

    const facilityId = rows[0]?.id as string;
    // Photo attached and awaiting moderation.
    const photos = await query(`SELECT 1 FROM facility_photos WHERE facility_id = $1::uuid`, [
      facilityId,
    ]);
    expect(photos.length).toBe(1);
    // Audit row attributed to the account, and exactly one award.
    const edits = await query<{ field: string }>(
      `SELECT field FROM facility_edits WHERE facility_id = $1::uuid`,
      [facilityId],
    );
    expect(edits.map((e) => e.field)).toContain('created');
    const awards = await query<{ points: number }>(
      `SELECT points FROM points_ledger WHERE facility_id = $1::uuid`,
      [facilityId],
    );
    expect(awards).toHaveLength(1);
    expect(awards[0]?.points).toBe(10);

    // The facility cannot be deleted (facility_edits references it and is
    // append-only), so at least take it out of the moderation queue: leaving it
    // there would change what the admin verify deck shows other suites.
    await query(`UPDATE facilities SET status = 'active' WHERE id = $1::uuid`, [facilityId]);
  });

  test('a pin outside Bulgaria is refused', async ({ page }, testInfo) => {
    await signIn(page, contributorEmail(testInfo), /\/profil/);
    // Belgrade — a plausible-looking pin that is not in Bulgaria.
    await page.goto('/dobavi?lon=20.45&lat=44.79');
    await page.locator('input[name="photo"]').setInputFiles({
      name: 'pitch.jpg',
      mimeType: 'image/jpeg',
      buffer: PIXEL_JPEG,
    });
    // Sports are selectable toggle chips (role=button, aria-pressed), not native checkboxes.
    await page.getByRole('button', { name: /баскетбол|basketball/i }).click();
    await page.getByRole('button', { name: /добави съоръжението|add facility/i }).click();

    // Scope past Next's route announcer, which is also role=alert.
    await expect(page.getByRole('alert').filter({ hasText: /България|Bulgaria/i })).toBeVisible();
  });

  test('verifying activates the facility and records the audit trail', async ({
    page,
  }, testInfo) => {
    const email = contributorEmail(testInfo);
    await signIn(page, email, /\/profil/);

    // A facility awaiting verification, added by somebody else.
    const facility = (
      await query<{ slug: string; id: string }>(
        `INSERT INTO facilities (geom, name, sport_types, access, status, source, slug)
         VALUES (ST_SetSRID(ST_MakePoint(23.3401, 42.6901), 4326), 'E2E за потвърждение',
                 '{basketball}', 'free', 'needs_verification', 'crowd', $1)
         RETURNING id, slug`,
        [`e2e-verify-${Date.now()}`],
      )
    )[0];

    await page.context().setGeolocation({ longitude: 23.3401, latitude: 42.6901 });
    await page.goto(`/obekt/${facility?.slug ?? ''}`);
    await waitForPosition(page, /^(потвърди|confirm)$/i);
    await page.getByRole('button', { name: /^(потвърди|confirm)$/i }).click();
    await expect(page.getByRole('status')).toBeVisible();

    const rows = await query<{ status: string }>(`SELECT status FROM facilities WHERE id = $1`, [
      facility?.id,
    ]);
    expect(rows[0]?.status).toBe('active');

    const userId = (
      await query<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [email])
    )[0]?.id;
    const edits = await query<{ field: string; actor: string }>(
      `SELECT field, actor FROM facility_edits WHERE facility_id = $1 AND actor = $2`,
      [facility?.id, userId],
    );
    expect(edits.length).toBeGreaterThan(0);
    expect(edits.every((e) => e.actor === userId)).toBe(true);
  });

  test('a condition report updates the facility and pays only once a day', async ({
    page,
  }, testInfo) => {
    const email = contributorEmail(testInfo);
    await signIn(page, email, /\/profil/);

    const facility = (
      await query<{ slug: string; id: string }>(
        `INSERT INTO facilities (geom, name, sport_types, access, status, source, slug)
         VALUES (ST_SetSRID(ST_MakePoint(23.3501, 42.7001), 4326), 'E2E за състояние',
                 '{football}', 'free', 'active', 'crowd', $1)
         RETURNING id, slug`,
        [`e2e-condition-${Date.now()}`],
      )
    )[0];

    await page.context().setGeolocation({ longitude: 23.3501, latitude: 42.7001 });
    await page.goto(`/obekt/${facility?.slug ?? ''}`);
    await tick(formWith(page, SEND_CONDITION), /^(лошо|poor)$/i);
    await tick(formWith(page, SEND_CONDITION), /замърсено|litter/i);
    await waitForPosition(page, /^(изпрати|send)$/i);
    await page.getByRole('button', { name: /^(изпрати|send)$/i }).click();
    await expect(page.getByRole('status')).toBeVisible();

    const rows = await query<{ condition: string; condition_reported_at: string }>(
      `SELECT condition, condition_reported_at FROM facilities WHERE id = $1`,
      [facility?.id],
    );
    expect(rows[0]?.condition).toBe('poor');
    expect(rows[0]?.condition_reported_at).not.toBeNull();

    const reports = await query<{ tags: string[] }>(
      `SELECT tags FROM facility_condition_reports WHERE facility_id = $1`,
      [facility?.id],
    );
    expect(reports[0]?.tags).toEqual(['litter']);

    // Report again the same day: recorded again, but paid only once.
    await page.reload();
    await tick(formWith(page, SEND_CONDITION), /^(добро|good)$/i);
    await waitForPosition(page, /^(изпрати|send)$/i);
    await page.getByRole('button', { name: /^(изпрати|send)$/i }).click();
    await expect(page.getByRole('status')).toBeVisible();

    const allReports = await query(
      `SELECT 1 FROM facility_condition_reports WHERE facility_id = $1`,
      [facility?.id],
    );
    expect(allReports.length).toBe(2);
    const awards = await query(`SELECT 1 FROM points_ledger WHERE facility_id = $1`, [
      facility?.id,
    ]);
    expect(awards.length).toBe(1);
  });

  test('the form stands still when the position arrives', async ({ page }, testInfo) => {
    await signIn(page, contributorEmail(testInfo), /\/profil/);
    const facility = (
      await query<{ slug: string }>(
        `INSERT INTO facilities (geom, name, sport_types, access, status, source, slug)
         VALUES (ST_SetSRID(ST_MakePoint(23.3551, 42.7051), 4326), 'E2E за неподвижна форма',
                 '{football}', 'free', 'active', 'crowd', $1)
         RETURNING slug`,
        [`e2e-still-${Date.now()}`],
      )
    )[0];

    // A phone answers when its GPS does, often seconds after the page is up.
    // Here the answer waits for the test, so it comes while the member is
    // already at the form.
    await page.addInitScript(() => {
      const geolocation = navigator.geolocation;
      const answer = geolocation.getCurrentPosition.bind(geolocation);
      const released = new Promise<void>((resolve) => {
        (window as unknown as { releasePosition: () => void }).releasePosition = resolve;
      });
      geolocation.getCurrentPosition = (...args) => {
        void released.then(() => {
          answer(...args);
        });
      };
    });
    await page.context().setGeolocation({ longitude: 23.3551, latitude: 42.7051 });
    await page.goto(`/obekt/${facility?.slug ?? ''}`);

    const form = formWith(page, SEND_CONDITION);
    // Location is already allowed, so both forms on the page (verify above,
    // condition below) ask by themselves and now wait.
    await expect(page.getByText(bg.Contribute.locating)).toHaveCount(2);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const poor = form.locator('label').filter({ hasText: /^(лошо|poor)$/i });
    await poor.scrollIntoViewIfNeeded();
    const before = await poor.boundingBox();

    await page.evaluate(() => {
      (window as unknown as { releasePosition: () => void }).releasePosition();
    });
    await expect(page.getByText(bg.Contribute.locationGranted)).toHaveCount(2);

    // Both notices above this label have new words, and the label is where
    // the member last saw it. Unheld, it moved 70 px on this screen; the two
    // pixels of slack are for nothing but rounding.
    const after = await poor.boundingBox();
    if (!before || !after) throw new Error('the «лошо» label has no box');
    expect(Math.abs(after.y - before.y)).toBeLessThan(2);
  });

  test('points show up on the passport', async ({ page }, testInfo) => {
    const email = contributorEmail(testInfo);
    await signIn(page, email, /\/profil/);

    const facility = (
      await query<{ slug: string }>(
        `INSERT INTO facilities (geom, name, sport_types, access, status, source, slug)
         VALUES (ST_SetSRID(ST_MakePoint(23.3601, 42.7101), 4326), 'E2E за точки',
                 '{tennis}', 'free', 'needs_verification', 'crowd', $1)
         RETURNING slug`,
        [`e2e-points-${Date.now()}`],
      )
    )[0];

    await page.context().setGeolocation({ longitude: 23.3601, latitude: 42.7101 });
    await page.goto(`/obekt/${facility?.slug ?? ''}`);
    await waitForPosition(page, /^(потвърди|confirm)$/i);
    await page.getByRole('button', { name: /^(потвърди|confirm)$/i }).click();
    await expect(page.getByRole('status')).toBeVisible();

    // The passport carries the points (the profile's points panel is gone,
    // 2026-10-31). 3 for a verification (lib/src/points.ts).
    await page.goto('/pasport');
    const total = page.locator('dl > div', {
      has: page.locator('dt', { hasText: /^(точки|points)$/i }),
    });
    await expect(total.locator('dd')).toHaveText('3');
  });
});

/** Guard against the fixture JPEG silently rotting. */
test('the e2e photo fixture is a real image', () => {
  expect(PIXEL_JPEG.subarray(0, 2).toString('hex')).toBe('ffd8');
  expect(readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')).toContain(
    '@sportkarta/web',
  );
});
