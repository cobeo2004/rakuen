import { createFileRoute } from "@tanstack/react-router";

/** Every page of one org. Layout only; the trees list and the evidence index (B-52) hang here. */
export const Route = createFileRoute("/o/$org")({});
