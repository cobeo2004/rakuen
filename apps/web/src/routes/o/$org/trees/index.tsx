import { createFileRoute } from "@tanstack/react-router";
import { treesLeaf } from "../../../../router/leaves";

export const Route = createFileRoute("/o/$org/trees/")({ ...treesLeaf });
