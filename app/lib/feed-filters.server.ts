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
import type { FeedCategory } from "~/lib/notifications";

// ─── Notification Feed: which filter chips a person sees ───
// A chip for every category the person can receive, worked out from their
// role and their relationships to courses and Team Licences, so no chip is
// one that would always be empty. The rules follow who each workflow goes to
// (see notify.server.ts).

/**
 * The Feed category chips a person sees after "All", in chip order. Empty for
 * someone Cadence doesn't know.
 *
 * - Discussions: anyone who can get Comment reply or New question. That is a
 *   Platform Admin or an owning Instructor (both can comment anywhere they
 *   speak for), anyone enrolled, and anyone with a Comment still up that
 *   could be replied to.
 * - Refunds: a Platform Admin, or anyone who has made a Purchase (a Student
 *   who bought, or a Team Admin who bought a Team Licence).
 * - Team: a Team Admin.
 * - Enrollments: an Instructor who owns a course. Never a Platform Admin.
 * - Lessons: anyone enrolled on a course they don't own. Never a Platform
 *   Admin.
 */
export function feedFilters(db: Db, userId: number): FeedCategory[] {
  const user = db.select().from(users).where(eq(users.id, userId)).get();
  if (!user) return [];
  const isAdmin = user.role === UserRole.Admin;

  const ownsCourse = exists(
    db
      .select({ id: courses.id })
      .from(courses)
      .where(eq(courses.instructorId, userId))
      .get()
  );
  const enrolled = exists(
    db
      .select({ id: enrollments.id })
      .from(enrollments)
      .where(eq(enrollments.userId, userId))
      .get()
  );
  const enrolledAsStudent = exists(
    db
      .select({ id: enrollments.id })
      .from(enrollments)
      .innerJoin(courses, eq(enrollments.courseId, courses.id))
      .where(
        and(eq(enrollments.userId, userId), ne(courses.instructorId, userId))
      )
      .get()
  );
  const hasLiveComment = exists(
    db
      .select({ id: comments.id })
      .from(comments)
      .where(and(eq(comments.userId, userId), isNull(comments.deletedAt)))
      .get()
  );
  const hasPurchase = exists(
    db
      .select({ id: purchases.id })
      .from(purchases)
      .where(eq(purchases.userId, userId))
      .get()
  );
  const isTeamAdmin = exists(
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
  );

  const chips: Record<FeedCategory, boolean> = {
    Discussions: isAdmin || ownsCourse || enrolled || hasLiveComment,
    Refunds: isAdmin || hasPurchase,
    Team: isTeamAdmin,
    Enrollments: !isAdmin && ownsCourse,
    Lessons: !isAdmin && enrolledAsStudent,
  };
  return FEED_CATEGORIES.filter((category) => chips[category]);
}

/** Every Feed category, in the order its chip appears. */
const FEED_CATEGORIES: FeedCategory[] = [
  "Discussions",
  "Refunds",
  "Team",
  "Enrollments",
  "Lessons",
];

function exists(row: unknown) {
  return row !== undefined;
}
