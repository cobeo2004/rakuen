import {
  fixtureMe,
  fixtureMemory,
  fixtureOverview,
  fixtureRecordingSettings,
  fixtureReview,
  fixtureTaskDetail,
  fixtureTree,
  ROOT_ID,
  scriptedEvents,
  TREE_KEY,
} from "../fixtures/acme";
import {
  fixtureEvidence,
  fixtureListTree,
  fixtureTreeList,
  visibleProjects,
} from "../fixtures/lists";
import type { DemoState } from "../router/routes";
import { noAccessTo } from "./errors";
import {
  applyEvidenceChanges,
  canDeleteEvidence,
  canRecapture,
  findEvidence,
  queryEvidence,
  queryTrees,
} from "./lists";
import type {
  DashboardData,
  EvidenceGroup,
  EvidenceRecapture,
  TreeEvent,
  TreeEventSource,
} from "./types";

export interface Timers {
  set: (fn: () => void, ms: number) => number;
  clear: (handle: number) => void;
}

/**
 * Plays a script of events on a timer, one per tick. The script may contain
 * replays on purpose; consumers dedupe by `seq`.
 */
export function scriptedEventSource(
  script: readonly TreeEvent[],
  intervalMs: number,
  timers: Timers = {
    // Bound wrappers: calling the bare globals as methods throws "Illegal invocation".
    set: (fn, ms) => window.setInterval(fn, ms),
    clear: (handle) => window.clearInterval(handle),
  },
): TreeEventSource {
  return {
    subscribe(rootId, onEvents) {
      const mine = script.filter((event) => event.rootId === rootId);
      let index = 0;
      if (mine.length === 0) return () => {};
      const handle = timers.set(() => {
        const next = mine[index];
        if (!next) {
          timers.clear(handle);
          return;
        }
        index += 1;
        onEvents([next]);
      }, intervalMs);
      return () => timers.clear(handle);
    },
  };
}

function resolve<T>(value: T): Promise<T> {
  return Promise.resolve(value);
}

/** Example data for every screen. No network, no credentials. */
export function fakeDashboardData(
  state: DemoState,
  options: { intervalMs?: number } = {},
): DashboardData {
  // Deletes and re-capture requests last as long as this source (one per fixture state).
  const deleted = new Set<string>();
  const recaptures = new Map<string, EvidenceRecapture>();
  const evidenceNow = (): EvidenceGroup[] =>
    applyEvidenceChanges(fixtureEvidence(state, Date.now()), deleted, recaptures);
  return {
    fixtures: true,
    state,
    me: () => resolve(fixtureMe()),
    overview: (_org, project) => resolve(fixtureOverview(state, project)),
    tree: (_project, key) => {
      const tree = fixtureTree(state);
      const known =
        key === TREE_KEY || key === ROOT_ID || tree.tasks.some((task) => task.id === key);
      if (known) return resolve(tree);
      // Every other row of the trees list opens a small tree of its own.
      const row = fixtureTreeList(state, Date.now()).find(
        (item) => item.treeKey === key || item.rootTaskId === key,
      );
      return resolve(row ? fixtureListTree(row) : null);
    },
    taskDetail: (taskId) => resolve(fixtureTaskDetail(state, taskId)),
    memory: () => resolve(fixtureMemory(state)),
    review: (_project, empty) => resolve(fixtureReview(state, empty)),
    recordingSettings: () => resolve(fixtureRecordingSettings()),
    trees: (_org, query) => {
      const now = Date.now();
      const visible = visibleProjects(query.viewer.role);
      const denied = noAccessTo(query.project, visible);
      if (denied) return Promise.reject(denied);
      return resolve(queryTrees(fixtureTreeList(state, now), query, visible, now));
    },
    evidence: (_org, query) => {
      const visible = visibleProjects(query.viewer.role);
      const denied = noAccessTo(query.project, visible);
      if (denied) return Promise.reject(denied);
      return resolve(queryEvidence(evidenceNow(), query, visible));
    },
    evidenceItem: (_org, id, viewer) =>
      resolve(findEvidence(evidenceNow(), id, visibleProjects(viewer.role))),
    // Example data has no artifact store, so no signed links.
    evidenceLink: () => resolve(null),
    recaptureEvidence: (id, viewer) => {
      const item = findEvidence(evidenceNow(), id, visibleProjects(viewer.role))?.items[0];
      if (!item) return Promise.reject(new Error("That evidence isn't available to you."));
      if (!canRecapture(viewer.role))
        return Promise.reject(new Error("Viewers can't request a re-capture."));
      if (!item.stale)
        return Promise.reject(new Error("This evidence is on the pull request head."));
      if (recaptures.has(id)) return Promise.reject(new Error("A re-capture is already pending."));
      const request = {
        requestedAt: new Date().toISOString(),
        requestedBy: viewer.userId,
        // The dev principal's name; example data has no user directory.
        requestedByName: viewer.name ?? (viewer.userId === "simon" ? "Simon N." : "A teammate"),
      };
      recaptures.set(id, request);
      return resolve(request);
    },
    deleteEvidence: (id, _reason, viewer) => {
      if (!canDeleteEvidence(viewer.role))
        return Promise.reject(new Error("Only owners and admins can delete evidence."));
      if (!findEvidence(evidenceNow(), id, null))
        return Promise.reject(new Error("That evidence isn't available to you."));
      deleted.add(id);
      return resolve(undefined);
    },
    events: scriptedEventSource(scriptedEvents(state), options.intervalMs ?? 2400),
  };
}
