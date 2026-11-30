import { and, eq, isNull, ne } from "drizzle-orm";
import type { Db } from "~/db";
import {
  TeamMemberRole,
  UserRole,
  comments,
  courses,
  enrollments,
  purchases,
  teamMembers,
  users,
} from "~/db/schema";
import {
  FEED_CATEGORIES,
  NotificationWorkflow,
  feedCategoryOf,
  type FeedCategory,
} from "~/lib/notifications";

// ─── Who can receive each Notification ───
// One rule per workflow, worked out from the person's relationships to courses,
// Purchases and Team Licences, following who notify.server.ts sends it to.
// The Feed's filter chips and the Settings page's switches both come from it,
// so a person never sees a chip or a switch for something that can't reach
// them, and the two can't disagree.

/** What decides which Notifications can reach a person. */
export type RecipientFacts = {
  isPlatformAdmin: boolean;
  isTeamAdmin: boolean;
  ownsCourse: boolean;
  isEnrolled: boolean;
  /** Enrolled on a course someone else owns. */
  isEnrolledOnOthersCourse: boolean;
  /** Has a Comment that hasn't been deleted, so it can still be replied to. */
  hasLiveComment: boolean;
  hasPurchase: boolean;
};

/** The person's RecipientFacts, or null for someone Cadence doesn't know. */
export function recipientFacts(db: Db, userId: number): RecipientFacts | null {
  const user = db
    .select({ role: users.role })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  if (!user) return null;
  return {
    isPlatformAdmin: user.role === UserRole.Admin,
    isTeamAdmin: exists(
      db
        .select({ id: teamMembers.id })
        .from(teamMembers)
        .where(
          and(
            eq(teamMembers.userId, userId),
            eq(teamMembers.role, TeamMemberRole.Admin)
          )
        )
        .get()
    ),
    ownsCourse: exists(
      db
        .select({ id: courses.id })
        .from(courses)
        .where(eq(courses.instructorId, userId))
        .get()
    ),
    isEnrolled: exists(
      db
        .select({ id: enrollments.id })
        .from(enrollments)
        .where(eq(enrollments.userId, userId))
        .get()
    ),
    isEnrolledOnOthersCourse: exists(
      db
        .select({ id: enrollments.id })
        .from(enrollments)
        .innerJoin(courses, eq(enrollments.courseId, courses.id))
        .where(
          and(eq(enrollments.userId, userId), ne(courses.instructorId, userId))
        )
        .get()
    ),
    hasLiveComment: exists(
      db
        .select({ id: comments.id })
        .from(comments)
        .where(and(eq(comments.userId, userId), isNull(comments.deletedAt)))
        .get()
    ),
    hasPurchase: exists(
      db
        .select({ id: purchases.id })
        .from(purchases)
        .where(eq(purchases.userId, userId))
        .get()
    ),
  };
}

function exists(row: unknown) {
  return row !== undefined;
}

/** Someone a refund outcome can go back to: whoever made a Purchase. */
const isBuyer = (f: RecipientFacts) => f.hasPurchase;

/** An Instructor who owns a course; a Platform Admin never counts. */
const isOwningInstructor = (f: RecipientFacts) =>
  f.ownsCourse && !f.isPlatformAdmin;

/** Who can receive each workflow, as notify.server.ts sends it. */
const CAN_RECEIVE: Record<
  NotificationWorkflow,
  (facts: RecipientFacts) => boolean
> = {
  // The author of a Comment. Platform Admins and owning Instructors can
  // comment anywhere they speak for, the enrolled on their courses, and
  // anyone with a Comment still up can be replied to on it.
  [NotificationWorkflow.CommentReply]: (f) =>
    f.isPlatformAdmin || f.ownsCourse || f.isEnrolled || f.hasLiveComment,
  [NotificationWorkflow.NewQuestion]: isOwningInstructor,
  [NotificationWorkflow.RefundRequestRaised]: (f) => f.isPlatformAdmin,
  [NotificationWorkflow.RefundRequestReceived]: isBuyer,
  [NotificationWorkflow.RefundRequestApproved]: isBuyer,
  [NotificationWorkflow.RefundRequestDeclined]: isBuyer,
  [NotificationWorkflow.RefundIssued]: isBuyer,
  [NotificationWorkflow.RefundFailed]: isBuyer,
  [NotificationWorkflow.RefundFailedAdmin]: (f) => f.isPlatformAdmin,
  [NotificationWorkflow.NewPurchase]: isOwningInstructor,
  [NotificationWorkflow.SeatClaimed]: (f) => f.isTeamAdmin,
  // Never a Platform Admin, even enrolled, and never on a course they own.
  [NotificationWorkflow.NewLessons]: (f) =>
    !f.isPlatformAdmin && f.isEnrolledOnOthersCourse,
};

/** Whether the workflow's Notifications can reach the person. */
export function canReceive(
  facts: RecipientFacts,
  workflow: NotificationWorkflow
): boolean {
  return CAN_RECEIVE[workflow](facts);
}

/**
 * The Feed category chips a person sees after "All", in chip order: one for
 * each category holding a workflow that can reach them.
 */
export function feedCategoriesFor(facts: RecipientFacts): FeedCategory[] {
  const workflows = Object.values(NotificationWorkflow).filter((w) =>
    canReceive(facts, w)
  );
  const categories = new Set(workflows.map(feedCategoryOf));
  return FEED_CATEGORIES.filter((category) => categories.has(category));
}

/**
 * The Feed category chips a person sees after "All", in chip order. Empty for
 * someone Cadence doesn't know.
 */
export function feedFilters(db: Db, userId: number): FeedCategory[] {
  const facts = recipientFacts(db, userId);
  return facts ? feedCategoriesFor(facts) : [];
}
