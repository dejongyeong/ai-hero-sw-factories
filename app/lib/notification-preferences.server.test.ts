import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "~/db/schema";
import { UserRole } from "~/db/schema";
import { createTestDb } from "~/test/setup";
import type { NotificationWorkflow } from "./notifications";
import {
  loadNotificationPreferences,
  saveNotificationPreferences,
  knockPreferenceStore,
  type KnockUsersApi,
  type NotificationPreferenceStore,
  type WorkflowPreferences,
} from "./notification-preferences.server";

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

/** A preference store over a map of Knock user id to workflow preferences. */
function memoryStore(initial: Record<string, WorkflowPreferences> = {}) {
  const stored = { ...initial };
  const merges: { userId: string; workflows: WorkflowPreferences }[] = [];
  const store: NotificationPreferenceStore = {
    async get(userId) {
      return stored[userId] ?? {};
    },
    async merge(person, workflows) {
      merges.push({ userId: person.id, workflows });
      stored[person.id] = { ...stored[person.id], ...workflows };
    },
  };
  return { store, stored, merges };
}

const failingStore: NotificationPreferenceStore = {
  async get() {
    throw new Error("Knock is down");
  },
  async merge() {
    throw new Error("Knock is down");
  },
};

function enabledByWorkflow(
  switches: { workflow: NotificationWorkflow; enabled: boolean }[]
) {
  return Object.fromEntries(switches.map((s) => [s.workflow, s.enabled]));
}

describe("loadNotificationPreferences", () => {
  it("starts every switch on, New Purchase included", async () => {
    const instructor = person("Ada", UserRole.Instructor);
    ownCourse(instructor.id);

    const switches = await loadNotificationPreferences(
      db,
      instructor.id,
      memoryStore().store
    );

    expect(enabledByWorkflow(switches)).toEqual({
      "comment-reply": true,
      "new-question": true,
      "new-purchase": true,
    });
  });

  it("shows a switch the person turned off as off", async () => {
    const student = person("Liam", UserRole.Student);
    enrol(student.id);
    const { store } = memoryStore({
      [`cadence-${student.id}`]: { "new-lessons": false },
    });

    const switches = await loadNotificationPreferences(db, student.id, store);

    expect(enabledByWorkflow(switches)).toEqual({
      "comment-reply": true,
      "new-lessons": false,
    });
  });

  it("shows every switch at its default when the store fails", async () => {
    const student = person("Liam", UserRole.Student);
    enrol(student.id);

    const switches = await loadNotificationPreferences(
      db,
      student.id,
      failingStore
    );

    expect(enabledByWorkflow(switches)).toEqual({
      "comment-reply": true,
      "new-lessons": true,
    });
  });
});

describe("saveNotificationPreferences", () => {
  it("merges every switch the person sees, on if ticked and off if not", async () => {
    const student = person("Liam", UserRole.Student);
    enrol(student.id);
    const { store, merges } = memoryStore();

    const saved = await saveNotificationPreferences(
      db,
      student.id,
      ["comment-reply"],
      store
    );

    expect(saved).toBe(true);
    expect(merges).toEqual([
      {
        userId: `cadence-${student.id}`,
        workflows: { "comment-reply": true, "new-lessons": false },
      },
    ]);
  });

  it("ignores switches the person can't receive", async () => {
    const student = person("Liam", UserRole.Student);
    enrol(student.id);
    const { store, merges } = memoryStore();

    await saveNotificationPreferences(
      db,
      student.id,
      ["comment-reply", "new-lessons", "new-purchase", "refund-request-approved"],
      store
    );

    expect(merges[0].workflows).toEqual({
      "comment-reply": true,
      "new-lessons": true,
    });
  });

  it("turning a switch back on is read back as on", async () => {
    const instructor = person("Ada", UserRole.Instructor);
    ownCourse(instructor.id);
    const { store } = memoryStore();

    await saveNotificationPreferences(db, instructor.id, [], store);
    await saveNotificationPreferences(
      db,
      instructor.id,
      ["new-purchase"],
      store
    );

    expect(
      enabledByWorkflow(
        await loadNotificationPreferences(db, instructor.id, store)
      )
    ).toEqual({
      "comment-reply": false,
      "new-question": false,
      "new-purchase": true,
    });
  });

  it("reports failure instead of throwing when the store fails", async () => {
    const student = person("Liam", UserRole.Student);
    enrol(student.id);

    await expect(
      saveNotificationPreferences(db, student.id, [], failingStore)
    ).resolves.toBe(false);
  });
});

/** Knock's users API, as far as the preference store uses it. */
function fakeKnockUsers(sets: Record<string, unknown>) {
  const updates: { userId: string; body: unknown }[] = [];
  const users: KnockUsersApi = {
    async getPreferences(userId, setId) {
      const set = sets[`${userId}/${setId}`];
      if (!set) throw Object.assign(new Error("Not found"), { status: 404 });
      return set as { workflows?: Record<string, unknown> | null };
    },
    async update(userId, body) {
      updates.push({ userId, body });
      return {};
    },
  };
  return { users, updates };
}

describe("knockPreferenceStore", () => {
  it("reads workflow switches from the default preference set", async () => {
    const { users } = fakeKnockUsers({
      "cadence-1/default": {
        id: "default",
        workflows: {
          "new-lessons": false,
          "comment-reply": true,
          "new-question": { channel_types: { in_app_feed: false } },
        },
      },
    });

    await expect(knockPreferenceStore({ users }).get("cadence-1")).resolves
      .toEqual({ "new-lessons": false, "comment-reply": true });
  });

  it("reads a person Knock doesn't know yet as all defaults", async () => {
    const { users } = fakeKnockUsers({});

    await expect(
      knockPreferenceStore({ users }).get("cadence-1")
    ).resolves.toEqual({});
  });

  it("merges switches into the default set, identifying the person inline", async () => {
    const { users, updates } = fakeKnockUsers({});

    await knockPreferenceStore({ users }).merge(
      { id: "cadence-1", name: "Liam", email: "liam@example.com" },
      { "new-lessons": false }
    );

    expect(updates).toEqual([
      {
        userId: "cadence-1",
        body: {
          name: "Liam",
          email: "liam@example.com",
          preferences: { default: { workflows: { "new-lessons": false } } },
        },
      },
    ]);
  });
});

/** A Published course the given Instructor owns. */
function ownCourse(instructorId: number) {
  const category = db
    .insert(schema.categories)
    .values({ name: `Cat${instructorId}`, slug: `cat-${instructorId}` })
    .returning()
    .get();
  return db
    .insert(schema.courses)
    .values({
      title: "Introduction to TypeScript",
      slug: `intro-ts-${instructorId}`,
      description: "Types",
      salesCopy: "Learn types.",
      instructorId,
      categoryId: category.id,
      status: schema.CourseStatus.Published,
    })
    .returning()
    .get();
}

/** Enrols the person on a Published course someone else teaches. */
function enrol(userId: number) {
  const owner = person(`Owner${userId}`, UserRole.Instructor);
  const course = ownCourse(owner.id);
  db.insert(schema.enrollments)
    .values({ userId, courseId: course.id })
    .run();
}
