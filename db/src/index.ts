export { getDb, getPool } from './client.js';
export {
  budgetedMailer,
  MAIL_BUDGET_RETENTION_DAYS,
  mailBudgetToday,
  pruneMailBudget,
  releaseMailBudget,
  takeMailBudget,
} from './mail-budget.js';
export type {
  BudgetedMailerOptions,
  MailBudgetKindToday,
  MailBudgetOutcome,
  MailBudgetSlot,
  MailBudgetToday,
} from './mail-budget.js';
export { checkDbHealth } from './health.js';
export type { DbHealth } from './health.js';
export {
  CROWD_FEED_PAGE_SIZE,
  isRevertable,
  listCrowdEdits,
  MAX_BULK_REVERT,
  REVERTABLE_FIELDS,
  revertAccountEdits,
  revertCrowdEdit,
} from './crowd-edits.js';
export type {
  BulkRevertResult,
  CrowdEditRow,
  CrowdFeedFilters,
  RevertOutcome,
  RevertResult,
} from './crowd-edits.js';
export { refreshStats, STATS_MATVIEWS } from './stats.js';
export { HORIZON_WEEKS, materializeSessions } from './sessions/materialize.js';
export { materializeClubClasses } from './clubs/materialize.js';
export {
  DEMO_CLUB_SLUG,
  DEMO_CLUB_STATUS,
  DemoClubRefusal,
  purgeDemoClub,
  seedDemoClub,
} from './clubs/demo-seed.js';
export type { DemoPurgeReport, DemoSeedReport } from './clubs/demo-seed.js';
export {
  chargeClubBookingFees,
  clubStrikesSql,
  feeMailCandidates,
  renewClubMemberships,
  renewalMailCandidates,
} from './clubs/policies.js';
export {
  applyCheckoutPaid,
  applySubscriptionInvoice,
  expireCheckout,
  markCheckoutUnreachable,
  markPaymentAccountGone,
  markPaymentEvent,
  paymentEventById,
  expireReservationHolds,
  HOLD_GRACE_MINUTES,
  releaseLapsedHolds,
  prunePaymentEvents,
  subscriptionRefsFor,
  pendingPaymentEventIds,
  providerPaymentKnown,
  receiptCandidates,
  recordPaymentEvent,
  recordProviderRefund,
  recordRenewalPaymentFailed,
  recordUnappliedRenewal,
  setPaymentAccountState,
  stopSubscription,
  subscriptionCancelOwed,
} from './clubs/payments.js';
export type {
  CheckoutOutcome,
  PaidCheckout,
  PaymentAccountGone,
  PaymentEvent,
  ReceiptCandidate,
  RenewalPaymentFailure,
} from './clubs/payments.js';
export {
  DATED_NOTIFICATION_KINDS,
  pruneClubRetention,
  type RetentionPruneReport,
} from './clubs/retention.js';
export type {
  FeeLabels,
  FeeMailCandidate,
  RenewalMailCandidate,
  RenewalReport,
} from './clubs/policies.js';
export type { ClubMaterializeOptions, ClubMaterializeReport } from './clubs/materialize.js';
export {
  clubMonthFigures,
  bookingsForMail,
  cancelledOccurrenceBookings,
  claimClubNotification,
  clubForMail,
  clubWeekFigures,
  dueClubReminders,
  clubLifecycleCandidates,
  expiryCandidates,
  inviteForMail,
  isSmsCapRefusal,
  memberForStaffMail,
  memberRecipient,
  operatorRecipients,
  recordClubMonthlyActivity,
  renewalFailureForMail,
  setInviteTokenHash,
  staffRecipients,
  trainerClassesOn,
} from './clubs/mail.js';
export type {
  ClubMonthFigures,
  ClubBookingMail,
  ClubMailClub,
  ClubMemberRecipient,
  ClubWeekFigures,
  ClubLifecycleCandidate,
  ClubLifecycleKind,
  ExpiryCandidate,
  InviteForMail,
  StaffRecipient,
  TrainerClass,
} from './clubs/mail.js';
export { MEMBERSHIP_LAST_VALID_DAY, MEMBERSHIP_WAS_EVER_VALID } from './clubs/validity.js';
export {
  MEMBER_DERIVED_COLUMNS,
  MEMBER_DERIVED_JOINS,
  audienceSql,
  broadcastTargets,
  memberFilterSql,
  memberSegmentSql,
} from './clubs/audience.js';
export {
  BROADCAST_STALE_DAYS,
  activeAutomations,
  automationCandidates,
  automationMailToday,
  broadcastReached,
  broadcastStillSending,
  bulkMailSentToday,
  cancelStaleBroadcasts,
  channelAllowed,
  dueBroadcasts,
  finishBroadcast,
  memberChannels,
  membersChannels,
  notePushResult,
  pushSubscriptionsOf,
  startBroadcast,
} from './clubs/messaging.js';
export type {
  ActiveAutomation,
  AutomationCandidate,
  BroadcastToSend,
  MemberChannels,
  StoredPushSubscription,
} from './clubs/messaging.js';
export { inboxNoticeOf, leadsDue } from './clubs/inbox.js';
export {
  claimWebhookDeliveries,
  disableFailingEndpoints,
  pruneClubIntegrations,
  settleWebhookDelivery,
} from './clubs/webhooks.js';
export type { DueWebhookDelivery, WebhookAttempt } from './clubs/webhooks.js';
export type { InboxNotice, LeadsDue } from './clubs/inbox.js';
export {
  eventPlacesForMail,
  expireEventHolds,
  lockEvent,
  promoteEventWaitlist,
  releaseLapsedEventHolds,
} from './clubs/events.js';
export type { ClubEventPlaceMail, EventPromotion, OnlineProvider } from './clubs/events.js';
export {
  claimDigestSend,
  digestRecipients,
  formatWeekStart,
  weeklyDigest,
  weekStartFor,
  weekWindow,
} from './digest.js';
export type {
  DigestOccurrence,
  DigestRecipient,
  DigestWeek,
  WeeklyDigestOptions,
} from './digest.js';
export type {
  MaterializeFailure,
  MaterializeOptions,
  MaterializeReport,
} from './sessions/materialize.js';
export {
  cancellationRecipients,
  claimNotification,
  dueReminders,
  goingUserIds,
  recipientsFor,
  REMINDER_LEAD_HOURS,
  seriesCancellationRecipients,
  waitlistPlaceSql,
} from './sessions/notifications.js';
export type {
  ReminderKind,
  SessionMailRecipient,
  SessionNotificationKind,
} from './sessions/notifications.js';
export {
  calendarFeed,
  calendarOccurrence,
  calendarToken,
  ensureCalendarToken,
  FEED_PAST_DAYS,
  generateCalendarToken,
  rotateCalendarToken,
} from './sessions/calendar.js';
export type { CalendarFeed, CalendarOccurrence, ClubCalendarBooking } from './sessions/calendar.js';
export {
  adminStandings,
  campaignById,
  campaignBySlug,
  campaignQuarters,
  campaignStanding,
  campaignTotals,
  closeCampaign,
  frozenResults,
  listCampaigns,
  publicStandings,
  quarterHasFacilities,
} from './campaigns.js';
export type {
  CampaignRow,
  CampaignTotals,
  CloseReport,
  FrozenResultRow,
  QuarterOption,
  StandingRow,
} from './campaigns.js';
export { leaderboard, leaderboardCities, memberStanding, monthStart } from './leaderboard.js';
export type {
  LeaderboardEntry,
  LeaderboardOptions,
  LeaderboardPeriod,
  LeaderboardScope,
  MemberStanding,
} from './leaderboard.js';
export { facilityLegend, LEGEND_MIN_DAYS, LEGEND_WINDOW_DAYS } from './legend.js';
export {
  claimModerationNotification,
  decisionMailTarget,
  eraseExpiredNotifierContacts,
  noticeMailTarget,
  NOTIFIER_CONTACT_RETENTION_DAYS,
} from './moderation-mail.js';
export type {
  DecisionMailTarget,
  ModerationNotificationSubject,
  NoticeMailTarget,
} from './moderation-mail.js';
export type { FacilityLegend } from './legend.js';
export {
  attachMetrics,
  attachRoute,
  dayKeyBefore,
  dayStart,
  deleteTraining,
  facilityParticipation,
  memberParticipation,
  memberTrainings,
  participationSports,
  recordTraining,
  setTrainingConsent,
  sportParticipationBoard,
  trainingConsents,
  TrainingConsentError,
} from './training.js';
export type { DayKey, ParticipationEntry, ParticipationOptions, TrainingRow } from './training.js';
export {
  divisionCandidates,
  divisionsExist,
  memberDivision,
  memberTier,
  runDivisionRollover,
  weekBounds,
  weekStandings,
} from './divisions.js';
export type {
  RolloverOptions,
  RolloverReport,
  StandingsOptions as DivisionStandingsOptions,
  StandingRow as DivisionStandingRow,
  WeekKey,
} from './divisions.js';
export {
  appliedStreakFreezes,
  applyStreakFreeze,
  badgeEvaluationCandidates,
  evaluateAndRecordBadges,
  frozenStreakWeeks,
  streakFreezeCandidates,
  markBadgesSeen,
  passportEvents,
  passportHistory,
  passportTotals,
  publicMonthlyActivity,
  publicPassportOwner,
  recordEarnedBadges,
  unseenBadges,
} from './passport.js';
export type {
  MonthlyActivity,
  PassportHistoryEntry,
  PassportTotals,
  PublicPassportOwner,
  RecordBadgesOptions,
} from './passport.js';

export { asQueryable, assertReportSafe, compileMetric, runReport } from './reports/run.js';
export type { RunScope } from './reports/run.js';
export { commitMunicipalImport, previewMunicipalRows } from './import/municipal.js';
export type {
  CommitCounts,
  CommitInput,
  Resolution,
  RowOutcome,
  RowPreview,
} from './import/municipal.js';
export { exportQuery, runExport, assertDatasetSafe } from './opendata/export.js';
export type { ExportQueryOptions } from './opendata/export.js';
export { publicFacilityVisible } from './opendata/visibility.js';
export {
  dumpEntry,
  dumpGeneratedAt,
  dumpManifest,
  dumpStoragePath,
  dumpVersionFor,
  dumpVersions,
  latestDumpVersion,
  pruneDumps,
  recordDump,
} from './opendata/dumps.js';
export type { DumpEntry, DumpManifest } from './opendata/dumps.js';

// Single drizzle instance for the whole workspace. Callers MUST build queries
// with this `sql` rather than importing drizzle-orm directly: pnpm keys package
// instances by their resolved peer deps, so a dependency that drags in one of
// drizzle's optional peers (better-auth pulls kysely) silently creates a second
// drizzle-orm copy whose SQL type is incompatible with this package's `db`.
export { sql } from 'drizzle-orm';
export type { SQL } from 'drizzle-orm';
export { renderSql } from './render-sql.js';
