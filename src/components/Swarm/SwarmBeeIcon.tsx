interface SwarmBeeIconProps {
  size?: number;
  active?: boolean;
  strokeWidth?: number;
  className?: string;
}

/**
 * Minimal geometric Bee glyph matching SmolCode's 1.75px Lucide stroke language.
 * Wings animate purely via GPU-composited transforms when `active` is true.
 */
export function SwarmBeeIcon({
  size = 15,
  active = false,
  strokeWidth = 1.75,
  className = '',
}: SwarmBeeIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`swarm-bee-icon ${className}`.trim()}
      data-active={active ? 'true' : 'false'}
      data-swarm-bee-icon="true"
      aria-hidden="true"
    >
      {/* Left & Right Wings (hinged near thorax center) */}
      <g className="swarm-bee-wing-l">
        <path d="M10.2 10.2C7.4 6.8 3.6 7.1 3.5 10.1C3.4 12.2 6.6 13.1 9.6 12.2" />
      </g>
      <g className="swarm-bee-wing-r">
        <path d="M13.8 10.2C16.6 6.8 20.4 7.1 20.5 10.1C20.6 12.2 17.4 13.1 14.4 12.2" />
      </g>

      {/* Antennae */}
      <path d="M10.5 5.8L9 3.6" />
      <path d="M13.5 5.8L15 3.6" />

      {/* Head & Abdomen Capsule */}
      <rect x="9.2" y="6.2" width="5.6" height="12.8" rx="2.8" />

      {/* Thorax / Abdomen Stripes */}
      <path d="M9.6 11.4H14.4" />
      <path d="M9.6 14.6H14.4" />
    </svg>
  );
}
