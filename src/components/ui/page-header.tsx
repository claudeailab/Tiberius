import { pageTitle } from "@/lib/ui-conventions";
import { cn } from "@/lib/utils";

// The header of the pages of Configuration, a centred column: title, a line under it (or none), actions on the right. Every other
// page has PageTop
export function PageHeader({ title, description, actions }: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className={cn("flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between", description ? "mb-6" : "mb-4")}>
      <div className="min-w-0">
        <h1 className={pageTitle}>{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
