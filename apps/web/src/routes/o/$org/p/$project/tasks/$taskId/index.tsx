import { createFileRoute } from "@tanstack/react-router";
import { taskLeaf } from "../../../../../../../router/leaves";

export const Route = createFileRoute("/o/$org/p/$project/tasks/$taskId/")({ ...taskLeaf });
