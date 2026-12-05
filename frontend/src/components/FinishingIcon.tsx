import React from 'react';

interface FinishingIconProps extends React.SVGProps<SVGSVGElement> {
  size?: number | string;
  className?: string;
}

export default function FinishingIcon({ size = 24, className, ...props }: FinishingIconProps) {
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
      {/* Garment hanger hook */}
      <path d="M12 7a3 3 0 0 1 3-3h.5a1.5 1.5 0 0 1 0 3H12" />
      {/* Garment hanger shoulders */}
      <path d="m21 11-8-4a2 2 0 0 0-2 0l-8 4a1 1 0 0 0 0 1.8L4 13v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6l1-1.2a1 1 0 0 0 0-1.8Z" />
      {/* Sparkles / shine representing perfect finished state */}
      <path d="m15 15 .5 1 .5-1 .5-.5-.5-.5-.5.5-.5.5Z" fill="currentColor" strokeWidth="0" />
      <path d="m9 13 .5 1 .5-1 .5-.5-.5-.5-.5.5-.5.5Z" fill="currentColor" strokeWidth="0" />
      {/* Folder crease lines or alignment representing neatness */}
      <line x1="8" y1="17" x2="16" y2="17" strokeWidth="1.5" strokeDasharray="1 2" />
    </svg>
  );
}
