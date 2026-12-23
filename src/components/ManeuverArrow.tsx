import { ManeuverType } from '../types';

interface ManeuverArrowProps {
  type: ManeuverType;
  color: string;
  size?: number;
}

export function ManeuverArrow({ type, color, size = 84 }: ManeuverArrowProps) {
  const stroke = {
    stroke: color,
    strokeWidth: 9.5,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    fill: 'none',
  };

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 96 96"
      role="img"
      aria-label={`Navigation maneuver: ${type}`}
    >
      {type === 'straight' && (
        <g>
          <path d="M48 80 V20" {...stroke} />
          <path d="M27 38 L48 16 L69 38" {...stroke} />
        </g>
      )}

      {type === 'slight-left' && (
        <g>
          <path d="M60 80 V54 C60 44 55 37 46 31 L28 20" {...stroke} />
          <path d="M24 41 L25 18 L47 22" {...stroke} />
        </g>
      )}

      {type === 'left' && (
        <g>
          <path d="M64 80 V44 C64 38 59 33 53 33 H20" {...stroke} />
          <path d="M36 16 L16 33 L36 50" {...stroke} />
        </g>
      )}

      {type === 'sharp-left' && (
        <g>
          <path d="M64 80 V28 C64 21 57 18 52 22 L22 50" {...stroke} />
          <path d="M21 30 L19 53 L42 52" {...stroke} />
        </g>
      )}

      {type === 'slight-right' && (
        <g>
          <path d="M36 80 V54 C36 44 41 37 50 31 L68 20" {...stroke} />
          <path d="M72 41 L71 18 L49 22" {...stroke} />
        </g>
      )}

      {type === 'right' && (
        <g>
          <path d="M32 80 V44 C32 38 37 33 43 33 H76" {...stroke} />
          <path d="M60 16 L80 33 L60 50" {...stroke} />
        </g>
      )}

      {type === 'sharp-right' && (
        <g>
          <path d="M32 80 V28 C32 21 39 18 44 22 L74 50" {...stroke} />
          <path d="M75 30 L77 53 L54 52" {...stroke} />
        </g>
      )}

      {type === 'u-turn-left' && (
        <g>
          <path d="M66 80 V38 C66 24 56 16 46 16 C36 16 28 24 28 38 V66" {...stroke} />
          <path d="M13 51 L28 70 L43 51" {...stroke} />
        </g>
      )}

      {type === 'u-turn-right' && (
        <g>
          <path d="M30 80 V38 C30 24 40 16 50 16 C60 16 68 24 68 38 V66" {...stroke} />
          <path d="M53 51 L68 70 L83 51" {...stroke} />
        </g>
      )}

      {type === 'roundabout' && (
        <g>
          <path d="M48 82 V64" {...stroke} />
          <circle cx="48" cy="46" r="18" {...stroke} strokeWidth={8.5} />
          <path d="M48 28 V14" {...stroke} strokeWidth={8.5} />
          <path d="M34 25 L48 11 L62 25" {...stroke} strokeWidth={8.5} />
        </g>
      )}

      {type === 'arrive' && (
        <g>
          <circle cx="48" cy="40" r="22" {...stroke} />
          <circle cx="48" cy="40" r="7" fill={color} />
          <path d="M48 62 V82" {...stroke} />
          <path d="M30 82 H66" {...stroke} strokeWidth={8} />
        </g>
      )}
    </svg>
  );
}
