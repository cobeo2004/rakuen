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
import type { DemoState } from "../router/routes";
import type { DashboardData, TreeEvent, TreeEventSource } from "./types";

/**
 * Plays a script of events on a timer, one per tick. The script may contain
 * replays on purpose; consumers dedupe by `seq`.
 */
export function scriptedEventSource(
  script: readonly TreeEvent[],
  intervalMs: number,
  timers: { set: typeof setInterval; clear: typeof clearInterval } = {
    set: setInterval,
    clear: clearInterval,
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
  return {
    fixtures: true,
    state,
    me: () => resolve(fixtureMe()),
    overview: (_org, project) => resolve(fixtureOverview(state, project)),
    tree: (_project, key) => {
      const tree = fixtureTree(state);
      const known =
        key === TREE_KEY || key === ROOT_ID || tree.tasks.some((task) => task.id === key);
      return resolve(known ? tree : null);
    },
    taskDetail: (taskId) => resolve(fixtureTaskDetail(state, taskId)),
    memory: () => resolve(fixtureMemory(state)),
    review: (_project, empty) => resolve(fixtureReview(state, empty)),
    recordingSettings: () => resolve(fixtureRecordingSettings()),
    events: scriptedEventSource(scriptedEvents(state), options.intervalMs ?? 2400),
  };
}
