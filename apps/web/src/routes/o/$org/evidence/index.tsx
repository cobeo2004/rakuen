import { createFileRoute } from "@tanstack/react-router";
import { evidenceLeaf } from "../../../../router/leaves";

export const Route = createFileRoute("/o/$org/evidence/")({ ...evidenceLeaf });
