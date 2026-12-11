# SportKarta / Играй Навън — Development Plan v2 (Self-Hosted, Claude Code Desktop App)

Supersedes v1. Changes: **self-hosted stack** (no managed platform dependencies), **GitHub-driven deployment**, workflow adapted to **Claude Code in the Claude desktop app on macOS** (no terminal use by the operator — Claude Code executes all shell work inside sessions).

This file must live in the repo as `docs/ROADMAP.md`. Every Claude Code session reads it.

**Assumptions:** one operator driving Claude Code ~15–20 h/week from the desktop app; one Linux VPS (EU); NGO budget (~€15–25/mo infra); Bulgarian-first product; Sofia + Plovdiv + Varna at launch. Timeline unchanged: ~26 weeks full platform, public map MVP week 6.

---

## 0. Fixed technical decisions (v2)

| Layer | Choice | Why / tradeoff |
|---|---|---|
| App framework | Next.js (App Router) + TypeScript, `output: "standalone"` | SSR for programmatic SEO; standalone output = clean Docker image |
| Database | PostgreSQL 16 + **PostGIS**, self-hosted in Docker | Geospatial is the core domain. You own the data end-to-end |
| ORM | Drizzle + raw SQL for geo | Unchanged from v1 |
| Auth | **better-auth** (self-hosted): email OTP + optional Google OAuth | No auth vendor; schema lives in your Postgres. Google login is optional and can be disabled for zero external identity deps |
| File storage | Local Docker volume + `sharp` processing, storage adapter interface | No S3 vendor. Adapter keeps a later MinIO/S3 move trivial |
| Jobs/queue | **pg-boss** (Postgres-backed) + worker process in compose | Reminders, digests, imports — no Redis, one database to operate |
| Map tiles | **Protomaps** `.pmtiles` (Bulgaria extract), self-served + MapLibre GL | Fully self-hosted vector basemap — zero tile-service dependency, fast, tiny ops cost |
| Email | SMTP via env (commodity protocol, provider-agnostic) | See "external surface" below — deliverability is the one place pure self-hosting punishes you |
| Analytics | **Umami** self-hosted (compose service) | Cookieless, GDPR-clean |
| Errors | **GlitchTip** self-hosted (Sentry-compatible SDKs) | Lightweight alternative to self-hosted Sentry |
| Reverse proxy / TLS | **Caddy** in compose | Automatic Let's Encrypt, dead-simple config |
| Hosting | One Linux VPS (e.g., Hetzner CX/CAX, EU) running Docker Compose | Full control, EU data residency (a real asset in ММС conversations) |
| Deployment | **GitHub Actions → build image → GHCR → SSH deploy step → `docker compose up -d`** on the VPS | Push to `main` = deploy. All server operations run from CI, never from the operator's terminal |
| CI | GitHub Actions: typecheck, lint, unit, Playwright vs preview compose | Unchanged in spirit |
| Local dev | Docker Desktop (or OrbStack) on the Mac; Claude Code runs everything via compose | One-time GUI install by the operator; after that Claude Code drives it |
| Repo/GitHub auth | **GitHub Desktop** app for one-time sign-in + publish | Populates macOS keychain git credentials so Claude Code's `git push` works with no terminal auth dance and no tokens pasted into sessions |
| Mobile | PWA first; native only on Stage 7 evidence | Unchanged |

**Honest external-surface statement (decide once, eyes open).** "No external services" in absolute terms is impossible; here is the residual surface: GitHub (repo + CI — you asked for it), the VPS provider (rented hardware, not a SaaS lock-in; migrate with `docker compose` + backups in an afternoon), Anthropic (Claude Code itself), an SMTP relay for transactional email (swappable commodity; a fully self-hosted mail server is possible but IP-reputation/deliverability pain for OTP codes is real — revisit post-launch if you insist), and optionally Google (only if Google login stays enabled). Everything else — DB, auth, storage, tiles, analytics, errors, jobs — runs on your box.

**Legal constants (still binding; ONE amendment — see below):** ODbL attribution for OSM-derived data everywhere; open publication of the combined dataset; GDPR/ЗЗЛД: DOB derived-then-discarded, no PII in logs/exports, photos of facilities not people, cookieless analytics.

**Amended 2026-07-25 (operator decision): "minors never on individual public leaderboards" is WITHDRAWN.** Minors are treated as adults: migration `0020_minors_as_adults` dropped the `users_minor_profile_not_public` CHECK and the `is_minor` predicate from `leaderboard_eligible_members`, and the same commit removed the read-path and application guards. The remaining gate on any public individual exposure is CONSENT — the member's own opt-in, default private — which is unchanged and still enforced in the view. `is_minor` is still derived and the DOB still discarded; the flag now gates nothing. Three things the operator should note as follow-ups rather than assumptions: (a) the profile and leaderboard copy no longer promise an age-based exclusion, and the privacy page's `accountsBody` now says the age category restricts nothing (it never claimed an exclusion, so nothing there was retracted); (b) consent from a child is a guardian's to give under ЗЗЛД/GDPR Art 8 — a question for the lawyer item in the MANUAL STEPS, not for the schema; (c) `is_minor` now has no consumer, so the DOB question survives only for a possible future youth figure in the ММС annex (`lib/src/reports/grant.ts`) — if the operator does not want that figure, the honest next step is to stop asking for the date at all rather than keep collecting it. Municipality accountability = data + methodology, provenance on every record. Self-hosting on an EU VPS strengthens the data-sovereignty story — use it in ministry conversations.

---

## 1. Claude Code operating model (desktop app)

**Where work happens.** All development runs inside Claude Code sessions in the desktop app's Code tab, pointed at the local repo folder. The operator never opens Terminal: git, docker, pnpm, migrations — Claude Code executes them via its own shell inside the session. Manual operator actions are limited to GUI apps (Finder, GitHub Desktop, Docker Desktop, browser dashboards) and are listed explicitly at the end of any session that needs them.

**Sessions.** One prompt = one session. Start a **new session** per prompt (the app equivalent of `/clear`). Set the session model to **Fable 5** for architecture, geospatial logic, and security-sensitive work; a faster model is acceptable for mechanical batch work (translations, boilerplate). Every build prompt enforces *plan first → operator approves → implement*; if the app's plan mode toggle is available, use it, but the textual contract in each prompt is the binding mechanism.

**Project config is file-based and identical to terminal Claude Code** — CLAUDE.md, `.claude/settings.json` (permissions), `.claude/hooks`, `.claude/agents/*` all live in the repo and work the same in the app. Session 0.2 creates them.

**CLAUDE.md skeleton (Session 0.1 creates, every stage-close updates):**
```markdown
# SportKarta
NGO platform: national map of free public sports facilities in Bulgaria
+ pickup sessions + gamified sports passport. Bulgarian-first (bg default).
Self-hosted stack. Operator works ONLY through Claude Code desktop app —
never instruct them to run terminal commands; run them yourself, and put
GUI-only steps (Finder, GitHub Desktop, browser) in a MANUAL STEPS list.

## Commands (run them yourself)
- pnpm dev / build / lint / typecheck / test / test:e2e
- docker compose -f compose.dev.yml up -d   (local Postgres+PostGIS, Umami, GlitchTip)
- pnpm db:migrate / db:seed / import:osm

## Architecture
- Next.js App Router standalone; server components default
- Drizzle schema in /db/schema; geospatial = raw SQL in /db/geo
- EPSG:4326 everywhere; geometry(Point,4326); GIST indexes mandatory
- better-auth for auth; pg-boss for jobs (worker in /apps/worker)
- Storage adapter interface in /lib/storage (local-volume impl)
- Tiles: self-served pmtiles at /tiles; MapLibre style in /apps/web/map
- i18n: next-intl; NEVER hardcode UI strings; bg source of truth

## Rules
- Provenance on every facility record; crowd-verified fields never
  overwritten by imports (merge policy: crowd > municipal > osm)
- OSM/Protomaps attribution on every map view and export
- No PII in logs; no identifiable people in photos
- Public individual exposure requires the member's own opt-in (age is not a
  condition — the minors exclusion was withdrawn 2026-07-25, migration 0020)
- Migrations forward-only, reviewed by db-migration-reviewer subagent
- Deploys happen ONLY via GitHub Actions on main — never deploy from a session
```

**Permissions (`.claude/settings.json`).** Allow without prompting: pnpm lint/typecheck/test/build, git status/diff/log/add/commit/push, docker compose against `compose.dev.yml`. Require approval: migrations against non-local DATABASE_URL, `docker` against prod compose file, `rm -rf`, reading `.env*`. Prod credentials exist only as GitHub Actions secrets and on the VPS — never inside sessions.

**Hooks.** PostToolUse (Edit/Write on `*.ts,*.tsx`) → typecheck + lint --fix. Pre-commit → unit tests on changed packages. SessionStart → print branch + first unchecked ROADMAP item.

**Subagents.** Same four as v1: `code-reviewer` (adversarial: authz, PII, SRID/GIST correctness, i18n misses), `db-migration-reviewer`, `osm-data-auditor`, `test-writer`.

**Automation without a terminal.** Anything v1 ran headless (`claude -p`) becomes either (a) a scheduled GitHub Actions workflow, or (b) a recurring paste-prompt run in the app (default for the weekly QA). CI is the operator's remote hands: deploys, scheduled jobs, and backup verification all run from Actions.

---

## 2. Stage 0 — Foundation (Week 0–1)

**Goal:** repo on GitHub, local dev running in Docker, CI/CD to the VPS, Claude Code operating model live — with zero operator terminal use.

Operator GUI prerequisites (one-time): install Docker Desktop (or OrbStack), install GitHub Desktop and sign in, create the empty `sportkarta` repo on github.com, create the VPS in the provider's web console using the cloud-init file Session 0.3 generates.

Sessions: 0.0 repo bootstrap (git init, docs/ROADMAP.md in place, first commit, publish via GitHub Desktop) → 0.1 scaffold + CLAUDE.md → 0.2 permissions/hooks/subagents → 0.3 compose stack + cloud-init + CI/CD pipeline.

**DoD:** push to `main` auto-deploys to the VPS over HTTPS (Caddy cert live); `compose.dev.yml` runs locally; a PostGIS `ST_DWithin` smoke query passes in both environments; hooks fire; code-reviewer reviews a test PR.

---

## 3. Stage 1 — Data foundation (Weeks 1–3)

Unchanged in substance from v1 — schema, OSM import, boundaries, admin panel — with these v2 specifics: photos go through the storage adapter to the local volume; import runs as a pg-boss job invocable from the admin UI (so re-imports never need a terminal); Geofabrik `bulgaria-latest.osm.pbf` download is cached on the VPS volume.

Tables: `facilities` (geom Point 4326, sport_types[], surface, lighting nullable, covered, access enum, status enum, municipality FK, quarter, source enum osm|municipal|crowd, osm_type+osm_id unique-partial, attrs jsonb) with GIST; `municipalities` (EKATTE, MultiPolygon); `facility_photos`; append-only `facility_edits` audit; `sources`. Merge policy as code + property tests: crowd > municipal > osm, field-level, every change audited.

**Gates:** operator approves the tag-mapping table and the dry-run import report before first live import. Audit sample mismatch <2%. National facility count sanity-checked (≥~5,000 expected; investigate the filter if far below).

---

## 4. Stage 2 — Public map MVP (Weeks 3–6) → public launch

Unchanged in substance: MapLibre map (self-served pmtiles) with clustering/filters/URL state; facility pages with transliterated stable slugs + schema.org; anonymous problem-report flow (honeypot + rate limit, EXIF-stripped photos to moderation); programmatic SEO pages `/igrishta/{city}/{quarter|sport}` with thin-content guard, sitemap, hreflang; `/statistika` + `/api/stats` with reconciliation tests and the reproducible launch press-stats report; PWA + privacy page + Umami + GlitchTip.

**Launch gate:** Lighthouse mobile ≥90 on map + facility page; Playwright flows green; stats reconcile; i18n completeness gate green; go/no-go checklist written with measured values, failures stated plainly.

---

## 5. Stage 3 — Accounts, ambassadors, condition layer (Weeks 6–9)

better-auth (email OTP + optional Google); `is_minor` derived from DOB then DOB discarded (test proves it never persists); GDPR self-service deletion with contribution anonymization. Contribution flows (add/verify/condition-report) writing through `facility_edits`; idempotent `points_ledger`. Ambassador role, municipality-scoped moderation with authz proven in tests; moderation SLA dashboard; batch pre-screen runs as a recurring in-app session prompt (assistive flags only, human decides). Municipality accountability pages + embeddable aggregate-only widget.

- [x] **3.1 Accounts, profiles, roles, erasure** — better-auth self-hosted in our Postgres (migration `0005_auth_profiles`); email OTP through the new `Mailer` abstraction (`lib/src/email`); Google behind `AUTH_GOOGLE_ENABLED`, shipped disabled. Minimal profile (display name, home city, `is_minor`); DOB derived then discarded, proven by `apps/web/tests/dob-not-persisted.test.ts`. Stage 1 `ADMIN_TOKENS` replaced by real roles (`user < ambassador < moderator < admin`, bootstrapped from `ADMIN_EMAILS`). GDPR erasure removes the profile, anonymises contributions to "бивш потребител", and leaves the append-only audit trail intact (`db/src/auth-erasure.test.ts`, `apps/web/e2e/auth-otp.spec.ts`).
- [x] **3.2 Contribution flows + points** — authenticated add (photo required, geolocated pin with manual adjust, 30 m duplicate guard, lands `needs_verification`/`source=crowd`), structured verify checklist, and condition reports (`отлично|добро|лошо|неизползваемо` + closed tag vocabulary + optional photo) — all writing through `facility_edits` with the account id as `actor` (migration `0006_contributions_points`). "It is gone" files a moderation report rather than deleting, and earns nothing. `points_ledger` is append-only and idempotency-keyed: one award per facility added, per person per facility verified, per person per facility per Sofia day for conditions, proven under concurrency and random retry interleavings in `db/src/points-ledger.test.ts`. Earning only — no spending mechanics — and no leaderboard, so the minors rule stays intact.
- [x] **3.3 Ambassadors + moderation v2** — roles collapse to `user | ambassador | admin` (`moderator` retired and CHECK-forbidden, migration `0007_ambassadors_moderation`). Ambassadors moderate photos, reports and crowd `needs_verification` facilities **only in the municipalities granted to them**, and the scope lives in the SQL: every mutation joins `ambassador_municipalities`, so an out-of-scope decision updates zero rows even with the application bypassed — proven at the query layer in `db/src/moderation-authz.test.ts`. Every decision lands in the append-only `moderation_decisions` log (opaque actor id, scope frozen at decision time, `queued_at` for SLA). Admin screen at `/admin/ambasadori` grants/revokes role and municipalities and shows per-ambassador activity; the moderation screen gains median time-to-decision, queue depth and oldest-waiting. Weekly assistive pre-screen: `docs/prompts/moderation-prescreen.md` + `pnpm mod:queue` (read-only) and `pnpm mod:flag` (writes `moderation_flags` and nothing else) — flags only, a human decides.
- [x] **3.4 Municipality accountability pages + embeddable aggregate-only widget** — `/obshtina/[city]` publishes coverage (per 10 000 residents, ranked only among municipalities that HAVE an NSI population figure — the rest get "n/a" and are left out, never estimated), data quality, the public's own condition reports, provenance, and time-to-decision on problem reports. That last number **measures us, not the municipality**, and the page says so in as many words: publishing a responsiveness metric that quietly blames a mayor's office for our own moderation backlog loses the argument the first time somebody checks. Every figure uses the public map's visibility rule (`status <> 'gone' AND slug IS NOT NULL`), so a municipality can count the pins on `/igrishta/[city]` and get the same number — a metric nobody can reconcile is a metric nobody believes. **Aggregate-only is a property of the TYPE, not of the page**: `MunicipalityAccountability` has no field that can hold a person, and the gate has two stages that only work together — the test fixture is annotated with the interface, so adding `topContributor: string` breaks `typecheck` until it is added to the fixture, at which point the shape test fails because it is a string outside the six place-identifying fields. Contributor *counts* are k-suppressed below 5 (null means "1..4", so no second boolean field needs an exception carved for it). The widget is a **route handler, not a page**, deliberately: pages under `[locale]` inherit the layout that registers a service worker and loads Umami and GlitchTip, and embedding us must not make a municipality's visitors subject to our telemetry when there is no consent banner inside an iframe. It serves a self-contained document with `script-src 'none'`, no cookie, no external request, inline CSS, and ODbL attribution rendered unconditionally; `?format=json` returns the same payload CORS-open. Adding one frameable surface meant denying the rest, so `next.config.ts` now sets `X-Frame-Options: DENY` + `frame-ancestors 'none'` everywhere except `/api/widget` — via a negative lookahead rather than rule ordering, because which CSP survives two overlapping `source` entries is not a thing to leave to precedence. `e2e/accountability.spec.ts` asserts the envelope a unit test cannot see: the deny is present on the page, absent on the widget, and no `Set-Cookie` on either.

---

## 6. Stage 4 — Play layer (Weeks 9–14)

Sessions schema with RRULE recurrence, rolling 8-week occurrence materialization via pg-boss, Europe/Sofia DST property tests (non-negotiable); RSVP/waitlist, tokened iCal, idempotent T-24h/T-2h reminder emails through the SMTP abstraction; organizer tools with signed expiring QR check-in; weekly city digest page + opt-in email; admin bulk-create for the сдружение's official slots; results v1 with CSV import. No timing hardware.

- [x] **4.1 Sessions schema + recurrence engine** — schema and logic only, no UI (migration `0008_play_sessions`; tables are `play_session*` because better-auth owns `sessions`). A session is scheduled in **wall clock** time: `starts_at_local` is `timestamp` without time zone and the RRULE is expanded in pure civil arithmetic (`lib/src/recurrence`), so a weekly 18:00 session is 18:00 in January and in July while the UTC instant moves. The rule grammar is a deliberate subset — `FREQ=DAILY|WEEKLY`, `INTERVAL`, `BYDAY` (weekly only), `COUNT` xor `UNTIL`, `WKST=MO` — rejected at parse time *and* by CHECK constraints, so no writer can store a rule the engine cannot expand. DST policy is explicit and recorded per occurrence in `dst_resolution`: the vanished March hour shifts forward (`gap_shifted`), the repeated October hour takes the earlier instant (`fold_first`). Property tests discover every Bulgarian transition 2020–2035 from the tz database rather than hardcoding dates (`lib/src/recurrence/dst.test.ts`), and a trigger cross-checks every materialized row against PostgreSQL's own tzdata. Occurrences are written **only** by the `session.materialize` pg-boss job over a rolling 8-week window, idempotent via `INSERT … ON CONFLICT DO NOTHING` on `(session_id, starts_at)`. RSVP stores **order only** — an arrival ticket per row, position from `row_number()`, going/waitlisted derived in `play_session_rsvp_positions` — so over-booking is impossible (no counter to race on) and a withdrawal promotes the next person with no code running (`db/src/sessions-waitlist.test.ts`). Cancelling a series cancels its *future* occurrences only; the past is never rewritten. Erasing an organiser nulls `organizer_id` and a trigger cancels the series, preserving other people's attendance — and nothing here can block a `DELETE FROM users`. Cancellation notification is stubbed to the `session.notify` queue (counts, never addresses) for 4.2.
- [x] **4.2 RSVP notifications, tokened iCal, T-24h/T-2h reminder emails** — migration `0013_session_notifications`. **The reminder job does not ask "starting in 24 h ± 5 min"**; it asks "starting within the lead time and NOT YET TOLD", against the `play_session_notifications` ledger. The window query mails *nobody at all* for any session whose window the job slept through — a deploy, a restart, a slow queue — and leaves no evidence that it did not; the ledger version is self-healing after downtime and cannot double-send however often it runs. The ledger carries **two partial unique keys**, and the db-migration-reviewer is why: three of the six kinds are re-entrant, because 4.1 lets a member withdraw and re-join for a fresh arrival ticket. Under one flat key, somebody who withdrew, re-joined the waitlist and was let back in would **never be told they were in** — silently, with the ledger insisting they had been. So RSVP-scoped kinds key on the ticket and occurrence-scoped kinds key on NULL, bound by a CHECK; keying reminders by ticket would instead re-send "24 hours to go" to anyone who re-joined. The same review caught a **lock-order inversion**: FKs on `users` before the `account_deletions` block deadlocks against `apps/web/lib/account-deletion.ts`, and `deadlock_timeout` (1 s) fires before `lock_timeout` (3 s), so a deploy overlapping a GDPR erasure aborts one of them — 0012's ordering is now restored and stated in the header. Promotion has **no event to hook** (4.1 promotes by arithmetic, with no code running), so `withdraw` diffs who was going either side of the update inside one transaction; concurrent withdrawals may compute overlapping sets and that is deliberately unlocked, because the ledger dedupes the send. **Nothing is sent from a request**: actions enqueue `session.notify` with occurrence ids and ACCOUNT ids — never an address, since a job row outlives the account it names — and the worker resolves the inbox at send time, claiming the ledger inside the transaction, before the SMTP handoff. iCal (`lib/src/ical`) emits **UTC instants and no VTIMEZONE at all**: a hand-written Europe/Sofia VTIMEZONE would be a second copy of the DST rules 4.1 went to such lengths to have exactly one of. Folding is at 75 **octets** over whole code points — Bulgarian is two bytes a letter, so a character-counting folder emits over-long lines and a naive byte-counting one puts mojibake in the middle of every session title, and neither failure throws anywhere. Cancelled occurrences stay in the feed as `STATUS:CANCELLED` with a bumped `SEQUENCE`, because a client that merely stops seeing an event may keep showing it. The feed token is a **credential** (a calendar client cannot sign in): one row per member so rotation kills every copy of the old URL at once, `private, no-store`, `noindex`, a flat 404 for unknown *and* malformed tokens, and a CHECK that it is not the account id — better-auth ids match the shape rule, so without it a regression would hand a live session subject to every calendar server that polls us. The new public session page names the organiser and **no attendee at all**: 0008 left that to the UI, and a public page naming people next to a place and a recurring time publishes where they reliably are on a Tuesday.
- [x] **4.3 Organizer tools + signed expiring QR check-in** — completed in two halves: the signed expiring QR shipped inside 5.4 (it could not be demonstrated without it), and the rest — the roster/manual check-in deck and per-occurrence organiser controls — shipped 2026-07-25. **The roster is the one sanctioned crossing of the no-names line**: `play_session_rsvp_positions` deliberately carries no display name, the public occurrence page shows counts only, and `apps/web/lib/sessions/roster.ts` joins the view to `users` ONLY behind the same organiser-or-admin SQL gate the QR screen uses — display names and nothing else (no email, no role, and deliberately no minor flag: marking which attendee is a child on a screen held up in a park would disclose exactly what the minors rules protect). QR walk-ins — checked in, never RSVPed — get their own section, because attendance is a fact wherever it came from. Manual check-in reuses `checkIn(method:'organizer')`: a vouch, recorded, NEVER scored (the 0014 CHECK, not code), `recorded_by` names the voucher, idempotent under a double tap — **and hardened by this stage's code review**: the reviewer showed the organiser gate alone let an organiser fabricate an attendance row for ANY account id in the system, rows that flow unfiltered into the named person's passport history, streaks and retroactively-awarded badges. A vouch may now name only a member holding an active RSVP on the occurrence (`not_attending` otherwise, decided in the same context statement), which also converts the stale-roster-row-for-an-erased-account 500 into a clean refusal. The check-in window is one shared SQL fragment (`checkinWindowSql`) embedded by both `checkIn` and the roster gate, so the deck's buttons and the domain function cannot drift apart. **The deck never offers a button the domain function would refuse**: it asks the DATABASE's clock the same window question `checkIn` asks (`checkin_open` via `make_interval`/`now()` in the gate query), hides the buttons outside the window and says when check-in opens — found live, when a button on a 2027 fixture failed silently. The occurrence page's organiser box (organiser only — an admin uses the gated pages directly) links the deck and the QR screen and wires the two cancellation functions 4.2 left waiting (`cancelOccurrence`/`cancelSeries`, organiser-or-admin re-authorized in SQL, notice deduped by the 0013 ledger) behind `ConfirmButton`, fire-and-forget like every admin one-click op — the re-rendered page is the feedback. Roster deck matches the QR screen's envelope: self-gated 404 for outsiders, no AppShell, `<meta refresh>` instead of client JS so QR redemptions surface while the phone sits on a bench. Tests: `apps/web/tests/roster.test.ts` (statement level: the gate is asked of the database, nothing is read past a refusal), `db/src/sessions-roster.test.ts` (real Postgres: queue order + names, walk-in anti-join, the only-qr-scores CHECK, double-tap idempotency). Verified live in the browser as the audit organiser: mark-present wrote `method='organizer', scored=false, recorded_by=<organiser>`; cancel-occurrence set `cancelled/occurrence` and left the series scheduled. Deliberately NOT built: member-facing session creation/editing UI — `createSession`/`updateSession` sit ready in `apps/web/lib/sessions/sessions.ts`. **Operator decision (2026-07-25): members WILL be able to create sessions, gated behind an achievement threshold** — tracked as 4.7 below.
- [ ] 4.7 Member session creation behind an achievement gate — operator decision 2026-07-25: an ordinary member unlocks "create a session" only once certain achievements are reached (threshold TBD — candidates: a badge from the `lib/src/badges` catalogue, a points floor in `points_ledger`, or N verified contributions; the badge fold is the natural gate since badges are already derived, retroactive and config-driven). The domain functions exist (`createSession`/`updateSession` in `apps/web/lib/sessions/sessions.ts`); the work is the gate predicate, the create/edit UI (rrule subset editor), and the i18n. Deferred by the operator — "we will fix this a bit later".
- [x] **4.4 Weekly city page + opt-in digest email** — `/sedmitsata/[city]` and the Monday email are the **same query**, `weeklyDigest` in `@sportkarta/db`, so what a member reads in the mail is what they find when they follow the link (`apps/web/tests/digest.test.ts` asserts it rather than documenting it). The week is a Sofia wall-clock Monday→Monday, so the DST weeks are 167/169 h and still start at midnight. Opt-in is signed-in members only, per city, and one-click unsubscribe works **without a session** — but the GET only renders a confirm button, because Safe Links and Proofpoint fetch every URL in an inbound mail and a destructive GET would unsubscribe exactly the people whose employer protects them. Sending is idempotent through `digest_sends` (claim inside the transaction, before the send), so a retry or a second worker cannot mail anyone twice; scheduled `0 8 * * 1` with `tz: 'Europe/Sofia'` so the send time does not drift twice a year. Logs are counts and error *categories* — never an address, since an SMTP rejection embeds the recipient in its message.
- [x] **4.5 Admin bulk-create** — `/admin/sesii`, `requireRole('admin')` on the page and every action. The primary path is the real task: describe one slot, filter the facility list, tick, submit once. The CSV path adds column mapping (auto-guessed from Bulgarian or English headers) and a validation preview. **Valid rows commit, invalid rows are skipped and listed with a row number and reason** — a 200-row file with three typos creates 197 sessions instead of being rejected. A file with an unterminated quote is refused outright, because the rows it can see are not the rows in the file.
- [x] **4.6 Results v1 + CSV import** — one row per participant or side (`play_session_results`, migration `0009_digest_results`), covering a football scoreline and a 5 km run with one shape. **NO TIMING HARDWARE**, stated in the migration header, the column comment and the admin screen: no device id, no chip/gun/net time, no timing-system import, and `score` is text an organiser typed. Erasing a participant anonymises the row rather than deleting it — a result is a fact about a game other people played in too — which is why "a result identifies somebody" is a BEFORE INSERT trigger and not a CHECK (as a CHECK, the `ON DELETE SET NULL` would abort `DELETE FROM users` forever). Re-saving never destroys those anonymised rows and never writes a member's name into the free-text label.

---

## 7. Stage 5 — Спортен паспорт (Weeks 14–18)

Passport profile, declarative badge engine (config, not schema changes), DST-correct streaks; leaderboards with minor protection enforced at the query layer and attacked in tests; challenges as config with admin CRUD and a full staged demo campaign; QR/geofence-verified scoring, proportionate anti-abuse.

- [x] **5.1 Passport profile + declarative badges + DST-correct streaks** — badges are **derived, not granted**: the database contributes one flat `PassportEvent` stream (points_ledger + play_session_checkins) and every rule is a pure fold over it in `lib/src/badges`. That is what makes "config, not schema changes" true a year from now — migration `0010_passport` contains no badges table, no badge enum and no threshold column, so a new badge is one entry in `catalog.ts` plus two i18n keys. Because the fold walks history rather than watching for new events, a badge added later is awarded **retroactively with the date it would really have been earned**; `user_badges` exists only to record whether the member has been *told*, and is never read to decide whether a badge is held. Ten launch badges, six contribution and four participation. Contribution rules count **awarded ledger rows**, so Stage 3.2's idempotency keys are the anti-farming layer for free. Streaks are consecutive **civil** Sofia days and Monday-start weeks: the two DST days are 23 h and 25 h long, so every successor is `addDays` on a wall clock and no instant is ever added to — property-tested against every Bulgarian transition 2020–2035 discovered from the tz database, not hardcoded (`lib/src/badges/streaks.test.ts`). The public passport at `/pasport/<handle>` is **opt-in, minor-locked and aggregate-only**: badges dated to a month, totals and streak lengths, never a facility, a day or a time, because a public page tying a named person to a place and a moment publishes where they reliably are. `users_minor_profile_not_public` is written as an allowlist so a future visibility value stays forbidden until deliberately permitted, and the handle is random rather than the account id, which is the better-auth session subject. noindex and absent from the sitemap — "public" means "anyone I send the link to", not "indexed against your name forever".
- [x] **5.2 Leaderboards (national, per city, per sport) with minor protection at the query layer** — the operator resolved the Stage 3.2 tension: leaderboards ship, and CLAUDE.md now says so. Who may appear is defined **once**, in the `leaderboard_eligible_members` view (migration `0011_leaderboard`), and every ranking joins that view instead of `users` — so the national, per-city and per-sport boards cannot disagree about the rule, and the fourth slice somebody adds next year inherits it without its author knowing the rule exists. Two conditions: **not a minor** (the binding legal constant — and 0010's CHECK already makes a public minor unconstructible, so the protection is two independent layers, which `db/src/leaderboard-authz.test.ts` proves by trying and failing to build the dangerous fixture), and **has opted their passport public** — appearing on a ranked public list publishes a name next to an activity level, and members who joined before this existed never agreed to that, so the board is a ranked index of passports people chose to publish rather than a census of the membership. Ranked on `points_ledger`, whose idempotency keys were designed not to be gameable before anything ranked them; check-ins are deliberately **not** ranked, being self-attested until 4.3's signed QR exists. Ties share a rank. All-time and current-Sofia-month periods. noindex, like the passports it links to — indexing it would undo 0010.
- [x] **5.3 Campaign engine: config-driven scoring, admin CRUD, frozen close-out** — "campaigns as config" and "admin CRUD" only reconcile if you are precise about which part is config. A campaign is a **row** (an admin creates one from a browser without a deploy); what stays config is its **`rules` JSONB document**, validated against a closed grammar in `lib/src/campaigns` and compiled to one weighted SQL aggregate in `db/src/campaigns.ts`. Creating a campaign is a form; inventing a new *kind* of scoring is a grammar change with a deploy and a test. Date-bounded in **civil** Sofia time (`ends_on` inclusive as authored, exclusive as compiled — that off-by-one silently discards the last and busiest day), scoped national/city/quarter with coherence CHECK-enforced, weighted over ledger + check-in events, with a **per-day cap** — the first feature where gaming the ledger wins a *prize*, so the cap and the ledger's existing idempotency keys are the anti-abuse layer. Two board types: `individual` names only adults with a public passport, while `city` names nobody and therefore **counts everyone including minors**, with municipalities under `CITY_BOARD_MIN_MEMBERS` suppressed (a city row backed by one person is that person's score wearing a city's name). Scoring always counts everyone and only *display* is gated, so a member who never opted in can still win; the admin board shows real names because somebody has to hand over the prize. **Closing FREEZES the standings** into `campaign_results` — a results page that recomputes changes after prizes are announced — but freezes *no display name*: identity resolves live through the 0011 view, so an erased or newly-private member keeps their placing and loses their name. Migration `0012_campaigns`; `campaigns_rules_shaped` is written with `CASE` rather than `AND` because `TRUE AND NULL` is NULL and **a CHECK passes on NULL**, so the obvious conjunction would have accepted `{}` and a misspelled key.
- [x] **5.4 QR/geofence-verified scoring + proportionate anti-abuse** — migration `0014_qr_checkin`. **The honest statement first, because a dishonest one here would be worse than the feature:** the QR token proves somebody could read the organiser's screen in the last two minutes, not who; the geofence uses coordinates the BROWSER supplied, which anyone determined can fake in a minute. Neither is proof, and `lib/sessions/checkin.ts` says so in as many words. What they are is a *cost* — to farm attendance you must obtain a fresh token every two minutes from a session you are not at and lie about your location, for two points, capped at three a day. That is the whole of "proportionate"; the alternatives (a device id, background location, a photo) all collect far more about children than the problem justifies. **`distance_m`, never coordinates**: the browser's reading lives for one SQL statement, is compared against a facility location we already publish, and only the metres are stored — storing lat/lon would build a record of where named children stand on Tuesday evenings, and `db/src/checkin-scoring.test.ts` asserts against `information_schema` that no column could hold one. **Only a QR check-in may score, as a CHECK** (`play_session_checkins_only_qr_scores`): Stage 5.2 ranked points and not check-ins precisely because check-ins were self-attested, and this keeps that true now that some of them are not — `self` is a button somebody tapped, `organizer` is somebody vouching, both are recorded and neither is evidence. The token is **windowed, not timestamped** (`floor(now/60s)`), so the QR is stable under a camera, verification needs no issued-token table, and replay decays by arithmetic rather than revocation; the signature is checked BEFORE the clock and with `timingSafeEqual`, so expiry is not an oracle, and every failure — forged, expired, wrong session, no secret — reads identically to the member. Its separator is `~` rather than `.`, because `middleware.ts` skips any path containing a dot and a dotted token would silently 404. **Nothing on the anti-abuse list refuses a check-in**: attendance is a fact and is always recorded, only the payment stops — an anti-abuse rule that can wrongly erase a child's attendance is worse than one that can wrongly decline two points, and only the second has an appeal path. The organiser screen carries **no client JavaScript** (server-rendered SVG + `<meta http-equiv="refresh">` timed to the window end), because a React interval dies when a phone sleeps or park wifi eats the bundle. `CHECKIN_TOKEN_SECRET` unset or under 32 characters disables QR check-in entirely rather than accepting anything.
  - **From the db-migration-reviewer, and each one changed the code:** (1) the `distance_m` upper bound could *refuse a check-in* — a desktop browser falling back to an IP-derived fix is a continent from Sofia, which would have raised SQLSTATE 23514, aborted the transaction and recorded no attendance at all, directly contradicting the invariant the stage rests on; the writer now clamps with `least(…)` so a constraint never decides whether somebody's attendance exists. (2) The header's GDPR argument was *wrong on its facts* — `qr_has_no_recorder` does name `recorded_by`, which is `ON DELETE SET NULL`, so erasing an organiser DOES re-evaluate all four CHECKs; it is safe only because the predicate is **monotone** under that update, and the header now says so, with an explicit warning that tightening it into the obvious equivalence would abort `DELETE FROM users` forever. (3) The locking claim was false: `ADD CONSTRAINT` takes ACCESS EXCLUSIVE on a table the erasure path both reads and cascades into. (4) The "two migrations" enum rule 0013 recorded does not hold — `drizzle-kit migrate` wraps *all pending* migrations in one transaction, and a from-scratch database permits the new value, so the mistake would be green in CI and `db:reset` and fail only in production; the real rule is a separate `db:migrate` **invocation**, corrected in both headers. (5) `db/src/campaigns.ts` scored `session_checkin` with no method filter, so a self-attested tap already counted toward a campaign **prize** — now filtered to `method = 'qr'` (on the method, not `scored`: a capped or location-less attendance is still verified attendance).
  - **Also fixed here:** next-intl reads a dot in a key as nesting and rejects the catalogue at *request* time; the i18n parity test flattens with dots and so could never see the difference. `apps/web/tests/i18n.test.ts` now refuses any literal key containing a dot.
  - **Test-suite fix found on the way:** the new property suites tipped `lib`'s already-borderline fast-check tests (the tz-database DST discovery among them) past Vitest's 5 s default when the package runs in parallel — an intermittent failure that trains people to re-run rather than read. `lib/vitest.config.ts` now sets `testTimeout: 30_000` instead of shrinking the properties, since the number of random cases is the value. `foldLine` also stopped allocating a typed array per character.
  - **Still open from 4.3:** the rest of the organiser tooling — a roster/manual check-in deck and per-occurrence organiser controls. The signed expiring QR that 4.3 names is built and shipped here, because 5.4 could not be demonstrated without it.

---

## 8. Stage 6 — Open data & institutions (Weeks 18–22)

Open data portal: documented API + nightly versioned GeoJSON/CSV dumps (ODbL + attribution), keys with soft limits, PII-denylist export tests; embeddable widget hardening; ММС-formatted grant-report exports (Bulgarian field names); quarterly national report generator with query-traceable figures; municipal CSV inbox with mapping/validation/dedupe through the merge policy.

- [x] **6.1 /danni portal: documented API, nightly versioned dumps, free keys, ODbL** — migration `0015_open_data`. **An export is a declared SCHEMA, not a query.** `lib/src/opendata/schema.ts` is a closed catalogue of datasets and fields, and the API, the nightly dump job, the documentation page and the PII denylist all read that one array — so there is no path from a column in the database to a file on the internet that does not pass through it. That indirection is the whole feature: "we tested the exports for personal data" is worth nothing when the test names three endpoints somebody remembered to add, because the fourth endpoint, written in a hurry eighteen months from now, is the one that leaks. The SELECT list is GENERATED from the declared fields, so `SELECT *` is unconstructible and a column cannot be exported without being declared, documented and scanned. The `/danni` field tables render from the same catalogue, which is what makes "a field cannot be exported undocumented" structural rather than a habit — a hand-written docs page is accurate the day it is written and quietly wrong two releases later, which for an API a municipality's dashboard depends on is worse than no documentation.
  - **The denylist is layered, weakest to strongest**, because each layer catches what the one before it cannot: (1) field NAMES may not contain a person-bearing token; (2) neither may their SQL, since `u.email AS contact` passes layer 1; (3) every relation read must be on an ALLOWLIST — the strong one, because 1 and 2 catch names somebody chose while this catches the table whatever its columns are called, **including tables that do not exist yet**; (4) no `jsonb` field, ever, `facilities.attrs` being the reason (an open bag of OSM tags, and OSM tags include `contact:phone`, `contact:email` and `operator` — no field-level review can see inside a jsonb column, so the rule is that the type is not exportable); (5) the facility export must carry the public map's own visibility predicate; (6) and, against the live database, the columns that come back must be EXACTLY the declared ones, which is the assertion no pure test can make. Tokens match on WHOLE TOKENS after splitting on non-alphanumerics, never as substrings — `municipality` contains "ip", and a substring matcher would have rejected the most important column in the dataset while appearing to work perfectly. A test asserts the matcher recognises `uploaded_by`, `organizer_id` and `users.public_handle`, and another asserts the catalogue is non-empty, because **a denylist suite that iterates an empty array is green and worthless**.
  - **The export cannot out-publish the map.** `PUBLIC_FACILITY_PREDICATE` is declared once in the catalogue, compiled once to `publicFacilityVisible`, and `apps/web/lib/public-data.ts` now builds from that same fragment. Two copies would agree on the day they were written and diverge the first time one was edited — and a facility withdrawn from the map that stayed in the nightly CSV is not a rendering bug, it is publishing something we decided not to publish. A live-DB test asks the database directly whether the export's row set is a subset of the map's.
  - **A key raises the limit and nothing else.** The data is ODbL-public and the API answers anonymous callers in full; requiring registration to read public data would be a contradiction institutions notice. So issuing is instant, free and unreviewed, an unrecognised or revoked key falls through to the anonymous budget rather than 401ing (a revoked key must not stop somebody receiving what they could have had with no key at all), and `api_keys_hash_is_sha256_hex` pins the hash column to 64 hex characters — a shape an issued key (43 base64url chars, `-` and `_` among them) **cannot satisfy**, so storing the plaintext is a constraint violation rather than a code review. Header-only `Authorization: Bearer`: no `?api_key=`, because a credential in a query string lands in every proxy log and Referer along the way; and **no session cookie**, because these responses are `Access-Control-Allow-Origin: *` and a CORS-open endpoint that honours a cookie is a CSRF surface. There is deliberately **NO request log** — an access log for this API would be a standing record of which municipality's data an identified account keeps asking about, more sensitive than anything it protects — so rate limiting is in-memory, per process, and allowed to forget.
  - **"Soft" is four properties, not a big number:** RateLimit headers on EVERY response so a client can slow down before being refused; 429 with `Retry-After` and a pointer to the bulk dump, never a ban and never an automatic revocation; **the dumps are not rate limited at all**, because the right answer to 4 000 requests an hour is the whole dataset in one file and metering the exit would leave a determined consumer no legitimate path; and it **fails open**, since an open-data API going dark because a counter threw is worse than serving too much.
  - **Dumps are versioned by civil Sofia date in the PATH**, never overwritten in place, and the `opendata_dumps` row is written only after the file is complete and hashed — the table is the index, the file is the artifact, and a directory listing would also show a half-written file mid-run. The download route serves the storage key **from the row**, so traversal is not merely blocked but unexpressible and a leftover file that was never recorded is unreachable. **Found by running the job twice and diffing:** the CSVs matched across runs and the GeoJSON did not, because it embeds `generated_at` — which breaks the `Cache-Control: immutable` on every dump URL, leaving caches serving bytes whose checksum no longer matched the manifest, invisibly. Artifacts are now stamped with the VERSION rather than the wall clock, and a regression test pins it.
  - **CSV carries no in-band attribution, deliberately.** A `# © OpenStreetMap contributors` line above the header is not CSV, and every parser that meets one either fails or reads the licence as a column name; an unparseable file with a licence inside is worse for compliance than a clean file with the licence beside it, because nobody redistributes the first. So attribution travels as `Link: rel="license"` + `X-License` + `X-Attribution` on every response, as members of every GeoJSON/JSON body, and as a `LICENSE.txt` in every dump version. The writing itself reuses `lib/src/csv.ts` (already RFC 4180 and already formula-safe, its own header naming Stage 6 as a caller) rather than a second quoter that would eventually diverge — with the coupling stated, since it treats a leading `-` as a formula leader and that is safe only because no numeric field in the catalogue can be negative.
  - **Deploy change this forced:** `apps/worker` had no `uploads` volume and no `STORAGE_DIR`, so the job would have written dumps into a container filesystem that vanishes on the next deploy — silently, since the job would report success and only the download route would 404. Both are now set in `deploy/compose.prod.yml`.
  - ~~Still open in Stage 6: widget hardening~~ — **closed 2026-07-25.** The widget's design guarantees (no script, no cookie, aggregate-only type) were already structural; what was missing was OPERATIONAL: the advertised `s-maxage` was a wish, because Caddy is a plain proxy and caches nothing, so every visitor of every embedding municipal homepage ran the accountability queries against Postgres. `apps/web/lib/widget-cache.ts` is the fix — an in-memory micro-cache (5-min fresh window, keys are municipality slugs so ≤265 entries, bounded by construction) with **stale-while-error**: through a deploy or DB restart a stale copy up to a day old keeps the embed alive, which is what the route header always promised; only a cold process with no copy degrades, to a polite 503 (`Retry-After`, `no-store`, same CSP envelope, translated message) instead of a raw error page inside a municipality's iframe. A degraded response is re-cacheable for 60 s only, so an outage cannot pin an hour-long stale copy into intermediaries. Header parity closed on the JSON variant (`Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex` — the HTML variant's promises now hold for the dashboard-consumed representation too). Unit-tested with an injected clock (`apps/web/tests/widget-cache.test.ts`); the e2e envelope assertions extended to pin the new headers on both representations.

- [x] **6.2 ММС grant reports + national quarterly report** — no migration; every figure derives from existing tables. **A FIGURE IS A DECLARED METRIC**, the same shape 6.1 gave exports: `lib/src/reports/` is a catalogue where each metric is a Bulgarian label, a definition, a unit, an SQL query and two flags, and the admin annex, the PDF renderer, the printed methodology and the reconciliation tests all read that one array. A number cannot reach a ministry without its definition, its SQL and its test coming with it — a report assembled by hand is accurate the quarter it is written and quietly wrong the next, and the wrongness surfaces in a room where somebody is deciding whether to fund us. The methodology section of every rendered report prints each figure's SQL verbatim, so "where does 1 284 come from?" is answerable by somebody who has our database and not our source code.
  - **Attendance is never one number, and this is the most audit-relevant decision in the stage.** Migration 0014 carries a CHECK that only a QR check-in scores, because `self` is a button somebody tapped at home and `organizer` is somebody vouching. Reporting the three summed as "посещения" to a funder claims a figure our own schema refuses to treat as evidence — and it is the figure an auditor asks about first. So the grant annex has three separate rows, the verified one leading, and a test asserts no metric counts check-ins without filtering the method.
  - **Non-additive figures say so.** A person who plays in Sofia and Plovdiv is one participant nationally and appears in two municipal annexes; sum the annexes and you exceed the national total. Every distinct-person metric is `additive: false`, the renderer marks it (but only on a municipality-scoped report, where somebody could actually be adding annexes up — caught on the first real PDF, where a national page carried the warning pointlessly), and the reconciliation test asserts additive metrics DO sum across municipalities to the national figure while a distinct-person count is strictly less than the sum of its parts.
  - **Audience decides suppression, as a property of the REPORT.** The public quarterly report k-suppresses person-derived figures below 5 (matching the accountability pages' threshold, deliberately — two thresholds for the same disclosure would mean one is wrong); the ministry annex does not, because an annex filed under a lawful basis that hides a count of 3 is unusable for accounting and would simply be asked for again. Zero is never suppressed: "nobody did this" discloses nothing, and redacting it would make a real absence look like a redaction. A missing figure renders as an em dash, never as 0 — "not measured" is a different claim from "it was zero", and the wrong one to file.
  - **Bulgarian field names live in the catalogue, not in `messages/*.json`.** An ММС annex field name is a document format the ministry specifies, and it must read identically when an English-locale admin exports it, because the artifact is a Bulgarian document filed with a Bulgarian authority. Putting it in the i18n catalogue would make it locale-dependent and wrong exactly once — the day somebody exports in English. It also keeps `apps/web/tests/i18n-hardcoded.test.ts`'s allowlist empty.
  - **The reconciliation standard is `/statistika`'s, made to work harder.** A report metric's SQL is its own definition, so "run the metric, then run it again" is a tautology; instead `db/src/reports/reconcile.test.ts` builds a deliberately lopsided fixture (three people, four RSVPs, one check-in of each method, a cancelled occurrence) and asserts every figure against a number computed by hand, then asserts additivity, municipality scoping, the inclusive last day, and that the quarterly coverage figures EQUAL a direct query on `facilities` — so the report, the statistics page and the open-data API cannot show three numbers. The coverage-gaps table starts from `municipalities` and LEFT JOINs the stats view precisely because a municipality with zero facilities is absent from that view, and a gaps table built from it would omit the worst gaps while looking complete; a test inserts a facility-less municipality and asserts it appears.
  - **Civil Sofia periods throughout.** A quarter begins at midnight in Sofia (21:00 UTC the previous day in summer), resolved through the recurrence engine's DST-correct primitive, not by string arithmetic. Windows are half-open so consecutive quarters meet exactly — neither double-counting a session nor dropping one — and the renderer prints the inclusive last day. **Found by the rendering tests:** the first draft printed the UTC date of a Sofia instant, so a quarter covering April–June was headed "31.03 – 29.06"; every date on the document now goes through a civil-Sofia formatter.
  - **`/admin/otcheti`** (admin-only; ambassadors excluded — an annex is grant accounting, not moderation) is a GET form so a scope is bookmarkable, with a live preview from the same catalogue as the downloads. `/api/admin/otcheti?format=csv|html` serves the file, gates itself with `requireRole('admin')` reading the role from the database, and is `private, no-store` + `noindex`.
  - **`scripts/quarterly-report`** renders HTML→PDF through Playwright's Chromium (`pnpm report:quarterly [-- 2026-Q2]`, `pnpm report:grant -- --from … --to … [--municipality …]`). **No PDF is produced server-side**, deliberately: it would mean Chromium in the production image — several hundred MB and a memory spike on a €15–25/mo VPS — for a document produced four times a year. The admin HTML is print-ready for the browser's own dialog; the script produces PDFs unattended, and writes the HTML plus a clear note if Chromium is absent rather than producing nothing. Output is gitignored (dev-database figures are partial); a published report is committed with `git add -f`.

- [x] **6.3 Municipal CSV inbox** — no migration; `source='municipal'`, the sources row and jsonb `attrs` all already exist. **The municipal import is the first writer to sit in the MIDDLE of the merge policy** (`crowd > municipal > osm`), so it is the one that exercises the ordering in both directions at once: it overwrites an osm-set field but is frozen by a crowd-set one. That is the whole feature — a municipality's registry can correct stale OSM data, but can never clobber the correction a resident made by going and looking — and `lib/src/merge-policy.test.ts` was EXTENDED with exactly those scenarios (municipal-over-osm applies, crowd-over-municipal freezes, municipal revises itself, an unchanged re-import writes nothing).
  - **Dedupe is distance + name, biased so a false CONFLICT is safe and a false MATCH is not.** A registry row has no stable id, so each incoming row is matched against existing facilities by PostGIS distance (the two-stage `ST_DWithin` on the gist index → exact `ST_DistanceSphere`, the crowd add-facility technique) and normalised-name comparison. Auto-match happens ONLY within 40 m with a matching name; a same-spot different-name, a same-name-just-farther, or two candidates on one point all fall to CONFLICT, because a false match silently rewrites the wrong facility while a false conflict just asks a human. `namesMatch` is deliberately not transliteration-folding — a Cyrillic and a Latin name for one place are far more likely to be two records the operator should see than a merge worth making automatically.
  - **Conflicts are resolved per-row, and the resolution is re-checked live.** The preview groups rows new/match/conflict/invalid; each conflict shows the facility it collides with (name + distance) and offers skip / link-to-existing / create-new. The commit RE-CLASSIFIES every row from the database rather than trusting the posted preview (the bulk-create rule), and a `link` to a facility the row is no longer near is refused, not obeyed — so a tampered form post cannot point an update at an arbitrary id. An unresolved conflict is never written.
  - **Through `facility_edits`, like every other writer.** A new row inserts `source='municipal'`, `needs_verification` (a registry entry is a claim to verify, not a confirmed fact), municipality derived by `ST_Contains` at insert, a `created` audit row, and its provenance in `attrs.municipal` (the operator-supplied registry label — provenance on every record). An update runs `mergeFields` and writes one `facility_edits` row per applied field; `actor` is NULL because a registry import is institutional data, not a person's contribution. An updated OSM-origin row keeps `facilities.source='osm'` — that column records where the ROW came from, and per-field provenance lives in `facility_edits.source`, which is what the merge policy reads. `db/src/import-municipal.test.ts` proves the osm-overwrite, the crowd-freeze, the auto-match, the unresolved-conflict no-op, the refused cross-link, and idempotency against a real database in a rolled-back transaction.
  - **`/admin/obshtini`, `requireRole('admin')`** on the page and every action — a registry import rewrites the canonical dataset nationally, exactly like the OSM import, so it is admin-only and not an ambassador's municipality-scoped tool. The forgiving normaliser reads Bulgarian or English enum values and a comma decimal separator, treats an empty lighting cell as unknown rather than false, and rejects a row it cannot place on the map (a facility's geom is NOT NULL; geocoding is out of scope) — the same validation vocabulary as the crowd add-facility flow, so a municipal import cannot write a value a resident could not.

---

## 9. Stage 7 — Hardening (Weeks 22–26)

Adversarial full-repo security review (authz, ambassador scope, consent boundary on public exposure, token forgery, SSRF in importers, secrets, `pnpm audit`) → ranked findings doc, criticals/highs fixed; k6 load tests vs staging with before/after numbers on every optimization; ops runbook + **restore drill actually performed** (staging restored from latest VPS backup — nightly `pg_dump` + volume snapshots shipped off-box via restic in CI-verified jobs); GlitchTip alert rules; native-app go/no-go on PWA retention data.

---

## 9a. Stage 8 — Sustainability (folded in from docs/MONETISATION.md, 2026-07-25)

The plan is `docs/MONETISATION.md`; this is the roadmap's record of what shipped.
One shape holds all of it: **sponsorship is content beside our own, never
surveillance and never authority.** Every table here is off the open-data
`ALLOWED_RELATIONS`, carries no contact-person column (sponsor contacts are
natural persons and live in the offline CRM), and none of them can influence
facility data, moderation or scoring. Migrations `0019`–`0023`.

- [x] **8.1 Partners registry + `/partnyori` + `/podkrepi`** (M1; migration `0019_partners`) — registry with bilingual content columns, admin CRUD, logo upload through the EXIF-stripping webp pipeline, and a row-decides logo route. `/partnyori` renders tier sections with `rel="sponsored noopener"` on every outbound link (selling followed links is a link-scheme violation whose collateral damage would land on the `/igrishta` SEO pages). **`/podkrepi` closed 2026-07-25**: a prose page that takes no money — bank details from the environment (`DONATION_*`, never in git), the донор tax-relief explanation as information rather than advice, and no card widget, because a payment provider's script would be the first third-party script on a cookieless site and would buy a consent banner for the price of a donation button. `DONATION_PAYMENT_URL` is the sanctioned escape hatch: a link OUT to a processor-hosted page. Malformed bank config fails closed to "write to us" (`apps/web/lib/donations.ts`, `apps/web/tests/donations.test.ts`), and the warning never carries the value. **The headline strip (§7.2, an open operator decision) is BUILT AND DISABLED**: `PARTNER_STRIP_ENABLED` ships off, and the surface allowlist is enforced by where the component is imported — the `/kampanii` index and `/igrishta/[city]` only, never a layout, because a strip in the shell is a site-wide strip by another name.
- [x] **8.2 Ad slots** (M4; migration `0021_ad_placements`) — four labelled, direct-sold, first-party-served slots. **The component is the compliance argument**: no client JS, no external request, nothing stored on the device, and selection by SURFACE only — `AdSlot` cannot know who is reading, which is what keeps the site free of consent machinery and the privacy promise true. An unsold slot renders NOTHING (a house ad in every empty slot would make the site look like an ad surface for revenue that does not exist), the «Реклама» label is part of the same element as the creative, and the `map_panel` slot is resolved on the server and passed into the client explorer as three strings — the map CANVAS stays ad-free. Exclusivity is `EXCLUDE USING gist (slot, daterange) WHERE (visible)`: drafts may overlap, two live placements may not, and the refusal surfaces as "that slot is sold" at the moment a human is present to read it. `partners.tier` gained `'advertiser'` — one ALTER, which is why 0019 chose TEXT + CHECK over an enum. Advertisers are excluded from `/partnyori` in SQL: somebody who bought a month of a slot is a customer, not a partner.
- [x] **8.3 Sponsored campaigns** (M2; migration `0022_campaign_partner`) — one nullable FK. The 5.3 engine was already structurally safe for this: scoring counts everyone, display is gated by the consent view, and `campaign_results` freezes no display name. The sponsor is a REFERENCE, never copied columns, so hiding a partner withdraws the "с подкрепата на" line from every campaign at once — verified live. The picker is filtered to headline/category tiers (an institutional partner is never invoiced; an advertiser bought a slot).
- [x] **8.4 Adopt-a-facility** (M3a; migration `0023_facility_sponsorships`) — an ADJACENT table, never a column on `facilities`, which is the whole safety argument: sponsorship stays outside the merge policy, outside `facility_edits` provenance, and outside every crowd-data protection, so a sponsor acquires zero authority over facility data. Always bounded (both dates NOT NULL — an adoption over public infrastructure must lapse visibly), one adoption per facility per period by exclusion constraint, and the facility page shows the end date on purpose: that is the difference between an acknowledgment and an implied claim. A live-DB test asserts the facility open-data export is **byte-identical** before and after an adoption exists.
- [x] **8.7 Sponsor packages, step 1** (2026-12-11, operator decisions) — the two sponsor tiers are named «Генерален спонсор» (`headline`) and «Спонсор» (`category`); the tier keys did not change. The front page names the general sponsor in a section directly below the hero, and in one row on a member's page; the strip also stands on `/igri` and `/sedmitsata/[city]`; a campaign's sponsor line also shows on the visitor's front page and on the `/kampanii` cards. The section and the strip sit behind `PARTNER_STRIP_ENABLED` plus a visible general sponsor, and render nothing otherwise; a campaign's sponsor line does not read the switch, as before: it shows wherever the campaign is shown once an admin attaches a visible sponsor to it. `apps/web/tests/sponsor-surfaces.test.ts` holds the surface list. `/partnyori` gives the general sponsor a wide card and marks sponsors with the year they first signed («Спонсор-основател» through 2027), derived from `starts_on`.
- [x] **8.8 Sponsor packages, step 2: a sponsor's own page** (2026-12-11) — `/partnyori/[slug]` for the two sponsor tiers: the logo, the text, the outbound link (`rel="sponsored noopener"`), the campaigns the sponsor's name is on, the facilities adopted today, and figures for what happened there. The figures are a third report in the catalogue, `SPONSOR_REPORT` (`lib/src/reports/sponsor.ts`, placeholder `:partner`), so the page and the printed sponsor report (step 3) cannot disagree and every number has its SQL. Three rules are structural: an adoption is credited only for its own days, on the Sofia calendar (`db/src/reports/reconcile.test.ts` holds it against the fixture, at both midnights); a count of people below 5 is withheld, as in the public quarterly report; nothing counts a view. The page exists only while the sponsor is listed — `publicSponsor` embeds `PARTNER_RENDERABLE` and the two tiers, so a hidden or lapsed sponsor, a supporter, an institution and an advertiser are all a 404 — and it does NOT read `PARTNER_STRIP_ENABLED`, because `/partnyori` does not either. A zero is left off the public page (the printed report keeps it). Cards on `/partnyori` and the front-page section link to it, and that is how a crawler finds it: the page is deliberately NOT in the sitemap, which would have made `static.xml` depend on the database and kept a withdrawn sponsor's address advertised for the hour the file is cached. «Проверени на място» counts a facility only for a contribution made within 250 m of it (`ON_SITE_RADIUS_M`, held equal to `CONTRIBUTION_RADIUS_M`), never a desk edit. A campaign's line shows points and participants together or neither (below 5 participants both are withheld), and `campaignTotals` gives the same number before and after the close: a city board is totalled over the municipalities the board prints. No migration.
- [x] **8.9 Sponsor packages, step 3: the sponsor report** (2026-12-11) — `/admin/otcheti` gains a second form: a sponsor and a period, with the same preview, CSV and print-ready HTML as the grant annex (`report=sponsor` on `/api/admin/otcheti`, still `requireRole('admin')`). It runs the catalogue the sponsor's page runs, so the document a company files and the page it links to cannot disagree. The header names the sponsor, the package and the term of the sponsorship in place of a territory; two declared tables list the adoptions and the campaigns of the period; the method section prints every query and explains only the parameters in use. THE ONE PART NOT COMPUTED is a declared `manualTables` block: visits to the pages that carry the sponsor's name, printed empty and typed in by the operator from the site's own statistics before printing (the cells are `contenteditable`, an attribute, so the document stays script-free). Its note says what the numbers are not — views or clicks of a logo, which nothing on the platform counts. A report may be about a `headline` or `category` partner only, and is NOT filtered by renderability: it is written after the dates have lapsed. No migration.
- [x] **8.10 Sponsor packages, step 4: the sponsor on share images** (2026-12-11) — the campaign's link-preview card and story image carry «С подкрепата на X» for the campaign's sponsor, and a facility's card for the company that has adopted it (`supportedBy` on `renderOgCard` / `renderStoryCard`, read through `lib/og/sponsor-line.ts`, i.e. `campaignSponsor` and `facilitySponsor`, which embed the renderability rule; a failed read draws the image without a sponsor and is logged). NAME ONLY, no logo; the line is clipped by width. Rules held by `apps/web/tests/og-sponsor.test.ts`: the renderers REFUSE a sponsor together with a person-scoped `headers` override, so the personal images under `app/og/lichen/` cannot carry one whatever a route passes; an image of a thing that CAN have a sponsor (`sponsorable`) is served `public, max-age=3600` whether or not it has one now; the site-wide card stays brand-only. WHERE COPIES LIVE: Cloudflare stores nothing under `/og/` (`deploy/Caddyfile`) and the origin redraws on the next request after a sponsor is hidden, so the hour bounds what a browser or a scraper that already fetched the image may keep; what a messenger put into a sent message cannot be recalled. The facility card is also that page's structured-data image, so a search engine may index it with the adopter's name — the same fact the page itself states. The campaign page gains the share sheet it never had (while the campaign can still be joined). ALSO FIXED HERE, an older defect: the Latin font subsets were registered under the same family names as the Cyrillic ones and never used, so every Latin letter and digit on any share image made the server fetch Noto Sans from fonts.googleapis.com with those letters in the request (a member's display name, on a passport card) and print them in the log on failure. They now have their own family names (`OG_SANS` / `OG_DISPLAY` / `OG_MONO`) and `apps/web/tests/og-no-network.test.ts` holds that an image render makes no request. NOT DONE, operator decision: the general sponsor on the SITE card — that image is what nearly every shared link shows.
- [ ] **8.5 M3b — map-pin sponsor badge** — DELIBERATELY NOT BUILT. The plan gates it behind a signed sponsor's explicit demand: it is the one place the map stops being purely public infrastructure, it is the bulk of the work (a 9-touch-point chain through the GeoJSON, markers, explorer and `places.ts`), and it is the deliverable sponsors care about least. M3b also owes the missing map-attribution e2e assertion.
- [ ] **8.6 Ops, not code** — the §Ongoing list in the plan: rate card, the two contract templates, invoice sequence, the combined-stream VAT register, media kit, renewal deliverable reports, annual funder disclosure. Honest estimate ~8–15 h/month once 2–3 deals exist, against a budget that also builds the product. This is risk #1 in §10, made heavier.

## 9b. Stage 9 — «Клубове» (club-management add-on, 2026-10-24)

A paid add-on for private gyms, studios and sports clubs (the free community
tier for clubs at public facilities was withdrawn 2026-10-31 — every tier is
paid, with a 30-day trial; migration 0060), sold by invoice and switched on
by the operator. Plan: the approved plan of 2026-10-24; commercial record:
`docs/MONETISATION.md` S7. **Behind `CLUBS_ENABLED`, which ships off**: every
club route 404s, the worker's club jobs find nothing, the map feed carries no
club flag. Migrations `0038`–`0044`.

Operator decisions (2026-10-24, not to be reopened): money is RECORDS ONLY in
v1 (phase 2 = each club's own Stripe on a hosted page, by redirect — no payment
script on pops.bg, the NGO never holds funds); any club may join; linking a
member record to a POPS account is optional and always the member's act; the
operator invoices by bank transfer and activates by hand (30-day trial).

- [x] **9.1 Tenancy and schema** (`0038`–`0044`) — every table carries
  `club_id` with composite FKs, so a booking cannot point at another club's
  class even if application scope were bypassed. Ledgers (payments, audit,
  notifications, monthly activity) are append-only by trigger, purgeable only
  inside the archived club's own purge transaction. Derived state (balances,
  queue positions, member status) lives in `security_invoker` views, never in
  columns. No date of birth anywhere; a child hangs under a guardian record.
- [x] **9.2 Office** (`/klub/<slug>/…`) — dashboard, members (guardian/child,
  segments, card, claims), plans and the one-form sale, payments with derived
  owed/partial/overdue, the timetable (rrule engine reused, waitlist by
  arithmetic), rosters, the front desk, the member-QR scan, settings
  (locations on map facilities, kiosk devices), team invitations, reports with
  printed definitions, CSV export of every dataset. Authorization is IN THE
  STATEMENT (`apps/web/lib/clubs/scope.ts`), pinned by `club-scope.test.ts`.
- [x] **9.3 Attendance** — desk tick, printed card, personal QR (`v2~mem`,
  scanned by the desk) and the paired kiosk tablet showing a rotating location
  QR (`v2~loc`, redeemed by the member's own signed-in phone). Never a
  refusal: an unpaid visit is recorded and the desk is told. A QR or card
  visit of a consenting linked member writes `training_logs(source='club',
  evidence='qr_verified')` — enforced by trigger and CHECK — and never points.
- [x] **9.4 Member side** — `/klub` hub (behind a pill on `/profil`, no fifth
  tab), claim by verified email or accept an invitation, the portal
  (abonnement in words, bookings, booking for a child, personal QR, passport
  consent, club mail switch, erasure request), club bookings in the private
  calendar feed, club data in the GDPR account export.
- [x] **9.5 Mail** — worker only, ids in jobs, claim-then-send against
  `club_notifications`; invitation tokens minted at send time. Linked members
  at their POPS address; unlinked records only on the club's instruction, with
  RFC 8058 one-click opt-out; minors never (the guardian, or nobody). Trainer
  daily roster and owner weekly summary carry counts, never names.
- [x] **9.6 Public** — `/klubove` directory, `/klub/<slug>`, class pages with a
  one-per-person trial booking, a labelled block on facility pages («Платено
  представяне» / «Клуб на този обект»), a chip in the map's preview panel
  (never on the canvas), `clubs.xml` sitemap. One predicate,
  `clubRenderableSql`, decides every public surface.
- [x] **9.7 Operator** — `/admin/klubove`: applications, activation with a
  trial, tier / paid-until / member cap, suspend, purge of archived clubs, the
  monthly `members_active` figure that paid tiers are invoiced on.
- [ ] **9.8 Not in v1** — OG share cards for club pages; Playwright specs
  (CI runs with the flag off); v2 waves below.

### 9c. «Клубове» v2 — parity with vedro.one, 1club.ai and anolla.com (2026-10-25)

The operator asked that every feature the three competitors present is covered,
with extras only POPS has. Plan of 2026-10-25 (waves A → E → C → B → F → D → G
→ H, branch `feat/clubs-parity`). Operator decisions, not to be reopened:
online payments through EACH CLUB'S OWN Stripe (Connect Standard, hosted
Checkout by redirect, no Stripe script on pops.bg, the NGO never holds funds);
email + push + an EU SMS gateway (cost passed to the club; no WhatsApp); paid
clubs may add GA4 / Meta Pixel IDs to their own public pages only, behind a
consent banner there (never GTM); an installable web app, no native apps.
Features are gated per tier in ONE pure matrix (`lib/src/clubs/features.ts`)
and, where an outside service is involved, by an env switch as well.

- [x] **A — foundations** (`0045`, `0047`) — plan terms (auto-renew, minimum
  term, notice, self-pause/-cancel) and the nightly `club.policies` renewals;
  no-show and late-cancel fees and booking strikes (attendance never refused);
  CSV member import from vedro/1club/spreadsheets (preview, then one-transaction
  commit; idempotent; leva refused); trainer pay, time off, a teaching
  calendar feed and public trainer profiles; advanced reports (peak hours,
  per-member retention, churn, revenue by plan, top clients, trainer pay,
  engagement score) and the owner's monthly health mail; the club page as the
  club's website (accent, trainers, FAQ, `/k/<slug>`, embeddable widgets with
  no script); portal self-service (stop renewal with notice, one pause, own
  phone and consents). Rules and terms are SNAPSHOTTED onto bookings and
  memberships (0047) — a rule a member never saw never binds them.
- [x] **E — online payments** (`0046`) — Connect OAuth from Настройки →
  Онлайн плащания; members pay open charges and buy public plans on Stripe's
  hosted page (a renewing plan is a Stripe subscription); the webhook records
  ids only and the worker re-fetches every object as the club's account; a
  checkout applies once, and money that no longer fits is `unapplied` and
  listed for the office; refunds from the payments screen (a full refund
  voids the charge). Behind `CLUB_PAYMENTS_ENABLED`; a local `fake` provider
  (`/dev/plashtane`) stands in for Stripe and can never run in production.
- [x] **C — rooms, courts, equipment and appointments** (`0048`) — bookable
  resources (exclusive, or a pool of N), opening hours, closures; services
  (rental by the hour, appointment with a trainer) with durations, buffer,
  peak/off-peak and member prices, a booking window and cancel deadline;
  trainers' appointment hours; classes that occupy a room. Every busy interval
  is a row in `club_calendar_claims`, written only by triggers and guarded by
  two EXCLUDE constraints — double booking is impossible by construction. The
  slot engine and the price table are pure (`lib/src/clubs/slots.ts`,
  `pricing.ts`), DST-tested. Office «Съоръжения», «Услуги», «Резервации» (day
  calendar, desk booking); the member books in the portal (`/rezervatsiya`),
  online-required services hold the slot for 35 minutes while Stripe takes the
  money. Holds are released in one transaction (charge voided, payment page
  closed); any payment confirms a hold; a paid booking cancelled in time is
  listed as a refund owed until it is recorded. Not yet: two-way calendar sync
  (the ICS busy import) — moved to F. Known gaps, deliberately later: a class
  date the materializer skips because its room is booked reaches only the
  worker log (the save-time check names the dates, but not for a pool room);
  two members racing for the same court get `slot_taken` even when a second
  court is free.
- [ ] **B — shop, promotions, wallet, invoices** (waits on the accountant: Н‑18 for the till, online card payments)
  - [x] **B1 — shop and offers** (`0049`): products with an append-only stock
    ledger (deliveries, write-offs, shelf counts; on hand derived, may go
    below zero); the till («Каса») with gapless per-club sale numbers, snapshot
    lines, one `product` charge per sale, payment or the client's account, a
    printable receipt marked «Не е фискален бон», and reversal once («сторно»:
    goods back, money back the way it came, charge voided); best sellers.
    Offers («Отстъпки»): a code or automatic (struck-through prices on the club
    page and the purchase page), percent / amount / fixed price, for plans,
    products or named ones, validity, caps overall and per client, new clients
    only, a loyalty threshold; one offer per purchase, the best for the buyer
    (pure engine `lib/src/clubs/promotions.ts`); single-use generated gift
    vouchers. Applied at the till, on a desk plan sale (a blank amount pays all
    of it after the offer) and on a one-off online purchase (recorded when the
    money lands); never on a Stripe subscription. Shop behind `shop` +
    `CLUB_SHOP_ENABLED`; offers behind `promotions`.
  - [x] **B2 — wallet and invoices** (`0050`): a client's prepaid credit
    («Предплатен кредит») derived from the 0041 books — a top-up is a `wallet`
    charge created already paid (at the desk, or online when the money
    arrives), spending is a `wallet` payment at the desk, on a plan sale or at
    the till; a trigger keeps every balance the club writes at zero or above
    and is the only arbiter; a top-up is never owed, paid back rather than
    voided, and a client with credit is never erased. Revenue figures leave
    `wallet` payments out (the money came once, as the top-up). Invoices and
    credit notes («Фактури»): issued from a charge (a till sale's lines, or
    the charge as one line) to a person or a company, with the club's
    details (address, VAT number, IBAN, default rate) snapshotted; VAT split
    from gross to the cent (pure `lib/src/clubs/invoices.ts`); one gapless
    10-digit series, never dated before the previous number; lines written
    with their document and adding up to it at commit; never changed — a
    credit note cancels what is left of it, or (a one-line invoice) exactly
    the money given back: a pay-out of credit, a refund made in Stripe.
    Prepaid credit is invoiced when it is
    LOADED: a top-up is invoiced for what stays on it, a charge credit was
    spent on is not invoiced again, credit never pays a charge with a live
    invoice (both triggers). Spent credit never leaves as money (a refund in
    money is capped by the money paid on the charge; a cancelled booking
    gives its credit back to the credit). Invoiced credit is paid back by an
    owner or manager, and the pay-out writes a partial credit note for
    exactly what leaves; «Фактури» lists invoices whose money went back
    afterwards (a refund in the Stripe dashboard) without a credit note.
    Every buyer has an address. The document reads in
    Bulgarian in any UI locale and prints from the browser. Invoices behind
    `invoices` + `CLUB_SHOP_ENABLED`.
    - Accountant's answers (operator, 2026-10-25): «чл. 113, ал. 9 от ЗДДС»
      is the right wording for a club without VAT registration; credit is
      invoiced when loaded, not when spent; a private-person buyer needs an
      address.
    - Accountant's answers (operator, 2026-10-30): prepaid credit is NOT a
      multi-purpose voucher — a top-up is taxed when loaded at the club's own
      rate, as built; the cent drift of partial credit notes is accepted; the
      invoice content (ЗДДС чл. 114) is fine; advance and instalment invoices
      are REFUSED (a charge paid partly with credit is not invoiced for the
      rest — `invoice_paid_by_credit` stays); a club rings its sales on its
      OWN fiscal device, so the till stays «Не е фискален бон».
    - Explained, nothing to build: a 0 % line on a VAT-registered
      club's invoice exists for EXEMPT supplies (e.g. a non-profit sports
      club's services to people doing sport, ЗДДС чл. 41 / Directive art.
      132(1)(m)); the club types the legal ground (чл. 114, ал. 1, т. 12) and
      the invoice is refused until it does.
    - [ ] **Open:** what a club issues for an ONLINE card payment through
      Stripe (Н‑18: a fiscal receipt from its own device, or the e-shop route
      — a sale document per Приложение 33 with monthly reporting to НАП);
      asked again 2026-10-30.
    - [ ] **Open:** whether a club that records desk sales in the till while
      ringing them on its own fiscal device makes POPS «софтуер за управление
      на продажби» (Н‑18 Глава седма „а“); `CLUB_SHOP_ENABLED` stays off
      until answered.
- [ ] **F — push, SMS, broadcasts, automations, inbox, leads, feedback**
  - [x] **F1 — channels, broadcasts, automations** (`0051`): every club
    message goes by e-mail, SMS or Web Push from the WORKER, through the 0044
    ledger, now unique per (club, channel, key) — one message may go by every
    channel, never twice by one. Push is self-implemented (VAPID, RFC 8291,
    pinned by the RFC's own example), the key pair DERIVED from
    `PUSH_VAPID_SECRET` (deploy.yml derives it from `AUTH_SECRET`), and a
    subscription's endpoint must be a known browser push service (a CHECK —
    the worker never posts to an address a browser chose). SMS goes through a
    transport seam with the part count (Cyrillic: 70, then 67 per part); a
    club's parts per Sofia month never exceed `clubs.sms_monthly_cap`, set by
    the operator (a trigger, race-free) and frozen into the monthly activity
    for re-invoicing. The automatic notices go by push (freed place, cancelled
    class, reminder, abonnement ending) and, where the club chose, by SMS.
    «Съобщения» in the office: a message to a group (everyone, a segment, a
    list filter, a tag, a plan's holders, a class's attendees — the members
    list's own SQL, shared), service or OFFER; offers only to records with a
    consent timestamp for that channel, never by push, always with a way out
    (one-click e-mail opt-out, a short `/s/<token>` link in an SMS); drafts,
    reach per channel, send now or later, three a club per day, fixed once
    scheduled, kept once sent, counted from the ledger. Automations: welcome
    after the first visit (service), trial / ended-abonnement follow-ups and
    "we miss you" (offers), daily at 10:15, each event answered once.
    Bulk e-mail stops at `CLUB_BULK_MAIL_DAILY_LIMIT` per day across clubs,
    and is shared: broadcasts use at most three quarters (the rest is kept
    for the automations), each club at most 25 per five-minute sweep, the
    club that sent least today first; messages go out only 08:00–21:00 Sofia,
    SMS and push never wait for the e-mail allowance, a message can be
    cancelled while it is being sent (it keeps the count of what it reached),
    and one that could never start within 3 days of its time is retired with
    the reason shown. The automations' part is shared too: each club with
    somebody to answer gets an equal slice, the club that sent fewest today
    first, and the leftover goes to those still waiting (an event that
    automation's channel already answered is never a candidate again).
    Push on the member's devices from the portal and `/profil`; each club can
    be muted on its own link. A club's own installable app:
    `/klub/<slug>/manifest.webmanifest` (name, logo, opens on the portal).
    Behind `broadcasts` / `automations` / `sms` tiers and `CLUB_SMS_ENABLED`,
    `CLUB_PUSH_ENABLED`.
    - [ ] **Operator — before each switch goes on (audit 2026-10-30):**
      - **Stripe** (`CLUB_PAYMENTS_ENABLED`, `PAYMENT_PROVIDER=stripe`): the
        NGO's platform account; a Connect application (`ca_…`) whose redirect
        is `https://pops.bg/api/clubs/stripe/connect`; a CONNECT webhook
        endpoint at `https://pops.bg/api/clubs/stripe/webhook` subscribed to
        `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
        `checkout.session.async_payment_failed`, `checkout.session.expired`,
        `invoice.paid`, `invoice.payment_failed`, `customer.subscription.deleted`,
        `charge.refunded`, `account.updated`, `account.application.deauthorized`;
        the secrets
        `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_CONNECT_CLIENT_ID`.
        Test-mode keys first; the webhook answers whenever the keys are set.
      - **Cloudflare**: a WAF custom rule that SKIPS Bot Fight Mode and the
        managed challenges for `/api/clubs/stripe/webhook`, `/api/clubs/v1/*`,
        `/api/clubs/mcp` and `/api/clubs/v1/access/check` — Stripe, API
        clients and door controllers are not browsers, and a challenge page
        means events silently never arrive.
      - **Mail relay**: `CLUB_BULK_MAIL_DAILY_LIMIT` (repository variable;
        default 60) stays below the relay's daily quota minus the sign-in
        codes (Migadu Mini: 100 a day) — upgrade the plan before the first
        club on a broadcasts tier.
      - **SMS** (`CLUB_SMS_ENABLED`): choose the EU gateway (price, DPA, the
        «POPS» sender ID) AND land its adapter — one class behind
        `SMS_TRANSPORT`, and none exists yet: with the switch on and no
        adapter the office offers SMS that are silently skipped. Then
        `SMS_TRANSPORT`, `SMS_API_KEY`, `SMS_SENDER_ID`.
      - **Secrets**: rotating `AUTH_SECRET` silently orphans every push
        subscription and every webhook signing secret (deploy.yml derives
        both from it) — members re-enable push, integrators rotate keys.
      - **Dependencies**: done. `better-auth` 1.7.14 (the critical
        OAuth-state advisory, GHSA-965c-763c-88jm) shipped with #47, so the
        social flags no longer need holding off for it; `nodemailer` 10.3.1
        followed (the addressparser advisories fixed in 10.1.4, and the high
        GHSA-prgh-xp8r-p3m5), proven over a STARTTLS-only sink.
    - [ ] **Later:** «service» is the club's own label — a club could call an
      offer a service message and reach members without consent. The terms
      forbid it; give the operator a view of service messages by volume and
      text to spot it.
    - [ ] **Known limits (accepted for v1):** a broadcast has no per-club
      DAILY e-mail cap — fairness is per sweep (25) and by who sent least
      today, so a club alone in a quiet day may use the whole broadcast
      share. Cancelling a message mid-send records its counts at that
      instant; a send already in flight may land just after and is in the
      ledger but not in the count. The SMS length check uses the longest
      member name when the message is saved; a longer name added later can
      push one SMS past the part limit (the club's monthly cap still holds).
      A member who joins the group while a started message waits only on
      e-mail allowance gets its SMS/push when that club next has e-mail room.
    - [ ] **For the lawyer:** offers by e-mail go only with explicit consent
      (no "soft opt-in" for existing clients yet) — confirm, or allow the
      ZEK/ePrivacy existing-customer exemption with an opt-out at collection.
  - [x] **F2 — inbox and inquiries, leads pipeline, feedback** (`0052`):
    «Входящи» in the office and «Съобщения» in the portal — a conversation is
    between the club and ONE of its client records, only signed-in people
    write, the office writes first only to an adult member with an account,
    and the member sees the club's name, never the staff member's. «Изпратете
    запитване» on the club's page (a hall, an event, a corporate group, a
    party, a camp; a date and a party size) gets a stranger their own record
    (the trial booking's path), opens the thread and puts them on the
    pipeline. Notices go by the worker and say THAT there is something to
    read, never what; a burst of messages is one notice (only when the other
    side had read up to then); at most 30 messages, 5 new conversations and
    3 inquiries a person a day per club, and 10 inquiries a day to all clubs. «Потенциални клиенти» (from Членове): the pipeline's stage
    is DERIVED (`club_lead_stages`) — a trial booking, a first visit and a sale
    move the card by themselves; the desk records the call, the next step and
    its owner, and a closed-list reason for a loss; answering an inquiry marks
    the prospect contacted; the desk's daily 09:05 list (`club.leads`, counts
    only) is 1club's «lead not contacted». «Отзиви»: a member rates (1–5, an
    optional private comment) a class they CAME to or a booking of theirs
    that is over, once, within 14 days — a trigger admits nobody else and
    records the trainer itself; the office sees averages by class and by
    trainer and the comments; the club's page shows the average only from 5
    ratings in 12 months, counting only classes the member scanned into (QR
    or card — a desk tick or a booking is the club's own word); after EVERY
    rating, never only good ones (Google forbids review gating), the club's
    own Google review link (three Google review-link shapes, CHECK-pinned).
    «Молба за оценка» is an automation (e-mail only, ≤ 7 days, once a month
    per member, linked members only, marketing consent required). A minor's
    record has no conversation (the guardian is who the club writes to); an
    NGO admin reads the inbox and never writes as the club. Inbox and pipeline
    on every tier; ratings standard and up. Conversations and ratings are in
    the club export and go with the record.
    - [ ] **For the lawyer:** the request to rate a class is sent as MARKETING
      (only to members who consented to offers by e-mail). If it may go as a
      service message about a class the member already had, `automationPurpose`
      is the one line to change.
    - [ ] **Known limits (accepted for v1):** a rating names the class's
      trainer as the database knows them when the member rates — a substitute
      removed from the staff, or a class's instructor changed, inside the
      14-day window credits the class's current instructor. Staff are told of
      a new message by e-mail only (no push to staff yet).
- [x] **D — events, camps, tournaments**
  - [x] **D1 — events, camps, workshops: tickets, waitlist, online payment** (`0053`):
    «Събития» in the office (management puts an event on — a draft, its ticket
    types with a price, a member price, a capacity and an audience, then
    «Публикувай»; the desk registers clients and gives places up), a public
    event page (register yourself or a child, team name for team events, pay a
    held place, give a place up, «Добавете в календара» `.ics`), the events on
    the club's page and in the portal. A seat is taken only while there is one —
    the database counts under the event lock and refuses a newcomer while
    somebody waits for that ticket; a full event takes a place in line, in
    arrival order; a freed seat goes to the first in line at once (outright, or
    held 23 hours to pay when the event takes payment online only); a lapsed
    hold is released by the 10-minute sweep and the line moves. Giving a
    confirmed place up after the snapshotted deadline keeps the charge;
    otherwise it is voided and paid money is listed as owed back («Плащания»,
    with the court bookings). Cancelling the event is final: every place goes,
    everyone is told. A published event with a court closes it for its span —
    the calendar refuses an event on a booked court and a booking over an event.
    Notices: registered (a seat, a held seat with its deadline, or the place in
    line), moved up, event cancelled — by e-mail, and push for the last two.
    Events are on every tier.
    - [ ] **Known limits (accepted for v1):** the member's private calendar
      feed does not list event places yet (the public `.ics` per event does);
      an event's time change after registration tells nobody; places are per
      person (a team registers once, under its captain).
  - [x] **D2 — tournaments: draws, results, standings, ratings** (`0054`): a
    tournament is an event of kind «Турнир»; its entrants are the confirmed
    places, numbered in arrival order. Management draws it («Изтегли схемата»)
    as single elimination — standard seeding, the byes to the top seeds,
    decided at once — or round robin (everybody meets everybody, circle
    method), seeded by arrival or by the club rating. A trainer or management
    records a result (two scores or a walkover); the winner moves on by itself;
    an elimination has no draws; a result is corrected only while the next
    match has none, and a re-draw only before any result. Round robin keeps a
    table (3 / 1 / 0). The club rating per sport («Рейтинг», members.view) is an
    Elo fold (start 1500, K 32) over every individual tournament — derived on
    every read, never stored; a correction keeps its match's place in that
    fold. The public event page shows the bracket or the table, a name only
    with the entrant's OWN «Покажете името в резултатите» (otherwise
    «Участник N»), given by the client's own account when they have one. The
    consent ends with the place, with the link it was given through (unlinked
    or the account deleted) and with erasure; it is withdrawn from the event
    page at any time, the tournament over or not, and the desk hides a name on
    request. A withdrawn entrant keeps their number in the draw; somebody
    confirmed after the draw is no entrant. The database keeps the rest: a bye
    names its winner, the higher score wins, a recorded result is never deleted
    or withdrawn, a drawn tournament keeps its format (and its kind, sport and
    team format on a save). Matches are in the club export (`matches.csv`).
    Tournaments are on every tier.
    - [ ] **Known limits (accepted for v1):** no double elimination, Swiss or
      groups-then-knockout; no seeding by hand; a team tournament is rated
      nowhere (the Elo is individual only); no third-place match.
- [x] **G — waivers and documents, ranks and belts**
  - [x] **G1 — waivers and documents** (`0055`): «Документи» in the office —
    a declaration, the house rules, a parent's consent, each asked of nobody,
    every client, minors or clients with a trial abonnement. The text lives in
    VERSIONS the database numbers and hashes (sha256 over the hashes of the
    title and text in both languages, recomputable by anyone) and never edits;
    a new version says whether it needs a new signature. Clients sign from the
    portal («Документи») by typing their name and ticking that they read it —
    a minor signs their own record (operator decision 2026-10-30), and a
    parent or guardian may sign for a child; the desk takes a witnessed
    signature from the member card and records who signed. «Липсва
    декларация» warns at the desk search and on the member card and NEVER
    refuses a visit. Every signature has a
    print-ready page (the exact text signed, who, how, when, the hash) and is in
    the export (`signatures.csv`); it goes with the client's record when the
    club erases it. Documents are on every tier.
    - [ ] **Known limits (accepted for v1):** no signing on the kiosk; no
      reminder mail to sign; a trial CLASS booking alone asks for nothing (a
      trial abonnement does); the trainer's roster shows no warning (the
      roster projection stays a name and a minor flag). Since a minor signs
      their own record, a minors' document — a parent's consent too — is
      answered by the minor's own signature; a per-document «parent must
      sign» option is the fix if a club needs one (child consent stays a
      lawyer question, §1's 0020 note). An account that was linked to a
      record as its OWN before the desk ticked «непълнолетен» (a parent who
      claimed the child's record) signs as the client, not the guardian.
  - [x] **G2 — ranks and belts** (`0056`): «Пояси» in the office — a club's
    grading ladders (judo's kyu belts, BJJ's belts, taekwondo's gup — three
    starting templates, or an empty ladder), each tied to a sport whose
    classes count toward it (or to every check-in). A rank has a colour and an
    optional second colour from a CLOSED belt palette (CSS tokens, never a
    colour a club types), stripes (0–6), and what it asks before it is
    awarded: check-ins and/or months at the rank before. Trainers and
    management award ranks — one at a time from the member card or a ladder,
    or the whole exam at once (each ticked client gets the rank the page
    showed them; a client whose rank changed meanwhile is skipped) — and
    revoke a mistake, which stays in the history. «Готови за изпит» is DERIVED
    from attendance (`club_member_rank_progress`) and never refuses anything:
    the coach awards what they decide. «Започнали в дисциплината» lists who
    trained in the ladder's sport in the last 90 days without a rank, to start
    them on the first one. A trainer sees clients by name only (the roster's
    projection). The portal shows a client — and a parent, their child — the
    current belt, how far the next one is and the history. Every award is in
    the export (`ranks.csv`) and goes with the client's record when the club
    erases it. Ranks are on every tier.
    - [ ] **Known limits (accepted for v1):** no reminder or notice to the
      client when they become ready or are awarded; no exam scheduling (an
      exam is a club event, wave D, plus the awards); a ladder counts one
      sport (a club teaching judo in two class types gives them one sport); a
      rank's asks are counted from the CURRENT award's day, so a client
      demoted and re-awarded starts counting again; belts never reach the
      public passport (that would need the passport's own opt-in, Stage 5).
- [x] **H — club API, webhooks, MCP, door access, pixels** (pixels built, switched off until the lawyer's sign-off)
  - [x] **H1 — API, webhooks, MCP connector, doors** (`0057`): «Интеграции» in
    the office (management; Pro tier; `CLUB_API_ENABLED`, ships off). API
    keys (`skbk_…`, shown once, SHA-256 only, closed scopes) ACT AS THE STAFF
    MEMBER WHO CREATED THEM — every request runs the office's own scoped
    statements with that person's role as it is now, narrowed to the key's
    scopes; a creator who leaves the club takes their keys' power with them.
    REST under `/api/clubs/v1` (members, classes, bookings, check-ins,
    payments; Bearer only, never CORS-open, `no-store`, 120 a minute per key,
    a stable error envelope, optional `Idempotency-Key` that records an
    outcome and the id it made — never a response body). Webhooks are an
    OUTBOX the database fills by trigger in the transaction that made the
    change (every path is covered, a rolled-back change announces nothing):
    thin events (type, ids, `seq`), signed `POPS-Signature` with a per-endpoint
    secret DERIVED from `CLUB_WEBHOOK_SECRET` (deploy.yml derives it from
    `AUTH_SECRET`; shown once, rotation signs with both for a day), sent by
    the worker every minute through `safePost` — https, PUBLIC addresses only,
    checked at connection time (DNS rebinding), no redirects, 10 s — retried
    8 times over a day and a half; three failing days disable an endpoint;
    `member.deleted` is held for a disabled endpoint so an erasure reaches the
    integration. The MCP connector (`/api/clubs/mcp`, stateless Streamable
    HTTP, JSON only) offers the same functions as tools filtered by the key's
    scopes, writes annotated so the assistant asks first — the club connects
    ITS OWN assistant; POPS sends nothing to an AI provider. Door controllers
    (`club_kiosk_devices.kind = 'door'`, `skbd_…` token) post a card or member
    QR to `/api/clubs/v1/access/check`; the club's rule ('member' | 'covered')
    decides, an allowed entry IS the check-in (method 'door', which reaches a
    linked, consenting member's training log like a card at the desk), a
    refused one records nothing. Developer documentation in the office.
    - [ ] **Known limits (accepted for v1):** the MCP connector authenticates
      with a key in a header (Claude Code, Claude Desktop through a bridge,
      most agent frameworks) — not OAuth, so clients that only accept OAuth
      connectors cannot use it yet; no vendor adapters for Salto KS or WebLock
      (partner credentials, manual step) — any controller or bridge that can
      make an HTTPS call works; no "send a test event" button (create a test
      record instead); webhook delivery order is not guaranteed (`seq` orders
      them); `member.deleted` can still be lost after 8 failures or the 30-day
      prune, so integrators are told to reconcile against the member list;
      a door has no anti-passback — a second scan for the same class or day
      opens again (a screenshot of a member QR works for about two minutes);
      a webhook endpoint outlives the manager who added it (the office shows
      who did, and flags it once they have left); a
      key whose creator is an NGO admin as well as club staff keeps the
      admin's reach inside that club (it never exceeds what the admin can
      already do in the office).
  - [x] **H2 — GA4 / Meta Pixel on the club's public pages** (`0058`; built,
    `CLUB_PIXELS_ENABLED` ships off until the lawyer's joint-controller
    sign-off): in Настройки a paid club (Старт and up) enters its GA4
    measurement id and/or Meta Pixel id — ids only, CHECK-pinned, never a
    tag manager — plus a link to the club's privacy notice (a CHECK requires
    it with any id), and confirms it is responsible for the tracking. Its
    public pages (club page, inquiry form; event and class date only for a
    visitor who is not signed in, since those then show family names) ask the
    visitor first, at the top of the page, with «Приемам» and «Отказвам» of
    equal weight, naming the purposes (Meta: ad targeting) and transfers
    outside the EU and linking the club's notice; nothing loads before an
    answer of yes, the answer stays in the visitor's browser per club for a
    year (no server cookie), it can be changed at any time, and withdrawing
    switches the vendors off, clears their cookies on every locale's club path
    and reloads. ONE DOCUMENT, ONE ADDRESS (`lib/club-tracking-runtime.ts`):
    the vendors start only in a document loaded at the club page, and once
    they run every move elsewhere is a full load — so no pixel follows the
    visitor in-app to the map, the portal or another club. PageView on every
    such page, Lead once per sent inquiry (the conversation id is taken out of
    the address first); Meta's automatic events off, every event addressed to
    the club's own id; GA4 cookies limited to the club's own path, Google
    signals and ad personalisation off; a same-site referrer is cut to its
    path. Those pages carry a script policy (`lib/club-page-csp.ts`: this
    site, the two vendors and Umami only). The privacy notice gains a
    paragraph while the switch is on. The office, the portal and the rest of
    pops.bg never load a pixel.
    - [ ] **Known limits (accepted for v1):** no Purchase event (an online
      payment returns to the member portal, which stays tracker-free); Meta's
      `_fbp` cookie cannot be limited to the club's path; the GA4 cookie path
      differs between /klub and /en/klub, so a visitor switching language is
      measured as two; the script policy carries no nonce (Next's inline
      hydration scripts need 'unsafe-inline'), so it limits script SOURCES,
      not inline injection, and has no report-uri; a club page reached
      in-app is reloaded once before the vendors start; the banner appears
      after hydration (the answer is in the browser), so an undecided visit
      shifts the page once; the consent flow is tested against a stand-in
      window (`tests/club-tracking-runtime.test.ts`), not a real browser run
      in CI.
    - **Legal positions** (2026-10-30 — the operator asked Claude to answer
      as counsel; recorded so they can be checked later):
      - POPS IS a joint controller with the club for LOADING the tools and
        asking for consent (it runs the page and built the feature — CJEU
        C‑40/17 Fashion ID, C‑210/16 Wirtschaftsakademie); the club, with
        Google or Meta, controls what happens afterwards. The privacy notice
        says so and names where requests go; the club terms need the Art. 26
        arrangement (the club informs and answers requests, POPS runs the
        consent mechanism).
      - Consent is PER PURPOSE: with both tools in use the banner offers
        statistics and advertising separately («Приемам всички», «Отказвам
        всички», «Запазете избора», equal weight); a tool added later is
        asked about afresh; the stored answer carries a wording version
        (`TRACKING_CONSENT_VERSION`), and changed wording asks again.
      - Proof of consent (Art. 7(1)) is the mechanism itself, versioned in
        git, with the date and wording version in the visitor's browser — no
        per-visitor record (it would be the tracking we refuse to do).
      - A year before asking again is proportionate.
      - Art. 8 (digital consent at 14) applies to services offered DIRECTLY
        to a child; a club's public page addresses the public and parents,
        and an anonymous visitor's age cannot be known without collecting
        more. The club confirms its pages are not aimed mainly at children
        under 14; nothing is gated on age.
      - The notice's «не проследяваме потребителите» gains a qualifier
        while the switch is on (`Privacy.introClubTracking`).
    - [ ] **Before switching on:** the club terms carry the Art. 26 clause.
- [x] **Audit 2026-10-30 — production readiness** (eight reviewers over
  authorisation, money, privacy, the worker, the web layer, the migrations,
  the journeys and operations, plus a browser crawl). Fixed on the branch:
  a subscription whose money went `unapplied` is now ended at Stripe on every
  visit until the cancel lands, and money Stripe collects for a renewal the
  books refuse is listed for the office; a full refund voids its charge
  wherever it was made; credit refunds decided under the client's lock; the
  webhook never 404s on the clubs switch and reads its body capped; renewal
  terms Stripe cannot bill are refused; a booking's or sale's charge keeps its
  live invoice; a trainer is named outside the office only by their own
  opt-in; hidden clubs are reached only by their own people; a trainer ticks
  only their own list; the door answer carries no minor flag; a forged Lead
  is impossible; staff invitations are capped and deduplicated; automations
  never run at night; «три на ден» counts a cancelled send; a crafted
  `?rezultat=` can no longer 500 a club page; confirmations before fee-
  bearing cancellations; the portal names an expired period; read-only and
  permission outcomes say the right thing; the bulk-mail default is below a
  100-a-day relay; nightly retention prunes; club rows on «Здраве»; a club
  e2e smoke spec (the 0045 lock order was re-reviewed and kept as it was:
  erasure's first club lock is the club_staff read, which 0045 takes first).
  - [x] **Review 2026-10-31 — payments readiness** (read-only adversarial
    review of the money path before `CLUB_PAYMENTS_ENABLED` goes on; the core
    path — signature, idempotency, applied-once, account binding, refunds,
    Connect state — held). Closed by `fix/audit-payments-gates`: a purged
    club's Stripe grant is released BEFORE its rows go (the account row
    cascaded with the club, so the old order never deauthorized anything) and
    the outcome is audited with the purge; a revoke from the club's own Stripe
    dashboard now also expires that account's open checkouts, stops the
    renewal of every chain opened on it, logs the disconnect and tells the
    owners how many subscriptions they must end in Stripe (summed on «Здраве»
    for 30 days); `invoice.payment_failed` is handled (0062: an audit row on
    the chain per invoice, mail to the member and the owners); the webhook
    drops an event whose `livemode` disagrees with the key's mode; amounts are
    compared only in EUR (anything else is `unapplied`, `currency_mismatch`);
    an unparsable 2xx from Stripe is a retried error, not an empty object; the
    Connect callback is gated like checkout. Left for later: disputes
    (`charge.dispute.*`), `customer_email` prefill, a sweep attempt cap, a
    `club_checkouts (club_id, payment_ref)` unique index, `RETURNING` on the
    payments insert.
  - [ ] **Operator decisions:** the NGO admin acts as the club on money,
    erasure, messages and staff (every act logged as `ngo_admin`) — keep as
    "processor with write", or narrow those to `clubStaffWriteScope`; a
    manager (settings.manage) may re-point Stripe and change the invoice
    identity (legal name, EIK, IBAN) — owner-only?; the minor-signature note
    and the consumer-withdrawal checkbox (the two questions of 2026-10-30).
  - [x] **Lifecycle mail (0059):** a paying club's owners are told when the
    trial ends in a week and tomorrow, when coverage ran out (the grace
    begins), when the grace is over (read-only, page hidden) and when the
    association suspends the club — each milestone once, with the
    association's address; a rejected applicant gets a mail instead of
    silence. Daily with `club.expiry`; the admin's «Отхвърли» enqueues it.
  - [ ] **Later:** the club e2e smoke spec as a deploy gate (it exists;
    e2e.yml is not a gate yet); the weekday in dates; a member-facing
    invoice; `club_notifications.user_id` counted in `account_deletions`;
    the account export's later club datasets; the SMS adapter.
- [x] **Front page v2 and the clubs page (2026-10-31, `feat/front-page-v2`
  on top of `feat/clubs-parity` + `feat/front-page`)** — the operator's brief:
  the front page is the players' page and mentions the club module in ONE
  light section, which opens a dedicated page that shows EVERY function and
  is built to convert. Front page: the dot-map hero with a trust line from
  `mv_national_stats`, «Как работи», the тренировки rail, a dark numbers
  band (the dot map's count, municipalities, this week's тренировки, 30 days
  of contributions), contribute, the passport (the fourteen coins, points,
  streaks, divisions — catalogue and counts, never a name), the one clubs
  band, four principles, a four-column footer. `/za-klubove`: the complete
  catalogue (`lib/src/clubs/catalogue.ts`, 19 areas; `catalogue.test.ts`
  proves every tier-gated feature has a row, the web test that every row
  has its words), the audience band, six «само в POPS» tiles, three price
  cards from ONE constant (`lib/src/clubs/pricing-public.ts`; the
  application form reads the same prices, the admin hint the same cap) with a grid
  whose ticks come from the tier matrix, four steps, ten questions, one
  call to action throughout plus a floating one. The page never sells what
  is not there: a row behind a switched-off service reads «скоро»
  (`apps/web/lib/clubs/landing.ts` rowState), the Stripe sentence and the
  «без комисиона» line exist only while `CLUB_PAYMENTS_ENABLED` is on and
  `STRIPE_APPLICATION_FEE_BP` is zero. Product screenshots come from
  `apps/web/scripts/marketing-shots/shots.mjs` (signs in like the e2e suite,
  one picture per area of the demo club, WebP + manifest; fixture names
  only). Podkrepi and the Terms no longer say «няма платени функции».
  - [x] **Operator corrections (2026-10-31):** no second menu — the
    marketing header is gone and «Данни» + «За клубове» (the latter only
    while `CLUBS_ENABLED`) sit at the foot of the side rail (`NAV_MORE`,
    `apps/web/components/shell/app-nav.tsx`); prices €49.99 / €99.99 /
    €149.99 with a 30-day trial on EVERY tier (the entry plan renamed
    «Базов», copy says `{days}` from `CLUB_TRIAL_DAYS`) — the free community tier
    is withdrawn in the logic too (`clubAccessState`, `clubWritableSql` and
    its six inline twins, `approveClub` grants the trial on any tier, the
    lifecycle mails cover every tier, every facility block reads «Платено
    представяне», every club website link is `sponsored`); no competitor is
    named on any page; the club «офис» is now «платформата за управление
    (на бизнеса)» in every string, bg and en. Migration 0060 gives any active
    or suspended club with neither date the trial it would get today, and
    `apps/web/tests/journeys/clubs-access.test.ts` holds the TS and SQL rules
    equal over every tier, status and date (and NULL-free).
  - [x] **Contract, not «без обвързващ срок» (operator correction
    2026-10-31):** after the free trial a club signs a contract for at least
    `CLUB_CONTRACT_MONTHS` (12), invoiced monthly or yearly as it chooses,
    renewing yearly unless noticed `CLUB_CONTRACT_NOTICE_MONTHS` (1) before
    the term ends (`lib/src/clubs/contract.ts`, derived like the access
    state, gates nothing). Migration 0061 adds the three facts the operator
    records in the plan form of `/admin/klubove/<slug>` (start, invoicing,
    notice received) and the `club_contract_renewing` owner mail, sent
    `CLUB_CONTRACT_REMINDER_DAYS` (30) before the notice deadline. The owner
    reads the terms in «Настройки → Договор». The clubs page, the
    application form, the Terms, the trial-ending mail and the close hint
    state the contract with `{months}` / `{notice}`, and
    `apps/web/tests/clubs-landing.test.ts` refuses a typed term or a
    returning «без обвързващ срок».
  - [ ] **Operator decisions:** whether the prices are shown «без ДДС» (the
    VAT line is deliberately neutral);
    flat per month or per `members_active` (MONETISATION S7 names the
    latter as the invoice basis; the cards say the former — the step copy
    now names neither); the «до два работни дни» review promise (nothing
    enforces it); a demo club in production for «Разгледайте примерен
    клуб»; `CLUBS_ENABLED=true` in production before launch, or neither the
    band nor the page exists.
  - [ ] **Later:** a richer seeded demo club for the screenshots (today
    they are the QA club's five members); an owner-side «Закрийте клуба»
    action (the page says «с едно писмо» because only the operator can
    archive); the sticky call to action on phones sits above the tab bar's
    FAB — check on a real device.
---

## 10. Cadence & top risks

**Weekly:** PR reviews via code-reviewer; weekly QA session prompt; ROADMAP checkboxes. **Stage close:** CLAUDE.md update, metrics snapshot in `/docs/metrics/`, staging→prod release.

Risks, ranked, unchanged where still true: (1) ops-not-code — ambassadors and real weekly sessions gate Stages 3–4; (2) data credibility — audit gates are non-optional; (3) solo bus factor — docs discipline + grant line-item for a second dev; (4) scope creep toward booking — stay out; (5) GDPR-minors — stop-the-line rule. **New v2 risk (6): you are now your own SRE.** A managed platform's uptime/backup guarantees are gone; the compose stack, off-box backups, and the performed restore drill are the mitigation — skipping the drill converts this risk from managed to ignored.
