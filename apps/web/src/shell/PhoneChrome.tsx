import { type ReactNode, useState } from "react";
import { useFixtures, useMe, useOverview } from "../data/DashboardData";
import { isOwnerOrAdmin, projectTone } from "../data/status";
import { Link, navigate, stepBackFromPushedView, useLocationState } from "../router/Router";
import { listPath, type NavKey, navKeyFor } from "../router/routes";
import { Avatar, ExampleTag, ToneDot } from "../ui/primitives";
import { Sheet } from "../ui/responsive";
import { Icon } from "../workspace/icons";
import { type BackTarget, bottomKeyFor } from "./back";
import { orgRoleFor, principalFrom, roleName } from "./principal";
import { applyTheme, useTheme } from "./theme";

/**
 * B-51 phone shell (< 768): a sticky top bar and a fixed bottom nav in place of
 * the rail and crumbs (handoff §3.1). Hidden from 768 up by CSS.
 */

export function SearchSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} label="Search">
      <p className="sheet-label">Search</p>
      <label className="flex items-center gap-2 rounded-md border border-border-default bg-bg-inset px-3">
        <Icon name="search" className="icon text-fg-tertiary" />
        <input
          aria-label="Search tasks, notes, symbols"
          placeholder="Search tasks, notes, symbols"
          className="touch-input min-w-0 flex-1 border-0 bg-transparent text-fg-primary outline-none placeholder:text-fg-tertiary"
        />
      </label>
    </Sheet>
  );
}

/** The parts of a click that decide whether Back may step history back. */
export type BackClick = Pick<MouseEvent, "button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">;

/**
 * What the top bar's Back asks of `stepBackFromPushedView`: Back from a view
 * this page pushed (an evidence item) steps the history back to the entry it
 * came from, so the phone's own back gesture doesn't reopen it, but only when
 * it would land on the path the link goes to. `null` for a click that isn't a
 * plain left click (a new tab or window), which the link handles as usual.
 */
export function backStepFor(click: BackClick, href: string): { targetPath?: string } | null {
  if (click.button !== 0 || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) {
    return null;
  }
  const targetPath = href.split(/[?#]/, 1)[0];
  return targetPath ? { targetPath } : {};
}

/** Top bar: Back (or the brand), the page title, then Search and Notifications. */
export function PhoneTopBar({
  title,
  back,
  extra,
  className = "",
}: {
  title: string;
  back: BackTarget | null;
  /** Extra 44px buttons before Search, such as the workspace's overflow. */
  extra?: ReactNode;
  className?: string;
}) {
  const [searching, setSearching] = useState(false);
  return (
    <header className={`ptop ${back ? "has-back" : ""} ${className}`}>
      {back ? (
        <Link
          to={back.href}
          className="ibtn"
          aria-label={`Back to ${back.label}`}
          onClick={(event) => {
            const step = backStepFor(event, back.href);
            if (step && stepBackFromPushedView(step)) event.preventDefault();
          }}
        >
          <Icon name="back" />
        </Link>
      ) : (
        <img className="ptop-brand" src="/brand/rakuen-icon-small.svg" alt="Rakuen" />
      )}
      <span className="ptop-title">{title}</span>
      {extra}
      <button
        type="button"
        className="ibtn"
        aria-label="Search"
        title="Search"
        onClick={() => setSearching(true)}
      >
        <Icon name="search" />
      </button>
      <button type="button" className="ibtn" aria-label="Notifications" title="Notifications">
        <Icon name="bell" />
      </button>
      <SearchSheet open={searching} onClose={() => setSearching(false)} />
    </header>
  );
}

interface BottomItem {
  key: Exclude<NavKey, null> | "more";
  label: string;
  icon: "home" | "tree" | "message" | "notes" | "more";
  to: string | null;
  count?: number;
}

function ThemeRow() {
  const theme = useTheme();
  return (
    <button
      type="button"
      className="ibtn"
      aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
      title={theme === "dark" ? "Switch to light" : "Switch to dark"}
      onClick={() => applyTheme(theme === "dark" ? "light" : "dark")}
    >
      <Icon name={theme === "dark" ? "sun" : "moon"} />
    </button>
  );
}

/** The More sheet: what the bottom nav has no room for (handoff §3.1). */
function MoreSheet({
  open,
  onClose,
  org,
  project,
}: {
  open: boolean;
  onClose: () => void;
  org: string;
  project: string;
}) {
  const { search, route } = useLocationState();
  const principal = principalFrom(search);
  const admin = isOwnerOrAdmin(principal.role);
  const me = useMe();
  const overview = useOverview(org, null);
  const fixtures = useFixtures();
  const orgs = me.data?.orgs ?? [];
  const current = orgs.find((item) => item.slug === org) ?? orgs[0];
  const base = `/o/${org}/p/${project}`;
  const key = navKeyFor(route);
  const [orgsOpen, setOrgsOpen] = useState(false);
  const treesRunning = overview.data?.stats.runningTrees;
  const go = (to: string) => {
    onClose();
    navigate(to);
  };
  return (
    <Sheet open={open} onClose={onClose} label="More">
      {/* The current org as one row; tapping it lists the others (mockup: more-sheet). */}
      <button
        type="button"
        className="sheet-row sheet-org"
        aria-expanded={orgsOpen}
        onClick={() => setOrgsOpen((value) => !value)}
      >
        <span className="org-tile sm">{current?.initials ?? "?"}</span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-medium">{current?.name ?? org}</span>
          <span className="truncate text-caption text-fg-tertiary">
            {fixtures ? "Example org · " : ""}
            {roleName(current ? orgRoleFor(current, current.slug, search) : principal.role)}
          </span>
        </span>
        <Icon
          name="chevron"
          className={`icon icon-sm transition-transform duration-fast ${orgsOpen ? "rotate-90" : ""}`}
        />
      </button>
      {orgsOpen
        ? orgs
            .filter((item) => item.slug !== current?.slug)
            .map((item) => (
              <button
                key={item.id}
                type="button"
                className="sheet-row"
                onClick={() => go(`/o/${item.slug}`)}
              >
                <span className="org-tile sm">{item.initials}</span>
                <span className="flex-1 truncate">{item.name}</span>
                <span className="text-caption text-fg-tertiary">
                  {roleName(orgRoleFor(item, current?.slug, search))}
                </span>
              </button>
            ))
        : null}
      <button
        type="button"
        className="sheet-row"
        aria-current={key === "trees" ? "page" : undefined}
        onClick={() => go(listPath(org, null, "trees"))}
      >
        <Icon name="tree" />
        <span className="flex-1">Task trees</span>
        {treesRunning ? (
          <span className="text-caption text-fg-tertiary tabular-nums">{treesRunning}</span>
        ) : null}
      </button>
      <button
        type="button"
        className="sheet-row"
        aria-current={key === "evidence" ? "page" : undefined}
        onClick={() => go(listPath(org, null, "evidence"))}
      >
        <Icon name="image" />
        Evidence
      </button>
      <button
        type="button"
        className="sheet-row"
        aria-current={key === "graph" ? "page" : undefined}
        onClick={() => go(`${base}/memory?view=graph`)}
      >
        <Icon name="graph" />
        Code graph
      </button>
      <p className="sheet-label">Projects</p>
      {(overview.data?.projects ?? []).map((item) => (
        <button
          key={item.slug}
          type="button"
          className="sheet-row"
          onClick={() => go(listPath(org, item.slug, "trees"))}
        >
          <ToneDot tone={projectTone(item)} label={`${item.name}: ${projectTone(item)}`} />
          {item.name}
        </button>
      ))}
      {overview.data && overview.data.projects.length === 0 ? (
        <p className="px-2 text-caption text-fg-tertiary">No projects yet</p>
      ) : null}
      {admin ? (
        <>
          <p className="sheet-label">Org</p>
          <button
            type="button"
            className="sheet-row"
            aria-disabled="true"
            title="Integrations: not designed yet"
          >
            <Icon name="plug" />
            Integrations
          </button>
          <button
            type="button"
            className="sheet-row"
            aria-current={key === "settings" ? "page" : undefined}
            onClick={() => go(`/o/${org}/settings/recording-memory`)}
          >
            <Icon name="gear" />
            Settings
          </button>
        </>
      ) : null}
      <div className="sheet-foot">
        <Avatar name={principal.name} size={32} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-body-sm font-medium">{principal.name}</span>
          <span className="text-caption text-fg-tertiary">
            {me.data?.twoFactor ? "2FA on" : "2FA off"}
          </span>
        </span>
        <ThemeRow />
      </div>
      {/* Placeholder until sign-out is wired to the auth session (better-auth);
          going to /sign-in alone would keep the dev principal. */}
      <button
        type="button"
        className="sheet-row"
        aria-disabled="true"
        title="Sign out: not wired yet"
      >
        <Icon name="logout" />
        Sign out
      </button>
      {fixtures ? (
        <div className="flex items-center gap-2 px-2 pt-2">
          <ExampleTag />
          <span className="text-caption text-fg-tertiary">Fixture content, not your org</span>
        </div>
      ) : null}
    </Sheet>
  );
}

/** Bottom nav: Overview, Trees, Needs you, Memory, More. Always labelled. */
export function BottomNav({ org, project }: { org: string; project: string }) {
  const { search, route, hash } = useLocationState();
  const principal = principalFrom(search);
  const overview = useOverview(org, null);
  const [more, setMore] = useState(false);
  const stats = overview.data?.stats;
  const memoryItem = overview.data?.needsYou.find((item) => item.kind === "memory");
  const reviewCount = memoryItem && memoryItem.kind === "memory" ? memoryItem.count : 0;
  const base = `/o/${org}/p/${project}`;
  const active = bottomKeyFor(route, hash);
  const items: BottomItem[] = [
    { key: "overview", label: "Overview", icon: "home", to: `/o/${org}` },
    { key: "trees", label: "Trees", icon: "tree", to: listPath(org, null, "trees") },
    {
      key: "needs-you",
      label: "Needs you",
      icon: "message",
      to: `/o/${org}#needs-you`,
      ...(stats && stats.needsYou > 0 ? { count: stats.needsYou } : {}),
    },
    {
      key: "memory",
      label: "Memory",
      icon: "notes",
      to: `${base}/memory?view=memory`,
      ...(isOwnerOrAdmin(principal.role) && reviewCount > 0 ? { count: reviewCount } : {}),
    },
    { key: "more", label: "More", icon: "more", to: null },
  ];
  // More holds the project list; a failed run or a waiting project in it lights the pip.
  const moreAttention = (overview.data?.projects ?? []).some(
    (item) => projectTone(item) === "failed" || projectTone(item) === "waiting",
  );
  return (
    <>
      <nav aria-label="Primary" className="bnav">
        {items.map((item) => {
          const pip = item.key === "more" && moreAttention;
          const name =
            item.count !== undefined
              ? `${item.label}, ${item.count} ${item.key === "memory" ? "to review" : "waiting"}`
              : pip
                ? `${item.label}, needs attention`
                : item.label;
          const body = (
            <>
              <Icon name={item.icon} />
              <span aria-hidden="true">{item.label}</span>
              {item.count !== undefined ? (
                <span className="cpill" aria-hidden="true">
                  {item.count}
                </span>
              ) : null}
              {pip ? <span className="pip" aria-hidden="true" /> : null}
            </>
          );
          if (item.to === null) {
            return (
              <button
                key={item.key}
                type="button"
                aria-label={name}
                aria-haspopup="dialog"
                aria-expanded={more}
                onClick={() => setMore(true)}
              >
                {body}
              </button>
            );
          }
          return (
            <Link
              key={item.key}
              to={item.to}
              aria-label={name}
              aria-current={active === item.key ? "page" : undefined}
            >
              {body}
            </Link>
          );
        })}
      </nav>
      <MoreSheet open={more} onClose={() => setMore(false)} org={org} project={project} />
    </>
  );
}
