import React from 'react';

interface WashIconProps extends React.SVGProps<SVGSVGElement> {
  size?: number | string;
  className?: string;
}

export default function WashIcon({ size = 24, className, ...props }: WashIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      {...props}
    >
      {/* Washing Machine Outer Frame */}
      <rect x="4" y="3" width="16" height="18" rx="2" />
      {/* Control Line/Panel at the top */}
      <line x1="4" y1="8" x2="20" y2="8" />
      {/* Control Knobs / Buttons */}
      <circle cx="7" cy="5.5" r="1" fill="currentColor" />
      <circle cx="11" cy="5.5" r="0.75" fill="currentColor" />
      <circle cx="14" cy="5.5" r="0.75" fill="currentColor" />
      {/* Washing machine tub door (outer ring and inner wave) */}
      <circle cx="12" cy="14.5" r="4.5" />
      {/* Dynamic Water Wave inside the tub door */}
      <path d="M9.5 14.5c1 1 2-1 3 0s1.5 1 2.5 0" />
    </svg>
  );
}
