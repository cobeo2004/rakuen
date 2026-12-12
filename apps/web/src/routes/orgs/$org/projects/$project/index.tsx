import { createFileRoute } from "@tanstack/react-router";
import { overviewLeaf } from "../../../../../router/leaves";

export const Route = createFileRoute("/orgs/$org/projects/$project/")({ ...overviewLeaf });
