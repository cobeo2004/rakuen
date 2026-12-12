import { createFileRoute } from "@tanstack/react-router";

/** Every page of one project. Layout only; B-52 adds trees/index.tsx and evidence/index.tsx under it. */
export const Route = createFileRoute("/o/$org/p/$project")({});
