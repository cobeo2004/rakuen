import { type ClipboardEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { lockoutMinutes } from "../data/status";
import { navigate, setQuery } from "../router/Router";
import type { SignInStep } from "../router/routes";
import { BrandLockup } from "../shell/AppShell";
import { HarnessBadge, StatusPill } from "../ui/primitives";
import { Icon } from "../workspace/icons";

/**
 * Sign-in (a1–a5) as local UI state only. Nothing here calls better-auth,
 * sends a request, or stores what is typed: real sign-in is B-27/B-29.
 * The fixture rule: "123456" is the example code that "verifies"; any other
 * code fails, and the third failure shows the lockout with a 720 s retryAfter.
 */
const EXAMPLE_CODE = "123456";
const EXAMPLE_RETRY_AFTER_S = 720;
const MAX_ATTEMPTS = 3;

function OtpInput({
  digits,
  onChange,
  error,
  disabled,
  onComplete,
}: {
  digits: string[];
  onChange: (next: string[]) => void;
  error: boolean;
  disabled: boolean;
  onComplete: (code: string) => void;
}) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  useEffect(() => {
    const empty = digits.indexOf("");
    if (!disabled && empty >= 0) refs.current[empty]?.focus();
  }, [disabled, digits]);
  const update = (next: string[]) => {
    onChange(next);
    if (next.every((digit) => digit !== "")) onComplete(next.join(""));
  };
  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
    if (pasted.length === 0) return;
    event.preventDefault();
    update(Array.from({ length: 6 }, (_, index) => pasted[index] ?? ""));
  };
  const onKey = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Backspace" && digits[index] === "" && index > 0) {
      event.preventDefault();
      const next = [...digits];
      next[index - 1] = "";
      onChange(next);
      refs.current[index - 1]?.focus();
    }
  };
  return (
    <fieldset
      className="flex items-center gap-2"
      aria-label="Authentication code"
      disabled={disabled}
    >
      <legend className="sr-only">Authentication code</legend>
      {digits.map((digit, index) => (
        <span key={`otp-${index.toString()}`} className={`flex ${index === 3 ? "ml-2" : ""}`}>
          <input
            ref={(node) => {
              refs.current[index] = node;
            }}
            className={`otp ${error ? "err" : ""}`}
            inputMode="numeric"
            autoComplete={index === 0 ? "one-time-code" : "off"}
            maxLength={1}
            aria-label={`Digit ${index + 1} of 6`}
            value={digit}
            onPaste={onPaste}
            onKeyDown={(event) => onKey(index, event)}
            onChange={(event) => {
              const value = event.target.value.replace(/\D/g, "").slice(-1);
              const base = error ? Array.from({ length: 6 }, () => "") : [...digits];
              const at = error ? 0 : index;
              base[at] = value;
              update(base);
              if (value) refs.current[at + 1]?.focus();
            }}
          />
        </span>
      ))}
    </fieldset>
  );
}

function ExampleTree() {
  const rows = [
    {
      depth: 0,
      harness: "claude" as const,
      title: "Captain · rakuen",
      status: <StatusPill tone="running">Running</StatusPill>,
    },
    { depth: 1, harness: "codex" as const, title: "API: two-factor endpoints", status: null },
    {
      depth: 2,
      harness: "gemini" as const,
      title: "Tests: lockout cases",
      status: <StatusPill tone="succeeded">Done</StatusPill>,
    },
    {
      depth: 1,
      harness: "cursor" as const,
      title: "Web: 2FA screens",
      status: <StatusPill tone="waiting">Needs input</StatusPill>,
    },
  ];
  return (
    <div
      className="signin-tree mt-auto hidden flex-col gap-2 [@media(min-height:820px)]:flex"
      aria-hidden="true"
    >
      <p className="text-micro uppercase text-fg-tertiary">Example tree</p>
      {rows.map((row) => (
        <div
          key={row.title}
          className="flex h-9 items-center gap-2 rounded-md border border-border-subtle bg-bg-raised px-3"
          style={{ marginLeft: row.depth * 24 }}
        >
          <HarnessBadge id={row.harness} short />
          <span className="flex-1 truncate text-body-sm">{row.title}</span>
          {row.status ?? (
            <span className="bar w-16">
              <span style={{ width: "70%", background: "var(--status-running)" }} />
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

export function SignInScreen({ step: forced }: { step: SignInStep | null }) {
  const [step, setStep] = useState<SignInStep>(forced ?? "password");
  const [digits, setDigits] = useState<string[]>(() =>
    forced === "totp" || forced === "totp-error"
      ? ["4", "8", "2", "9", "", ""]
      : Array.from({ length: 6 }, () => ""),
  );
  const [attempts, setAttempts] = useState(
    forced === "totp-error" ? 1 : forced === "lockout" ? MAX_ATTEMPTS : 0,
  );
  const [showPassword, setShowPassword] = useState(false);
  const [trust, setTrust] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (forced) setStep(forced);
  }, [forced]);

  const verifyTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (verifyTimer.current !== null) window.clearTimeout(verifyTimer.current);
    },
    [],
  );

  const go = (next: SignInStep) => {
    setStep(next);
    if (forced) setQuery("step", next);
  };

  const verify = (code: string) => {
    if (busy || step === "lockout") return;
    setBusy(true);
    // Local fixture only: no request leaves the page.
    verifyTimer.current = window.setTimeout(() => {
      verifyTimer.current = null;
      setBusy(false);
      setDigits(Array.from({ length: 6 }, () => ""));
      if (code === EXAMPLE_CODE) {
        navigate("/");
        return;
      }
      const next = attempts + 1;
      setAttempts(next);
      go(next >= MAX_ATTEMPTS ? "lockout" : "totp-error");
    }, 250);
  };

  const totpStep = step === "totp" || step === "totp-error" || step === "lockout";
  const filled = digits.every((digit) => digit !== "");
  const foot =
    step === "password"
      ? "Owners and admins must use two-factor authentication."
      : step === "totp"
        ? "Lost your device and your recovery codes? An org owner can reset 2FA for you."
        : step === "totp-error"
          ? "Codes refresh every 30 seconds. Check your device clock if codes keep failing."
          : step === "lockout"
            ? "Recovery codes still work while code entry is paused."
            : "Lost your device and your recovery codes? An org owner can reset 2FA for you.";

  return (
    <div className="grid min-h-dvh bg-bg-canvas text-fg-primary lg:grid-cols-[440px_minmax(0,1fr)] xl:grid-cols-[560px_minmax(0,1fr)]">
      <aside className="flex flex-col gap-6 border-b border-border-subtle bg-bg-surface p-6 max-md:gap-2 max-md:px-content-pad max-md:py-4 lg:border-r lg:border-b-0 lg:p-10">
        <BrandLockup size="lg" />
        <h2 className="text-display">
          One captain. Many workers.
          <br />
          <span className="text-accent-text">Every claim backed by evidence.</span>
        </h2>
        <p className="hidden text-body text-fg-secondary lg:block">
          Orchestrate five coding harnesses from one task tree, with shared memory, a code graph and
          a desktop per workspace.
        </p>
        <div className="hidden flex-wrap gap-2 lg:flex">
          <HarnessBadge id="claude" />
          <HarnessBadge id="codex" />
          <HarnessBadge id="cursor" />
          <HarnessBadge id="gemini" />
          <HarnessBadge id="opencode" />
        </div>
        <ExampleTree />
      </aside>
      <main className="flex items-center justify-center p-6 max-md:items-start max-md:p-content-pad">
        <div className="flex w-full max-w-[400px] flex-col gap-4 max-md:max-w-none">
          {totpStep ? (
            <span className="grid h-10 w-10 place-items-center rounded-md bg-accent-subtle text-accent">
              <Icon name="shield" />
            </span>
          ) : null}
          <div className="flex flex-col gap-1">
            <h1 className="text-h1">
              {step === "password"
                ? "Sign in to Rakuen"
                : step === "recovery"
                  ? "Use a recovery code"
                  : "Enter your 6-digit code"}
            </h1>
            <p className="text-caption text-fg-tertiary">
              {step === "password"
                ? "Acme Labs workspace (example)"
                : step === "recovery"
                  ? "Each recovery code works once. You'll be asked to set up 2FA again if fewer than 3 remain."
                  : "Open your authenticator app and enter the code for Rakuen · simon@example.com."}
            </p>
          </div>
          <form
            className="flex flex-col gap-4 rounded-lg border border-border-subtle bg-bg-surface p-6 max-md:p-4"
            autoComplete="off"
            onSubmit={(event) => {
              event.preventDefault();
              if (step === "password") go("totp");
              else if (step === "recovery") navigate("/");
              else if (filled) verify(digits.join(""));
            }}
          >
            {step === "password" ? (
              <>
                <button type="button" className="btn lg block">
                  <Icon name="branch" className="icon icon-sm" />
                  Continue with GitHub
                </button>
                <p className="flex items-center gap-3 text-caption text-fg-tertiary">
                  <span className="h-px flex-1 bg-border-subtle" />
                  or with email
                  <span className="h-px flex-1 bg-border-subtle" />
                </p>
                <label className="flex flex-col gap-1-5 text-body-sm">
                  Email
                  <input
                    className="field"
                    type="email"
                    name="email"
                    defaultValue="simon@example.com"
                    autoComplete="off"
                  />
                </label>
                <label className="flex flex-col gap-1-5 text-body-sm">
                  <span className="flex">
                    Password
                    <span className="grow" />
                    <button
                      type="button"
                      className="cursor-pointer border-0 bg-transparent p-0 text-accent-text"
                    >
                      Forgot password?
                    </button>
                  </span>
                  <span className="relative flex">
                    <input
                      className="field pr-10 max-lg:pr-12"
                      type={showPassword ? "text" : "password"}
                      name="password"
                      autoComplete="off"
                      placeholder="Example only: nothing is sent"
                    />
                    <button
                      type="button"
                      className="ib absolute top-1-5 right-1-5 max-lg:top-0 max-lg:right-0"
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      onClick={() => setShowPassword((value) => !value)}
                    >
                      <Icon name="eye" className="icon icon-sm" />
                    </button>
                  </span>
                </label>
                <button type="submit" className="btn primary lg block">
                  Continue
                </button>
                <button type="button" className="btn lg block">
                  <Icon name="key" className="icon icon-sm" />
                  Sign in with a passkey
                </button>
              </>
            ) : null}
            {totpStep ? (
              <>
                {step === "lockout" ? (
                  <div className="dash-banner warn flex-col items-start" role="alert">
                    <b>Too many attempts</b>
                    <span>For your security, code entry is paused for simon@example.com.</span>
                    <span>
                      Too many attempts, try again in {lockoutMinutes(EXAMPLE_RETRY_AFTER_S)}{" "}
                      minutes.
                    </span>
                  </div>
                ) : null}
                <OtpInput
                  digits={step === "lockout" ? Array.from({ length: 6 }, () => "") : digits}
                  onChange={(next) => {
                    setDigits(next);
                    if (step === "totp-error") go("totp");
                  }}
                  error={step === "totp-error"}
                  disabled={step === "lockout" || busy}
                  onComplete={verify}
                />
                {step === "totp-error" ? (
                  <p role="alert" className="text-body-sm text-status-failed">
                    That code didn't match. Check your authenticator and try again.
                  </p>
                ) : null}
                <label className="flex items-center gap-2 text-body-sm text-fg-secondary">
                  <input
                    type="checkbox"
                    className="accent-accent"
                    checked={trust}
                    disabled={step === "lockout"}
                    onChange={(event) => setTrust(event.target.checked)}
                  />
                  Trust this device for 30 days
                </label>
                <button
                  type="submit"
                  className="btn primary lg block"
                  disabled={step === "lockout" || busy || (step === "totp" && !filled)}
                >
                  Verify
                </button>
                <div className="flex items-center text-body-sm">
                  <button
                    type="button"
                    className="cursor-pointer border-0 bg-transparent p-0 text-accent-text"
                    onClick={() => go("recovery")}
                  >
                    Use a recovery code instead
                  </button>
                  <span className="grow" />
                  <button
                    type="button"
                    className="cursor-pointer border-0 bg-transparent p-0 text-fg-tertiary"
                    onClick={() => go("password")}
                  >
                    Back
                  </button>
                </div>
              </>
            ) : null}
            {step === "recovery" ? (
              <>
                <label className="flex flex-col gap-1-5 text-body-sm">
                  Recovery code
                  <input
                    className="field font-mono"
                    name="recovery"
                    autoComplete="off"
                    placeholder="xxxx-xxxx-…"
                  />
                </label>
                <button type="submit" className="btn primary lg block">
                  Verify and sign in
                </button>
                <button
                  type="button"
                  className="cursor-pointer self-start border-0 bg-transparent p-0 text-body-sm text-accent-text"
                  onClick={() => go("totp")}
                >
                  Use authenticator code instead
                </button>
              </>
            ) : null}
          </form>
          <p className="text-center text-caption text-fg-tertiary">{foot}</p>
        </div>
      </main>
    </div>
  );
}
