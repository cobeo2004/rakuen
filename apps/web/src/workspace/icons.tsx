type IconName =
  | "terminal"
  | "message"
  | "monitor"
  | "pause"
  | "stop"
  | "layout"
  | "panel"
  | "maximize"
  | "chevron"
  | "search"
  | "check"
  | "lock"
  | "eye"
  | "send"
  | "home"
  | "tree"
  | "inbox"
  | "image"
  | "sun"
  | "moon";

const PATHS: Record<IconName, string> = {
  terminal: "M4 6h16M4 12h8M4 18h12",
  message: "M4 5h16v11H9l-5 4z",
  monitor: "M3 5h18v11H3zM8 20h8M12 16v4",
  pause: "M8 5v14M16 5v14",
  stop: "M7 7h10v10H7z",
  layout: "M4 4h7v16H4zM13 4h7v7h-7zM13 13h7v7h-7z",
  panel: "M4 5h16v14H4zM10 5v14",
  maximize: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
  chevron: "m6 9 6 6 6-6",
  search: "M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14zM20 20l-3.5-3.5",
  check: "m5 12 5 5L20 7",
  lock: "M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z",
  eye: "M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  send: "M4 12 20 5l-6 15-2.5-6.5z",
  home: "M3 10.5 12 3l9 7.5M5 9.5V21h14V9.5",
  tree: "M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-4h12v4",
  inbox: "M3 12h5l2 3h4l2-3h5M4 6h16v12H4z",
  image: "M4 5h16v14H4zM8 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM20 16l-5-5-8 8",
  sun: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4 12H2M22 12h-2M5 5l1.5 1.5M17.5 17.5 19 19M19 5l-1.5 1.5M6.5 17.5 5 19",
  moon: "M16 3a8 8 0 1 0 5 14A8 8 0 0 1 16 3z",
};

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg className={className ?? "icon"} viewBox="0 0 24 24" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

export function HarnessMark({ id, theme }: { id: string; theme: "light" | "dark" }) {
  const light = theme === "light";
  const src =
    id === "cursor"
      ? light
        ? "/harness/cursor-cube-2d-dark.svg"
        : "/harness/cursor-cube-2d-light.svg"
      : id === "codex"
        ? light
          ? "/harness/openai-blossom-black.svg"
          : "/harness/openai-blossom-white.svg"
        : id === "gemini"
          ? "/harness/gemini-sparkle-aurora.svg"
          : id === "opencode"
            ? light
              ? "/harness/opencode-logo-transparent-dark.svg"
              : "/harness/opencode-logo-transparent-light.svg"
            : "/harness/claude-spark-clay.svg";
  return <img className="harness-logo" src={src} alt="" />;
}

export function initials(name: string): string {
  const parts = name.split(/\s+/).filter((part) => part.length > 0);
  return parts
    .slice(0, 2)
    .map((part) => part[0] ?? "")
    .join("")
    .toUpperCase();
}
