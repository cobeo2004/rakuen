import { createFileRoute } from "@tanstack/react-router";
import { overviewLeaf } from "../../../../../router/leaves";

export const Route = createFileRoute("/o/$org/p/$project/")({ ...overviewLeaf });
