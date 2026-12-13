import { createFileRoute } from "@tanstack/react-router";

/** Every page of one project. Layout only; its trees list and evidence index (B-52) sit beside trees/$treeKey. */
export const Route = createFileRoute("/o/$org/p/$project")({});
