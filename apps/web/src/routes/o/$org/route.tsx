import { createFileRoute } from "@tanstack/react-router";

/** Every page of one org. Layout only; B-52 hangs /o/$org/trees and /o/$org/evidence here. */
export const Route = createFileRoute("/o/$org")({});
