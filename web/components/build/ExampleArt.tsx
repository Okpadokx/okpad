import type { ReactNode } from "react";
import type { LaunchSetupId } from "@/lib/launchSetup";

/**
 * Original pictures for the example coins, drawn for this page: silver subjects on a dark ground,
 * with one quiet colour each. They are decoration, because the coin's name is written next to them.
 */
const GROUND: Record<LaunchSetupId, [top: string, bottom: string]> = {
  community: ["#16243B", "#0B1220"],
  holders: ["#12302E", "#081716"],
  stablecoin: ["#3A2A18", "#170F08"],
  "wrapped-stock": ["#381D26", "#170A0F"],
  creator: ["#3B2318", "#190D08"],
  tax: ["#22321F", "#0B140B"],
};

export function ExampleArt({ id, className }: { id: LaunchSetupId; className?: string }) {
  const [top, bottom] = GROUND[id];
  const ref = (name: string) => `url(#art-${id}-${name})`;
  return (
    <svg viewBox="0 0 320 220" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false" className={className}>
      <defs>
        <linearGradient id={`art-${id}-ground`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={top} />
          <stop offset="1" stopColor={bottom} />
        </linearGradient>
        <linearGradient id={`art-${id}-silver`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#F7F9FC" />
          <stop offset="0.55" stopColor="#C6D0DD" />
          <stop offset="1" stopColor="#8C97A8" />
        </linearGradient>
        <linearGradient id={`art-${id}-side`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#8C97A8" />
          <stop offset="0.35" stopColor="#F1F4F9" />
          <stop offset="1" stopColor="#76818F" />
        </linearGradient>
      </defs>
      <rect width="320" height="220" fill={ref("ground")} />
      {PICTURES[id](ref)}
    </svg>
  );
}

const PICTURES: Record<LaunchSetupId, (ref: (name: string) => string) => ReactNode> = {
  // A small ferry crossing under a full moon.
  community: (ref) => (
    <>
      {[[34, 38], [78, 22], [58, 74], [266, 30], [292, 66], [244, 82], [20, 100]].map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r="1.3" fill="#AEBBD0" />
      ))}
      <circle cx="160" cy="84" r="58" fill={ref("silver")} />
      <circle cx="140" cy="66" r="9" fill="#B4C0D0" opacity="0.55" />
      <circle cx="178" cy="56" r="5" fill="#B4C0D0" opacity="0.55" />
      <circle cx="186" cy="84" r="7" fill="#B4C0D0" opacity="0.45" />
      <rect y="150" width="320" height="70" fill="#0A1424" />
      <g fill="#1B2A44">
        <rect x="170" y="86" width="14" height="26" rx="1.5" />
        <rect x="124" y="108" width="74" height="16" rx="2" />
        <rect x="102" y="122" width="116" height="16" rx="2" />
      </g>
      <path d="M80 137h160l-15 23H98z" fill="#4A6796" />
      <path d="M80 137h160l-2.600 4H83z" fill="#DDE4EC" />
      <rect x="170" y="92" width="14" height="6" fill="#7EA2D6" />
      <g fill="#F3DDA4">
        {[130, 144, 158, 172, 184].map((x) => (
          <rect key={x} x={x} y="113" width="8" height="6" rx="1" />
        ))}
        {[110, 126, 142, 158, 174, 190, 204].map((x) => (
          <rect key={x} x={x} y="127" width="9" height="6" rx="1" />
        ))}
      </g>
      <g stroke="#C6D0DD" strokeWidth="2.4" strokeLinecap="round" opacity="0.75">
        <path d="M112 170h96M128 180h64M104 190h40M158 190h60M138 200h44M150 210h24" />
      </g>
      <g stroke="#2C4367" strokeWidth="2" strokeLinecap="round">
        <path d="M16 168h52M252 172h48M34 188h34M240 194h58M10 206h60M226 210h40" />
      </g>
    </>
  ),
  // Rain fills a barrel, and the barrel fills every cup.
  holders: (ref) => (
    <>
      <g stroke="#6FA8A0" strokeWidth="2.6" strokeLinecap="round">
        <path d="M52 18v16M92 34v16M128 12v16M160 28v18M194 10v16M230 32v16M268 16v16M36 66v14M286 62v14M76 78v12M246 78v12" />
      </g>
      <path d="M116 74c-10 28-10 62 0 92h88c10-30 10-64 0-92z" fill={ref("side")} />
      <g stroke="#5D6876" strokeWidth="1.6" fill="none">
        <path d="M133 75c-6 28-6 62 0 91M151 75c-2 28-2 62 0 91M169 75c2 28 2 62 0 91M187 75c6 28 6 62 0 91" />
      </g>
      <path d="M111 92c30 8 68 8 98 0v9c-30 8-68 8-98 0zM111 139c30 8 68 8 98 0v9c-30 8-68 8-98 0z" fill="#26343A" />
      <path d="M112 166h96v8h-96zM120 174h11v30h-11zM189 174h11v30h-11z" fill="#4B5A62" />
      <ellipse cx="160" cy="74" rx="44" ry="10" fill="#DDE4EC" />
      <ellipse cx="160" cy="74.500" rx="37" ry="7" fill="#2F7C74" />
      <path d="M146 73c6-3 22-3 28 0" stroke="#A7DCD3" strokeWidth="1.800" fill="none" strokeLinecap="round" />
      <g fill="#C6D0DD">
        <path d="M110 122h-22v7h22zM210 122h22v7h-22z" />
      </g>
      <g stroke="#6FC2B6" strokeWidth="4" strokeLinecap="round">
        <path d="M91 132v42M229 132v42" />
      </g>
      {[40, 74, 212, 246].map((x) => (
        <g key={x}>
          <path d={`M${x} 176h34l-4 24a5 5 0 0 1-5 4h-16a5 5 0 0 1-5-4z`} fill={ref("silver")} />
          <path d={`M${x + 1} 181h32l-1 6h-30z`} fill="#2F7C74" />
        </g>
      ))}
      <path d="M0 204h320" stroke="#24524D" strokeWidth="2" />
    </>
  ),
  // A corner shop with its lights on.
  stablecoin: (ref) => (
    <>
      <rect y="186" width="320" height="34" fill="#120B06" />
      <rect x="76" y="52" width="168" height="136" fill="#241910" />
      <path d="M68 44h184v12H68z" fill={ref("silver")} />
      <rect x="92" y="112" width="78" height="56" rx="2" fill="#F0C987" />
      <rect x="186" y="112" width="42" height="76" rx="2" fill="#D9AE6B" />
      <path d="M131 112v56M92 138h78" stroke="#241910" strokeWidth="3" />
      <circle cx="220" cy="152" r="2.600" fill="#241910" />
      <path d="M100 168c0-9 5-13 11-13s11 4 11 13zM141 168c0-9 5-13 11-13s11 4 11 13z" fill="#7A5327" />
      <g>
        {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
          <path key={i} d={`M${72 + i * 22} 78h22v20a11 9 0 0 1-22 0z`} fill={i % 2 ? "#A5622F" : ref("silver")} />
        ))}
      </g>
      <g transform="translate(160 24)">
        <path d="M-17-9h28v13a11 11 0 0 1-11 11h-6a11 11 0 0 1-11-11z" fill={ref("silver")} />
        <path d="M11-5h5a5 5 0 0 1 0 11h-6" stroke="#C6D0DD" strokeWidth="3" fill="none" />
      </g>
      <g fill={ref("silver")}>
        <ellipse cx="42" cy="158" rx="22" ry="4" />
        <path d="M40 160h4v28h-4zM30 188h24v3H30z" />
      </g>
      <path d="M274 92h6v98h-6z" fill="#76818F" />
      <path d="M264 74h26l-4 20h-18z" fill="#F0C987" />
      <path d="M262 70h30l-5-7h-20z" fill={ref("silver")} />
    </>
  ),
  // The bell, mid swing.
  "wrapped-stock": (ref) => (
    <>
      <g fill="none" stroke="#8A4358" strokeWidth="2.600" strokeLinecap="round">
        <path d="M62 78a108 108 0 0 0 0 78M40 66a140 140 0 0 0 0 102M258 78a108 108 0 0 1 0 78M280 66a140 140 0 0 1 0 102" />
      </g>
      <path d="M92 20h136v11H92z" fill={ref("silver")} />
      <path d="M100 31h9v14h-9zM211 31h9v14h-9z" fill="#76818F" />
      <g transform="rotate(11 160 31)">
        <path d="M153 28h14v18h-14z" fill="#76818F" />
        <path d="M157 150h6v14h-6z" fill="#76818F" />
        <circle cx="160" cy="165" r="11" fill="#B4C0D0" />
        <path d="M160 44c-27 0-37 20-39 48-2 26-7 40-21 53v12h120v-12c-14-13-19-27-21-53-2-28-12-48-39-48z" fill={ref("side")} />
        <path d="M100 145h120v12H100z" fill={ref("silver")} />
        <path d="M121 100c26 5 52 5 78 0M119 110c28 5 54 5 82 0" stroke="#76818F" strokeWidth="2" fill="none" />
        <path d="M141 62c-7 10-9 24-9 32" stroke="#FFFFFF" strokeWidth="4.500" strokeLinecap="round" fill="none" opacity="0.850" />
      </g>
      <path d="M0 206h320" stroke="#5B2B3A" strokeWidth="2" />
    </>
  ),
  // A cassette, turned to the side nobody played first.
  creator: (ref) => (
    <>
      <path d="M0 176c52-26 76 22 128 2s74-30 116-10 52 12 76 0" fill="none" stroke="#8C4A2C" strokeWidth="5" strokeLinecap="round" />
      <g transform="rotate(-7 160 108)">
        <rect x="62" y="44" width="196" height="126" rx="10" fill={ref("silver")} />
        <rect x="76" y="56" width="168" height="80" rx="5" fill="#F4EFE8" />
        <path d="M76 100h168v10H76z" fill="#C4622F" />
        <path d="M76 113h168v7H76z" fill="#DE9455" />
        <path d="M76 123h168v4H76z" fill="#EFC489" />
        <path d="M88 66h15a6.500 6.500 0 0 1 3 12.300A7 7 0 0 1 103 92H88zm6 5v5h8a2.500 2.500 0 0 0 0-5zm0 10v6h9a3 3 0 0 0 0-6z" fill="#2A1A12" fillRule="evenodd" />
        <path d="M122 72h108M122 84h78" stroke="#B9AEA2" strokeWidth="2" strokeLinecap="round" />
        <rect x="104" y="94" width="112" height="36" rx="18" fill="#2A1A12" />
        {[124, 196].map((x) => (
          <g key={x} transform={`translate(${x} 112)`}>
            <circle r="13" fill={ref("silver")} />
            <circle r="6" fill="#2A1A12" />
            <path d="M0-12v5M0 7v5M-12 0h5M7 0h5" stroke="#2A1A12" strokeWidth="2.600" />
          </g>
        ))}
        <rect x="146" y="103" width="28" height="18" rx="2" fill="#6B3A24" />
        <path d="M100 170l8-22h104l8 22z" fill="#9AA5B4" />
        <circle cx="126" cy="160" r="3.500" fill="#2A1A12" />
        <circle cx="194" cy="160" r="3.500" fill="#2A1A12" />
        <circle cx="72" cy="160" r="2.600" fill="#76818F" />
        <circle cx="248" cy="160" r="2.600" fill="#76818F" />
      </g>
    </>
  ),
  // A looked-after path up to the top.
  tax: (ref) => (
    <>
      <circle cx="236" cy="54" r="22" fill="#D8C27A" />
      <path d="M0 150l58-62 36 34 62-88 70 92 36-36 58 58v72H0z" fill={ref("silver")} />
      <path d="M156 34l-23 33 12 8 12-9 13 13 10-10z" fill="#FFFFFF" />
      <path d="M156 34l70 92 36-36 58 58v72H176c-28-60-6-110-20-186z" fill="#76818F" opacity="0.550" />
      <path d="M0 172c60-34 110-26 164-10s104 10 156-10v68H0z" fill="#38542F" />
      <path d="M0 196c70-22 130-14 190-4s92 4 130-6v34H0z" fill="#1E3019" />
      <path d="M120 220c22-16 74-14 76-26s-62-10-60-22 44-10 42-20-26-10-22-20 14-10 10-22" fill="none" stroke="#F1E3B4" strokeWidth="5" strokeLinecap="round" />
      <path d="M156 34V12" stroke="#F7F9FC" strokeWidth="2.600" strokeLinecap="round" />
      <path d="M156 11l22 6-22 7z" fill="#C4622F" />
      {[[34, 176], [54, 186], [262, 170], [284, 182], [240, 186]].map(([x, y]) => (
        <path key={x} d={`M${x} ${y! - 30}l11 20h-6l8 14h-26l8-14h-6z`} fill="#14230F" />
      ))}
    </>
  ),
};
