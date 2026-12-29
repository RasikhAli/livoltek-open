interface BrandMarkProps {
  size?: number;
  className?: string;
}

/**
 * Livoltek Open "Sunroof Array" geometric mark (aligned to our 3D architectural solar twin).
 * Adapts automatically to dark/light themes via design tokens.
 */
export function BrandMark({ size = 22, className }: BrandMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
      style={{ display: 'block', flex: 'none' }}
    >
      <circle cx="46" cy="17.5" r="6.5" fill="var(--energy-solar)" />
      <polygon points="10,33.5 27,23.5 39,30.5 22,40.5" fill="var(--energy-battery)" />
      <polygon points="10,33.5 22,40.5 22,44.5 10,37.5" fill="var(--energy-battery)" fillOpacity="0.68" />
      <polygon points="22,40.5 39,30.5 39,34.5 22,44.5" fill="var(--energy-battery)" fillOpacity="0.46" />
      <polygon points="24.5,41.5 41.5,31.5 53.5,38.5 36.5,48.5" fill="var(--energy-load)" />
      <polygon points="24.5,41.5 36.5,48.5 36.5,52.5 24.5,45.5" fill="var(--energy-load)" fillOpacity="0.68" />
      <polygon points="36.5,48.5 53.5,38.5 53.5,42.5 36.5,52.5" fill="var(--energy-load)" fillOpacity="0.46" />
    </svg>
  );
}
