const OK_VIEWBOX = "96.04 99.53 208.16 193.45";
const OK_ASPECT = 1.0760;
const OK_RING =
  "M236.17 140.55 A80.81 80.81 0 1 0 235.9 252.71 L210.85 234.98 A50.7 50.7 0 1 1 211.37 158.46 Z";
const OK_K =
  "M303.2 100.53 L255.82 187.48 L217.13 162.47 Z M205.72 162.92 L252.99 196.37 L205.54 231 L222.92 196.53 Z M255.62 205.63 L302.57 291.98 L217.21 231.09 Z";

export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <svg
      width={Math.round(size * OK_ASPECT)}
      height={size}
      viewBox={OK_VIEWBOX}
      aria-hidden="true"
      className="shrink-0"
    >
      <path d={OK_RING} fill="currentColor" />
      <path d={OK_K} fill="#00A865" />
    </svg>
  );
}

export function ShieldIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className="shrink-0">
      <path d="M6 1.2 10.2 2.8v3.1c0 2.3-1.6 3.8-4.2 4.9C3.4 9.7 1.8 8.2 1.8 5.9V2.8L6 1.2Z" fill="none" stroke="#5E5B53" strokeWidth="1.1" />
      <path d="M4.1 6.1 5.4 7.3 8 4.6" fill="none" stroke="#121316" strokeWidth="1.1" strokeLinecap="round" />
    </svg>
  );
}
