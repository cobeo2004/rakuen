import { createFileRoute } from "@tanstack/react-router";
import { reviewLeaf } from "../../router/leaves";

export const Route = createFileRoute("/memory/review")({ ...reviewLeaf });
