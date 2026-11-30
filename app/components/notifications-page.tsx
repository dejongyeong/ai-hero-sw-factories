import { useState } from "react";
import { useNavigate } from "react-router";
import {
  KnockFeedProvider,
  useFeedSettings,
  useKnockFeed,
} from "@knocklabs/react";
import type { FeedItem } from "@knocklabs/client";
import { Button } from "~/components/ui/button";
import {
  FeedBodyView,
  FeedGroups,
  FilterChips,
  MarkAllReadButton,
  PoweredByKnock,
  useFilteredFeed,
  useLoadOnScroll,
  type FeedClient,
  type FeedSettings,
} from "~/components/notification-bell";
import {
  feedBody,
  feedFilterKey,
  feedFilterOptions,
  HISTORY_PAGE_SIZE,
  historyPage,
  showsKnockBranding,
  type FeedFilter,
} from "~/lib/notification-feed";
import type { FeedCategory } from "~/lib/notifications";

// ─── Notifications page: the whole Feed ───
// The popover's Feed at full length: the same chips, Unread toggle, rows,
// marking read and click-through, but no cap. It loads HISTORY_PAGE_SIZE at a
// time as you scroll, with Load more as a fallback. Read Notifications stay.

export function NotificationsPage({
  live,
  filters,
  initialFilter,
}: {
  /** Whether there's a Knock Feed (a NotificationFeedProvider session). */
  live: boolean;
  /** The Feed category chips the person sees, after "All". */
  filters: FeedCategory[];
  /** The filter carried over from the popover. */
  initialFilter: FeedFilter;
}) {
  const [filter, setFilter] = useState(initialFilter);
  const chips = (
    <FilterChips filters={filters} filter={filter} onChange={setFilter} />
  );
  return live ? (
    <LiveHistory filter={filter} chips={chips} />
  ) : (
    <HistoryLayout unreadCount={0} onMarkAllRead={null} chips={chips}>
      <FeedBodyView
        body={feedBody({ load: "loaded", count: 0, ...filter })}
        renderRows={() => null}
      />
    </HistoryLayout>
  );
}

/** The page's card: a header with Mark all read, the chips, then the body. */
function HistoryLayout({
  unreadCount,
  onMarkAllRead,
  chips,
  children,
}: {
  unreadCount: number;
  onMarkAllRead: (() => void) | null;
  chips: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto max-w-3xl p-6 lg:p-8">
      <div className="mb-6 flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Notifications</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Everything Cadence has told you about, newest first.
          </p>
        </div>
        <MarkAllReadButton
          unreadCount={unreadCount}
          onMarkAllRead={onMarkAllRead}
        />
      </div>
      {/* Not clipped, so the day headers stay sticky as the page scrolls. */}
      <div className="rounded-xl border bg-popover text-popover-foreground">
        {chips}
        {children}
      </div>
    </div>
  );
}

/**
 * The live page: the unfiltered store's count and Feed settings, and a
 * nested feed store for the filter that's on, as the popover has.
 */
function LiveHistory({
  filter,
  chips,
}: {
  filter: FeedFilter;
  chips: React.ReactNode;
}) {
  const { feedClient: rootClient, useFeedStore } = useKnockFeed();
  const unreadCount = useFeedStore((state) => state.metadata.unread_count);
  const { settings } = useFeedSettings(rootClient);

  return (
    <KnockFeedProvider
      feedId={rootClient.feedId}
      defaultFeedOptions={{
        page_size: HISTORY_PAGE_SIZE,
        mode: "rich",
        ...feedFilterOptions(filter),
      }}
    >
      <FilteredHistory
        key={feedFilterKey(filter)}
        rootClient={rootClient}
        unreadCount={unreadCount}
        filter={filter}
        chips={chips}
        settings={settings}
      />
    </KnockFeedProvider>
  );
}

function FilteredHistory({
  rootClient,
  unreadCount,
  filter,
  chips,
  settings,
}: {
  rootClient: FeedClient;
  unreadCount: number;
  filter: FeedFilter;
  chips: React.ReactNode;
  settings: FeedSettings;
}) {
  const feed = useFilteredFeed(rootClient, filter);
  const navigate = useNavigate();
  const page = historyPage(feed.shown.length, {
    total: feed.total,
    hasMore: feed.hasMore,
  });
  const sentinelRef = useLoadOnScroll({
    nextPageSize: page.nextPageSize,
    canFetch: feed.canFetch && feed.body.kind === "rows",
    loadedCount: feed.shown.length,
    onLoadMore: feed.loadMore,
  });

  const open = (item: FeedItem, href: string | null) => {
    feed.markRead(item);
    if (href) void navigate(href);
  };

  return (
    <HistoryLayout
      unreadCount={unreadCount}
      onMarkAllRead={feed.markAllRead}
      chips={chips}
    >
      <FeedBodyView
        body={feed.body}
        renderRows={() => (
          <>
            <FeedGroups
              items={feed.shown}
              describe={feed.describe}
              onOpen={open}
              onMarkRead={feed.markRead}
            />
            <div
              ref={sentinelRef}
              className="flex flex-col items-center gap-2 border-t px-4 py-4 text-xs text-muted-foreground"
            >
              {page.nextPageSize !== null && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!feed.canFetch}
                  onClick={() => {
                    if (page.nextPageSize !== null) {
                      feed.loadMore(page.nextPageSize);
                    }
                  }}
                >
                  {feed.loadingMore ? "Loading more…" : "Load more"}
                </Button>
              )}
              <span>{page.showing}</span>
            </div>
          </>
        )}
      />
      {showsKnockBranding(settings, feed.body) && (
        <PoweredByKnock className="border-t py-2" />
      )}
    </HistoryLayout>
  );
}
