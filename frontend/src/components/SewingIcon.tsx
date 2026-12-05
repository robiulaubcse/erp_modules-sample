import React from 'react';

interface SewingIconProps extends React.SVGProps<SVGSVGElement> {
  size?: number | string;
  className?: string;
}

export default function SewingIcon({ size = 24, className, ...props }: SewingIconProps) {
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
      {/* Thread loop: elegant S-curve threading through the needle eye */}
      <path 
        d="M17.5 6.5 C21.5 2.5 19 -1 13 2.5 C8 5.5 7 11 11.5 13.5 C16 16 15.5 21.5 10 21.5 C5.5 21.5 3.5 17 5.5 14.5" 
      />
      {/* Needle body */}
      <path d="M3 21 L19.5 4.5" />
      {/* Needle eye (oblong capsule cutout) */}
      <path d="M15.5 8.5 L17 7" strokeWidth="1.2" />
    </svg>
  );
}
