import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * The React that Next vendors must keep a wake-up that lands mid-render.
 *
 * The App Router does not run on our `react-dom`: it runs on the copy inside
 * `next/dist/compiled`. Next 15.5.x vendors 19.2.0-canary-0bdb9206-20250818,
 * and in that build `pingSuspendedRoot` does NOTHING when a suspended promise
 * resolves in the render phase while the render is "suspended with delay" (a
 * transition that keeps the previous screen): it neither restarts the render
 * nor records the ping, and the end of the render then marks the root
 * suspended with nothing left to wake it.
 *
 * How a page gets there: a server action answers with a revalidated tree, which
 * React renders while the answer is still streaming. A chunk that arrives in
 * the one-microtask wait after `use()` suspended is "resolved, not yet parsed";
 * React takes it for pending, subscribes, and the chunk parses and calls back
 * INSIDE that `.then()`. That ping is the one dropped. The form's transition
 * never commits: the button stays disabled on «Изчакайте…», the saved state
 * never shows. It failed 14 of 30 runs of e2e/auth-otp.spec.ts:88 against a
 * production build (2026-12-11), and CI on and off since 2026-11-06.
 *
 * React fixed that branch in facebook/react#36134 (in 19.3: it records the
 * ping, so the root is rendered again), and patches/next@15.5.patch applies
 * the same line to every react-dom build Next ships. This test fails if an
 * install or an upgrade of Next brings the lost wake-up back.
 */

const require = createRequire(import.meta.url);
const COMPILED = path.join(path.dirname(require.resolve('next/package.json')), 'dist', 'compiled');

/** "Suspended with delay, in the render phase: do nothing." Both spellings React builds use. */
const LOST =
  /NoContext &&\s+prepareFreshStack\(root, 0\)|0 === \(executionContext & 2\) && prepareFreshStack\(root, 0\)/;
/** React 19.3: outside a render restart it, inside one remember the ping. */
const KEPT =
  /\?\s+prepareFreshStack\(root, 0\)\s+: \(workInProgressRootPingedLanes \|= pingedLanes\)\s+: \(workInProgressRootPingedLanes \|= pingedLanes\)/;

/** Every react-dom build with a client reconciler in it (they all carry pingSuspendedRoot). */
const builds = ['react-dom', 'react-dom-experimental'].flatMap((channel) =>
  readdirSync(path.join(COMPILED, channel, 'cjs'))
    .filter((name) => name.endsWith('.js'))
    .map((name) => path.join(channel, 'cjs', name))
    .filter((file) => readFileSync(path.join(COMPILED, file), 'utf8').includes('pingCache')),
);

describe('the React inside Next', () => {
  it('is found, the production client build included', () => {
    expect(builds).toContain(path.join('react-dom', 'cjs', 'react-dom-client.production.js'));
    expect(builds).toContain(path.join('react-dom', 'cjs', 'react-dom-client.development.js'));
  });

  it.each(builds)('%s keeps a ping that arrives in the render phase', (file) => {
    const source = readFileSync(path.join(COMPILED, file), 'utf8');
    expect(
      LOST.test(source),
      'the lost wake-up is back: see patches/ and pnpm-workspace.yaml',
    ).toBe(false);
    expect(KEPT.test(source), 'pingSuspendedRoot no longer reads as React 19.3 wrote it').toBe(
      true,
    );
  });
});
