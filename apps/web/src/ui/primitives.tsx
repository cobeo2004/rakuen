import type { ReactNode } from "react";
import type { Tone } from "../data/status";
import type { HarnessId, MemoryStatus, Usage } from "../data/types";
import { usageParts } from "../data/usage";
import { Icon, type IconName } from "../workspace/icons";
import { useScrollRow } from "./responsive";

export const HARNESS_LABEL: Record<HarnessId, { full: string; short: string }> = {
  claude: { full: "Claude Code", short: "Claude" },
  codex: { full: "Codex", short: "Codex" },
  cursor: { full: "Cursor CLI", short: "Cursor" },
  gemini: { full: "Gemini CLI", short: "Gemini" },
  opencode: { full: "OpenCode", short: "OpenCode" },
};

/**
 * Official logo files in public/harness. `dark` is the variant drawn on dark surfaces:
 * the `-dark` cursor and opencode files have the light fill, for dark backgrounds.
 */
const LOGOS: Record<HarnessId, { dark: string; light: string }> = {
  claude: { dark: "/harness/claude-spark-clay.svg", light: "/harness/claude-spark-clay.svg" },
  codex: { dark: "/harness/openai-blossom-white.svg", light: "/harness/openai-blossom-black.svg" },
  cursor: { dark: "/harness/cursor-cube-2d-dark.svg", light: "/harness/cursor-cube-2d-light.svg" },
  gemini: {
    dark: "/harness/gemini-sparkle-aurora.svg",
    light: "/harness/gemini-sparkle-aurora.svg",
  },
  opencode: {
    dark: "/harness/opencode-logo-transparent-dark.svg",
    light: "/harness/opencode-logo-transparent-light.svg",
  },
};

/** The logo alone. Always pair it with a text label nearby (contrast rule, SPEC §1.1). */
export function HarnessLogo({ id }: { id: HarnessId }) {
  const logo = LOGOS[id];
  if (logo.dark === logo.light) return <img className="harness-logo" src={logo.dark} alt="" />;
  return (
    <>
      <img className="harness-logo on-dark" src={logo.dark} alt="" />
      <img className="harness-logo on-light" src={logo.light} alt="" />
    </>
  );
}

export function HarnessTile({ id }: { id: HarnessId }) {
  return (
    <span className="hlogo-tile" title={HARNESS_LABEL[id].full}>
      <HarnessLogo id={id} />
    </span>
  );
}

export function HarnessBadge({ id, short = false }: { id: HarnessId; short?: boolean }) {
  return (
    <span className="hbadge" data-h={id}>
      <HarnessLogo id={id} />
      {short ? HARNESS_LABEL[id].short : HARNESS_LABEL[id].full}
    </span>
  );
}

export function StatusPill({
  tone,
  children,
  title,
}: {
  tone: Tone;
  children: ReactNode;
  title?: string;
}) {
  return (
    <span className={`status ${tone}`} title={title}>
      {children}
    </span>
  );
}

export function ToneDot({ tone, label }: { tone: Tone; label: string }) {
  return <span className={`tone-dot tone-${tone}`} role="img" aria-label={label} />;
}

const NOTIONAL_TITLE = "Notional: subscription login, not billed per token";

export function UsageCell({ usage, hideMoney = false }: { usage: Usage; hideMoney?: boolean }) {
  const parts = usageParts(usage);
  return (
    <span className="inline-flex items-baseline gap-1-5 text-mono tabular-nums">
      <span className="text-fg-primary">{parts.tokens}</span>
      {parts.money && !hideMoney ? (
        parts.notional ? (
          <span className="notional" title={NOTIONAL_TITLE}>
            {parts.money}
          </span>
        ) : (
          <span className="text-fg-primary" title="API spend">
            {parts.money}
          </span>
        )
      ) : null}
    </span>
  );
}

export function NotionalAmount({ value }: { value: string }) {
  return (
    <span className="notional" title={NOTIONAL_TITLE}>
      {value}
    </span>
  );
}

export function ProgressBar({
  value,
  tone = "running",
  width,
  label,
}: {
  value: number;
  tone?: Tone | "accent";
  width?: string;
  label: string;
}) {
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <div
      className={`bar ${tone === "accent" ? "" : `tone-${tone}`}`}
      style={width ? { width } : undefined}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
    >
      <span
        style={{
          width: `${clamped}%`,
          ...(tone === "accent" ? {} : { background: "var(--c)" }),
        }}
      />
    </div>
  );
}

export function Card({
  children,
  className = "",
  id,
  label,
}: {
  children: ReactNode;
  className?: string;
  id?: string;
  label?: string;
}) {
  return (
    <section
      id={id}
      aria-label={label}
      tabIndex={id ? -1 : undefined}
      className={`flex min-w-0 flex-col rounded-lg border border-border-subtle bg-bg-surface ${className}`}
    >
      {children}
    </section>
  );
}

export function CardHead({
  title,
  icon,
  right,
}: {
  title: ReactNode;
  icon?: IconName;
  right?: ReactNode;
}) {
  return (
    <header className="flex min-h-12 items-center gap-2 border-b border-border-subtle px-4 py-3">
      {icon ? <Icon name={icon} className="icon text-fg-secondary" /> : null}
      <h2 className="text-h2 text-fg-primary">{title}</h2>
      <span className="grow" />
      {right}
    </header>
  );
}

export interface SegmentOption<T extends string> {
  id: T;
  label: string;
  disabledTitle?: string;
  /** Shown after the label in mono; null renders "—" while loading. */
  count?: number | null;
}

/** A radio group (fieldset + legend), as the workspace preset control does. */
export function Segmented<T extends string>({
  legend,
  options,
  value,
  onChange,
}: {
  legend: string;
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <fieldset className="seg" aria-label={legend}>
      <legend className="sr-only">{legend}</legend>
      {options.map((option) => {
        const disabled = option.disabledTitle !== undefined;
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={value === option.id}
            aria-disabled={disabled ? "true" : undefined}
            title={option.disabledTitle}
            className={value === option.id ? "on" : ""}
            onClick={() => {
              if (!disabled) onChange(option.id);
            }}
          >
            {option.label}
            {option.count !== undefined ? <b>{option.count ?? "—"}</b> : null}
          </button>
        );
      })}
    </fieldset>
  );
}

export interface TabOption<T extends string> {
  id: T;
  label: string;
  count?: number;
  countClass?: string;
  dot?: boolean;
  unit?: string;
}

export function Tabs<T extends string>({
  label,
  tabs,
  value,
  onChange,
}: {
  label: string;
  tabs: readonly TabOption<T>[];
  value: T;
  onChange: (next: T) => void;
}) {
  const scrollRow = useScrollRow(value);
  return (
    <div
      ref={scrollRow}
      role="tablist"
      aria-label={label}
      className="hscroll tabs-pad items-center gap-5 px-4"
      onKeyDown={(event) => {
        const index = tabs.findIndex((tab) => tab.id === value);
        let next = -1;
        if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
        if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
        if (event.key === "Home") next = 0;
        if (event.key === "End") next = tabs.length - 1;
        const tab = tabs[next];
        if (tab) {
          event.preventDefault();
          onChange(tab.id);
          const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=tab]");
          buttons[next]?.focus();
        }
      }}
    >
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={value === tab.id}
          tabIndex={value === tab.id ? 0 : -1}
          aria-label={
            tab.count !== undefined
              ? `${tab.label}, ${tab.count} ${tab.unit ?? ""}`.trim()
              : undefined
          }
          className="tab-btn"
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
          {tab.count !== undefined ? (
            <span className={`c ${tab.countClass ?? ""}`}>{tab.count}</span>
          ) : null}
          {tab.dot ? <span className="tone-dot tone-succeeded" /> : null}
        </button>
      ))}
    </div>
  );
}

export function ExampleTag() {
  return <span className="example-tag">Example data</span>;
}

export function Banner({
  tone = "error",
  children,
  onRetry,
}: {
  tone?: "error" | "warn" | "info";
  children: ReactNode;
  onRetry?: () => void;
}) {
  return (
    <div
      className={`dash-banner ${tone === "error" ? "" : tone}`}
      role={tone === "info" ? "status" : "alert"}
    >
      <Icon name="alert" className="icon icon-sm" />
      <span className="grow">{children}</span>
      {onRetry ? (
        <button type="button" className="btn sm" onClick={onRetry}>
          Retry
        </button>
      ) : null}
    </div>
  );
}

export function EmptyState({
  title,
  body,
  icon,
  action,
}: {
  title: string;
  body: string;
  icon?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
      {icon ?? (
        <img
          src="/brand/rakuen-icon-small.svg"
          alt=""
          width={32}
          height={32}
          className="opacity-80"
        />
      )}
      <h3 className="text-h3 text-fg-primary">{title}</h3>
      <p className="max-w-md text-body-sm text-fg-secondary">{body}</p>
      {action}
    </div>
  );
}

export function Skeleton({ height, className = "" }: { height: number; className?: string }) {
  return (
    <div aria-hidden="true" className={`rounded-sm bg-bg-raised ${className}`} style={{ height }} />
  );
}

export function Loading({ rows, height }: { rows: number; height: number }) {
  return (
    <div className="flex flex-col gap-2 p-4" aria-busy="true">
      <span className="sr-only">Loading</span>
      {Array.from({ length: rows }, (_, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton rows
        <Skeleton key={index} height={height} />
      ))}
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  locked = false,
}: {
  checked: boolean;
  onChange?: (next: boolean) => void;
  label: string;
  locked?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      className="toggle"
      aria-checked={checked}
      aria-label={label}
      aria-disabled={locked ? "true" : undefined}
      title={locked ? "Always on" : undefined}
      onClick={() => {
        if (!locked) onChange?.(!checked);
      }}
    />
  );
}

export function NumberField({
  value,
  unit,
  label,
  disabled = false,
  step,
  onChange,
}: {
  value: number;
  unit: string;
  label: string;
  disabled?: boolean;
  step?: number;
  onChange: (next: number) => void;
}) {
  return (
    <span className={`numf ${disabled ? "dis" : ""}`}>
      <input
        type="number"
        aria-label={label}
        value={value}
        step={step}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <span>{unit}</span>
    </span>
  );
}

export function DefaultTag({ children = "Default" }: { children?: ReactNode }) {
  return <span className="ring-tag">{children}</span>;
}

const MEMORY_BADGE: Record<MemoryStatus, { label: string; icon: IconName }> = {
  auto: { label: "Auto-saved", icon: "bolt" },
  review: { label: "Needs review", icon: "clock" },
  approved: { label: "Approved", icon: "check" },
  rejected: { label: "Rejected", icon: "x" },
};

export function MemoryStatusBadge({ status }: { status: MemoryStatus }) {
  const badge = MEMORY_BADGE[status];
  return (
    <span className={`mbadge ${status}`}>
      <Icon name={badge.icon} className="icon icon-sm" />
      {badge.label}
    </span>
  );
}

export function TriggerChip({ label }: { label: string }) {
  const icon: IconName = /secret/i.test(label)
    ? "key"
    : /contradict|conflict/i.test(label)
      ? "alert"
      : /auth|security/i.test(label)
        ? "shield"
        : /pii/i.test(label)
          ? "eye"
          : "notes";
  return (
    <span className="chip">
      <Icon name={icon} className="icon icon-sm" />
      {label}
    </span>
  );
}

export function Avatar({ name, size = 24 }: { name: string; size?: number }) {
  const initials = name
    .split(/\s+/)
    .filter((part) => part.length > 0)
    .slice(0, 2)
    .map((part) => part[0] ?? "")
    .join("")
    .toUpperCase();
  return (
    <span className="avatar" style={{ width: size, height: size }} title={name}>
      {initials}
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <span className="kbd">{children}</span>;
}

export function Eyebrow({ children }: { children: ReactNode }) {
  return <p className="text-micro uppercase text-fg-tertiary">{children}</p>;
}

export function PageHeader({
  title,
  sub,
  actions,
  above,
}: {
  title: ReactNode;
  sub?: ReactNode;
  actions?: ReactNode;
  above?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div className="t">
        {above}
        <h1 className="text-h1 text-fg-primary">{title}</h1>
        {sub ? <p className="text-body-sm text-fg-secondary">{sub}</p> : null}
      </div>
      {actions ? <div className="acts">{actions}</div> : null}
    </header>
  );
}
