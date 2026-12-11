import {
  campaignWindowInstants,
  campaignToday,
  CITY_BOARD_MIN_MEMBERS,
  type CampaignLeaderboardType,
  type CampaignRules,
  type CampaignScope,
  type CampaignStatus,
  type CampaignTemplate,
  type CampaignWindow,
} from '@sportkarta/lib/campaigns';
import { SOFIA_TZ } from '@sportkarta/lib/recurrence';
import { sql, type SQL } from 'drizzle-orm';

/**
 * Compiling a campaign's rules document into SQL (docs/ROADMAP.md §7, Stage 5.3).
 *
 * The document arriving here is ALREADY VALIDATED by
 * lib/src/campaigns/rules.ts — that is the contract, and it is what lets this
 * file stay small enough to audit. Nothing here re-derives the grammar; it
 * translates a known-good document into one aggregate.
 *
 * TWO AUDIENCES, TWO QUERIES, ONE SCORING RULE. Scoring counts EVERYONE.
 * Display is what differs:
 *
 *   publicStandings   individual boards join leaderboard_eligible_members
 *                     (0011, amended by 0020), so a member who has not
 *                     published their passport is never named. Age is not a
 *                     condition — the minor exclusion was removed by 0020.
 *   adminStandings    every member, by real name, to organisers only — because
 *                     somebody has to hand over the prize, and a campaign that
 *                     silently cannot award a private member is a campaign that
 *                     quietly excluded them from competing.
 *
 * A city (aggregate) board counts everyone in both: no individual is named —
 * but a municipality with fewer than CITY_BOARD_MIN_MEMBERS contributors is
 * SUPPRESSED, because a city row backed by one person publishes that person's
 * score under a city label, which is the same disclosure with extra steps.
 */

interface SqlRunner {
  execute(query: SQL): Promise<{ rows: Record<string, unknown>[] }>;
}

export interface CampaignRow {
  id: string;
  slug: string;
  status: CampaignStatus;
  scope: CampaignScope;
  window: CampaignWindow;
  leaderboardType: CampaignLeaderboardType;
  template: CampaignTemplate;
  rules: CampaignRules;
  titleBg: string;
  titleEn: string | null;
  blurbBg: string | null;
  blurbEn: string | null;
  prizeBg: string | null;
  prizeEn: string | null;
  /**
   * The sponsor's partner id, or null (MONETISATION S2). Just the id: the name,
   * logo and link are read from `partners` through the renderability rule at
   * display time, so a hidden or lapsed sponsor disappears from the campaign
   * without this row changing.
   */
  partnerId: number | null;
  closedAt: string | null;
}

function toScope(row: Record<string, unknown>): CampaignScope {
  const kind = String(row.scope_kind);
  if (kind === 'city') return { kind: 'city', municipalityId: Number(row.municipality_id) };
  if (kind === 'quarter') {
    return {
      kind: 'quarter',
      municipalityId: Number(row.municipality_id),
      quarter: String(row.quarter),
    };
  }
  return { kind: 'national' };
}

/** `YYYY-MM-DD` from whatever the driver hands back for a `date` column. */
function toCivilDate(value: unknown): string {
  if (value instanceof Date) {
    const pad = (n: number, w = 2): string => String(n).padStart(w, '0');
    // A `date` arrives as local midnight; read the LOCAL parts, not the UTC
    // ones, or a UTC-behind process shifts every campaign window by a day.
    return `${pad(value.getFullYear(), 4)}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  return String(value).slice(0, 10);
}

function toCampaign(row: Record<string, unknown>): CampaignRow {
  return {
    id: String(row.id),
    slug: String(row.slug),
    status: String(row.status) as CampaignStatus,
    scope: toScope(row),
    window: { startsOn: toCivilDate(row.starts_on), endsOn: toCivilDate(row.ends_on) },
    leaderboardType: String(row.leaderboard_type) as CampaignLeaderboardType,
    template: String(row.template) as CampaignTemplate,
    rules: row.rules as CampaignRules,
    titleBg: String(row.title_bg),
    titleEn: row.title_en === null ? null : String(row.title_en),
    blurbBg: row.blurb_bg === null ? null : String(row.blurb_bg),
    blurbEn: row.blurb_en === null ? null : String(row.blurb_en),
    prizeBg: row.prize_bg === null ? null : String(row.prize_bg),
    prizeEn: row.prize_en === null ? null : String(row.prize_en),
    partnerId:
      row.partner_id === null || row.partner_id === undefined ? null : Number(row.partner_id),
    closedAt: row.closed_at === null ? null : String(row.closed_at),
  };
}

const CAMPAIGN_COLUMNS = sql`
  id, slug, status, scope_kind, municipality_id, quarter, starts_on, ends_on,
  leaderboard_type, template, rules, title_bg, title_en, blurb_bg, blurb_en,
  prize_bg, prize_en, partner_id, closed_at
`;

export async function campaignBySlug(db: SqlRunner, slug: string): Promise<CampaignRow | null> {
  const result = await db.execute(sql`
    SELECT ${CAMPAIGN_COLUMNS} FROM campaigns WHERE slug = ${slug}
  `);
  const row = result.rows[0];
  return row ? toCampaign(row) : null;
}

export async function campaignById(db: SqlRunner, id: string): Promise<CampaignRow | null> {
  const result = await db.execute(sql`
    SELECT ${CAMPAIGN_COLUMNS} FROM campaigns WHERE id = ${id}::uuid
  `);
  const row = result.rows[0];
  return row ? toCampaign(row) : null;
}

export interface ListCampaignsOptions {
  /** Omit to list everything (the admin view). */
  statuses?: CampaignStatus[];
  /** Only the campaigns this partner sponsors (`campaigns_partner_idx`). */
  partnerId?: number;
}

export async function listCampaigns(
  db: SqlRunner,
  options: ListCampaignsOptions = {},
): Promise<CampaignRow[]> {
  const conditions = [
    options.statuses?.length
      ? sql`status = ANY(${sql.param(options.statuses)}::campaign_status[])`
      : null,
    options.partnerId === undefined ? null : sql`partner_id = ${options.partnerId}`,
  ].filter((condition): condition is SQL => condition !== null);
  const where = conditions.length ? sql` WHERE ${sql.join(conditions, sql` AND `)}` : sql``;
  const result = await db.execute(sql`
    SELECT ${CAMPAIGN_COLUMNS} FROM campaigns${where}
    ORDER BY starts_on DESC, created_at DESC
  `);
  return result.rows.map(toCampaign);
}

/**
 * The weighted score expression: `sum(CASE kind WHEN … THEN weight END)`.
 *
 * Weights multiply the COUNT of qualifying events, not the ledger's own points.
 * That decoupling is the point of a campaign — "this month a condition report
 * is worth five times an add" — and it means a campaign can never disturb the
 * global points economy the passport reports.
 */
function weightExpression(rules: CampaignRules): SQL {
  const branches = rules.events.map((event) => sql`WHEN ${event.kind} THEN ${event.weight}::int`);
  return sql`CASE e.kind ${sql.join(branches, sql` `)} ELSE 0 END`;
}

export interface QuarterOption {
  municipalityId: number;
  /** Exactly as stored on the facilities, because that is what the scope matches. */
  quarter: string;
  facilities: number;
}

/**
 * Every quarter a quarter-scoped campaign could actually score in, per
 * municipality — the admin form's only source of quarter names.
 *
 * The quarter scope is an EXACT string match against `facilities.quarter`
 * (scopeFilter below), and that column is sparsely populated: 7 of 6,677
 * facilities in production at the pre-launch audit. A free-text field therefore
 * produced campaigns that matched nothing — an empty board and no warning. Offering
 * only values that exist makes that shape unreachable from the form, and
 * `quarterHasFacilities` refuses it on the server for a crafted post.
 */
export async function campaignQuarters(db: SqlRunner): Promise<QuarterOption[]> {
  const result = await db.execute(sql`
    SELECT municipality_id, quarter, count(*)::int AS facilities
    FROM facilities
    WHERE municipality_id IS NOT NULL
      AND quarter IS NOT NULL
      AND btrim(quarter) <> ''
      -- Only values validateCampaignScope would store unchanged (it trims,
      -- collapses whitespace and caps the length at 120). Offering any other
      -- would post a quarter the exact-match scope can never find again.
      AND quarter = regexp_replace(btrim(quarter), '\\s+', ' ', 'g')
      AND char_length(quarter) <= 120
    GROUP BY municipality_id, quarter
    ORDER BY municipality_id, quarter
  `);
  return result.rows.map((row) => ({
    municipalityId: Number(row.municipality_id),
    quarter: String(row.quarter),
    facilities: Number(row.facilities),
  }));
}

/** Does a quarter scope match at least one facility? The server-side half of the form's select. */
export async function quarterHasFacilities(
  db: SqlRunner,
  municipalityId: number,
  quarter: string,
): Promise<boolean> {
  const result = await db.execute(sql`
    SELECT EXISTS (
      SELECT 1 FROM facilities
      WHERE municipality_id = ${municipalityId} AND quarter = ${quarter}
    ) AS found
  `);
  return result.rows[0]?.found === true;
}

function scopeFilter(scope: CampaignScope): SQL {
  switch (scope.kind) {
    case 'national':
      return sql``;
    case 'city':
      return sql` AND f.municipality_id = ${scope.municipalityId}`;
    case 'quarter':
      return sql` AND f.municipality_id = ${scope.municipalityId} AND f.quarter = ${scope.quarter}`;
  }
}

/**
 * The sports filter for a CONTRIBUTION: the facility's own sport list, because a
 * facility added or verified is every sport it carries — adding a pitch with a
 * hoop is a basketball contribution whatever else is marked on it.
 */
function facilitySportsFilter(rules: CampaignRules): SQL {
  return rules.sports?.length
    ? sql` AND f.sport_types && ${sql.param(rules.sports)}::text[]`
    : sql``;
}

/**
 * The sports filter for ATTENDANCE: the sport that was actually PLAYED.
 *
 * Not the facility's list. A football session on a football-and-basketball
 * court is football — the passport's own event stream says exactly that
 * (db/src/passport.ts, `ARRAY[s.sport]`) — and reading the facility here let
 * footballers win a "basketball month" on any pitch that also has a hoop, which
 * is 142 facilities in production. Two filters, because the two event sources
 * answer "which sport" differently, not because the rule differs.
 */
function sessionSportsFilter(rules: CampaignRules): SQL {
  return rules.sports?.length ? sql` AND s.sport = ANY(${sql.param(rules.sports)}::text[])` : sql``;
}

/**
 * Every qualifying event in the window, as (user, municipality, day, weight).
 *
 * Both sources are unioned here so the per-day cap and the scope filter apply
 * identically to contributions and attendance — a cap that only bound one of
 * them would be trivially avoidable.
 */
function eventStream(campaign: CampaignRow, timeZone: string): SQL {
  const { from, to } = campaignWindowInstants(campaign.window, timeZone);
  const kinds = campaign.rules.events.map((event) => event.kind);
  const wantsCheckins = kinds.includes('session_checkin');
  const ledgerKinds = kinds.filter((kind) => kind !== 'session_checkin');

  const ledger = ledgerKinds.length
    ? sql`
      SELECT p.user_id AS user_id,
             p.event::text AS kind,
             f.municipality_id AS municipality_id,
             (p.created_at AT TIME ZONE ${timeZone})::date AS day
      FROM points_ledger p
      JOIN facilities f ON f.id = p.facility_id
      WHERE p.created_at >= ${from.toISOString()}::timestamptz
        AND p.created_at <  ${to.toISOString()}::timestamptz
        AND p.event::text = ANY(${sql.param(ledgerKinds)}::text[])
        ${scopeFilter(campaign.scope)}
        ${facilitySportsFilter(campaign.rules)}
    `
    : null;

  const checkins = wantsCheckins
    ? sql`
      SELECT c.user_id AS user_id,
             'session_checkin' AS kind,
             f.municipality_id AS municipality_id,
             (c.checked_in_at AT TIME ZONE ${timeZone})::date AS day
      FROM play_session_checkins c
      JOIN play_session_occurrences o ON o.id = c.occurrence_id
      JOIN play_sessions s            ON s.id = o.session_id
      JOIN facilities f               ON f.id = s.facility_id
      WHERE c.checked_in_at >= ${from.toISOString()}::timestamptz
        AND c.checked_in_at <  ${to.toISOString()}::timestamptz
        -- VERIFIED ATTENDANCE ONLY (Stage 5.4). A campaign is the one place
        -- where gaming this wins a real PRIZE, so a self-attested tap — a
        -- button somebody pressed at home — must not count towards one.
        -- Filtered on the METHOD rather than on the scored flag, deliberately:
        -- an attendance that hit the daily points cap, or came from a member
        -- who declined the location prompt, is still a VERIFIED attendance,
        -- and a campaign should count turning up rather than being paid.
        AND c.method = 'qr'
        ${scopeFilter(campaign.scope)}
        ${sessionSportsFilter(campaign.rules)}
    `
    : null;

  const parts = [ledger, checkins].filter((part): part is SQL => part !== null);
  // Validation guarantees at least one event kind, so `parts` is never empty.
  return sql.join(parts, sql` UNION ALL `);
}

/**
 * Per-member totals, with the per-day cap applied.
 *
 * The cap is `sum(LEAST(daily, cap))` over SOFIA CIVIL DAYS — bucketed with
 * `AT TIME ZONE`, so a burst at 23:00 and another at 01:00 fall in different
 * days exactly as a member would expect, and the two DST days are still one day
 * each. Without the cap the same expression collapses to a plain sum.
 *
 * A CITY BOARD CREDITS EACH MEMBER'S WHOLE SCORE TO ONE MUNICIPALITY — the one
 * they were most active in during this campaign ("играйте за своя град"), not
 * their profile's home city, which is free text and may be anywhere. One home
 * per member is also what keeps a city row's member count a count of distinct
 * people, which is what the k-anonymity floor is measured in.
 *
 * "Most active" is decided over the WHOLE campaign: the most weighted activity,
 * then the most events, then the lower municipality id so a tie cannot resolve
 * differently between the live board and the close-out snapshot. It used to be
 * the municipality of the member's single best DAY — itself the highest id
 * touched that day — so five members with ten days in one town and one busier
 * day in another credited all their points to the other town, and the town
 * where most of the activity happened dropped off the board.
 */
function memberTotals(campaign: CampaignRow, timeZone: string): SQL {
  const cap = campaign.rules.perDayCap;
  const scored = cap === undefined ? sql`d.day_score` : sql`LEAST(d.day_score, ${cap}::int)`;
  // One statement with CTEs rather than nested subqueries, because two
  // aggregates read the same weighted stream: the per-DAY one the cap applies
  // to, and the per-MUNICIPALITY one the home is chosen from. Valid as a
  // subquery in FROM, which is how every caller embeds it.
  return sql`
    WITH weighted AS (
      SELECT e.user_id AS user_id,
             e.municipality_id AS municipality_id,
             e.day AS day,
             ${weightExpression(campaign.rules)} AS weight
      FROM (${eventStream(campaign, timeZone)}) e
    ),
    daily AS (
      SELECT w.user_id AS user_id,
             sum(w.weight)::int AS day_score,
             count(*)::int AS day_events
      FROM weighted w
      GROUP BY w.user_id, w.day
    ),
    home AS (
      SELECT DISTINCT ON (p.user_id) p.user_id AS user_id, p.municipality_id AS municipality_id
      FROM (
        SELECT w.user_id, w.municipality_id, sum(w.weight) AS weight, count(*) AS events
        FROM weighted w
        WHERE w.municipality_id IS NOT NULL
        GROUP BY w.user_id, w.municipality_id
      ) p
      ORDER BY p.user_id, p.weight DESC, p.events DESC, p.municipality_id
    )
    SELECT d.user_id AS user_id,
           sum(${scored})::int AS score,
           sum(d.day_events)::int AS events,
           h.municipality_id AS municipality_id
    FROM daily d
    LEFT JOIN home h ON h.user_id = d.user_id
    GROUP BY d.user_id, h.municipality_id
  `;
}

export interface StandingRow {
  rank: number;
  score: number;
  events: number;
  /** Individual boards: the passport handle, or null when not displayable. */
  handle: string | null;
  displayName: string | null;
  userId: string | null;
  /** City boards. */
  municipalityId: number | null;
  memberCount: number;
}

function mapStanding(row: Record<string, unknown>): StandingRow {
  return {
    rank: Number(row.rank),
    score: Number(row.score),
    events: Number(row.events ?? 0),
    handle: row.handle === null || row.handle === undefined ? null : String(row.handle),
    displayName:
      row.display_name === null || row.display_name === undefined ? null : String(row.display_name),
    userId: row.user_id === null || row.user_id === undefined ? null : String(row.user_id),
    municipalityId:
      row.municipality_id === null || row.municipality_id === undefined
        ? null
        : Number(row.municipality_id),
    memberCount: Number(row.member_count ?? 1),
  };
}

export interface StandingsOptions {
  limit?: number;
  timeZone?: string;
}

/**
 * The PUBLIC board.
 *
 * Individual: joins leaderboard_eligible_members, so an unpublished member is
 * scored but never named. Ranks are computed AFTER that join, so the public
 * board reads 1, 2, 3 without gaps that would otherwise advertise the existence
 * of hidden competitors.
 *
 * City: aggregates every member — nobody is named — with municipalities below
 * the k-anonymity floor suppressed.
 */
export async function publicStandings(
  db: SqlRunner,
  campaign: CampaignRow,
  options: StandingsOptions = {},
): Promise<StandingRow[]> {
  const timeZone = options.timeZone ?? SOFIA_TZ;
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const totals = memberTotals(campaign, timeZone);

  if (campaign.leaderboardType === 'city') {
    const result = await db.execute(sql`
      SELECT municipality_id, score, events, member_count,
             rank() OVER (ORDER BY score DESC)::int AS rank
      FROM (
        SELECT t.municipality_id AS municipality_id,
               sum(t.score)::int AS score,
               sum(t.events)::int AS events,
               count(*)::int AS member_count
        FROM (${totals}) t
        WHERE t.municipality_id IS NOT NULL
        GROUP BY t.municipality_id
        -- k-anonymity: a city row backed by fewer than this many members is
        -- one person's score wearing a city's name.
        HAVING count(*) >= ${CITY_BOARD_MIN_MEMBERS}
      ) agg
      ORDER BY score DESC, municipality_id
      LIMIT ${limit}
    `);
    return result.rows.map(mapStanding);
  }

  const result = await db.execute(sql`
    SELECT handle, display_name, score, events,
           rank() OVER (ORDER BY score DESC)::int AS rank
    FROM (
      SELECT m.public_handle AS handle, m.display_name AS display_name,
             t.score AS score, t.events AS events
      FROM (${totals}) t
      JOIN leaderboard_eligible_members m ON m.id = t.user_id
    ) eligible
    ORDER BY score DESC, display_name
    LIMIT ${limit}
  `);
  return result.rows.map(mapStanding);
}

/**
 * The ADMIN board: everyone, by name, including members who never published a
 * passport.
 *
 * This exists so a prize can actually be awarded. Scoring already counted these
 * people — excluding them from the organisers' view too would mean a campaign
 * that let members compete and then quietly could not tell anyone they had won.
 * The page behind this is `requireRole('admin')`.
 *
 * IT DOES NOT SELECT `is_minor`, and that is deliberate rather than leftover.
 * It used to: the flag explained why a top scorer was absent from the public
 * board, back when being a minor was the reason. Since 0020 the only reason is
 * `is_public`, so the flag would explain nothing — and it would put "this
 * competitor is a child" on an operator's screen next to their real name, which
 * is the disclosure `apps/web/lib/sessions/roster.ts` refuses for the same
 * reason. Age is not an organiser's business.
 */
export async function adminStandings(
  db: SqlRunner,
  campaign: CampaignRow,
  options: StandingsOptions = {},
): Promise<(StandingRow & { isPublic: boolean })[]> {
  const timeZone = options.timeZone ?? SOFIA_TZ;
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
  const totals = memberTotals(campaign, timeZone);

  const result = await db.execute(sql`
    SELECT u.id AS user_id, u.display_name AS display_name,
           (u.profile_visibility = 'public') AS is_public,
           t.score AS score, t.events AS events, t.municipality_id AS municipality_id,
           rank() OVER (ORDER BY t.score DESC)::int AS rank
    FROM (${totals}) t
    JOIN users u ON u.id = t.user_id
    ORDER BY t.score DESC, u.display_name
    LIMIT ${limit}
  `);
  return result.rows.map((row) => ({
    ...mapStanding(row),
    isPublic: row.is_public === true,
  }));
}

/**
 * One member's own score in a campaign, whatever their visibility.
 *
 * DELIBERATELY NO RANK. There are two honest rankings of a campaign and they
 * differ: the public board ranks AFTER the consent join, so it reads 1, 2, 3
 * without gaps (see publicStandings), while the placing closing will freeze
 * ranks EVERYONE (see closeCampaign). A rank here had to be one of them, and it
 * used to be the second — so a public member saw themselves 1st on the board
 * and "3rd" in their own card on the same page, and a city campaign printed an
 * individual rank beside a board of towns. The member's card now carries the
 * score, and the page explains that the final placing includes members who are
 * not listed. The type has no `rank` so no caller can reintroduce the clash.
 */
export async function campaignStanding(
  db: SqlRunner,
  campaign: CampaignRow,
  userId: string,
  options: StandingsOptions = {},
): Promise<{ score: number; events: number } | null> {
  const timeZone = options.timeZone ?? SOFIA_TZ;
  const totals = memberTotals(campaign, timeZone);
  const result = await db.execute(sql`
    SELECT t.score AS score, t.events AS events
    FROM (${totals}) t
    WHERE t.user_id = ${userId}
  `);
  const row = result.rows[0];
  return row ? { score: Number(row.score), events: Number(row.events) } : null;
}

export interface CampaignTotals {
  /** Campaign points, the per-day cap applied. */
  score: number;
  /** Members behind those points. Person-derived: a public caller k-suppresses. */
  participants: number;
}

/**
 * A campaign's totals — no names, no rows — and THE SAME NUMBER BEFORE AND
 * AFTER THE CLOSE.
 *
 * AN INDIVIDUAL BOARD totals everyone who scored. Scoring counts everyone and
 * only display is gated, so this is the honest size of the campaign: the public
 * board's rows would undercount it by every member who has not published a
 * passport, and a sum names nobody.
 *
 * A CITY BOARD totals only the municipalities that clear the k-anonymity floor
 * — the rows the board prints and the close-out freezes. A total over everyone
 * would let a reader subtract the printed municipalities and recover the
 * withheld remainder ("one person's score wearing a city's name"), and it would
 * drop on the day the campaign closed.
 *
 * A CLOSED campaign answers from `campaign_results`, the numbers that were
 * frozen and published; recomputing them live could disagree with the results
 * page after an erasure.
 */
export async function campaignTotals(
  db: SqlRunner,
  campaign: CampaignRow,
  options: StandingsOptions = {},
): Promise<CampaignTotals> {
  const read = (row: Record<string, unknown> | undefined): CampaignTotals => ({
    score: Number(row?.score ?? 0),
    participants: Number(row?.participants ?? 0),
  });

  if (campaign.status === 'closed') {
    const frozen = await db.execute(sql`
      SELECT coalesce(sum(r.score), 0)::int AS score,
             coalesce(sum(r.member_count), 0)::int AS participants
      FROM campaign_results r
      WHERE r.campaign_id = ${campaign.id}::uuid
    `);
    return read(frozen.rows[0]);
  }

  const totals = memberTotals(campaign, options.timeZone ?? SOFIA_TZ);
  if (campaign.leaderboardType === 'city') {
    const live = await db.execute(sql`
      SELECT coalesce(sum(agg.score), 0)::int AS score,
             coalesce(sum(agg.member_count), 0)::int AS participants
      FROM (
        SELECT sum(t.score)::int AS score, count(*)::int AS member_count
        FROM (${totals}) t
        WHERE t.municipality_id IS NOT NULL
        GROUP BY t.municipality_id
        HAVING count(*) >= ${CITY_BOARD_MIN_MEMBERS}
      ) agg
    `);
    return read(live.rows[0]);
  }

  const live = await db.execute(sql`
    SELECT coalesce(sum(t.score), 0)::int AS score, count(*)::int AS participants
    FROM (${totals}) t
  `);
  return read(live.rows[0]);
}

export interface CloseReport {
  frozenRows: number;
  alreadyClosed: boolean;
  /**
   * The campaign is not in a state that may be closed — a draft, a cancelled
   * campaign, or one whose window has not yet ended. Nothing was written.
   */
  notClosable: boolean;
}

/**
 * Close a campaign: FREEZE the standings, then mark it closed — in one
 * transaction, and only if it is not closed already.
 *
 * The status flip goes FIRST, and it is the claim: `status <> 'closed'` inside
 * the UPDATE means two admins clicking at once produce one snapshot, because
 * the second transaction updates zero rows and reports alreadyClosed instead of
 * writing a second set of standings on top of the first. Claim-then-write is
 * the same shape as digest_sends (4.4).
 *
 * Both statements are in ONE transaction, so there is no window where a closed
 * campaign has no snapshot: a crash between them rolls the flip back too. The
 * DELETE before the insert covers the other direction — rows left by a close
 * that was rolled back after partially inserting.
 *
 * WHICH BOARD IS FROZEN: the one the campaign declares. An individual campaign
 * freezes members INCLUDING those not publicly displayable — the placing is the
 * fact, and the results page resolves who may be named at render time. Freezing
 * only the displayable ones would silently renumber the winners.
 *
 * ONLY A PUBLISHED CAMPAIGN WHOSE WINDOW HAS ENDED MAY CLOSE — the
 * `awaiting_close` phase, and nothing else. That is part of the claim itself,
 * not a check a caller might skip: closing mid-window froze partial standings as
 * the final published result with no undo, and "closing" a draft or a cancelled
 * campaign published a results page for something that never ran. The window
 * test is on the civil Sofia date, the same boundary campaignPhase uses. To end a
 * campaign early, an admin moves its end date first — a deliberate, visible edit
 * rather than a typed word at the wrong moment.
 */
export async function closeCampaign(
  db: SqlRunner & { transaction<T>(fn: (tx: SqlRunner) => Promise<T>): Promise<T> },
  campaign: CampaignRow,
  options: StandingsOptions & { now?: Date } = {},
): Promise<CloseReport> {
  const timeZone = options.timeZone ?? SOFIA_TZ;
  const totals = memberTotals(campaign, timeZone);
  // Today on the Sofia calendar. A window "ends 31 August" is over from
  // 1 September 00:00 Sofia, i.e. exactly when today's civil date is after it.
  const today = campaignToday(options.now ?? new Date(), timeZone);

  return db.transaction(async (tx) => {
    const claim = await tx.execute(sql`
      UPDATE campaigns
      SET status = 'closed', closed_at = now(), updated_at = now()
      WHERE id = ${campaign.id}::uuid
        AND status = 'published'
        AND ends_on < ${today}::date
      RETURNING id
    `);
    if (claim.rows.length === 0) {
      // Zero rows is either "somebody closed it first" or "it may not close";
      // the caller needs to know which, and the row says.
      const current = await tx.execute(sql`
        SELECT status FROM campaigns WHERE id = ${campaign.id}::uuid
      `);
      const alreadyClosed = current.rows[0]?.status === 'closed';
      return { frozenRows: 0, alreadyClosed, notClosable: !alreadyClosed };
    }

    // Belt and braces for a retried close after a partial write.
    await tx.execute(sql`DELETE FROM campaign_results WHERE campaign_id = ${campaign.id}::uuid`);

    if (campaign.leaderboardType === 'city') {
      const inserted = await tx.execute(sql`
        INSERT INTO campaign_results (campaign_id, municipality_id, rank, score, member_count)
        SELECT ${campaign.id}::uuid, municipality_id, rank, score, member_count
        FROM (
          SELECT agg.municipality_id, agg.score, agg.member_count,
                 rank() OVER (ORDER BY agg.score DESC)::int AS rank
          FROM (
            SELECT t.municipality_id AS municipality_id, sum(t.score)::int AS score,
                   count(*)::int AS member_count
            FROM (${totals}) t
            WHERE t.municipality_id IS NOT NULL
            GROUP BY t.municipality_id
            HAVING count(*) >= ${CITY_BOARD_MIN_MEMBERS}
          ) agg
        ) ranked
        RETURNING id
      `);
      return { frozenRows: inserted.rows.length, alreadyClosed: false, notClosable: false };
    }

    const inserted = await tx.execute(sql`
      INSERT INTO campaign_results (campaign_id, user_id, rank, score, member_count)
      SELECT ${campaign.id}::uuid, user_id, rank, score, 1
      FROM (
        SELECT t.user_id AS user_id, t.score AS score,
               rank() OVER (ORDER BY t.score DESC)::int AS rank
        FROM (${totals}) t
      ) ranked
      RETURNING id
    `);
    return { frozenRows: inserted.rows.length, alreadyClosed: false, notClosable: false };
  });
}

export interface FrozenResultRow {
  rank: number;
  score: number;
  memberCount: number;
  /** Null when the member is erased or no longer public. */
  handle: string | null;
  displayName: string | null;
  municipalityId: number | null;
  /** True when there was a member here whose name may not be shown. */
  withheld: boolean;
}

/**
 * The frozen close-out standings, with identity resolved LIVE.
 *
 * The numbers come from campaign_results and never move again. The names come
 * from leaderboard_eligible_members at render time, so:
 *
 *   - an erased member keeps their placing and has no name to show;
 *   - a member who has since made their passport private keeps their placing
 *     and withdraws their name.
 *
 * `withheld` lets the page render "участник" rather than a blank, so the
 * ranking stays legible instead of looking broken.
 */
export async function frozenResults(
  db: SqlRunner,
  campaignId: string,
  limit = 100,
): Promise<FrozenResultRow[]> {
  const result = await db.execute(sql`
    SELECT r.rank, r.score, r.member_count, r.municipality_id,
           m.public_handle AS handle, m.display_name AS display_name,
           (r.user_id IS NOT NULL) AS had_member
    FROM campaign_results r
    LEFT JOIN leaderboard_eligible_members m ON m.id = r.user_id
    WHERE r.campaign_id = ${campaignId}::uuid
    ORDER BY r.rank, r.id
    LIMIT ${limit}
  `);
  return result.rows.map((row) => ({
    rank: Number(row.rank),
    score: Number(row.score),
    memberCount: Number(row.member_count ?? 1),
    handle: row.handle === null || row.handle === undefined ? null : String(row.handle),
    displayName:
      row.display_name === null || row.display_name === undefined ? null : String(row.display_name),
    municipalityId: row.municipality_id === null ? null : Number(row.municipality_id),
    withheld: row.municipality_id === null && row.handle === null,
  }));
}
