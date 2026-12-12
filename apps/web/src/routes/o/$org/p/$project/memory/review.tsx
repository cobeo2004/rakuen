import { createFileRoute } from "@tanstack/react-router";
import { reviewLeaf } from "../../../../../../router/leaves";

export const Route = createFileRoute("/o/$org/p/$project/memory/review")({ ...reviewLeaf });
