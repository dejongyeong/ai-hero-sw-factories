import { AlertTriangle } from "lucide-react";
import {
  data,
  isRouteErrorResponse,
  useLocation,
  useRouteLoaderData,
} from "react-router";
import type { Route } from "./+types/notifications";
import type { loader as appLayoutLoader } from "./layout.app";
import { NotificationsPage } from "~/components/notifications-page";
import { db } from "~/db";
import { feedFilters } from "~/lib/notification-audience.server";
import { filterFromSearch } from "~/lib/notification-feed";
import { getCurrentUserId } from "~/lib/session";

export function meta() {
  return [
    { title: "Notifications — Cadence" },
    { name: "description", content: "Every Notification you've received" },
  ];
}

export async function loader({ request }: Route.LoaderArgs) {
  const currentUserId = await getCurrentUserId(request);
  if (!currentUserId) {
    throw data("Select a user from the DevUI panel to see your Notifications.", {
      status: 401,
    });
  }

  const filters = feedFilters(db, currentUserId);
  return {
    filters,
    // The filter the popover's View all notifications link carried over.
    initialFilter: filterFromSearch(new URL(request.url).search, filters),
  };
}

export default function Notifications({ loaderData }: Route.ComponentProps) {
  const location = useLocation();
  // The layout connects the Knock Feed; without a session there's none.
  const layout = useRouteLoaderData<typeof appLayoutLoader>("routes/layout.app");
  return (
    <NotificationsPage
      // A new visit (say, View all from the popover again) starts afresh on
      // the filter it carries.
      key={location.key}
      live={Boolean(layout?.knockFeed)}
      filters={loaderData.filters}
      initialFilter={loaderData.initialFilter}
    />
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let title = "Something went wrong";
  let message = "An unexpected error occurred.";

  if (isRouteErrorResponse(error)) {
    if (error.status === 401) {
      title = "Sign in required";
      message =
        typeof error.data === "string"
          ? error.data
          : "Please select a user from the DevUI panel.";
    } else {
      title = `Error ${error.status}`;
      message = typeof error.data === "string" ? error.data : error.statusText;
    }
  }

  return (
    <div className="flex min-h-[50vh] items-center justify-center p-6">
      <div className="text-center">
        <AlertTriangle className="mx-auto mb-4 size-12 text-muted-foreground" />
        <h1 className="mb-2 text-2xl font-bold">{title}</h1>
        <p className="text-muted-foreground">{message}</p>
      </div>
    </div>
  );
}
