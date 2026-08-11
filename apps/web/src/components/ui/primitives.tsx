import type { HTMLAttributes, ReactNode } from "react";

function classes(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(" ");
}

export function PageFrame({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return <main className={classes("ui-page-frame", className)} {...props} />;
}

export function Surface({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return <section className={classes("ui-surface", className)} {...props} />;
}

export function Card({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return <article className={classes("ui-card", className)} {...props} />;
}

export function FormActions({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={classes("ui-form-actions", className)} {...props} />;
}

export function Field({ label, hint, className, children }: { label: string; hint?: string; className?: string; children: ReactNode }) {
  return <label className={classes("ui-field", className)}><span>{label}</span>{children}{hint ? <small>{hint}</small> : null}</label>;
}

export function StatusNotice({ tone = "info", title, children, className }: { tone?: "info" | "success" | "warning" | "danger"; title?: string; children: ReactNode; className?: string }) {
  return <div className={classes("ui-status-notice", `ui-status-${tone}`, className)} role={tone === "danger" ? "alert" : "status"}>{title ? <strong>{title}</strong> : null}<span>{children}</span></div>;
}

export function StatusBadge({ tone = "neutral", children }: { tone?: "neutral" | "info" | "success" | "warning" | "danger"; children: ReactNode }) {
  return <span className={classes("ui-status-badge", `ui-status-${tone}`)}>{children}</span>;
}

export function DialogSurface({ title, description, children, footer, onDismiss }: { title: string; description?: string; children: ReactNode; footer?: ReactNode; onDismiss?: () => void }) {
  return <div className="ui-dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onDismiss?.(); }}>
    <section className="ui-dialog" role="dialog" aria-modal="true" aria-labelledby="ui-dialog-title">
      <header><div><h2 id="ui-dialog-title">{title}</h2>{description ? <p>{description}</p> : null}</div>{onDismiss ? <button type="button" onClick={onDismiss} aria-label="关闭弹窗">×</button> : null}</header>
      <div className="ui-dialog-body">{children}</div>
      {footer ? <footer>{footer}</footer> : null}
    </section>
  </div>;
}
