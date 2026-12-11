import { PUBLIC_FACILITY_PREDICATE } from '../opendata/schema.js';

import type { ReportDefinition } from './schema.js';

/**
 * What one sponsor's support is attached to, in numbers (sponsor packages,
 * operator decision 2026-12-11; docs/MONETISATION.md §Ongoing, "deliverable
 * report").
 *
 * ONE DEFINITION, TWO READERS. The sponsor's public page (`/partnyori/[slug]`)
 * and the printed sponsor report both run this catalogue, so the number a
 * company links to from its own site is the number in the document it files,
 * and each comes with its SQL in the methodology section.
 *
 * WHAT IS COUNTED IS ACTIVITY AT WHAT THE SPONSOR SUPPORTS, NEVER AN AUDIENCE.
 * There is no figure here for how many people saw a logo: nothing on the
 * platform counts that (components/ads/ad-slot.tsx), and this file is not the
 * place where it starts. Page totals, where a report shows them, come from the
 * site's own statistics as whole-page numbers.
 *
 * AN ADOPTION IS CREDITED ONLY FOR ITS OWN DAYS. A game at a facility counts
 * for the sponsor when it happened while the adoption was in force — both ends
 * inclusive, civil Sofia days, the same reading the facility page prints
 * («договорена до …»). Without that, a company adopting a busy court in June
 * would be handed its whole spring.
 *
 * SUPPRESSED LIKE THE PUBLIC QUARTERLY REPORT. The document goes to a company,
 * not to an authority with a lawful basis for a person-level total, and the
 * page is read by anyone: a count of people below MIN_DISCLOSED at a named
 * facility is close enough to a name.
 *
 * Scoped by `:partner` and the half-open window `:from`..`:to`. The public
 * facility predicate is embedded, so a facility the map would not show cannot
 * be counted for a sponsor either.
 */

/** The sponsor's adoptions, over facilities the public map shows. Aliases: fs, f. */
const ADOPTED_BY_PARTNER = `fs.partner_id = :partner::bigint AND ${PUBLIC_FACILITY_PREDICATE}`;

/**
 * How near a contribution must have been made to count as made AT the facility.
 *
 * The same 250 m the contribution flow and the QR geofence use
 * (CONTRIBUTION_RADIUS_M in apps/web/lib/contributions/proximity.ts, which this
 * package cannot import; apps/web/tests/sponsor-impact.test.ts holds the two
 * equal). `facility_edits.distance_m` is what the member's device reported:
 * evidence, not proof, and the definition printed beside the figure says so. A
 * row with no distance — an admin's desk edit, a moderation decision, a revert —
 * is not an on-site check and a NULL fails the comparison.
 */
export const ON_SITE_RADIUS_M = 250;

/**
 * A game counts as held only once it has started. The page's window runs
 * through today, so without this a game later this evening would be reported as
 * played, and the number would drop if it were then cancelled. Alias: o.
 */
const ALREADY_STARTED = 'o.starts_at <= now()';

/** An instant falls on a day the adoption it is credited to was in force. */
function duringAdoption(column: string): string {
  return `(${column} AT TIME ZONE 'Europe/Sofia')::date BETWEEN fs.starts_on AND fs.ends_on`;
}

/**
 * A window of civil dates, both inclusive, overlaps the reporting window.
 * `:to` is exclusive and is a Sofia midnight, so its civil date is the day
 * AFTER the last one reported — hence the strict `<`.
 */
function overlapsPeriod(startsOn: string, endsOn: string): string {
  return `${startsOn} < (:to::timestamptz AT TIME ZONE 'Europe/Sofia')::date AND ${endsOn} >= (:from::timestamptz AT TIME ZONE 'Europe/Sofia')::date`;
}

/**
 * The package names as the document prints them. Bulgarian in any UI locale,
 * like every other word of a report (schema.ts): the same names the site shows
 * for the two sponsor tiers. A partner of another tier has no sponsor report.
 */
export const SPONSOR_TIER_LABEL_BG = {
  headline: 'Генерален спонсор',
  category: 'Спонсор',
} as const;

export type SponsorTier = keyof typeof SPONSOR_TIER_LABEL_BG;

/** A civil date the way a Bulgarian document writes it. */
function printedDay(column: string): string {
  return `to_char(${column}, 'DD.MM.YYYY')`;
}

export const SPONSOR_REPORT: ReportDefinition = {
  id: 'sponsor',
  titleBg: 'Отчет за спонсор',
  preambleBg:
    'Показатели за подкрепата на един спонсор през посочения период: съоръженията, които е осиновил, и кампаниите, които подкрепя. Дейността на едно съоръжение се брои само за дните, в които осиновяването му е било в сила. Документът съдържа броеве и два списъка — на осиновените съоръжения и на кампаниите; в него няма имена и редове за отделни лица, а брой хора под 5 не се показва. Всяко изчислено число и всеки списък са придружени от заявката, с която са получени (раздел „Методология“), така че да могат да бъдат проверени независимо. Таблицата с посещенията на страниците се попълва на ръка от статистиката на сайта и не е част от методологията.',
  // Read by a company and, on the sponsor's page, by anyone.
  suppressSmallCounts: true,
  // One sponsor, the whole country: there is no municipal variant to add up.
  municipalityScoped: false,
  sections: [
    {
      id: 'adoptions',
      titleBg: 'Осиновени съоръжения',
      metrics: [
        {
          id: 'adopted_facilities',
          labelBg: 'Осиновени съоръжения',
          definitionBg:
            'Различни съоръжения, осиновени от спонсора, за които осиновяването е било в сила поне един ден от периода. Броят се само съоръжения, видими на публичната карта.',
          unit: 'count',
          additive: true,
          personDerived: false,
          sql: `
            SELECT count(DISTINCT fs.facility_id)::int AS value
            FROM facility_sponsorships fs
            JOIN facilities f ON f.id = fs.facility_id
            WHERE ${ADOPTED_BY_PARTNER}
              AND ${overlapsPeriod('fs.starts_on', 'fs.ends_on')}
          `,
        },
        {
          id: 'adopted_verified',
          labelBg: 'Осиновени съоръжения с проверка на място',
          definitionBg:
            'Различни осиновени съоръжения, за които в периода, докато осиновяването е в сила, регистриран доброволец е вписал проверка, поправка или сигнал от не повече от 250 м от съоръжението, по местоположението, съобщено от устройството му. Редакции без местоположение, включително тези на администратор, не се броят. Броят се съоръженията, а не проверките.',
          unit: 'count',
          additive: true,
          personDerived: false,
          sql: `
            SELECT count(DISTINCT e.facility_id)::int AS value
            FROM facility_edits e
            JOIN facility_sponsorships fs ON fs.facility_id = e.facility_id
            JOIN facilities f ON f.id = fs.facility_id
            WHERE ${ADOPTED_BY_PARTNER}
              AND e.created_at >= :from AND e.created_at < :to
              AND e.actor IS NOT NULL
              AND e.source = 'crowd'
              AND e.distance_m <= ${String(ON_SITE_RADIUS_M)}
              AND ${duringAdoption('e.created_at')}
          `,
        },
        {
          id: 'adopted_condition_reports',
          labelBg: 'Сигнали за състоянието на осиновените съоръжения',
          definitionBg:
            'Сигнали за състоянието на осиновено съоръжение, подадени в периода, докато осиновяването е в сила.',
          unit: 'count',
          additive: true,
          personDerived: false,
          sql: `
            SELECT count(*)::int AS value
            FROM facility_condition_reports r
            JOIN facility_sponsorships fs ON fs.facility_id = r.facility_id
            JOIN facilities f ON f.id = fs.facility_id
            WHERE ${ADOPTED_BY_PARTNER}
              AND r.created_at >= :from AND r.created_at < :to
              AND ${duringAdoption('r.created_at')}
          `,
        },
        {
          id: 'adopted_sessions_held',
          labelBg: 'Проведени игри на осиновените съоръжения',
          definitionBg:
            'Игри на осиновено съоръжение с начален час в периода и в ден, в който осиновяването е в сила. Отменените игри се изключват — те не са проведени, а игра, която още не е започнала, не се брои.',
          unit: 'count',
          additive: true,
          personDerived: false,
          sql: `
            SELECT count(*)::int AS value
            FROM play_session_occurrences o
            JOIN play_sessions s ON s.id = o.session_id
            JOIN facility_sponsorships fs ON fs.facility_id = s.facility_id
            JOIN facilities f ON f.id = fs.facility_id
            WHERE ${ADOPTED_BY_PARTNER}
              AND o.starts_at >= :from AND o.starts_at < :to
              AND ${ALREADY_STARTED}
              AND o.status <> 'cancelled'
              AND ${duringAdoption('o.starts_at')}
          `,
        },
        {
          id: 'adopted_attendance_qr',
          labelBg: 'Присъствия на тези игри, потвърдени с QR код',
          definitionBg:
            'Присъствия на игрите от горния ред, потвърдени чрез подписан QR код, показан от организатора на място. Това е единственият вид присъствие, който системата приема за доказано.',
          unit: 'count',
          additive: true,
          personDerived: true,
          sql: `
            SELECT count(*)::int AS value
            FROM play_session_checkins c
            JOIN play_session_occurrences o ON o.id = c.occurrence_id
            JOIN play_sessions s ON s.id = o.session_id
            JOIN facility_sponsorships fs ON fs.facility_id = s.facility_id
            JOIN facilities f ON f.id = fs.facility_id
            WHERE ${ADOPTED_BY_PARTNER}
              AND o.starts_at >= :from AND o.starts_at < :to
              AND ${ALREADY_STARTED}
              AND o.status <> 'cancelled'
              AND c.method = 'qr'
              AND ${duringAdoption('o.starts_at')}
          `,
        },
      ],
      tables: [
        {
          id: 'adoption_list',
          titleBg: 'Осиновявания през периода',
          definitionBg:
            'Осиновяванията на спонсора, чийто срок се застъпва с периода, всяко със срока си. Показват се само съоръжения, които са видими на публичната карта в деня на изготвяне на отчета. Съоръжение без име е посочено с адреса си в сайта.',
          columnsBg: ['Съоръжение', 'Квартал', 'Община', 'От', 'До'],
          columns: ['facility', 'quarter', 'municipality', 'starts_on', 'ends_on'],
          personDerived: false,
          sql: `
            SELECT coalesce(f.name, f.slug) AS facility,
                   f.quarter AS quarter,
                   m.name_bg AS municipality,
                   ${printedDay('fs.starts_on')} AS starts_on,
                   ${printedDay('fs.ends_on')} AS ends_on
            FROM facility_sponsorships fs
            JOIN facilities f ON f.id = fs.facility_id
            LEFT JOIN municipalities m ON m.id = f.municipality_id
            WHERE ${ADOPTED_BY_PARTNER}
              AND ${overlapsPeriod('fs.starts_on', 'fs.ends_on')}
            ORDER BY m.name_bg, coalesce(f.name, f.slug), f.slug, fs.starts_on
          `,
        },
      ],
    },
    {
      id: 'campaigns',
      titleBg: 'Кампании',
      metrics: [
        {
          id: 'campaigns_sponsored',
          labelBg: 'Кампании с подкрепата на спонсора',
          definitionBg:
            'Обявени или приключени кампании, чийто спонсор е този партньор и чийто срок се застъпва с периода. Точките и участниците на всяка кампания се отчитат по нейните собствени публикувани правила.',
          unit: 'count',
          additive: true,
          personDerived: false,
          sql: `
            SELECT count(*)::int AS value
            FROM campaigns c
            WHERE c.partner_id = :partner::bigint
              AND c.status IN ('published', 'closed')
              AND ${overlapsPeriod('c.starts_on', 'c.ends_on')}
          `,
        },
      ],
      tables: [
        {
          id: 'campaign_list',
          titleBg: 'Кампании през периода',
          definitionBg:
            'Обявени или приключени кампании с подкрепата на спонсора, чийто срок се застъпва с периода, всяка със срока си. Последният ден е включен.',
          columnsBg: ['Кампания', 'От', 'До'],
          columns: ['title', 'starts_on', 'ends_on'],
          personDerived: false,
          sql: `
            SELECT c.title_bg AS title,
                   ${printedDay('c.starts_on')} AS starts_on,
                   ${printedDay('c.ends_on')} AS ends_on
            FROM campaigns c
            WHERE c.partner_id = :partner::bigint
              AND c.status IN ('published', 'closed')
              AND ${overlapsPeriod('c.starts_on', 'c.ends_on')}
            ORDER BY c.starts_on, c.title_bg
          `,
        },
      ],
    },
  ],
  // The one part of the document that is not computed here. Nothing on the
  // platform counts who saw a logo, so the only audience figure a sponsor can
  // be given is how often the PAGES carrying their name were opened — whole
  // pages, from the site's own statistics, typed in by the operator.
  manualTables: [
    {
      id: 'page_totals',
      titleBg: 'Посещения на страниците с името на спонсора',
      noteBg:
        'Попълва се на ръка от статистиката на сайта — само за страниците, на които името на спонсора е стояло, и само за дните от периода, в които е стояло там. Ред за страница, на която името не е стояло, остава празен. Числата са посещения на цялата страница, а не показвания или кликвания върху логото — такива платформата не брои. Полетата могат да се попълнят на екрана преди печат; при презареждане написаното се губи.',
      columnsBg: ['Страница', 'Посещения', 'Дни (от – до)', 'Източник'],
      // No row for the sponsor's own page: it is reached almost only through
      // the sponsor's card, so its visit total would be a click count on that
      // card in all but name — the one thing the note says is never counted.
      rowsBg: [
        'Начална страница',
        'Страница „Партньори“',
        'Страници на подкрепените кампании',
        'Страници на осиновените съоръжения',
      ],
    },
  ],
};
