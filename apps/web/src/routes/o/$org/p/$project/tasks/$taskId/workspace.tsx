import { createFileRoute } from "@tanstack/react-router";
import { workspaceLeaf } from "../../../../../../../router/leaves";

export const Route = createFileRoute("/o/$org/p/$project/tasks/$taskId/workspace")({
  ...workspaceLeaf,
});
