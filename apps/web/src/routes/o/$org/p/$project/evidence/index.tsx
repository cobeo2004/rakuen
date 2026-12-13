import { createFileRoute } from "@tanstack/react-router";
import { projectEvidenceLeaf } from "../../../../../../router/leaves";

export const Route = createFileRoute("/o/$org/p/$project/evidence/")({ ...projectEvidenceLeaf });
