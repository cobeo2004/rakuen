import { RouteScreen } from "../App";
import { evidenceParent, reviewParent, taskParent, treeParent } from "./describe";
import {
  validateEvidenceSearch,
  validateHomeSearch,
  validateMemorySearch,
  validateProjectEvidenceSearch,
  validateProjectTreesSearch,
  validateReviewSearch,
  validateSignInSearch,
  validateTaskSearch,
  validateTreeSearch,
  validateTreesSearch,
} from "./search";

/**
 * Route options shared by a screen's canonical path and its aliases. A file
 * route is `createFileRoute(path)({ ...taskLeaf })` (spread: TanStack writes the
 * route's id and path into its options object, so two routes must not share one), so `/tasks/$taskId` and
 * `/o/$org/p/$project/tasks/$taskId` validate the same search and show the
 * same screen. `staticData.parent` overrides the file-tree parent for Back.
 */

export const homeLeaf = {
  validateSearch: validateHomeSearch,
  staticData: { screen: "home" },
  component: RouteScreen,
} as const;

export const signInLeaf = {
  validateSearch: validateSignInSearch,
  staticData: { screen: "signin" },
  component: RouteScreen,
} as const;

export const overviewLeaf = {
  staticData: { screen: "overview" },
  component: RouteScreen,
} as const;

export const treeLeaf = {
  validateSearch: validateTreeSearch,
  staticData: { screen: "tree", parent: treeParent },
  component: RouteScreen,
} as const;

/** The org's task trees (B-52): `/o/$org/trees` and the short `/trees`. */
export const treesLeaf = {
  validateSearch: validateTreesSearch,
  staticData: { screen: "trees" },
  component: RouteScreen,
} as const;

/** One project's task trees: the org list with the project filter locked. */
export const projectTreesLeaf = {
  validateSearch: validateProjectTreesSearch,
  staticData: { screen: "trees" },
  component: RouteScreen,
} as const;

/** The org's evidence index (B-52): `/o/$org/evidence` and the short `/evidence`. */
export const evidenceLeaf = {
  validateSearch: validateEvidenceSearch,
  staticData: { screen: "evidence", parent: evidenceParent },
  component: RouteScreen,
} as const;

export const projectEvidenceLeaf = {
  validateSearch: validateProjectEvidenceSearch,
  staticData: { screen: "evidence", parent: evidenceParent },
  component: RouteScreen,
} as const;

export const taskLeaf = {
  validateSearch: validateTaskSearch,
  staticData: { screen: "task", parent: taskParent },
  component: RouteScreen,
} as const;

export const workspaceLeaf = {
  staticData: { screen: "workspace" },
  component: RouteScreen,
} as const;

export const memoryLeaf = {
  validateSearch: validateMemorySearch,
  staticData: { screen: "memory" },
  component: RouteScreen,
} as const;

export const reviewLeaf = {
  validateSearch: validateReviewSearch,
  staticData: { screen: "review", parent: reviewParent },
  component: RouteScreen,
} as const;

export const settingsLeaf = {
  staticData: { screen: "settings" },
  component: RouteScreen,
} as const;
