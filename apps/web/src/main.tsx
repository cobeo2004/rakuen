import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles/theme.css";
import "./styles/workspace.css";

const theme = new URLSearchParams(window.location.search).get("theme");
if (theme === "light") document.documentElement.dataset.theme = "light";
if (theme === "dark") delete document.documentElement.dataset.theme;

const queryClient = new QueryClient();
const root = document.querySelector("#app");
if (!root) {
  throw new Error("missing #app");
}

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
