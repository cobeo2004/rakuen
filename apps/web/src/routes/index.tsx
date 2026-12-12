import { createFileRoute } from "@tanstack/react-router";
import { homeLeaf } from "../router/leaves";

export const Route = createFileRoute("/")({ ...homeLeaf });
