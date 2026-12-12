import { createFileRoute } from "@tanstack/react-router";
import { workspaceLeaf } from "../../../../../../../router/leaves";

export const Route = createFileRoute("/orgs/$org/projects/$project/tasks/$taskId/workspace")({
  ...workspaceLeaf,
});
