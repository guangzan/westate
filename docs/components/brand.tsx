export function Brand() {
  return (
    <span className="inline-flex items-center gap-2.5">
      <svg
        width="24"
        height="24"
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect width="32" height="32" rx="8" fill="var(--color-fd-primary)" />
        <path
          d="M7 20.5c2.6 0 4.4-2.1 4.4-4.5S9.6 11.5 7 11.5"
          stroke="#fff"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <path
          d="M13 23c4.9 0 8.2-3.9 8.2-8.5S17.9 6 13 6"
          stroke="#fff"
          strokeWidth="2.4"
          strokeLinecap="round"
          opacity=".75"
        />
        <circle cx="24" cy="22.5" r="2.5" fill="#fff" />
      </svg>
      <span className="text-[15px] font-semibold">XinHao</span>
      <span className="text-xs text-fd-muted-foreground">文档</span>
    </span>
  );
}
