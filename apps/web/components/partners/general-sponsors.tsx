import { ArrowRight } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

import { Link } from '@/i18n/navigation';
import { partnerText, type PartnerRow } from '@/lib/partners';
import { cn } from '@/lib/utils';

/**
 * «Генерален спонсор» on the front page, directly below the hero (operator
 * decision 2026-12-11; docs/MONETISATION.md §S1).
 *
 * THE FRONT PAGE ONLY. Like the headline strip, this is placed by hand and is
 * never mounted in a layout: a sponsor in the shell is a sponsor on every page,
 * passports and municipality pages included. The visitor's page shows it under
 * the hero; a signed-in member's page has no hero and shows the `compact` row
 * above the principles.
 *
 * IT RENDERS NOTHING WITHOUT A SPONSOR — no box, no heading, no "your logo
 * here". An empty frame would advertise that the place is for sale, on the page
 * that says what POPS is. The rows come from `generalSponsors()`, which is
 * empty while the operator's switch is off and otherwise holds the headline
 * tier through the one renderability rule, so hiding a sponsor or letting their
 * dates lapse takes them off the front page at once.
 *
 * NO VIEWER INPUT, NO CLIENT CODE, NOTHING COUNTED: who is reading does not
 * change what is shown, and the logo is our own row-decides route, so the
 * section stores nothing on the device and asks for no consent of its own. The
 * heading is the disclosure: it names the relationship in plain words, above
 * the name.
 *
 * A sponsor's name links to their own page (`/partnyori/[slug]`), which says
 * what the support is attached to and carries the sponsor's own address,
 * marked `sponsored`; «Всички партньори и спонсори» goes to `/partnyori`.
 */
export async function GeneralSponsors({
  partners,
  locale,
  compact = false,
}: {
  partners: PartnerRow[] | null;
  locale: string;
  /** The one-row form for the member's page. */
  compact?: boolean;
}) {
  if (!partners || partners.length === 0) return null;

  const t = await getTranslations('Partners');
  const count = partners.length;
  const all = (
    <Link
      href="/partnyori"
      className="inline-flex items-center gap-1 text-body-sm font-semibold text-link hover:text-link-hover"
    >
      {t('homeAll')}
      <ArrowRight size={15} aria-hidden="true" />
    </Link>
  );

  if (compact) {
    return (
      <section aria-labelledby="home-sponsors" className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-3 px-4 py-6 sm:px-6 lg:px-8">
          <h2 id="home-sponsors" className="text-body-sm font-semibold text-ink-soft">
            {t('homeTitle', { count })}
          </h2>
          <ul className="flex flex-wrap items-center gap-x-6 gap-y-3">
            {partners.map((partner) => (
              <li key={partner.id}>
                <Link href={`/partnyori/${partner.slug}`} className="group flex items-center gap-3">
                  <SponsorLogo partner={partner} className="h-14 w-32 p-2" />
                  <span className="text-body font-bold text-ink group-hover:text-brand">
                    {partnerText(partner.nameBg, partner.nameEn, locale) ?? partner.nameBg}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <span className="sm:ml-auto">{all}</span>
        </div>
      </section>
    );
  }

  return (
    <section aria-labelledby="home-sponsors" className="border-y border-line">
      {/* The hero's own two columns, so the heading stands under its text and
          the sponsor under its map. */}
      <div className="mx-auto grid max-w-6xl gap-x-14 gap-y-6 px-4 py-10 sm:px-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-center lg:px-8 lg:py-12">
        <div className="flex flex-col items-start gap-2">
          <h2 id="home-sponsors" className="text-h3 font-extrabold tracking-tight text-ink">
            {t('homeTitle', { count })}
          </h2>
          <p className="max-w-md text-body-sm text-ink-soft">{t('homeLead', { count })}</p>
          {all}
        </div>
        {/* ONE sponsor stands in a row from `sm`: a wide tile, the text beside it.
            TWO OR THREE stand in columns with the tile above the text — beside a
            208px tile a column of 280px left 53px for a name. On a phone every
            form is stacked. */}
        <ul
          className={cn(
            'grid gap-x-10 gap-y-8',
            count === 2 && 'sm:grid-cols-2',
            count >= 3 && 'sm:grid-cols-3',
          )}
        >
          {partners.map((partner) => {
            const blurb = partnerText(partner.blurbBg, partner.blurbEn, locale);
            return (
              <li
                key={partner.id}
                className={cn(
                  'relative flex flex-col items-start gap-3',
                  count === 1 && 'sm:flex-row sm:items-center sm:gap-5',
                )}
              >
                <SponsorLogo
                  partner={partner}
                  className={cn('h-20 w-40 p-3', count === 1 && 'sm:h-24 sm:w-52')}
                />
                <div className="min-w-0">
                  {/* The NAME is the link, stretched over the whole item, so a
                      screen reader hears a name and not the sponsor's whole text
                      as the name of a link. */}
                  <Link
                    href={`/partnyori/${partner.slug}`}
                    className="text-h4 font-bold text-ink after:absolute after:inset-0 hover:text-brand"
                  >
                    {partnerText(partner.nameBg, partner.nameEn, locale) ?? partner.nameBg}
                  </Link>
                  {blurb && <p className="mt-1 line-clamp-2 text-body-sm text-ink-soft">{blurb}</p>}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

/**
 * The logo on a white tile of a fixed size: a square mark, a wide banner and a
 * tall one all sit centred in the same frame, and the page does not move when
 * the picture arrives. A sponsor without a logo is named in words alone.
 *
 * The picture FILLS the tile's inner box and `object-contain` fits the logo
 * inside it. A `max-height: 100%` in a grid cell did not hold a square logo: the
 * row was auto-sized, so the percentage had nothing to resolve against and a
 * 500×500 mark painted 182px tall over a 96px tile.
 */
function SponsorLogo({ partner, className }: { partner: PartnerRow; className: string }) {
  if (!partner.logoPath) return null;
  return (
    <span className={cn('block shrink-0 rounded-lg border border-line bg-surface', className)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- row-decides route
          on our own origin; a logo in a fixed tile gains nothing from next/image */}
      <img
        src={`/api/partners/logo/${String(partner.id)}`}
        // Decorative: the name is the link's own text, right beside it.
        alt=""
        loading="lazy"
        decoding="async"
        className="block size-full object-contain"
      />
    </span>
  );
}
