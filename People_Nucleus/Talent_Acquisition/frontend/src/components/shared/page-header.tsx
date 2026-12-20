import { cn } from "@/lib/utils";
import { Breadcrumbs, type Crumb } from "./breadcrumbs";

interface PageHeaderProps {
  title: string;
  description?: string;
  breadcrumbs?: Crumb[];
  actions?: React.ReactNode;
  icon?: React.ReactNode;
  className?: string;
}

/**
 * One line: title left, actions right.
 *
 * The old header stacked a breadcrumb, a 44px icon tile, a 2xl title and a
 * description sentence — about 160px before any content, on top of ~200px of
 * stat cards. On a jobs list of 23 roles a recruiter could see three. The
 * sidebar already says where you are, and "Create, configure and track every
 * open requisition" tells a daily user nothing they do not know.
 *
 * `description` and `icon` are still accepted so call sites need not change,
 * but only the description renders, and only on the rare page that passes one
 * worth reading.
 */
export function PageHeader({ title, description, breadcrumbs, actions, icon, className }: PageHeaderProps) {
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-3", className)}>
      <div className="min-w-0">
        <h1 className="truncate text-xl font-semibold tracking-tight text-foreground">{title}</h1>
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
