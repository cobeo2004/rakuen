import { createFileRoute } from "@tanstack/react-router";
import { treeLeaf } from "../../../../../../router/leaves";

export const Route = createFileRoute("/o/$org/p/$project/trees/$treeKey")({ ...treeLeaf });
