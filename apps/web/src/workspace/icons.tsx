export type IconName =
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
  | "moon"
  | "plus"
  | "play"
  | "branch"
  | "pr"
  | "shield"
  | "key"
  | "gear"
  | "bell"
  | "external"
  | "filter"
  | "graph"
  | "notes"
  | "plug"
  | "clock"
  | "x"
  | "pin"
  | "bolt"
  | "alert"
  | "back"
  | "record"
  | "camera"
  | "chevron-right"
  | "copy"
  | "file"
  | "github"
  | "linear"
  | "refresh"
  | "sort"
  | "trash"
  | "video"
  | "more"
  | "menu"
  | "logout";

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
  plus: "M12 5v14M5 12h14",
  play: "M7 5v14l12-7z",
  branch:
    "M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9",
  pr: "M6 6a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6 22a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 22a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6 6v12M18 18V9a3 3 0 0 0-3-3h-3M14 4l-2 2 2 2",
  shield: "M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6zM9 12l2 2 4-4",
  key: "M15 7a4 4 0 1 1-3.5 6L4 20.5V17h3v-3h3l1.5-1.5A4 4 0 0 1 15 7z",
  gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12l2-1-1-3-2 .5-1.5-1.5.5-2-3-1-1 2h-2l-1-2-3 1 .5 2L5 8.5 3 8 2 11l2 1v2l-2 1 1 3 2-.5 1.5 1.5-.5 2 3 1 1-2h2l1 2 3-1-.5-2 1.5-1.5 2 .5 1-3-2-1z",
  bell: "M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4",
  external: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  filter: "M4 5h16l-6 8v6l-4-2v-4z",
  graph:
    "M6 6m-2 0a2 2 0 1 0 4 0 2 2 0 1 0-4 0M18 6m-2 0a2 2 0 1 0 4 0 2 2 0 1 0-4 0M12 18m-2 0a2 2 0 1 0 4 0 2 2 0 1 0-4 0M7.5 7.5l3.5 8.5M16.5 7.5 13 16",
  notes: "M5 4h14v16H5zM9 9h6M9 13h6M9 17h3",
  plug: "M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
  x: "M6 6l12 12M18 6 6 18",
  pin: "M9 4h6l-1 6 3 3H7l3-3zM12 13v7",
  bolt: "M13 3 5 14h6l-1 7 8-11h-6z",
  alert: "M12 4 2 20h20zM12 10v4M12 17v.5",
  back: "m15 6-6 6 6 6",
  record: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10z",
  camera: "M4 8h4l2-3h4l2 3h4v11H4zM12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  "chevron-right": "m9 6 6 6-6 6",
  copy: "M10.5 8.5h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2",
  file: "M6 3h8l4 4v14H6zM14 3v4h4",
  github:
    "M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21",
  linear: "M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17zM5 14.5 9.5 19M4 11l9 9M5.5 7.5 16.5 18.5",
  refresh: "M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4",
  sort: "M7 4v16M3.5 16.5 7 20l3.5-3.5M17 20V4M13.5 7.5 17 4l3.5 3.5",
  trash: "M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10.5 11v5.5M13.5 11v5.5",
  video: "M5 6h9a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zm11 4.5 5-3v9l-5-3z",
  more: "M4 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0M11 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0M18 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0",
  menu: "M4 6h16M4 12h16M4 18h16",
  logout: "M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10",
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
        ? "/harness/cursor-cube-2d-light.svg"
        : "/harness/cursor-cube-2d-dark.svg"
      : id === "codex"
        ? light
          ? "/harness/openai-blossom-black.svg"
          : "/harness/openai-blossom-white.svg"
        : id === "gemini"
          ? "/harness/gemini-sparkle-aurora.svg"
          : id === "opencode"
            ? light
              ? "/harness/opencode-logo-transparent-light.svg"
              : "/harness/opencode-logo-transparent-dark.svg"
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
