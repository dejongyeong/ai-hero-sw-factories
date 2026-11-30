// ─── Notification Feed: the popover's decisions ───
// The pure rules behind the bell's popover, kept out of the component so they
// can be tested: how rows are grouped by day, how far the popover pages, which
// state its body shows, when the "Powered by Knock" footer appears, and how a
// filter is asked of Knock.

import { z } from "zod";
import { knockWorkflowCategory, type FeedCategory } from "~/lib/notifications";

export type DayLabel = "Today" | "Yesterday" | "Earlier";

export type DayGroup<T> = { label: DayLabel; items: T[] };

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function dayLabel(iso: string, now: Date): DayLabel {
  const today = startOfDay(now);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const time = new Date(iso).getTime();
  if (time >= today.getTime()) return "Today";
  if (time >= yesterday.getTime()) return "Yesterday";
  return "Earlier";
}

/**
 * Groups newest-first Feed items under Today, Yesterday and Earlier, by the
 * person's local calendar day. Order within and between groups is kept.
 */
export function groupByDay<T extends { inserted_at: string }>(
  items: T[],
  now: Date
): DayGroup<T>[] {
  const groups: DayGroup<T>[] = [];
  for (const item of items) {
    const label = dayLabel(item.inserted_at, now);
    const last = groups.at(-1);
    if (last?.label === label) last.items.push(item);
    else groups.push({ label, items: [item] });
  }
  return groups;
}

/** The popover loads this many Notifications at a time as you scroll. */
export const POPOVER_PAGE_SIZE = 20;
/** The popover stops here; the Notifications page holds the rest. */
export const POPOVER_CAP = 50;

export type PopoverPage<T> = {
  /** The rows to show, never more than the cap. */
  visible: T[];
  /** How many to ask for on the next scroll, or null to stop loading. */
  nextPageSize: number | null;
  /** "Showing the latest 50 of N" once the cap hides some, otherwise null. */
  capNote: string | null;
};

/**
 * Decides what the popover shows of the loaded Feed: up to POPOVER_CAP rows,
 * loaded POPOVER_PAGE_SIZE at a time, then a note saying how many exist.
 */
export function popoverPage<T>(
  loaded: T[],
  { total, hasMore }: { total: number; hasMore: boolean }
): PopoverPage<T> {
  const visible = loaded.slice(0, POPOVER_CAP);
  const room = POPOVER_CAP - visible.length;
  return {
    visible,
    nextPageSize:
      hasMore && room > 0 ? Math.min(POPOVER_PAGE_SIZE, room) : null,
    capNote:
      room === 0 && total > POPOVER_CAP
        ? `Showing the latest ${POPOVER_CAP} of ${total}`
        : null,
  };
}

/** The Notifications page loads this many at a time; it has no cap. */
export const HISTORY_PAGE_SIZE = 25;

export type HistoryPage = {
  /** How many to ask for next, by scrolling or Load more, or null to stop. */
  nextPageSize: number | null;
  /** "Showing X of N". */
  showing: string;
};

/**
 * Decides what the Notifications page shows of the loaded Feed: everything
 * loaded, HISTORY_PAGE_SIZE more at a time until the whole history is in.
 */
export function historyPage(
  loadedCount: number,
  { total, hasMore }: { total: number; hasMore: boolean }
): HistoryPage {
  return {
    nextPageSize: hasMore ? HISTORY_PAGE_SIZE : null,
    showing: `Showing ${loadedCount} of ${Math.max(total, loadedCount)}`,
  };
}

export type FeedBody =
  | { kind: "loading" }
  | { kind: "rows" }
  | { kind: "empty"; title: string; detail: string }
  | { kind: "error"; title: string; detail: string };

/** How the Feed's first fetch went: still waiting, back, or failed. */
export type FeedLoad = "pending" | "loaded" | "failed";

/**
 * Picks what the Feed's body shows. Skeleton rows until the first fetch has
 * come back, so the empty state never flashes up before the Notifications,
 * and an error rather than the empty state when the fetch failed.
 */
export function feedBody({
  load,
  count,
  unreadOnly,
  category = null,
}: {
  load: FeedLoad;
  count: number;
  unreadOnly: boolean;
  /** The category chip that's on, or null for All. */
  category?: FeedCategory | null;
}): FeedBody {
  if (count > 0) return { kind: "rows" };
  if (load === "pending") return { kind: "loading" };
  if (load === "failed") {
    return {
      kind: "error",
      title: "Couldn't load Notifications.",
      detail: "Try again in a moment.",
    };
  }
  if (unreadOnly) {
    return {
      kind: "empty",
      title: "You're all caught up",
      detail: "Nothing unread here.",
    };
  }
  if (category) {
    return {
      kind: "empty",
      title: `No ${category} Notifications`,
      detail: `Notifications about ${category} will show up here.`,
    };
  }
  return {
    kind: "empty",
    title: "No Notifications yet",
    detail:
      "When something concerns you, such as a reply or a refund update, it'll show up here.",
  };
}

// ─── Filters ───
// A category chip (or All) and the Unread toggle, combined. Knock does the
// filtering, by workflow category and status, so a filter also finds older
// Notifications that haven't loaded yet.

export type FeedFilter = {
  /** The category chip that's on, or null for All. */
  category: FeedCategory | null;
  unreadOnly: boolean;
};

/** The popover opens on Unread whenever anything is unread, else on All. */
export function openingFilter(unreadCount: number): FeedFilter {
  return { category: null, unreadOnly: unreadCount > 0 };
}

/** The Knock feed options that fetch a filter's Notifications. */
export function feedFilterOptions(filter: FeedFilter): {
  status: "unread" | "all";
  workflow_categories?: string[];
} {
  return {
    status: filter.unreadOnly ? "unread" : "all",
    ...(filter.category && {
      workflow_categories: [knockWorkflowCategory(filter.category)],
    }),
  };
}

/**
 * How many Notifications match the filter, for "Showing X of N". Knock's
 * `total_count` honours `workflow_categories` but ignores `status: "unread"`,
 * so with Unread on the count is its `unread_count`, which honours both.
 */
export function filterTotal(
  metadata: { total_count: number; unread_count: number },
  filter: FeedFilter
): number {
  return filter.unreadOnly ? metadata.unread_count : metadata.total_count;
}

/** A key per filter, so each gets its own feed store. */
export function feedFilterKey(filter: FeedFilter): string {
  return `${filter.category ?? "all"}:${filter.unreadOnly ? "unread" : "any"}`;
}

/** The Notifications page, carrying the filter that's on. */
export function notificationsHref(filter: FeedFilter): string {
  const params = new URLSearchParams();
  if (filter.category) {
    params.set("category", knockWorkflowCategory(filter.category));
  }
  if (filter.unreadOnly) params.set("unread", "1");
  const query = params.toString();
  return query ? `/notifications?${query}` : "/notifications";
}

/** The Notifications page's search params; anything unreadable is left out. */
const feedSearchSchema = z.object({
  category: z.string().optional(),
  unread: z.literal("1").optional().catch(undefined),
});

/**
 * The filter the Notifications page opens on, read back from the URL that
 * notificationsHref built. A category the person has no chip for opens on All.
 */
export function filterFromSearch(
  search: string | URLSearchParams,
  chips: FeedCategory[]
): FeedFilter {
  const { category, unread } = feedSearchSchema.parse(
    Object.fromEntries(new URLSearchParams(search))
  );
  return {
    category:
      chips.find((chip) => knockWorkflowCategory(chip) === category) ?? null,
    unreadOnly: unread === "1",
  };
}

/** Where the "Powered by Knock" footer links, as Knock asks. */
export const KNOCK_BRANDING_URL =
  "https://knock.app?utm_source=powered-by-knock&utm_medium=referral&utm_campaign=knock-branding-feed";

/**
 * Whether the "Powered by Knock" footer shows: whenever Knock's Feed settings
 * say branding is required, except while skeleton rows show. It goes away on
 * its own if the plan stops requiring it.
 */
export function showsKnockBranding(
  settings: { features: { branding_required: boolean } } | null,
  body: FeedBody
): boolean {
  return body.kind !== "loading" && settings?.features.branding_required === true;
}
