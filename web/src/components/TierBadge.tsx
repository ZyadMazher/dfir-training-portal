type Tier = "unranked" | "bronze" | "silver" | "gold" | "platinum";

const TIER_LABEL: Record<Tier, string> = {
  unranked: "Unranked",
  bronze: "Bronze",
  silver: "Silver",
  gold: "Gold",
  platinum: "Platinum",
};

type Props = {
  tier: Tier;
  size?: "sm" | "md" | "lg";
  label?: boolean;
  title?: string;
  className?: string;
};

/** Shield emblem for bronze → platinum standing / awards. */
export function TierBadge({ tier, size = "md", label = false, title, className = "" }: Props) {
  const dim = size === "lg" ? 64 : size === "sm" ? 28 : 40;
  const fills: Record<Tier, { face: string; rim: string; gem: string; gloss: string }> = {
    unranked: {
      face: "#94a3b8",
      rim: "#64748b",
      gem: "#e2e8f0",
      gloss: "rgba(255,255,255,0.28)",
    },
    bronze: {
      face: "#c26b2d",
      rim: "#8a4518",
      gem: "#f0c29a",
      gloss: "rgba(255,236,210,0.45)",
    },
    silver: {
      face: "#9aa6b5",
      rim: "#5b6878",
      gem: "#e8eef5",
      gloss: "rgba(255,255,255,0.55)",
    },
    gold: {
      face: "#e2a012",
      rim: "#a66b05",
      gem: "#ffe7a0",
      gloss: "rgba(255,248,220,0.55)",
    },
    platinum: {
      face: "#7dd3e8",
      rim: "#2f6f88",
      gem: "#e8fbff",
      gloss: "rgba(255,255,255,0.65)",
    },
  };
  const c = fills[tier];
  const id = `tier-${tier}-${size}`;

  return (
    <span
      className={`tier-badge tier-badge--${tier} tier-badge--${size} ${className}`.trim()}
      title={title ?? TIER_LABEL[tier]}
    >
      <svg
        width={dim}
        height={dim}
        viewBox="0 0 64 64"
        aria-hidden
        className="tier-badge-svg"
      >
        <defs>
          <linearGradient id={`${id}-face`} x1="18" y1="8" x2="48" y2="58" gradientUnits="userSpaceOnUse">
            <stop stopColor={c.gloss} />
            <stop offset="0.45" stopColor={c.face} />
            <stop offset="1" stopColor={c.rim} />
          </linearGradient>
        </defs>
        <path
          d="M32 4 L54 14 V34 C54 46 44 55 32 60 C20 55 10 46 10 34 V14 Z"
          fill={`url(#${id}-face)`}
          stroke={c.rim}
          strokeWidth="2.5"
        />
        <path
          d="M32 12 L46 18 V33 C46 41 39 48 32 51 C25 48 18 41 18 33 V18 Z"
          fill={c.gem}
          opacity="0.35"
        />
        <circle cx="32" cy="30" r="9" fill={c.gem} stroke={c.rim} strokeWidth="1.5" />
        <path
          d="M32 24 L34.5 29.5 H40.5 L35.8 33.2 L37.8 39 L32 35.5 L26.2 39 L28.2 33.2 L23.5 29.5 H29.5 Z"
          fill={c.rim}
        />
      </svg>
      {label && <span className="tier-badge-label">{TIER_LABEL[tier]}</span>}
    </span>
  );
}

export function tierLabel(tier: Tier): string {
  return TIER_LABEL[tier];
}
