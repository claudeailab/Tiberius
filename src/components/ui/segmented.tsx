// Compact choice. `full`: as wide as what it is in, its options sharing the width. `wrap`: many options, on more lines where they need them.
export function Segmented<T extends string>({ value, options, onChange, disabled, full, wrap }: {
  value: T;
  options: { value: T; label: React.ReactNode; chosen?: string }[];   // chosen: how it looks while it is
  onChange: (v: T) => void;
  disabled?: boolean;
  full?: boolean;
  wrap?: boolean;
}) {
  return (
    <div className={`ui-tabs ${full ? "flex" : "inline-flex"} ${wrap ? "max-w-full flex-wrap gap-0.5 *:whitespace-nowrap" : ""} rounded-lg border border-edge bg-muted/40 p-0.5`}>
      {options.map(o => (
        <button
          key={o.value}
          type="button"
          disabled={disabled}
          onClick={() => onChange(o.value)}
          aria-pressed={value === o.value}
          data-state={value === o.value ? "active" : "inactive"}
          className={`ui-tab rounded-md ${full ? "min-w-0 flex-1 px-1" : "px-3"} py-1 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${value === o.value ? `shadow-sm font-medium ring-1 ring-inset ring-highlight ${/\bbg-/.test(o.chosen ?? "") ? "" : "bg-background"} ${o.chosen ?? ""}` : "text-muted-foreground hover:text-foreground"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
