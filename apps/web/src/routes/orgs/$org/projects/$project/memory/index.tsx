import { createFileRoute } from "@tanstack/react-router";
import { memoryLeaf } from "../../../../../../router/leaves";

export const Route = createFileRoute("/orgs/$org/projects/$project/memory/")({ ...memoryLeaf });
