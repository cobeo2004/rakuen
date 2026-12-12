import { createFileRoute } from "@tanstack/react-router";
import { settingsLeaf } from "../../router/leaves";

export const Route = createFileRoute("/settings/recording-memory")({ ...settingsLeaf });
