export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="shrink-0">
      <rect x="2" y="2" width="60" height="60" rx="16" fill="#0B0D12" stroke="#1C222D" strokeWidth="2" />
      <path d="M32 10.5 51.5 21.8v20.4L32 53.5 12.5 42.2V21.8L32 10.5Z" stroke="#B8FF2C" strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M32 18.2 44.8 25.6v14.8L32 47.8 19.2 40.4V25.6L32 18.2Z" fill="#10141C" stroke="#00E599" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M25.2 32.4 29.6 36.8 39.4 26.6" stroke="#F5F7FA" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ShieldIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className="shrink-0">
      <path d="M6 1.2 10.2 2.8v3.1c0 2.3-1.6 3.8-4.2 4.9C3.4 9.7 1.8 8.2 1.8 5.9V2.8L6 1.2Z" fill="none" stroke="#00E599" strokeWidth="1.1" />
      <path d="M4.1 6.1 5.4 7.3 8 4.6" fill="none" stroke="#B8FF2C" strokeWidth="1.1" strokeLinecap="round" />
    </svg>
  );
}
