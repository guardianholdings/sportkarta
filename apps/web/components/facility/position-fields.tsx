'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';

import {
  createPositionController,
  type PositionController,
  type PositionPhase,
} from './position-controller';

export type { PositionPhase } from './position-controller';

/**
 * The two hidden lat/lon inputs every contribution form posts, plus the one-line
 * status the contributor reads.
 *
 * WHY A COMPONENT RATHER THAN FIVE COPIES: add, verify, condition, the
 * anonymous report and the /otmetka check-in all need the same fix, the same
 * failure modes and the same honest wording. A second hand-rolled copy is how
 * "we ask for location" becomes "we ask for location on three of the four
 * screens".
 *
 * THE COORDINATES NEVER ENTER REACT STATE. They are written straight onto the
 * hidden inputs through refs: a value in state is a value that can be
 * serialised into a payload, a log or an error report later. Only the
 * permission phase — which carries no position — is state.
 *
 * IT NEVER BLOCKS SUBMISSION. The button is not disabled while locating and the
 * form posts fine with empty fields. Operator decision 2026-08-07: a
 * contribution made without a fix is accepted and recorded, it simply does not
 * publish or score. Blocking would trade a large number of honest edits for a
 * faker's thirty seconds in devtools.
 */

/**
 * The position hook: a thin React shell over position-controller.ts, which
 * holds the rules (when the browser may be asked, how overlapping taps
 * resolve) where a unit test can reach them.
 *
 * `askOnMount` is ONLY for a component that mounts FROM a tap — the report
 * form's body, which exists because the visitor just tapped «Съобщи проблем».
 * Everything else leaves it off and asks from the button in PositionNotice.
 *
 * `onFix` exists for ONE caller, /dobavi: there the member's position is the
 * natural first guess for the pin of the facility they are standing at, and the
 * pin — not this hook — is what gets posted as the facility's location, on the
 * map in front of them and movable. Without it the form said «Местоположението
 * е получено» while the pin stayed in central Sofia, and a member who trusted
 * the notice filed their pitch there (UX audit 2026-10-10).
 */
export function usePosition(
  options: { askOnMount?: boolean; onFix?: (latitude: number, longitude: number) => void } = {},
): {
  phase: PositionPhase;
  latRef: React.RefObject<HTMLInputElement | null>;
  lonRef: React.RefObject<HTMLInputElement | null>;
  request: () => void;
} {
  const { askOnMount = false } = options;
  const latRef = useRef<HTMLInputElement>(null);
  const lonRef = useRef<HTMLInputElement>(null);
  // A form mounted by a tap asks in its first effect, before anything is
  // painted, so it starts out asking: the notice's first height is then one
  // the visitor really saw, which is the height useHeldHeight holds on to.
  const [phase, setPhase] = useState<PositionPhase>(askOnMount ? 'asking' : 'idle');
  const controller = useRef<PositionController | null>(null);
  // Read at fix time, so a caller's inline callback never re-creates the
  // controller (and never re-asks the browser).
  const onFix = useRef(options.onFix);
  useEffect(() => {
    onFix.current = options.onFix;
  });

  useEffect(() => {
    const created = createPositionController(
      {
        geolocation: 'geolocation' in navigator ? navigator.geolocation : undefined,
        isSecureContext: window.isSecureContext,
        // Absent outside a secure context and in old browsers; the typings
        // say otherwise.
        permissions: (navigator as Partial<Navigator>).permissions,
      },
      {
        setPhase,
        writeFix: (latitude, longitude) => {
          if (latRef.current) latRef.current.value = String(latitude);
          if (lonRef.current) lonRef.current.value = String(longitude);
          onFix.current?.(latitude, longitude);
        },
      },
    );
    controller.current = created;
    void created.start({ askOnMount });
    return () => {
      created.dispose();
      if (controller.current === created) controller.current = null;
    };
  }, [askOnMount]);

  const request = useCallback(() => {
    controller.current?.request();
  }, []);

  return { phase, latRef, lonRef, request };
}

export function PositionFields({
  latRef,
  lonRef,
}: {
  latRef: React.RefObject<HTMLInputElement | null>;
  lonRef: React.RefObject<HTMLInputElement | null>;
}) {
  return (
    <>
      {/* NEVER name these lat/lon: the add-facility form also posts the
          FACILITY's pin under those names, and FormData.get() returns the
          first match — the member's fix (or an empty string, headless) would
          silently replace the coordinates the contributor actually picked. */}
      <input type="hidden" name="positionLat" ref={latRef} />
      <input type="hidden" name="positionLon" ref={lonRef} />
    </>
  );
}

export interface PositionLabels {
  idle: string;
  locating: string;
  granted: string;
  denied: string;
  unavailable: string;
  unsupported: string;
  insecure: string;
  /** The tap target: «Използвай моето местоположение». */
  request: string;
}

/**
 * The member-facing copy for add, verify and condition. The anonymous report
 * brings its own (Report.location): it has no points and always waits for a
 * moderator, so the members' wording would promise it things it cannot do.
 */
export function useContributeLocationLabels(): PositionLabels {
  const t = useTranslations('Contribute');
  return {
    idle: t('locationIdle'),
    locating: t('locating'),
    granted: t('locationGranted'),
    denied: t('locationDenied'),
    unavailable: t('locationUnavailable'),
    unsupported: t('locationUnsupported'),
    insecure: t('locationInsecure'),
    request: t('locationRetry'),
  };
}

/** Phases worth a warning box rather than a neutral line. */
const WARNING_PHASES = new Set<PositionPhase>(['denied', 'unavailable', 'unsupported', 'insecure']);

/**
 * Whether the tap target is on screen. Exported for the tests.
 *
 * It stays in EVERY state until a fix is granted — including 'asking', which
 * is exactly where a dropped request leaves a member with nothing else to tap,
 * and 'denied', where it is how the member retries after unblocking the site.
 * The only exceptions are the two states in which the browser refuses before
 * it ever asks, where a button could only fail again.
 */
export function showsRequestButton(phase: PositionPhase): boolean {
  return phase !== 'granted' && phase !== 'unsupported' && phase !== 'insecure';
}

/**
 * Whether the notice has to keep the height the member has seen. Exported for
 * the tests.
 *
 * WHY. The notice sits ABOVE the fields and its phases differ in height: on a
 * 390 px phone the idle box with its button is 171 px, the line after a fix
 * 81 px. A member who has already allowed location gets that fix with no tap,
 * whenever the phone answers, and the form then jumped 90 px up under their
 * finger: a tap meant for «лошо» ticked a tag further down or opened the photo
 * picker. Found 2026-12-11 through the e2e suite, whose pointer aims before it
 * clicks, as a thumb does.
 *
 * THE RULE. Once the notice is on screen, or the member has scrolled past it,
 * it never gets shorter, so nothing below it moves. Only while it is still
 * below the screen, where nothing in view can move, does it take each phase's
 * own height. It may always GROW: a longer message needs the room.
 */
export function holdsNoticeHeight(top: number, viewportHeight: number): boolean {
  return top < viewportHeight;
}

/**
 * Applies holdsNoticeHeight on every phase change, before the browser paints.
 * The `min-height` goes on the element itself: no render depends on it, and
 * React never writes this element's style.
 */
function useHeldHeight(phase: PositionPhase): React.RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null);
  const shown = useRef<number | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    // Hold FIRST, then look. The page must never be laid out with the new,
    // shorter notice unheld, not even for one measurement: whatever reads
    // positions before the next frame (a test's pointer does) takes the last
    // layout the browser computed for the real one.
    if (shown.current !== null) element.style.minHeight = `${String(shown.current)}px`;
    const { top } = element.getBoundingClientRect();
    if (shown.current !== null && holdsNoticeHeight(top, window.innerHeight)) {
      element.setAttribute('data-held', '');
    } else {
      element.style.minHeight = '';
      element.removeAttribute('data-held');
    }
    shown.current = element.getBoundingClientRect().height;
  }, [phase]);
  return ref;
}

/**
 * After a fix the notice is one plain line. While that line is holding the
 * height of the box it replaced, it keeps the box too: the member sees the card
 * they were looking at with new words in it, not a line with a hole under it.
 */
const HELD_BOX =
  'data-[held]:rounded-md data-[held]:border data-[held]:border-line data-[held]:bg-paper-sunk data-[held]:p-3';

/**
 * The status line. Deliberately states the CONSEQUENCE rather than the mechanism
 * — "this will wait for review" is what the contributor needs to decide whether
 * to walk over, and it is also the honest thing to say before they spend effort
 * on a form whose result will be held back.
 *
 * `aria-live` rather than `role="status"`: the thanks line after a submit is
 * the form's one status region, and a second one would make "the status" of
 * the form ambiguous to assistive technology (and to the e2e suite).
 */
export function PositionNotice({
  phase,
  labels,
  onRequest,
}: {
  phase: PositionPhase;
  labels: PositionLabels;
  onRequest: () => void;
}) {
  const held = useHeldHeight(phase);
  const warning = WARNING_PHASES.has(phase);
  const message = {
    idle: labels.idle,
    asking: labels.locating,
    granted: labels.granted,
    denied: labels.denied,
    unavailable: labels.unavailable,
    unsupported: labels.unsupported,
    insecure: labels.insecure,
  }[phase];

  // One stable element whatever the phase: a live region that is swapped for
  // another element is not announced, so only its classes and text change.
  const box =
    phase === 'granted'
      ? HELD_BOX
      : warning
        ? 'rounded-md border border-warning-border bg-warning-bg p-3'
        : 'rounded-md border border-line bg-paper-sunk p-3';

  return (
    <div ref={held} className={`flex flex-col items-start gap-2 ${box}`}>
      <p
        aria-live="polite"
        className={warning ? 'text-caption text-warning' : 'text-caption text-text-muted'}
      >
        {message}
      </p>
      {showsRequestButton(phase) && (
        <Button type="button" variant="secondary" size="sm" onClick={onRequest}>
          {labels.request}
        </Button>
      )}
    </div>
  );
}
