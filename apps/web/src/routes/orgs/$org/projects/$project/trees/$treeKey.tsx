import { createFileRoute } from "@tanstack/react-router";
import { treeLeaf } from "../../../../../../router/leaves";

export const Route = createFileRoute("/orgs/$org/projects/$project/trees/$treeKey")({
  ...treeLeaf,
});
