import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "~/db/schema";
import { TeamMemberRole, UserRole } from "~/db/schema";
import type { Db } from "~/db";
import { createTestDb, seedBaseData } from "~/test/setup";
import { feedFilters } from "./notification-audience.server";
import { notificationSwitchesFor } from "./notification-preferences.server";

// Who can receive each Notification decides both the Feed's filter chips and
// the Settings page's switches, so every case checks the two together.

let db: Db;
let base: ReturnType<typeof seedBaseData>;

beforeEach(() => {
  const testDb = createTestDb();
  db = testDb as unknown as Db;
  base = seedBaseData(testDb);
});

function addUser(name: string, role: UserRole) {
  return db
    .insert(schema.users)
    .values({ name, email: `${name.toLowerCase()}@example.com`, role })
    .returning()
    .get();
}

function buy(userId: number, courseId = base.course.id) {
  db.insert(schema.purchases)
    .values({ userId, courseId, amountPaid: 4900 })
    .run();
}

function enrol(userId: number, courseId = base.course.id) {
  db.insert(schema.enrollments).values({ userId, courseId }).run();
}

function makeTeamAdmin(userId: number) {
  const team = db.insert(schema.teams).values({}).returning().get();
  db.insert(schema.teamMembers)
    .values({ teamId: team.id, userId, role: TeamMemberRole.Admin })
    .run();
}

function comment(userId: number) {
  const module = db
    .insert(schema.modules)
    .values({ courseId: base.course.id, title: "Basics", position: 1 })
    .returning()
    .get();
  const lesson = db
    .insert(schema.lessons)
    .values({ moduleId: module.id, title: "Intro", position: 1 })
    .returning()
    .get();
  db.insert(schema.comments)
    .values({ lessonId: lesson.id, userId, body: "Hi" })
    .run();
}

function audience(userId: number) {
  return {
    chips: feedFilters(db, userId),
    switches: notificationSwitchesFor(db, userId),
  };
}

describe("who receives which Notification: chips and switches", () => {
  it("a Student who bought a course", () => {
    buy(base.user.id);
    enrol(base.user.id);

    expect(audience(base.user.id)).toEqual({
      chips: ["Discussions", "Refunds", "Lessons"],
      switches: ["comment-reply", "new-lessons"],
    });
  });

  it("a Student who Claimed a Seat has no Purchase to refund", () => {
    enrol(base.user.id);

    expect(audience(base.user.id)).toEqual({
      chips: ["Discussions", "Lessons"],
      switches: ["comment-reply", "new-lessons"],
    });
  });

  it("a Student not enrolled on anything gets no New lessons", () => {
    expect(audience(base.user.id)).toEqual({ chips: [], switches: [] });
  });

  it("a Lapsed Student who still has a Comment can be replied to", () => {
    buy(base.user.id);
    comment(base.user.id);

    expect(audience(base.user.id)).toEqual({
      chips: ["Discussions", "Refunds"],
      switches: ["comment-reply"],
    });
  });

  it("an Instructor who owns a course", () => {
    expect(audience(base.instructor.id)).toEqual({
      chips: ["Discussions", "Enrollments"],
      switches: ["comment-reply", "new-question", "new-purchase"],
    });
  });

  it("an Instructor with no courses gets no New question or New Purchase", () => {
    const instructor = addUser("Ada", UserRole.Instructor);

    expect(audience(instructor.id)).toEqual({ chips: [], switches: [] });
  });

  it("an Instructor enrolled only on their own course gets no New lessons", () => {
    enrol(base.instructor.id);

    expect(audience(base.instructor.id)).toEqual({
      chips: ["Discussions", "Enrollments"],
      switches: ["comment-reply", "new-question", "new-purchase"],
    });
  });

  it("an Instructor enrolled on someone else's course gets New lessons too", () => {
    const instructor = addUser("Ada", UserRole.Instructor);
    enrol(instructor.id);

    expect(audience(instructor.id)).toEqual({
      chips: ["Discussions", "Lessons"],
      switches: ["comment-reply", "new-lessons"],
    });
  });

  it("a Platform Admin never gets Enrollments or Lessons, even enrolled", () => {
    const admin = addUser("Grace", UserRole.Admin);
    enrol(admin.id);

    expect(audience(admin.id)).toEqual({
      chips: ["Discussions", "Refunds"],
      switches: ["comment-reply", "refund-request-raised"],
    });
  });

  it("a Platform Admin who owns a course gets no New question or New Purchase", () => {
    const admin = addUser("Grace", UserRole.Admin);
    db.update(schema.courses)
      .set({ instructorId: admin.id })
      .run();

    expect(audience(admin.id)).toEqual({
      chips: ["Discussions", "Refunds"],
      switches: ["comment-reply", "refund-request-raised"],
    });
  });

  it("a Team Admin who isn't enrolled", () => {
    const teamAdmin = addUser("Tess", UserRole.Student);
    buy(teamAdmin.id);
    makeTeamAdmin(teamAdmin.id);

    expect(audience(teamAdmin.id)).toEqual({
      chips: ["Refunds", "Team"],
      switches: ["seat-claimed"],
    });
  });

  it("a Team Admin who Claimed a Seat themselves", () => {
    const teamAdmin = addUser("Tess", UserRole.Student);
    buy(teamAdmin.id);
    makeTeamAdmin(teamAdmin.id);
    enrol(teamAdmin.id);

    expect(audience(teamAdmin.id)).toEqual({
      chips: ["Discussions", "Refunds", "Team", "Lessons"],
      switches: ["comment-reply", "seat-claimed", "new-lessons"],
    });
  });

  it("someone Cadence doesn't know", () => {
    expect(audience(9999)).toEqual({ chips: [], switches: [] });
  });
});
