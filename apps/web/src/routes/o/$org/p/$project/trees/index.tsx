import { createFileRoute } from "@tanstack/react-router";
import { projectTreesLeaf } from "../../../../../../router/leaves";

export const Route = createFileRoute("/o/$org/p/$project/trees/")({ ...projectTreesLeaf });
