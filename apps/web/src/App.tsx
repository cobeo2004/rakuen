import { Outlet } from "@tanstack/react-router";
import { useMemo } from "react";
import { DashboardDataProvider, useTaskDetail } from "./data/DashboardData";
import { fakeDashboardData } from "./data/fake";
import { useLocationState } from "./router/Router";
import { parseGlobalQuery, type Route } from "./router/routes";
import { EvidenceScreen } from "./screens/Evidence";
import { MemoryScreen } from "./screens/Memory";
import { NotFoundScreen } from "./screens/NotFound";
import { OverviewScreen } from "./screens/Overview";
import { ReviewScreen } from "./screens/Review";
import { SettingsScreen } from "./screens/Settings";
import { SignInScreen } from "./screens/SignIn";
import { TaskDetailScreen } from "./screens/TaskDetail";
import { TreeScreen } from "./screens/TaskTree";
import { TreesScreen } from "./screens/Trees";
import { Loading } from "./ui/primitives";
import { Workspace } from "./workspace/Workspace";

/** `/tasks/:id`: a root task shows its tree, any other task shows its detail. */
function TaskRoute({ route }: { route: Extract<Route, { name: "task" }> }) {
  const detail = useTaskDetail(route.taskId);
  // Wait for the task before choosing a screen, so a root task does not flash
  // the detail screen first.
  if (detail.isPending) return <Loading rows={6} height={56} />;
  if (detail.data && detail.data.task.parentId === null) {
    return (
      <TreeScreen org={route.org} project={route.project} treeKey={route.taskId} view="tree" />
    );
  }
  return (
    <TaskDetailScreen
      org={route.org}
      project={route.project}
      taskId={route.taskId}
      tab={route.tab}
      mode={route.mode}
    />
  );
}

function Screen({ route }: { route: Route }) {
  switch (route.name) {
    case "signin":
      return <SignInScreen step={route.step} />;
    case "overview":
      return <OverviewScreen org={route.org} project={route.project} />;
    case "tree":
      return (
        <TreeScreen
          org={route.org}
          project={route.project}
          treeKey={route.treeKey}
          view={route.view}
        />
      );
    case "trees":
      return <TreesScreen route={route} />;
    case "evidence":
      return <EvidenceScreen route={route} />;
    case "task":
      return <TaskRoute route={route} />;
    case "workspace":
      return (
        <Workspace
          key={route.taskId}
          taskId={route.taskId}
          basePath={`/o/${route.org}/p/${route.project}`}
        />
      );
    case "memory":
      return (
        <MemoryScreen
          org={route.org}
          project={route.project}
          view={route.view}
          tab={route.tab}
          filter={route.filter}
          symbol={route.symbol}
        />
      );
    case "review":
      return (
        <ReviewScreen
          org={route.org}
          project={route.project}
          empty={route.empty}
          note={route.note}
        />
      );
    case "settings":
      return <SettingsScreen org={route.org} />;
    case "legacy-pane":
    case "not-found":
      return <NotFoundScreen path={route.name === "not-found" ? route.path : "/"} />;
  }
}

/** Root route component: one fake data source per fixture state, then the matched page. */
export function RootLayout() {
  const { search } = useLocationState();
  const state = parseGlobalQuery(search).state;
  // One fake source per fixture state. A yardd-backed DashboardData replaces this later.
  const data = useMemo(() => fakeDashboardData(state), [state]);
  return (
    <DashboardDataProvider data={data}>
      <Outlet />
    </DashboardDataProvider>
  );
}

/** Leaf route component: the screen for the matched route (see `router/leaves.ts`). */
export function RouteScreen() {
  const { route } = useLocationState();
  return <Screen route={route} />;
}

/** Root `notFoundComponent`: any path no file route matches. */
export function NotFoundRoute() {
  const { pathname } = useLocationState();
  return <NotFoundScreen path={pathname} />;
}
