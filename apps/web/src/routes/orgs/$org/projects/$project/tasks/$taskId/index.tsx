import { createFileRoute } from "@tanstack/react-router";
import { taskLeaf } from "../../../../../../../router/leaves";

export const Route = createFileRoute("/orgs/$org/projects/$project/tasks/$taskId/")({
  ...taskLeaf,
});
