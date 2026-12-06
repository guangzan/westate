export function Brand() {
  return (
    <span className="inline-flex items-center gap-2.5">
      <svg
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect width="24" height="24" rx="7" fill="var(--color-fd-primary)" />
        <path
          d="M5 12h3l1.8-3.6L13 15.6 15 12h4"
          stroke="#fff"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className="text-[15px] font-semibold">westate</span>
      <span className="text-xs text-fd-muted-foreground">文档</span>
    </span>
  );
}
