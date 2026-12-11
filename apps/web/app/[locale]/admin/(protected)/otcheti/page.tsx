import { getDb } from '@sportkarta/db';
import {
  allMetrics,
  GRANT_REPORT,
  isSuppressed,
  SPONSOR_REPORT,
  SUPPRESSED_LABEL,
  type ReportData,
  type ReportDefinition,
} from '@sportkarta/lib/reports';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { requireRole } from '@/lib/auth-session';
import { municipalityOptions } from '@/lib/admin-data';
import { sponsorCandidates } from '@/lib/partners';
import {
  buildGrantReport,
  buildSponsorReport,
  MAX_PERIOD_DAYS,
  parseGrantScope,
  parseSponsorScope,
  ReportScopeError,
} from '@/lib/reports';

/**
 * The report screen: the grant annex (docs/ROADMAP.md §8, Stage 6.2) and the
 * sponsor report (sponsor packages, step 3).
 *
 * GET FORMS, not server actions, and that is the right shape here: the scope
 * lives in the URL, so an operator can bookmark "Sofia, last quarter", send the
 * link to a colleague, and get the same annex back. Nothing is written, so
 * there is nothing to protect against a replay — and the download links can be
 * plain anchors carrying the same query string rather than a second copy of the
 * form's state.
 *
 * ONE SCREEN, TWO FORMS. `report=sponsor` says which form was sent; without it
 * the request is the grant annex, as every bookmarked link already is. Each
 * form is pre-filled only from its own request.
 *
 * The preview renders from the SAME catalogue and the same runner as the
 * downloads, so the figures the operator checks on screen are the figures in
 * the file. The sponsor report's header, its two lists and its fillable table
 * are in the HTML file only.
 */

type PageParams = Promise<{ locale: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export const dynamic = 'force-dynamic';

function firstValue(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}

const FIELD = 'rounded-md border border-line-strong bg-surface px-2 py-1';
const SUBMIT =
  'min-h-11 rounded-pill bg-brand px-4 py-1.5 text-body-sm font-semibold text-on-brand shadow-xs focus-visible:shadow-[var(--ring)] hover:bg-brand-hover';
const DOWNLOAD =
  'inline-flex min-h-11 items-center rounded-pill border border-line-strong px-4 text-body-sm font-semibold text-ink-soft hover:bg-surface-2';

/** The figures of a report, section by section, as the file will carry them. */
function Preview({
  definition,
  data,
  notAdditive,
  nested = false,
}: {
  definition: ReportDefinition;
  data: ReportData;
  notAdditive: string;
  /** Under a second-level heading of its own, so the sections are third-level. */
  nested?: boolean;
}) {
  const Heading = nested ? 'h3' : 'h2';
  return (
    <>
      {definition.sections.map((section) => (
        <section key={section.id} className="space-y-2">
          <Heading
            className={nested ? 'text-body font-bold text-ink' : 'text-h4 font-bold text-ink'}
          >
            {section.titleBg}
          </Heading>
          <div className="overflow-x-auto rounded-card border border-line bg-surface">
            <table className="w-full text-body-sm">
              <tbody>
                {(section.metrics ?? []).map((metric) => {
                  const value = data.metrics.find((m) => m.metricId === metric.id)?.value ?? null;
                  return (
                    <tr key={metric.id} className="border-t border-line first:border-t-0">
                      <td className="px-3 py-2">
                        {metric.labelBg}
                        {/* Only where municipal annexes could be added up; see
                            ReportDefinition.municipalityScoped. */}
                        {!metric.additive && definition.municipalityScoped && (
                          <span className="ml-2 text-caption text-text-muted">{notAdditive}</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {/* The words the file prints, so the screen and the
                            document read the same: a withheld count is not a
                            missing one. */}
                        {isSuppressed(definition, metric, value)
                          ? SUPPRESSED_LABEL
                          : value === null
                            ? '—'
                            : value.toLocaleString('bg-BG')}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </>
  );
}

export default async function AdminReportsPage({
  params,
  searchParams,
}: {
  params: PageParams;
  searchParams: SearchParams;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  // Admin only: an annex is grant accounting, not a moderation tool.
  await requireRole('admin');

  const t = await getTranslations('AdminReports');
  const raw = await searchParams;
  const kind = firstValue(raw.report) === 'sponsor' ? 'sponsor' : 'grant';
  const query = new URLSearchParams({
    from: firstValue(raw.from),
    to: firstValue(raw.to),
    municipality: firstValue(raw.municipality),
    partner: firstValue(raw.partner),
  });

  const [municipalities, sponsors] = await Promise.all([
    municipalityOptions(),
    sponsorCandidates(getDb()),
  ]);

  let error: string | null = null;
  let data: ReportData | null = null;
  let scopeQuery = '';
  if (query.get('from') && query.get('to')) {
    try {
      if (kind === 'sponsor') {
        const scope = parseSponsorScope(query);
        data = await buildSponsorReport(scope);
        scopeQuery = new URLSearchParams({
          report: 'sponsor',
          from: scope.from,
          to: scope.to,
          partner: String(scope.partnerId),
        }).toString();
      } else {
        const scope = parseGrantScope(query);
        data = await buildGrantReport(scope);
        scopeQuery = new URLSearchParams({
          from: scope.from,
          to: scope.to,
          municipality: scope.municipalityId === null ? 'all' : String(scope.municipalityId),
        }).toString();
      }
    } catch (caught) {
      if (caught instanceof ReportScopeError) error = caught.code;
      else throw caught;
    }
  }

  const grant = kind === 'grant';
  // Only a sponsor that is in the list may be pre-selected: with an unknown id
  // the browser would otherwise show the FIRST sponsor as if it had been chosen,
  // beside an error saying to choose one.
  const requestedPartner = grant ? '' : (query.get('partner') ?? '');
  const selectedPartner = sponsors.some((option) => String(option.id) === requestedPartner)
    ? requestedPartner
    : '';
  const selectedMunicipality = (grant ? query.get('municipality') : '') || 'all';
  const errorText = error
    ? t(`error${error.charAt(0).toUpperCase()}${error.slice(1)}` as 'errorInvalidPeriod', {
        max: MAX_PERIOD_DAYS,
      })
    : null;

  const downloads = data && (
    <>
      <div className="flex flex-wrap gap-3">
        <a className={DOWNLOAD} href={`/api/admin/otcheti?${scopeQuery}&format=csv`}>
          {t('downloadCsv')}
        </a>
        <a
          className={DOWNLOAD}
          href={`/api/admin/otcheti?${scopeQuery}&format=html`}
          target="_blank"
          rel="noreferrer"
        >
          {t('openHtml')}
        </a>
      </div>
      <p className="text-body-sm text-ink-soft">{t('printHint')}</p>
    </>
  );

  return (
    <main className="space-y-6">
      <h1 className="text-h2 font-extrabold tracking-tight text-ink">{t('title')}</h1>
      <p className="max-w-prose text-body-sm text-ink-soft">{t('intro')}</p>

      <form
        method="get"
        className="flex flex-wrap items-end gap-3 rounded-card border border-line bg-surface p-4 shadow-sm"
      >
        <label className="flex flex-col gap-1 text-body-sm">
          <span className="font-medium">{t('from')}</span>
          <input
            type="date"
            name="from"
            required
            defaultValue={grant ? (query.get('from') ?? '') : ''}
            className={FIELD}
          />
        </label>
        <label className="flex flex-col gap-1 text-body-sm">
          {/* Said explicitly: the operator types an inclusive last day, and the
              runner converts it to an exclusive bound. */}
          <span className="font-medium">{t('toInclusive')}</span>
          <input
            type="date"
            name="to"
            required
            defaultValue={grant ? (query.get('to') ?? '') : ''}
            className={FIELD}
          />
        </label>
        <label className="flex flex-col gap-1 text-body-sm">
          <span className="font-medium">{t('municipality')}</span>
          <select name="municipality" defaultValue={selectedMunicipality} className={FIELD}>
            <option value="all">{t('allMunicipalities')}</option>
            {municipalities.map((option) => (
              <option key={option.id} value={option.id}>
                {option.nameBg}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className={SUBMIT}>
          {t('generate')}
        </button>
      </form>

      {grant && errorText && (
        <p role="alert" className="text-body-sm text-danger">
          {errorText}
        </p>
      )}

      {grant && data && (
        <>
          {downloads}
          <Preview definition={GRANT_REPORT} data={data} notAdditive={t('notAdditive')} />
          <p className="max-w-prose text-caption text-text-muted">
            {t('metricCount', { count: allMetrics(GRANT_REPORT).length })}
          </p>
        </>
      )}

      <section
        aria-labelledby="sponsor-report"
        className="scroll-mt-4 space-y-6 border-t border-line pt-6"
      >
        <div className="space-y-2">
          <h2 id="sponsor-report" className="text-h3 font-extrabold tracking-tight text-ink">
            {t('sponsorTitle')}
          </h2>
          <p className="max-w-prose text-body-sm text-ink-soft">{t('sponsorIntro')}</p>
        </div>

        {sponsors.length === 0 ? (
          <p className="text-body-sm text-ink-soft">{t('noSponsors')}</p>
        ) : (
          <form
            method="get"
            // The fragment brings the answer back to this form, which sits
            // below the fold; the fields replace the query as on any GET form.
            action="#sponsor-report"
            className="flex flex-wrap items-end gap-3 rounded-card border border-line bg-surface p-4 shadow-sm"
          >
            <input type="hidden" name="report" value="sponsor" />
            <label className="flex flex-col gap-1 text-body-sm">
              <span className="font-medium">{t('sponsor')}</span>
              <select name="partner" required defaultValue={selectedPartner} className={FIELD}>
                <option value="" disabled>
                  {t('choosePartner')}
                </option>
                {sponsors.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.nameBg}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-body-sm">
              <span className="font-medium">{t('from')}</span>
              <input
                type="date"
                name="from"
                required
                defaultValue={grant ? '' : (query.get('from') ?? '')}
                className={FIELD}
              />
            </label>
            <label className="flex flex-col gap-1 text-body-sm">
              <span className="font-medium">{t('toInclusive')}</span>
              <input
                type="date"
                name="to"
                required
                defaultValue={grant ? '' : (query.get('to') ?? '')}
                className={FIELD}
              />
            </label>
            <button type="submit" className={SUBMIT}>
              {t('generate')}
            </button>
          </form>
        )}

        {!grant && errorText && (
          <p role="alert" className="text-body-sm text-danger">
            {errorText}
          </p>
        )}

        {!grant && data && (
          <>
            {downloads}
            <Preview
              definition={SPONSOR_REPORT}
              data={data}
              notAdditive={t('notAdditive')}
              nested
            />
            <p className="max-w-prose text-caption text-text-muted">
              {t('metricCount', { count: allMetrics(SPONSOR_REPORT).length })}
            </p>
          </>
        )}
      </section>
    </main>
  );
}
