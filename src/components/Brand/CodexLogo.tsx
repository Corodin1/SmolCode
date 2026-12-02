import type { CSSProperties } from 'react';
import catLogoPng from './cat-logo.png';

interface CodexLogoProps {
  size?: number;
  variant?: 'glyph' | 'tile';
  className?: string;
  style?: CSSProperties;
}

export function CodexLogo({ size = 26, variant = 'glyph', className, style }: CodexLogoProps) {
  if (variant === 'tile') {
    return (
      <img
        src={catLogoPng}
        width={size}
        height={size}
        alt="SmolCode"
        className={className}
        style={{
          display: 'block',
          borderRadius: '22%',
          border: '1px solid rgba(0, 0, 0, 0.08)',
          objectFit: 'cover',
          ...style,
        }}
      />
    );
  }

  return (
    <img
      src={catLogoPng}
      width={size}
      height={size}
      alt="SmolCode"
      className={className}
      style={{
        display: 'block',
        borderRadius: '22%',
        objectFit: 'cover',
        ...style,
      }}
    />
  );
}
