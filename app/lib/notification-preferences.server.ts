import { and, eq } from "drizzle-orm";
import type { Db } from "~/db";
import {
  TeamMemberRole,
  UserRole,
  enrollments,
  teamMembers,
  users,
} from "~/db/schema";
import { NotificationWorkflow } from "~/lib/notifications";

// ─── Notification preferences ───
// One on/off switch per switchable Notification the person can receive.

/** What a person is, as far as which Notifications can reach them. */
type Recipient = {
  role: UserRole;
  isTeamAdmin: boolean;
  isEnrolled: boolean;
};

/**
 * Someone who learns on Cadence: anyone with an Enrollment, or a Student who
 * may enrol. A Team Admin is a Student by role but buying Seats doesn't make
 * them a learner, so they count only once enrolled themselves.
 */
function isLearner(p: Recipient) {
  return p.isEnrolled || (p.role === UserRole.Student && !p.isTeamAdmin);
}

/** Staff post Comments on any lesson they look after. */
function isStaff(p: Recipient) {
  return p.role === UserRole.Instructor || p.role === UserRole.Admin;
}

/**
 * Every switchable Notification, in catalogue order, with who can receive it.
 * Refund outcomes are always sent, so they have no switch.
 */
const SWITCHES: {
  workflow: NotificationWorkflow;
  canReceive: (person: Recipient) => boolean;
}[] = [
  {
    // Anyone who can post a Comment can be replied to.
    workflow: NotificationWorkflow.CommentReply,
    canReceive: (p) => isStaff(p) || isLearner(p),
  },
  {
    workflow: NotificationWorkflow.NewQuestion,
    canReceive: (p) => p.role === UserRole.Instructor,
  },
  {
    workflow: NotificationWorkflow.RefundRequestRaised,
    canReceive: (p) => p.role === UserRole.Admin,
  },
  {
    workflow: NotificationWorkflow.NewPurchase,
    canReceive: (p) => p.role === UserRole.Instructor,
  },
  {
    workflow: NotificationWorkflow.SeatClaimed,
    canReceive: (p) => p.isTeamAdmin,
  },
  {
    // Platform Admins never get New lessons, even when enrolled.
    workflow: NotificationWorkflow.NewLessons,
    canReceive: (p) => p.role !== UserRole.Admin && isLearner(p),
  },
];

/** The switchable Notifications a person can receive, in catalogue order. */
export function notificationSwitchesFor(
  db: Db,
  userId: number
): NotificationWorkflow[] {
  const user = db.select().from(users).where(eq(users.id, userId)).get();
  if (!user) return [];
  const recipient: Recipient = {
    role: user.role,
    isTeamAdmin: !!db
      .select({ id: teamMembers.id })
      .from(teamMembers)
      .where(
        and(
          eq(teamMembers.userId, userId),
          eq(teamMembers.role, TeamMemberRole.Admin)
        )
      )
      .get(),
    isEnrolled: !!db
      .select({ id: enrollments.id })
      .from(enrollments)
      .where(eq(enrollments.userId, userId))
      .get(),
  };
  return SWITCHES.filter((s) => s.canReceive(recipient)).map(
    (s) => s.workflow
  );
}
