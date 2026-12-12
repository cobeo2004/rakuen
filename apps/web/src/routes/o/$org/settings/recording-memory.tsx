import { createFileRoute } from "@tanstack/react-router";
import { settingsLeaf } from "../../../../router/leaves";

export const Route = createFileRoute("/o/$org/settings/recording-memory")({ ...settingsLeaf });
