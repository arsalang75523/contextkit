export function ContextMark({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M15.5 20.5h-10a2 2 0 0 1-2-2v-10" />
      <rect x="7.5" y="3.5" width="13" height="13" rx="2" />
      <path d="m10.8 10.2 2.1 2.1 4.3-4.3" />
    </svg>
  );
}
