import { type ReactNode, useEffect, useRef, useState } from "react";
import { useFixtures, useMe, useOverview } from "../data/DashboardData";
import { isOwnerOrAdmin, projectTone } from "../data/status";
import { Link, navigate, useLocationState } from "../router/Router";
import { DEFAULT_PROJECT, type NavKey, navKeyFor } from "../router/routes";
import { Avatar, ExampleTag, Kbd, ToneDot } from "../ui/primitives";
import { RAIL_QUERY, Sheet, useMediaQuery } from "../ui/responsive";
import { Icon, type IconName } from "../workspace/icons";
import { useBackTarget } from "./back";
import { BottomNav, PhoneTopBar, SearchSheet } from "./PhoneChrome";
import { principalFrom } from "./principal";
import { applyTheme, useTheme } from "./theme";

export interface Crumb {
  label: string;
  to?: string;
}

interface NavEntry {
  key: Exclude<NavKey, null>;
  label: string;
  icon: IconName;
  to: string | null;
  disabledTitle?: string;
  count?: { value: number; className: string; title?: string };
}

export function BrandLockup({ size = "sm" }: { size?: "sm" | "lg" }) {
  const h = size === "lg" ? 22 : 16;
  return (
    <span className="inline-flex items-center gap-2 text-fg-primary">
      <img src="/brand/rakuen-icon-small.svg" alt="" width={h + 7} height={h + 7} />
      <span className="text-h2" style={{ fontSize: h + 2 }}>
        <span lang="ja" className="font-jp">
          楽園
        </span>{" "}
        rakuen
      </span>
    </span>
  );
}

function LiveIndicator() {
  return (
    <span
      role="status"
      className="inline-flex items-center gap-1-5 text-caption text-status-succeeded"
    >
      <span className="live-dot" />
      Live
    </span>
  );
}

function OrgSwitcher({ org, compact }: { org: string; compact: boolean }) {
  const me = useMe();
  const [open, setOpen] = useState(false);
  const orgs = me.data?.orgs ?? [];
  const current = orgs.find((item) => item.slug === org) ?? orgs[0];
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const esc = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);
  const role = current?.role ?? "owner";
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Organisation: ${current?.name ?? "loading"}`}
        onClick={() => setOpen((value) => !value)}
        className={
          compact
            ? "org-tile cursor-pointer border-0"
            : "flex w-full cursor-pointer items-center gap-2 rounded-md border border-border-subtle bg-bg-raised p-2 text-left"
        }
      >
        {compact ? (
          (current?.initials ?? "··")
        ) : (
          <>
            <span className="org-tile">{current?.initials ?? "··"}</span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-body-sm font-medium text-fg-primary">
                {current?.name ?? "…"}
              </span>
              <span className="truncate text-caption text-fg-tertiary">
                Example org · {role.charAt(0).toUpperCase() + role.slice(1)}
              </span>
            </span>
            <Icon name="chevron" className="icon icon-sm text-fg-tertiary" />
          </>
        )}
      </button>
      {open ? (
        <div
          role="menu"
          aria-label="Switch organisation"
          className={`absolute z-40 flex w-56 flex-col gap-0-5 rounded-md border border-border-default bg-bg-overlay p-1 shadow-md ${compact ? "top-0 left-12" : "top-full left-0 mt-1"}`}
        >
          {orgs.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitemradio"
              aria-checked={item.slug === current?.slug}
              className="nav-item cursor-pointer border-0 bg-transparent text-left"
              onClick={() => {
                setOpen(false);
                navigate(`/o/${item.slug}`);
              }}
            >
              <span className="org-tile sm">{item.initials}</span>
              <span className="flex-1">{item.name}</span>
              <span className="text-caption text-fg-tertiary">{item.role}</span>
              {item.slug === current?.slug ? (
                <Icon name="check" className="icon icon-sm text-accent-text" />
              ) : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ThemeButton({ className = "ib" }: { className?: string }) {
  const theme = useTheme();
  return (
    <button
      type="button"
      className={className}
      title={theme === "dark" ? "Switch to light" : "Switch to dark"}
      aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
      onClick={() => applyTheme(theme === "dark" ? "light" : "dark")}
    >
      <Icon name={theme === "dark" ? "sun" : "moon"} />
    </button>
  );
}

export function useNavEntries(org: string, project: string): NavEntry[] {
  const { search } = useLocationState();
  const principal = principalFrom(search);
  const overview = useOverview(org, null);
  const stats = overview.data?.stats;
  const memoryItem = overview.data?.needsYou.find((item) => item.kind === "memory");
  const reviewCount = memoryItem && memoryItem.kind === "memory" ? memoryItem.count : 0;
  const latest =
    overview.data?.projects.find((item) => item.slug === project)?.latestTree ?? "LIN-142";
  const base = `/o/${org}/p/${project}`;
  return [
    { key: "overview", label: "Overview", icon: "home", to: `/o/${org}` },
    {
      key: "trees",
      label: "Task trees",
      icon: "tree",
      to: `${base}/trees/${latest}`,
      count: stats ? { value: stats.runningTrees, className: "" } : undefined,
    },
    {
      key: "needs-you",
      label: "Needs you",
      icon: "message",
      to: `/o/${org}#needs-you`,
      count:
        stats && stats.needsYou > 0 ? { value: stats.needsYou, className: "waiting" } : undefined,
    },
    {
      key: "evidence",
      label: "Evidence",
      icon: "image",
      to: null,
      disabledTitle: "Evidence browser: not designed yet",
    },
    {
      key: "memory",
      label: "Memory",
      icon: "notes",
      to: `${base}/memory?view=memory`,
      count:
        isOwnerOrAdmin(principal.role) && reviewCount > 0
          ? {
              value: reviewCount,
              className: "review",
              title: `${reviewCount} memory notes waiting for review (owners and admins)`,
            }
          : undefined,
    },
    { key: "graph", label: "Code graph", icon: "graph", to: `${base}/memory?view=graph` },
  ];
}

function NavLink({
  entry,
  active,
  compact,
}: {
  entry: NavEntry;
  active: boolean;
  compact: boolean;
}) {
  if (!entry.to) {
    return (
      <button
        type="button"
        className={`${compact ? "rail-item" : "nav-item"} cursor-not-allowed border-0 bg-transparent text-left`}
        aria-disabled="true"
        title={entry.disabledTitle}
      >
        <Icon name={entry.icon} />
        {compact ? <span className="sr-only">{entry.label}</span> : entry.label}
      </button>
    );
  }
  return (
    <Link
      to={entry.to}
      className={compact ? `rail-item${active ? " active" : ""}` : "nav-item"}
      aria-current={active ? "page" : undefined}
      title={compact ? entry.label : undefined}
    >
      <Icon name={entry.icon} />
      {compact ? (
        <>
          <span className="sr-only">
            {entry.label}
            {entry.count && entry.count.className !== "" ? `, ${entry.count.value}` : ""}
          </span>
          {entry.count && entry.count.className !== "" ? (
            <>
              <span className="rail-dot" aria-hidden="true" />
              <span className="cpill rail-cpill" aria-hidden="true">
                {entry.count.value}
              </span>
            </>
          ) : null}
        </>
      ) : (
        <>
          {entry.label}
          {entry.count ? (
            <span className={`nav-count ${entry.count.className}`} title={entry.count.title}>
              {entry.count.value}
            </span>
          ) : null}
        </>
      )}
    </Link>
  );
}

function Sidebar({ org, project, activeKey }: { org: string; project: string; activeKey: NavKey }) {
  return (
    <aside
      aria-label="Primary"
      className="row-span-2 hidden min-h-0 flex-col gap-1 overflow-y-auto border-r border-border-subtle bg-bg-surface p-3 xl:flex"
    >
      <SidebarContent org={org} project={project} activeKey={activeKey} />
    </aside>
  );
}

/** The 232 sidebar's contents: the wide sidebar, and the tablet drawer (B-51 §3.2). */
function SidebarContent({
  org,
  project,
  activeKey,
}: {
  org: string;
  project: string;
  activeKey: NavKey;
}) {
  const { search } = useLocationState();
  const principal = principalFrom(search);
  const entries = useNavEntries(org, project);
  const overview = useOverview(org, null);
  const me = useMe();
  const admin = isOwnerOrAdmin(principal.role);
  return (
    <>
      <Link to={`/o/${org}`} className="mb-2 px-1 py-1" aria-label="Rakuen overview">
        <BrandLockup />
      </Link>
      <OrgSwitcher org={org} compact={false} />
      <nav aria-label="Main" className="mt-3 flex flex-col gap-1">
        {entries.map((entry) => (
          <NavLink key={entry.key} entry={entry} active={entry.key === activeKey} compact={false} />
        ))}
      </nav>
      <p className="mt-4 px-2 text-micro uppercase text-fg-tertiary">Projects</p>
      <nav aria-label="Projects" className="flex flex-col gap-1">
        {(overview.data?.projects ?? []).map((item) => (
          <Link
            key={item.slug}
            to={`/o/${org}/p/${item.slug}/trees/${item.latestTree ?? "LIN-142"}`}
            className="nav-item"
          >
            <ToneDot tone={projectTone(item)} label={`${item.name}: ${projectTone(item)}`} />
            {item.name}
          </Link>
        ))}
        {overview.data && overview.data.projects.length === 0 ? (
          <span className="px-2 text-caption text-fg-tertiary">No projects yet</span>
        ) : null}
      </nav>
      {admin ? (
        <>
          <p className="mt-4 px-2 text-micro uppercase text-fg-tertiary">Org</p>
          <nav aria-label="Org" className="flex flex-col gap-1">
            <button
              type="button"
              className="nav-item border-0 bg-transparent text-left"
              aria-disabled="true"
              title="Integrations: not designed yet"
            >
              <Icon name="plug" />
              Integrations
            </button>
            <Link
              to={`/o/${org}/settings/recording-memory`}
              className="nav-item"
              aria-current={activeKey === "settings" ? "page" : undefined}
            >
              <Icon name="gear" />
              Settings
            </Link>
          </nav>
        </>
      ) : null}
      <div className="mt-auto flex items-center gap-2 border-t border-border-subtle pt-3">
        <Avatar name={principal.name} size={32} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-body-sm font-medium">{principal.name}</span>
          <span className="text-caption text-fg-tertiary">
            {me.data?.twoFactor ? "2FA on" : "2FA off"}
          </span>
        </span>
        <ThemeButton />
      </div>
    </>
  );
}

/** The 56px rail: below 1280 on dashboard routes. The workspace has its own copy. */
function Rail({ org, project, activeKey }: { org: string; project: string; activeKey: NavKey }) {
  const { search, pathname } = useLocationState();
  const principal = principalFrom(search);
  const entries = useNavEntries(org, project);
  const [drawer, setDrawer] = useState(false);
  // A link in the drawer navigates; close the drawer with it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on navigation
  useEffect(() => setDrawer(false), [pathname]);
  // The rail only shows 768–1279; leaving that range (a resize, a rotation) closes the drawer.
  const railShown = useMediaQuery(RAIL_QUERY);
  const drawerOpen = drawer && railShown;
  useEffect(() => {
    if (!railShown) setDrawer(false);
  }, [railShown]);
  return (
    <aside aria-label="Primary" className="rail dash-rail">
      <button
        type="button"
        className="rail-item rail-menu"
        aria-label="Open navigation"
        title="Navigation"
        aria-haspopup="dialog"
        aria-expanded={drawerOpen}
        onClick={() => setDrawer(true)}
      >
        <Icon name="menu" />
      </button>
      <Sheet open={drawerOpen} onClose={() => setDrawer(false)} label="Navigation" side="left">
        <SidebarContent org={org} project={project} activeKey={activeKey} />
      </Sheet>
      <Link to={`/o/${org}`} aria-label="Rakuen overview">
        <img className="brand-icon" src="/brand/rakuen-icon-small.svg" alt="" />
      </Link>
      <OrgSwitcher org={org} compact />
      {entries.map((entry) => (
        <NavLink key={entry.key} entry={entry} active={entry.key === activeKey} compact />
      ))}
      {isOwnerOrAdmin(principal.role) ? (
        <Link
          to={`/o/${org}/settings/recording-memory`}
          className={`rail-item${activeKey === "settings" ? " active" : ""}`}
          title="Settings"
          aria-current={activeKey === "settings" ? "page" : undefined}
        >
          <Icon name="gear" />
          <span className="sr-only">Settings</span>
        </Link>
      ) : null}
      <ThemeButton className="rail-item theme" />
      <div className="rail-foot">
        <Avatar name={principal.name} />
      </div>
    </aside>
  );
}

function Topbar({ crumbs }: { crumbs: Crumb[] }) {
  const fixtures = useFixtures();
  const searchRef = useRef<HTMLInputElement>(null);
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <header className="dash-topbar flex min-w-0 items-center gap-3 border-b border-border-subtle bg-bg-canvas px-6 max-lg:pr-2 max-lg:pl-content-pad max-md:hidden">
      <nav aria-label="Breadcrumb" className="crumbs">
        {crumbs.map((crumb, index) => (
          <span key={crumb.label} className="inline-flex items-center gap-1">
            {index > 0 ? <span className="sep">/</span> : null}
            {index === crumbs.length - 1 ? (
              <b aria-current="page">{crumb.label}</b>
            ) : crumb.to ? (
              <Link to={crumb.to} className="text-fg-tertiary hover:text-fg-primary">
                {crumb.label}
              </Link>
            ) : (
              crumb.label
            )}
          </span>
        ))}
      </nav>
      {fixtures ? <ExampleTag /> : null}
      <span className="grow" />
      <label className="hidden h-8 w-72 items-center gap-2 rounded-md border border-border-default bg-bg-inset px-3 lg:flex">
        <Icon name="search" className="icon icon-sm text-fg-tertiary" />
        <input
          ref={searchRef}
          aria-label="Search tasks, notes, symbols"
          placeholder="Search tasks, notes, symbols"
          className="min-w-0 flex-1 border-0 bg-transparent text-body-sm text-fg-primary outline-none placeholder:text-fg-tertiary"
        />
        <Kbd>⌘K</Kbd>
      </label>
      <button
        type="button"
        className="ibtn lg:hidden"
        aria-label="Search"
        title="Search"
        onClick={() => setSearching(true)}
      >
        <Icon name="search" />
      </button>
      <SearchSheet open={searching} onClose={() => setSearching(false)} />
      <LiveIndicator />
      <button type="button" className="ib" aria-label="Notifications" title="Notifications">
        <Icon name="bell" />
      </button>
    </header>
  );
}

export function AppShell({
  crumbs,
  children,
  org,
  project = DEFAULT_PROJECT,
  bottomNav = true,
}: {
  crumbs: Crumb[];
  children: ReactNode;
  org: string;
  project?: string;
  /** Phone bottom nav; a pushed detail page (a held note) has none (§4 f). */
  bottomNav?: boolean;
}) {
  const { route } = useLocationState();
  const activeKey = navKeyFor(route);
  const back = useBackTarget();
  const title = crumbs[crumbs.length - 1]?.label ?? "Rakuen";
  return (
    <div className="app-shell grid h-dvh grid-cols-[minmax(0,1fr)] grid-rows-[var(--topbar-h)_minmax(0,1fr)] bg-bg-canvas text-fg-primary md:grid-cols-[var(--rail-w)_minmax(0,1fr)] xl:grid-cols-[var(--sidebar-w)_minmax(0,1fr)]">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <Sidebar org={org} project={project} activeKey={activeKey} />
      <Rail org={org} project={project} activeKey={activeKey} />
      <Topbar crumbs={crumbs} />
      <PhoneTopBar title={title} back={back} />
      <main
        id="main"
        tabIndex={-1}
        className={`app-main min-h-0 overflow-y-auto p-content-pad outline-none ${bottomNav ? "" : "no-bnav"}`}
      >
        {children}
      </main>
      {bottomNav ? <BottomNav org={org} project={project} /> : null}
    </div>
  );
}
