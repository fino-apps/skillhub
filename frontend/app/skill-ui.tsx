import { ArrowUp, Check, CircleAlert, CircleCheck, Copy, Ellipsis, Inbox, Search, SearchX, X } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { exportVersionToDirectory } from "@/generated/api-client";
import { archiveURL, canPickDirectory, message, localizedSourceName, sourceLabel, type Skill } from "./library-api";
import { t } from "@/i18n";
import { useI18n } from "@/i18n/context";
import { Loading } from "./loading";

export function Dialog({
  title,
  headerLeading,
  children,
  onClose,
  compact,
  workflow,
  className = "",
  disableClose = false,
  dismissOnBackdrop = false,
  focusDialog = false,
  style,
}: {
  title: string;
  headerLeading?: ReactNode;
  children: ReactNode;
  onClose: () => void;
  compact?: boolean;
  workflow?: boolean;
  className?: string;
  disableClose?: boolean;
  dismissOnBackdrop?: boolean;
  focusDialog?: boolean;
  style?: CSSProperties;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const classes = [
    "app-dialog",
    compact ? "app-dialog-compact" : "",
    workflow ? "app-dialog-workflow" : "",
    className,
  ].filter(Boolean).join(" ");

  useEffect(() => {
    const dialog = ref.current;
    const trigger = document.activeElement;
    if (!dialog?.open) dialog?.showModal();
    const closeButton = dialog?.querySelector<HTMLElement>(".dialog-close");
    const activeInDialog = !!(dialog && document.activeElement && dialog.contains(document.activeElement));
    if (focusDialog || ((!activeInDialog || document.activeElement === closeButton) && !dialog?.querySelector("[autofocus]"))) {
      dialog?.querySelector<HTMLElement>(".dialog-header h2")?.focus();
    }
    return () => {
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      style={style}
      className={classes}
      onClose={(event) => {
        event.stopPropagation();
        onClose();
      }}
      onClick={(event) => {
        if (disableClose || !dismissOnBackdrop || event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) {
          event.currentTarget.close();
        }
      }}
      onCancel={(event) => {
        event.stopPropagation();
        if (disableClose) event.preventDefault();
      }}
      aria-labelledby={titleId}
    >
      <div className="dialog-header">
        {headerLeading ? (
          <div className="dialog-header-title">
            {headerLeading}
            <h2 id={titleId} tabIndex={-1}>{title}</h2>
          </div>
        ) : (
          <h2 id={titleId} tabIndex={-1}>{title}</h2>
        )}
        <button className="dialog-close" type="button" disabled={disableClose} onClick={() => ref.current?.close()} aria-label={t("common.close")}>
          <X size={17} strokeWidth={1.7} aria-hidden="true" />
        </button>
      </div>
      <div className="dialog-body">{children}</div>
    </dialog>
  );
}

export type ConfirmOptions = {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
};

export function ConfirmDialog({
  title,
  message: content,
  confirmLabel = t("common.confirm"),
  cancelLabel = t("common.cancel"),
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmOptions & {
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Dialog title={title} compact disableClose={busy} onClose={onCancel}>
      <div className="confirm-body">
        <div className="confirm-message">{content}</div>
        <div className="dialog-actions">
          <button type="button" className="secondary" disabled={busy} onClick={onCancel}>{cancelLabel}</button>
          <button type="button" className={danger ? "danger" : undefined} disabled={busy} onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </div>
    </Dialog>
  );
}

export function useConfirm() {
  const [pending, setPending] = useState<(ConfirmOptions & { resolve: (accepted: boolean) => void }) | null>(null);

  const confirm = useCallback((options: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      setPending((previous) => {
        previous?.resolve(false);
        return { ...options, resolve };
      });
    });
  }, []);

  function settle(accepted: boolean) {
    setPending((current) => {
      current?.resolve(accepted);
      return null;
    });
  }

  const dialog = pending ? (
    <ConfirmDialog
      title={pending.title}
      message={pending.message}
      confirmLabel={pending.confirmLabel}
      cancelLabel={pending.cancelLabel}
      danger={pending.danger}
      onConfirm={() => settle(true)}
      onCancel={() => settle(false)}
    />
  ) : null;

  return { confirm, dialog };
}

export function Popover({
  summary,
  label,
  className,
  children,
  closeOnSelect = false,
  onOpenChange,
}: {
  summary: ReactNode;
  label?: string;
  className: string;
  children: ReactNode;
  closeOnSelect?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  const [placement, setPlacement] = useState<"bottom" | "top">("bottom");

  useLayoutEffect(() => {
    const anchor = trigger.current;
    const panel = anchor?.nextElementSibling;
    if (!open || !anchor || !(panel instanceof HTMLElement)) return;

    const update = () => {
      const rect = anchor.getBoundingClientRect();
      const below = window.innerHeight - rect.bottom;
      const above = rect.top;
      const top = below < Math.min(panel.scrollHeight + 14, 420) && above > below;
      setPlacement(top ? "top" : "bottom");
      panel.style.setProperty("--panel-space", `${Math.max(0, (top ? above : below) - 12)}px`);

      panel.style.translate = "";
      const { left, right } = panel.getBoundingClientRect();
      const shift = Math.max(8 - left, Math.min(0, document.documentElement.clientWidth - 8 - right));
      if (shift) panel.style.translate = `${shift}px`;
    };

    const observer = new ResizeObserver(update);
    observer.observe(anchor);
    observer.observe(panel);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update);
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (details.current && event.target instanceof Node && !details.current.contains(event.target)) {
        details.current.open = false;
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  function close() {
    if (!details.current?.open) return;
    trigger.current?.focus();
    details.current.open = false;
  }

  return (
    <details
      ref={details}
      className={className}
      data-placement={placement === "top" ? "top" : undefined}
      onToggle={(event) => {
        const nextOpen = event.currentTarget.open;
        setOpen(nextOpen);
        onOpenChange?.(nextOpen);
      }}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
          event.currentTarget.open = false;
        }
      }}
      onKeyDown={(event) => {
        if (closeOnSelect && (event.key === "ArrowDown" || event.key === "ArrowUp") && event.currentTarget.querySelector(".menu-items")) {
          event.preventDefault();
          event.currentTarget.open = true;
          const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(".menu-items :is(button:enabled, a[href])"));
          if (!items.length) return;
          const index = items.findIndex((item) => item === document.activeElement);
          const step = event.key === "ArrowDown" ? 1 : -1;
          const start = index < 0 && step < 0 ? 0 : index;
          items[(start + step + items.length) % items.length].focus();
        }
        if (event.key === "Escape" && details.current?.open) {
          event.preventDefault();
          close();
        }
      }}
      onClick={(event) => {
        if (closeOnSelect && event.target instanceof Element && event.target.closest("button:not(.search-clear), a")) close();
      }}
    >
      <summary ref={trigger} aria-label={label} title={label}>{summary}</summary>
      {children}
    </details>
  );
}

export function Menu({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Popover className="popover-menu" summary={<Ellipsis size={18} strokeWidth={1.7} aria-hidden="true" />} label={label} closeOnSelect>
      <div className="menu-items">{children}</div>
    </Popover>
  );
}

export function SearchInput({
  value,
  onChange,
  placeholder,
  label,
  name,
  className = "",
  shortcut = false,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  label: string;
  name?: string;
  className?: string;
  shortcut?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [composition, setComposition] = useState<string | null>(null);
  const composing = useRef(false);

  useEffect(() => {
    if (!shortcut) return;
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      if (document.querySelector("dialog[open]")) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select"))) return;
      const input = inputRef.current;
      if (!input || input.offsetParent === null) return;
      event.preventDefault();
      input.focus();
      input.select();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [shortcut]);

  return (
    <label className={`search-field${className ? ` ${className}` : ""}`}>
      <Search size={17} strokeWidth={1.7} aria-hidden="true" />
      <span className="sr-only">{label}</span>
      <input
        ref={inputRef}
        type="search"
        name={name}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        placeholder={placeholder}
        aria-keyshortcuts={shortcut ? "/" : undefined}
        value={composition ?? value}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !composing.current) {
            if (value) {
              event.preventDefault();
              onChange("");
            } else if (shortcut) {
              event.currentTarget.blur();
            }
          }
        }}
        onCompositionStart={(event) => {
          composing.current = true;
          setComposition(event.currentTarget.value);
        }}
        onCompositionEnd={(event) => {
          composing.current = false;
          setComposition(null);
          if (event.currentTarget.value !== value) onChange(event.currentTarget.value);
        }}
        onChange={(event) => {
          const next = event.currentTarget.value;
          if (composing.current) setComposition(next);
          else if (next !== value) onChange(next);
        }}
      />
      {(composition ?? value) ? (
        <button
          type="button"
          className="search-clear"
          aria-label={t("common.clearLabel", { label })}
          onClick={() => {
            composing.current = false;
            setComposition(null);
            onChange("");
            inputRef.current?.focus();
          }}
        >
          <X size={14} strokeWidth={1.7} aria-hidden="true" />
        </button>
      ) : (
        shortcut && <kbd className="search-shortcut" aria-hidden="true">/</kbd>
      )}
    </label>
  );
}

export function useCopyFeedback(resetMs = 2000) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<number>(0);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = useCallback(async (text: string) => {
    window.clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
      timer.current = window.setTimeout(() => setState("idle"), resetMs);
      return true;
    } catch {
      setState("failed");
      return false;
    }
  }, [resetMs]);

  const reset = useCallback(() => {
    window.clearTimeout(timer.current);
    setState("idle");
  }, []);

  return { state, copy, reset };
}

export function CopyButton({
  value,
  label = t("common.copy"),
  copiedLabel = t("common.copied"),
  errorMessage = t("common.copyError"),
  variant = "text",
  withIcon = false,
  className = "",
  disabled = false,
}: {
  value: string;
  label?: string;
  copiedLabel?: string;
  errorMessage?: string;
  variant?: "text" | "secondary" | "primary";
  withIcon?: boolean;
  className?: string;
  disabled?: boolean;
}) {
  const { state, copy, reset } = useCopyFeedback();
  useEffect(() => { reset(); }, [value, reset]);

  const variantClass = variant === "text" ? "text-button" : variant === "secondary" ? "secondary" : "";
  const classes = [variantClass, withIcon ? "icon-button" : "", className].filter(Boolean).join(" ");

  return (
    <>
      <button type="button" className={classes || undefined} disabled={disabled} onClick={() => void copy(value)}>
        {withIcon && (state === "copied" ? <Check size={15} strokeWidth={1.7} aria-hidden="true" /> : <Copy size={15} strokeWidth={1.7} aria-hidden="true" />)}
        {state === "copied" ? copiedLabel : label}
      </button>
      <span role="status" className={state === "failed" ? "hint" : "sr-only"}>
        {state === "copied" ? copiedLabel : state === "failed" ? errorMessage : ""}
      </span>
    </>
  );
}

export function Tabs<T extends string>({
  label,
  items,
  value,
  onChange,
  className = "",
}: {
  label: string;
  items: readonly { value: T; label: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = items.findIndex((item) => item.value === value);
    if (index < 0) return;
    let next = -1;
    if (event.key === "ArrowRight") next = (index + 1) % items.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + items.length) % items.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = items.length - 1;
    if (next < 0) return;
    event.preventDefault();
    onChange(items[next].value);
    refs.current[next]?.focus();
  }

  return (
    <div className={`page-tabs${className ? ` ${className}` : ""}`} role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {items.map((item, index) => {
        const active = item.value === value;
        return (
          <button
            key={item.value}
            ref={(el) => { refs.current[index] = el; }}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(item.value)}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

export function SegmentedControl<T extends string>({
  label,
  items,
  value,
  onChange,
  disabled = false,
  className = "",
}: {
  label: string;
  items: readonly { value: T; label: string; icon?: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div className={`segmented-control${className ? ` ${className}` : ""}`} role="group" aria-label={label}>
      {items.map((item) => (
        <button key={item.value} type="button" disabled={disabled} aria-pressed={item.value === value} onClick={() => onChange(item.value)}>
          {item.icon}
          {item.label}
        </button>
      ))}
    </div>
  );
}

export function PageState({ title, description, kind = "empty", children }: {
  title: string;
  description: ReactNode;
  kind?: "empty" | "search" | "error";
  children?: ReactNode;
}) {
  const Icon = kind === "error" ? CircleAlert : kind === "search" ? SearchX : Inbox;
  return (
    <div className="page-state" data-kind={kind}>
      <Icon size={24} strokeWidth={1.6} aria-hidden="true" />
      <div role={kind === "error" ? "alert" : "status"}>
        <strong>{title}</strong>
        <div className="page-state-description">{description}</div>
      </div>
      {children && <div className="action-row">{children}</div>}
    </div>
  );
}

export function LoadError({ title, error, retry, stale = false }: {
  title: string;
  error: string;
  retry: () => void;
  stale?: boolean;
}) {
  const button = <button type="button" className="secondary" onClick={retry}>{t("common.retry")}</button>;
  if (stale) {
    return (
      <div className="inline-alert" role="alert">
        <span>{t("discover.error.refreshFailed")} {error}</span>
        {button}
      </div>
    );
  }
  return <PageState kind="error" title={title} description={error}>{button}</PageState>;
}

export function Failure({ error }: { error: string }) {
  return error ? <p role="alert" className="error-text">{error}</p> : null;
}

export function OverlayStack({ children }: { children: ReactNode }) {
  return createPortal(<div className="overlay-stack">{children}</div>, document.querySelector(".desktop-app") ?? document.body);
}

export function BackToTop({ threshold = 420 }: { threshold?: number }) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const update = () => setVisible(window.scrollY > threshold);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, [threshold]);

  if (!visible) return null;
  return createPortal(
    <button
      type="button"
      className="secondary back-to-top-button"
      aria-label={t("common.backToTop")}
      onClick={() => {
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
      }}
    >
      <ArrowUp size={15} strokeWidth={1.8} aria-hidden="true" />
      <span>{t("common.backToTop")}</span>
    </button>,
    document.querySelector(".desktop-app") ?? document.body,
  );
}

export function useSkillOperation(autoDismissMs = 4000) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [savedPath, setSavedPath] = useState("");

  useEffect(() => {
    if (!autoDismissMs || !notice || error || savedPath) return;
    const timer = window.setTimeout(() => setNotice(""), autoDismissMs);
    return () => window.clearTimeout(timer);
  }, [autoDismissMs, notice, error, savedPath]);

  const dismiss = useCallback(() => {
    setError("");
    setNotice("");
    setSavedPath("");
  }, []);

  const run = useCallback(async (key: string, action: () => Promise<void>) => {
    setBusy(key);
    dismiss();
    try {
      await action();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy("");
    }
  }, [dismiss]);

  const save = useCallback((skillId: string, versionId: string, chooseDirectory = false, directory?: string) => {
    return run(versionId, async () => {
      const result = await exportVersionToDirectory<{ path?: string }>({ skillId, versionId, chooseDirectory, directory });
      setSavedPath(result.path ?? "");
    });
  }, [run]);

  return { busy, error, notice, savedPath, setError, setNotice, run, save, dismiss };
}

export function OperationFeedback({
  error = "",
  notice = "",
  savedPath = "",
  action,
  floating = false,
  dismiss,
}: {
  error?: string;
  notice?: string;
  savedPath?: string;
  action?: ReactNode;
  floating?: boolean;
  dismiss: () => void;
}) {
  if (!error && !notice && !savedPath) return null;
  const Icon = error ? CircleAlert : CircleCheck;

  return (
    <div className={floating ? "operation-feedback operation-feedback-floating" : "operation-feedback"} data-error={!!error || undefined}>
      <Icon className="feedback-icon" size={17} strokeWidth={1.8} aria-hidden="true" />
      <div className="operation-feedback-content">
        <Failure error={error} />
        {notice && <p role="status">{notice}</p>}
        {savedPath && <p role="status">{t("feedback.exportedTo")} <code>{savedPath}</code></p>}
        {action}
      </div>
      {savedPath && <CopyButton value={savedPath} label={t("wm.trash.copyPath")} errorMessage={t("ui.unable.to.copy.select.the.path")} />}
      <button type="button" className="dialog-close" aria-label={t("ui.dismiss.notification")} onClick={dismiss}>
        <X size={16} strokeWidth={1.7} aria-hidden="true" />
      </button>
    </div>
  );
}

export function SkillTargetPicker({
  label = t("ui.select.a.library.skill"),
  skills,
  selectedId,
  disabled = false,
  error = "",
  onSelect,
}: {
  label?: string;
  skills: Skill[] | null;
  selectedId: string;
  disabled?: boolean;
  error?: string;
  onSelect: (skillId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const selected = skills?.find((item) => item.id === selectedId);
  const filtered = (skills ?? []).filter((item) => {
    if (!needle) return true;
    return [item.name, item.id, item.category, item.upstreamName, sourceLabel(item)]
      .filter(Boolean)
      .some((field) => field!.toLowerCase().includes(needle));
  });
  if (needle) {
    const rank = (item: Skill) => {
      const lower = item.name.toLowerCase();
      if (lower === needle) return 0;
      if (lower.startsWith(needle)) return 1;
      if (lower.includes(needle)) return 2;
      return 3;
    };
    filtered.sort((a, b) => rank(a) - rank(b));
  }

  return (
    <div className="skill-picker">
      <div className="skill-picker-header">
        <span className="skill-picker-title">
          {label}
          {skills && (
            <span className="skill-picker-count">
              {needle ? `${filtered.length} / ${skills.length}` : t("picker.count", { count: skills.length })}
            </span>
          )}
        </span>
        {selected && (
          <span className="skill-picker-selected">
            <span className="badge is-accent">{t("library.filter.selected", { name: selected.name })}</span>
            <button type="button" className="text-button" disabled={disabled} onClick={() => onSelect("")}>{t("ui.clear")}</button>
          </span>
        )}
      </div>
      {!skills && !error && <p role="status"><Loading>{t("ui.loading.library")}</Loading></p>}
      {error && <span className="error-text" role="alert">{t("picker.errorRetry", { error })}</span>}
      {skills && (
        <>
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder={t("ui.search.by.name.category.source.or")}
            label={t("library.filter.search", { name: label })}
            className="skill-picker-search"
          />
          {filtered.length > 0 ? (
            <div className="skill-picker-list" role="listbox" aria-label={t("picker.list", { name: label })}>
              {filtered.map((item) => {
                const active = item.id === selectedId;
                const source = sourceLabel(item);
                const sourceName = localizedSourceName(source);
                const meta = [item.category, item.upstreamName || sourceName].filter(Boolean).join(" · ");
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    className="skill-picker-item"
                    disabled={disabled}
                    onClick={() => onSelect(active ? "" : item.id)}
                  >
                    <span className="skill-picker-item-main">
                      <strong>{item.name}</strong>
                      {meta && <small>{meta}</small>}
                    </span>
                    <span className="skill-picker-check" aria-hidden="true">
                      {active && <Check size={15} strokeWidth={2} />}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="hint skill-picker-empty">{t("ui.no.matching.library.skills.found")}</p>
          )}
        </>
      )}
    </div>
  );
}

export function ExportVersionDialog({
  skillId,
  versionId,
  operation,
  onClose,
}: {
  skillId: string;
  versionId: string;
  operation: ReturnType<typeof useSkillOperation>;
  onClose: () => void;
}) {
  const busy = !!operation.busy;
  return (
    <Dialog title={t("ui.export.skill")} compact disableClose={busy} onClose={onClose}>
      <div className="form-stack">
        <p className="hint">{t("ui.download.a.zip.to.this.device")}</p>
        <div><a href={archiveURL(skillId, versionId)}>{t("ui.download.skill.zip")}</a></div>
        <form
          className="form-stack"
          onSubmit={(event) => {
            event.preventDefault();
            const values = new FormData(event.currentTarget);
            void operation.save(skillId, versionId, false, String(values.get("directory")).trim());
          }}
        >
          <p className="hint">{canPickDirectory ? t("ui.you.can.also.export.directly.to") : t("ui.you.can.also.export.to.a")}</p>
          {canPickDirectory && (
            <div>
              <button type="button" className="secondary" disabled={busy} onClick={() => void operation.save(skillId, versionId, true)}>
                {t("ui.choose.a.local.folder.and.export")}
              </button>
            </div>
          )}
          <label>
            {t(canPickDirectory ? "common.localDirectory" : "common.backendDirectory")}
            <input name="directory" disabled={busy} required pattern=".*\S.*" title={t("ui.enter.a.folder.path")} />
          </label>
          <OverlayStack>
            <OperationFeedback {...operation} floating />
          </OverlayStack>
          <div className="dialog-actions">
            <button type="button" className="secondary" disabled={busy} onClick={onClose}>{t("common.cancel")}</button>
            <button type="submit" disabled={busy}>{busy ? <Loading>{t("ui.exporting")}</Loading> : t("ui.export.to.this.folder")}</button>
          </div>
        </form>
      </div>
    </Dialog>
  );
}
