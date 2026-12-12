import { createFileRoute } from "@tanstack/react-router";
import { signInLeaf } from "../router/leaves";

export const Route = createFileRoute("/signin")({ ...signInLeaf });
