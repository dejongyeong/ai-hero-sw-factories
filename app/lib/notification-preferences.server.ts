import { and, eq } from "drizzle-orm";
import type { Db } from "~/db";
import {
  TeamMemberRole,
  UserRole,
  enrollments,
  teamMembers,
  users,
} from "~/db/schema";
import { Knock } from "@knocklabs/node";
import { knockConfig, knockUserId } from "~/lib/knock.server";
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
  label: string;
  description: string;
  canReceive: (person: Recipient) => boolean;
}[] = [
  {
    // Anyone who can post a Comment can be replied to.
    workflow: NotificationWorkflow.CommentReply,
    label: "Comment reply",
    description: "Someone replies to a Comment you posted.",
    canReceive: (p) => isStaff(p) || isLearner(p),
  },
  {
    workflow: NotificationWorkflow.NewQuestion,
    label: "New question",
    description: "A Student asks a Question on one of your lessons.",
    canReceive: (p) => p.role === UserRole.Instructor,
  },
  {
    workflow: NotificationWorkflow.RefundRequestRaised,
    label: "Refund Request raised",
    description: "A Student asks for a refund. Covers the email too.",
    canReceive: (p) => p.role === UserRole.Admin,
  },
  {
    workflow: NotificationWorkflow.NewPurchase,
    label: "New purchase",
    description: "Someone buys one of your courses.",
    canReceive: (p) => p.role === UserRole.Instructor,
  },
  {
    workflow: NotificationWorkflow.SeatClaimed,
    label: "Seat claimed",
    description: "A Student claims a Seat on one of your Team Licences.",
    canReceive: (p) => p.isTeamAdmin,
  },
  {
    // Platform Admins never get New lessons, even when enrolled.
    workflow: NotificationWorkflow.NewLessons,
    label: "New lessons",
    description: "Lessons are added to a course you're enrolled on.",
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

/** On or off per workflow. A workflow left out is at its default: on. */
export type WorkflowPreferences = Partial<Record<NotificationWorkflow, boolean>>;

/** A person as Knock knows them, identified inline as on a trigger. */
export type PreferencePerson = { id: string; name: string; email: string };

/**
 * Where switches are kept: Knock's `default` preference set, in production.
 * `merge` changes only the workflows it is given and keeps everything else.
 */
export interface NotificationPreferenceStore {
  get(knockUserId: string): Promise<WorkflowPreferences>;
  merge(person: PreferencePerson, workflows: WorkflowPreferences): Promise<void>;
}

/** The preference set Cadence's switches live on. */
const PREFERENCE_SET = "default";

/**
 * The parts of the Knock client the preference store uses, so it can be
 * tested against a fake.
 */
export type KnockUsersApi = {
  getPreferences(
    userId: string,
    setId: string
  ): Promise<{ workflows?: Record<string, unknown> | null }>;
  update(
    userId: string,
    body: Parameters<Knock["users"]["update"]>[1]
  ): Promise<unknown>;
};

function isWorkflow(key: string): key is NotificationWorkflow {
  return SWITCHES.some((s) => s.workflow === key);
}

/**
 * Keeps switches as Knock workflow preferences on the `default` set. A switch
 * covers every channel of its workflow, so each is stored as a plain boolean.
 * Saving identifies the person with the preferences inline (PUT
 * /v1/users/{id}, https://docs.knock.app/api-reference/users/update): Knock
 * creates the person if needed and merges inline preferences into what is
 * already stored rather than replacing it.
 */
export function knockPreferenceStore(knock: {
  users: KnockUsersApi;
}): NotificationPreferenceStore {
  return {
    async get(knockUserId) {
      let set;
      try {
        set = await knock.users.getPreferences(knockUserId, PREFERENCE_SET);
      } catch (error) {
        // Someone Knock hasn't met yet has every switch at its default.
        if ((error as { status?: unknown }).status === 404) return {};
        throw error;
      }
      const workflows: WorkflowPreferences = {};
      for (const [key, value] of Object.entries(set.workflows ?? {})) {
        if (isWorkflow(key) && typeof value === "boolean") {
          workflows[key] = value;
        }
      }
      return workflows;
    },
    async merge(person, workflows) {
      await knock.users.update(person.id, {
        name: person.name,
        email: person.email,
        preferences: { [PREFERENCE_SET]: { workflows } },
      });
    },
  };
}

/** With no Knock key, every switch reads as its default and saving does nothing. */
export const keylessPreferenceStore: NotificationPreferenceStore = {
  async get() {
    return {};
  },
  async merge() {},
};

/** Knock when KNOCK_SECRET_API_KEY is set, otherwise the keyless store. */
export function defaultPreferenceStore(): NotificationPreferenceStore {
  const { secretKey } = knockConfig();
  return secretKey
    ? knockPreferenceStore(new Knock({ apiKey: secretKey }))
    : keylessPreferenceStore;
}

export type NotificationSwitch = {
  workflow: NotificationWorkflow;
  label: string;
  description: string;
  enabled: boolean;
};

/**
 * The person's switches and whether each is on. Every switch starts on; if
 * the store can't be read, every switch shows its default.
 */
export async function loadNotificationPreferences(
  db: Db,
  userId: number,
  store: NotificationPreferenceStore = defaultPreferenceStore()
): Promise<NotificationSwitch[]> {
  const workflows = notificationSwitchesFor(db, userId);
  let stored: WorkflowPreferences = {};
  try {
    stored = await store.get(knockUserId(userId));
  } catch (error) {
    console.error("Could not read Notification preferences", error);
  }
  return SWITCHES.filter((s) => workflows.includes(s.workflow)).map(
    ({ workflow, label, description }) => ({
      workflow,
      label,
      description,
      enabled: stored[workflow] ?? true,
    })
  );
}

/**
 * Saves the person's switches from the workflows they left ticked: each of
 * their switches is stored on or off, merged into what Knock already holds.
 * Anything else submitted, such as a refund outcome, is ignored. Returns
 * false, rather than throwing, if the store couldn't be written.
 */
export async function saveNotificationPreferences(
  db: Db,
  userId: number,
  ticked: readonly string[],
  store: NotificationPreferenceStore = defaultPreferenceStore()
): Promise<boolean> {
  const user = db.select().from(users).where(eq(users.id, userId)).get();
  if (!user) return false;
  const on = new Set(ticked);
  const workflows: WorkflowPreferences = {};
  for (const workflow of notificationSwitchesFor(db, userId)) {
    workflows[workflow] = on.has(workflow);
  }
  try {
    await store.merge(
      { id: knockUserId(user.id), name: user.name, email: user.email },
      workflows
    );
    return true;
  } catch (error) {
    console.error("Could not save Notification preferences", error);
    return false;
  }
}
