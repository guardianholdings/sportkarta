import { CalendarDays, MapPin } from 'lucide-react';
import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { FAMILY_COLOR, SPORT_FAMILY } from '@/lib/design/families';
import { SPORT_VISUALS } from '@/lib/design/sport-visuals';
import { getCurrentUser } from '@/lib/auth-session';
import { listUpcomingSessions, myUpcomingSessions } from '@/lib/sessions/occurrence';
import { buildAlternates } from '@/lib/seo';
import { Link } from '@/i18n/navigation';
import type { CanonicalSport } from '@sportkarta/lib/sports';
import { HeadlineStrip } from '@/components/partners/headline-strip';
import { SessionsSegments } from '@/components/sessions/sessions-segments';
import { AppShell } from '@/components/shell/app-shell';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'Session' });
  return {
    title: t('indexTitle'),
    description: t('indexMetaDescription'),
    alternates: buildAlternates('/igri', locale),
  };
}

/** wall-clock 'YYYY-MM-DDTHH:MM:SS' → [localized date, HH:MM] */
function whenParts(startsAtLocal: string, locale: string): [string, string] {
  const [date, time] = startsAtLocal.split('T');
  // en-GB, matching the session detail page — bare 'en' drifts into US
  // month-day ordering between two screens showing the same session.
  const d = new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'bg-BG', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(`${date}T00:00:00`));
  return [d, (time ?? '').slice(0, 5)];
}

export default async function SessionsIndexPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const [t, tSport, sessions, user] = await Promise.all([
    getTranslations('Session'),
    getTranslations('Sport'),
    listUpcomingSessions(40),
    getCurrentUser(),
  ]);
  // What the member signed up for, above everything else (UX audit N7).
  const mine = user ? await myUpcomingSessions(user.id) : [];

  return (
    <AppShell active="/igri">
      <main className="mx-auto max-w-2xl px-4 py-5">
        <SessionsSegments current="upcoming" />
        <header className="mb-5">
          <div className="flex items-baseline gap-3">
            <h1 className="flex-1 text-h2 font-extrabold tracking-tight text-ink">
              {t('indexTitle')}
            </h1>
            {/* COVERAGE-MATRIX §3: link «Тази седмица» from the /igri header so
              the weekly digest is reachable without the email. Points at the
              index rather than a city, because /igri has no city in scope. */}
            <Link
              href="/sedmitsata"
              className="shrink-0 text-body-sm font-semibold text-link hover:text-link-hover"
            >
              {t('weeklyLink')}
            </Link>
          </div>
          <p className="mt-1.5 text-body-sm text-ink-soft">{t('indexIntro')}</p>
        </header>

        {mine.length > 0 && (
          <section aria-labelledby="mine-h" className="mb-6">
            <h2 id="mine-h" className="mb-2 text-h4 font-bold text-ink">
              {t('mine.title')}
            </h2>
            <ul className="flex flex-col gap-2">
              {mine.map((s) => {
                const [date, time] = whenParts(s.startsAtLocal, locale);
                return (
                  <li key={s.occurrenceId}>
                    <Link
                      href={`/igra/${s.occurrenceId}`}
                      className="flex min-h-14 items-center gap-3 rounded-card border border-brand-border bg-brand-subtle px-3 py-2 focus-visible:shadow-[var(--ring)]"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-body-sm font-bold text-ink">
                          {s.title}
                        </span>
                        <span className="block truncate text-caption text-text-muted">
                          {s.status === 'waitlisted'
                            ? t('mine.waitlisted')
                            : (s.facilityName ?? tSport(s.sport))}
                        </span>
                      </span>
                      <span className="shrink-0 text-right font-mono text-caption">
                        <span className="block font-medium text-ink">{date}</span>
                        <span className="block tabular-nums text-brand">{time}</span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {sessions.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-card border border-line bg-surface px-6 py-14 text-center shadow-sm">
            <span className="grid size-12 place-items-center rounded-full bg-paper-sunk text-text-muted">
              <CalendarDays size={22} />
            </span>
            <div>
              <p className="text-body-sm font-bold text-ink">{t('indexEmptyTitle')}</p>
              <p className="mx-auto mt-1 max-w-xs text-caption text-text-muted">
                {t('indexEmptyBody')}
              </p>
            </div>
            {/* The useful next steps, not only the map (UX audit): this week
                city by city, and the Monday mail when there is something. */}
            <div className="flex flex-wrap justify-center gap-2">
              <Link
                href="/sedmitsata"
                className="inline-flex min-h-11 items-center rounded-pill border border-line-strong bg-surface px-4 text-body-sm font-semibold text-ink-soft hover:bg-surface-2"
              >
                {t('indexWeekByCity')}
              </Link>
              <Link
                href="/karta"
                className="inline-flex min-h-11 items-center rounded-pill border border-line-strong bg-surface px-4 text-body-sm font-semibold text-ink-soft hover:bg-surface-2"
              >
                {t('indexViewMap')}
              </Link>
            </div>
            <Link
              href="/profil#sedmichna"
              className="text-body-sm font-semibold text-link hover:text-link-hover"
            >
              {t('indexDigest')}
            </Link>
          </div>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {sessions.map((s) => {
              const fam = SPORT_FAMILY[s.sport as CanonicalSport];
              const color = fam ? FAMILY_COLOR[fam] : FAMILY_COLOR.multi;
              const Icon =
                s.sport in SPORT_VISUALS
                  ? SPORT_VISUALS[s.sport as CanonicalSport].Icon
                  : SPORT_VISUALS.multi.Icon;
              const [date, time] = whenParts(s.startsAtLocal, locale);
              return (
                <li key={s.occurrenceId}>
                  <Link
                    href={`/igra/${s.occurrenceId}`}
                    // `focus-visible:shadow-[var(--ring)]`: the shadow
                    // utilities live in a later layer than the global
                    // :focus-visible ring and erased it (D-5).
                    className="flex items-center gap-3 rounded-card border border-line bg-surface p-3 shadow-sm transition-[box-shadow,border-color] duration-150 ease-standard hover:border-brand-border hover:shadow-md focus-visible:shadow-[var(--ring)]"
                  >
                    <span
                      className="grid size-12 shrink-0 place-items-center rounded-md"
                      style={{
                        background: `color-mix(in srgb, ${color} 16%, var(--surface))`,
                        color,
                      }}
                    >
                      <Icon size={22} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body-sm font-bold text-ink">
                        {s.title}
                      </span>
                      <span className="mt-0.5 flex items-center gap-1 truncate text-caption text-text-muted">
                        <MapPin size={13} className="shrink-0" />
                        {s.facilityName ?? tSport(s.sport)}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block font-mono text-caption font-medium text-ink">
                        {date}
                      </span>
                      <span className="block font-mono text-caption tabular-nums text-brand">
                        {time}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}

        {/* COVERAGE-MATRIX §1: «Кампании» gets its own home here, under the
          sessions list — "the two are the play/compete pair and belong on one
          surface". UNCONDITIONAL on purpose: a card that appeared only while a
          campaign was running would re-bury /kampanii the day the last one
          closed, which is the same defect on a delay. */}
        <section className="mt-6 rounded-card border border-line bg-surface p-4 shadow-sm">
          <h2 className="text-h4 font-bold text-ink">{t('campaignsCardTitle')}</h2>
          <p className="mt-1 text-body-sm text-ink-soft">{t('campaignsCardBody')}</p>
          <Link
            href="/kampanii"
            className="mt-3 inline-flex text-body-sm font-semibold text-link hover:text-link-hover"
          >
            {t('campaignsCardLink')}
          </Link>
        </section>

        {/* An allowlisted strip surface (MONETISATION M1, extended 2026-12-11);
          nothing renders while the switch is off or there is no general sponsor. */}
        <div className="mt-6">
          <HeadlineStrip />
        </div>
      </main>
    </AppShell>
  );
}
