import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "~/db/schema";
import { UserRole } from "~/db/schema";
import { createTestDb } from "~/test/setup";
import { notificationSwitchesFor } from "./notification-preferences.server";

type TestDb = ReturnType<typeof createTestDb>;

let db: TestDb;

beforeEach(() => {
  db = createTestDb();
});

function person(name: string, role: UserRole) {
  return db
    .insert(schema.users)
    .values({ name, email: `${name.toLowerCase()}@example.com`, role })
    .returning()
    .get();
}

describe("notificationSwitchesFor", () => {
  it("shows a Student Comment reply and New lessons", () => {
    const student = person("Liam", UserRole.Student);

    expect(notificationSwitchesFor(db, student.id)).toEqual([
      "comment-reply",
      "new-lessons",
    ]);
  });

  it("shows an Instructor Comment reply, New question and New Purchase", () => {
    const instructor = person("Ada", UserRole.Instructor);

    expect(notificationSwitchesFor(db, instructor.id)).toEqual([
      "comment-reply",
      "new-question",
      "new-purchase",
    ]);
  });

  it("shows a Platform Admin Comment reply and Refund Request raised", () => {
    const admin = person("Grace", UserRole.Admin);

    expect(notificationSwitchesFor(db, admin.id)).toEqual([
      "comment-reply",
      "refund-request-raised",
    ]);
  });

  it("shows a Team Admin who isn't enrolled only Seat claimed", () => {
    const teamAdmin = person("Mia", UserRole.Student);
    makeTeamAdmin(teamAdmin.id);

    expect(notificationSwitchesFor(db, teamAdmin.id)).toEqual([
      "seat-claimed",
    ]);
  });

  it("shows a Team Admin enrolled themselves the Student switches too", () => {
    const teamAdmin = person("Mia", UserRole.Student);
    makeTeamAdmin(teamAdmin.id);
    enrol(teamAdmin.id);

    expect(notificationSwitchesFor(db, teamAdmin.id)).toEqual([
      "comment-reply",
      "seat-claimed",
      "new-lessons",
    ]);
  });

  it("shows an Instructor enrolled on another course New lessons too", () => {
    const instructor = person("Ada", UserRole.Instructor);
    enrol(instructor.id);

    expect(notificationSwitchesFor(db, instructor.id)).toEqual([
      "comment-reply",
      "new-question",
      "new-purchase",
      "new-lessons",
    ]);
  });

  it("shows nothing for someone who doesn't exist", () => {
    expect(notificationSwitchesFor(db, 999)).toEqual([]);
  });
});

function makeTeamAdmin(userId: number) {
  const team = db.insert(schema.teams).values({}).returning().get();
  db.insert(schema.teamMembers)
    .values({
      teamId: team.id,
      userId,
      role: schema.TeamMemberRole.Admin,
    })
    .run();
}

/** Enrols the person on a Published course someone else teaches. */
function enrol(userId: number) {
  const owner = person(`Owner${userId}`, UserRole.Instructor);
  const category = db
    .insert(schema.categories)
    .values({ name: `Cat${userId}`, slug: `cat-${userId}` })
    .returning()
    .get();
  const course = db
    .insert(schema.courses)
    .values({
      title: "Introduction to TypeScript",
      slug: `intro-ts-${userId}`,
      description: "Types",
      salesCopy: "Learn types.",
      instructorId: owner.id,
      categoryId: category.id,
      status: schema.CourseStatus.Published,
    })
    .returning()
    .get();
  db.insert(schema.enrollments)
    .values({ userId, courseId: course.id })
    .run();
}
