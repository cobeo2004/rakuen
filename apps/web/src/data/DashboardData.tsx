import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useEffect, useReducer } from "react";
import { retryUnlessNoAccess } from "./errors";
import { applyTreeEvents, initialLiveState, type TreeLiveState } from "./events";
import type { DashboardData, EvidenceQuery, TreeEvent, TreeListQuery, TreeSnapshot } from "./types";

const Context = createContext<DashboardData | null>(null);

export function DashboardDataProvider({
  data,
  children,
}: {
  data: DashboardData;
  children: ReactNode;
}) {
  return <Context.Provider value={data}>{children}</Context.Provider>;
}

export function useDashboardData(): DashboardData {
  const data = useContext(Context);
  if (!data) throw new Error("DashboardDataProvider is missing");
  return data;
}

/** True when the screen is showing example fixtures. Gates the "Example data" tag. */
export function useFixtures(): boolean {
  return useDashboardData().fixtures;
}

export function useMe() {
  const data = useDashboardData();
  return useQuery({ queryKey: ["dash", data.state, "me"], queryFn: () => data.me() });
}

export function useOverview(org: string, project: string | null) {
  const data = useDashboardData();
  return useQuery({
    queryKey: ["dash", data.state, "overview", org, project],
    queryFn: () => data.overview(org, project),
  });
}

export function useTree(project: string, key: string) {
  const data = useDashboardData();
  return useQuery({
    queryKey: ["dash", data.state, "tree", project, key],
    queryFn: () => data.tree(project, key),
  });
}

export function useTaskDetail(taskId: string) {
  const data = useDashboardData();
  return useQuery({
    queryKey: ["dash", data.state, "task", taskId],
    queryFn: () => data.taskDetail(taskId),
  });
}

export function useMemory(project: string) {
  const data = useDashboardData();
  return useQuery({
    queryKey: ["dash", data.state, "memory", project],
    queryFn: () => data.memory(project),
  });
}

export function useReview(project: string, empty: boolean) {
  const data = useDashboardData();
  return useQuery({
    queryKey: ["dash", data.state, "review", project, empty],
    queryFn: () => data.review(project, empty),
  });
}

export function useRecordingSettings(org: string) {
  const data = useDashboardData();
  return useQuery({
    queryKey: ["dash", data.state, "settings", org],
    queryFn: () => data.recordingSettings(org),
  });
}

/** The trees list, 50 rows a page; `fetchNextPage` is "Load more". */
export function useTreeList(org: string, query: Omit<TreeListQuery, "cursor">, enabled = true) {
  const data = useDashboardData();
  return useInfiniteQuery({
    enabled,
    queryKey: ["dash", data.state, "trees", org, query],
    retry: retryUnlessNoAccess,
    queryFn: ({ pageParam }) => data.trees(org, { ...query, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
}

export function useEvidence(org: string, query: Omit<EvidenceQuery, "cursor">) {
  const data = useDashboardData();
  return useInfiniteQuery({
    queryKey: ["dash", data.state, "evidence", org, query],
    retry: retryUnlessNoAccess,
    queryFn: ({ pageParam }) => data.evidence(org, { ...query, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
}

/** `?item=` on its own, for an item that is filtered out of or not yet on the loaded pages. */
export function useEvidenceItem(org: string, id: string | null, viewer: EvidenceQuery["viewer"]) {
  const data = useDashboardData();
  return useQuery({
    queryKey: ["dash", data.state, "evidence-item", org, id, viewer],
    queryFn: () => (id ? data.evidenceItem(org, id, viewer) : null),
    enabled: id !== null,
  });
}

function useInvalidateEvidence() {
  const data = useDashboardData();
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ["dash", data.state, "evidence"] }),
      client.invalidateQueries({ queryKey: ["dash", data.state, "evidence-item"] }),
    ]);
}

export function useRecaptureEvidence(viewer: EvidenceQuery["viewer"] & { name?: string }) {
  const data = useDashboardData();
  const invalidate = useInvalidateEvidence();
  return useMutation({
    mutationFn: (id: string) => data.recaptureEvidence(id, viewer),
    onSettled: invalidate,
  });
}

export function useDeleteEvidence(viewer: EvidenceQuery["viewer"]) {
  const data = useDashboardData();
  const invalidate = useInvalidateEvidence();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string | null }) =>
      data.deleteEvidence(id, reason, viewer),
    onSettled: invalidate,
  });
}

type LiveAction =
  | { type: "reset"; snapshot: TreeSnapshot }
  | { type: "events"; events: TreeEvent[] };

function liveReducer(state: TreeLiveState | null, action: LiveAction): TreeLiveState | null {
  if (action.type === "reset")
    return initialLiveState(action.snapshot.tasks, action.snapshot.events);
  return state ? applyTreeEvents(state, action.events) : state;
}

/** Snapshot plus live events from the source, merged in seq order with replays dropped. */
export function useLiveTree(
  snapshot: TreeSnapshot | null | undefined,
  live: boolean,
): TreeLiveState | null {
  const data = useDashboardData();
  const [state, dispatch] = useReducer(liveReducer, null);
  useEffect(() => {
    if (snapshot) dispatch({ type: "reset", snapshot });
  }, [snapshot]);
  useEffect(() => {
    if (!snapshot || !live) return;
    return data.events.subscribe(snapshot.rootId, (events) => dispatch({ type: "events", events }));
  }, [data.events, snapshot, live]);
  return state;
}
