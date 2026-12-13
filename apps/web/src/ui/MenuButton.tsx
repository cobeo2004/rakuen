import { type ReactNode, useEffect, useRef, useState } from "react";
import { Icon, type IconName } from "../workspace/icons";

export interface MenuOption<T extends string> {
  id: T;
  label: string;
}

/**
 * A secondary sm button that opens a single-choice menu ("Project: All",
 * "Started by: Anyone", the sort). Esc or a click outside closes it; ↑/↓ move
 * between options.
 */
export function MenuButton<T extends string>({
  label,
  menuLabel,
  options,
  value,
  onChange,
  icon,
  align = "left",
  size = "sm",
}: {
  label: ReactNode;
  menuLabel: string;
  options: readonly MenuOption<T>[];
  value: T;
  onChange: (next: T) => void;
  icon?: IconName;
  align?: "left" | "right";
  size?: "sm" | "md";
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const esc = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc);
    ref.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <button
        ref={button}
        type="button"
        className={`btn ${size === "sm" ? "sm" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        {icon ? <Icon name={icon} className="icon icon-sm" /> : null}
        {label}
        {icon ? null : <Icon name="chevron" className="icon icon-sm" />}
      </button>
      {open ? (
        <div
          role="menu"
          aria-label={menuLabel}
          className={`lst-menu ${align === "right" ? "right" : ""}`}
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
            event.preventDefault();
            const items = [
              ...event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]"),
            ];
            const index = items.indexOf(document.activeElement as HTMLButtonElement);
            const next = event.key === "ArrowDown" ? index + 1 : index - 1;
            items[(next + items.length) % items.length]?.focus();
          }}
        >
          {options.map((option) => (
            <button
              key={option.id}
              type="button"
              role="menuitemradio"
              aria-checked={option.id === value}
              onClick={() => {
                setOpen(false);
                button.current?.focus();
                onChange(option.id);
              }}
            >
              {option.label}
              {option.id === value ? <Icon name="check" className="icon icon-sm" /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
