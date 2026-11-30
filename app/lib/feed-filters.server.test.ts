import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "~/db/schema";
import { TeamMemberRole, UserRole } from "~/db/schema";
import type { Db } from "~/db";
import { createTestDb, seedBaseData } from "~/test/setup";
import { feedFilters } from "./feed-filters.server";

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

describe("feedFilters", () => {
  it("gives a Student who bought a course Discussions, Refunds and Lessons", () => {
    buy(base.user.id);
    enrol(base.user.id);

    expect(feedFilters(db, base.user.id)).toEqual([
      "Discussions",
      "Refunds",
      "Lessons",
    ]);
  });

  it("gives a Student who Claimed a Seat Discussions and Lessons, with no Purchase to refund", () => {
    enrol(base.user.id);

    expect(feedFilters(db, base.user.id)).toEqual(["Discussions", "Lessons"]);
  });

  it("gives an Instructor Discussions and Enrollments", () => {
    expect(feedFilters(db, base.instructor.id)).toEqual([
      "Discussions",
      "Enrollments",
    ]);
  });

  it("gives a Team Admin who isn't enrolled Refunds and Team", () => {
    const teamAdmin = addUser("Tess", UserRole.Student);
    buy(teamAdmin.id);
    makeTeamAdmin(teamAdmin.id);

    expect(feedFilters(db, teamAdmin.id)).toEqual(["Refunds", "Team"]);
  });

  it("gives a Platform Admin Discussions and Refunds, never Enrollments or Lessons", () => {
    const admin = addUser("Ada", UserRole.Admin);
    enrol(admin.id);

    expect(feedFilters(db, admin.id)).toEqual(["Discussions", "Refunds"]);
  });

  it("gives an Instructor enrolled on their own course no Lessons for it", () => {
    enrol(base.instructor.id);

    expect(feedFilters(db, base.instructor.id)).toEqual([
      "Discussions",
      "Enrollments",
    ]);
  });

  it("gives a Lapsed Student who still has Comments Discussions, for replies to them", () => {
    buy(base.user.id);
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
      .values({ lessonId: lesson.id, userId: base.user.id, body: "Hi" })
      .run();

    expect(feedFilters(db, base.user.id)).toEqual(["Discussions", "Refunds"]);
  });

  it("gives an unknown person no chips", () => {
    expect(feedFilters(db, 9999)).toEqual([]);
  });
});
