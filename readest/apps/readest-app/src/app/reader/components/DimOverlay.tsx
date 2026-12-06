import React from 'react';

interface DimOverlayProps {
  /** Dim strength, 0-100. */
  level: number;
}

// Capped below 1 so the reader is never fully black regardless of the slider value.
const MAX_OPACITY = 0.9;

/**
 * Full-viewport black overlay simulating a screen dimmer on platforms with no
 * hardware brightness API (self-hosted web/PWA build — see `readingDimLevel`
 * in settings). Sits above the reading content and header/footer bars, but
 * below dialogs/panels/toasts (z-index guide in Reader.tsx) so the control
 * that adjusts it — and any important message — is never hidden behind it.
 */
const DimOverlay: React.FC<DimOverlayProps> = ({ level }) => {
  const opacity = (Math.max(0, Math.min(100, level)) / 100) * MAX_OPACITY;
  if (opacity <= 0) return null;

  return (
    <div
      aria-hidden
      className='pointer-events-none fixed inset-0 z-[12] bg-black'
      style={{ opacity }}
    />
  );
};

export default DimOverlay;
