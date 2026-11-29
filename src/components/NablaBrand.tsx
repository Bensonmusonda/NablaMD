import React from 'react';

interface NablaIconProps {
  className?: string;
}

/**
 * Tall typographic Nabla (∇) mark with a bold left stroke, crisp lighter top & right edges,
 * and no background box.
 */
export const NablaIcon: React.FC<NablaIconProps> = ({ className = 'h-[21px] w-auto' }) => (
  <svg
    aria-hidden="true"
    viewBox="0 0 336 356"
    fill="none"
    className={`shrink-0 text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] ${className}`}
    xmlns="http://www.w3.org/2000/svg"
  >
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M26 20H336L181 356L26 20ZM99.67 46L197.52 258.12L295.37 46H99.67Z"
      className="fill-[#B45309] sepia:fill-[#9A4A0C] dark:fill-[#D97706]"
    />
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M0 0H310L155 336L0 0ZM73.67 26L171.52 238.12L269.37 26H73.67Z"
      fill="currentColor"
    />
  </svg>
);

export const NablaBrandLockup: React.FC = () => (
  <span className="inline-flex items-center gap-2 select-none shrink-0">
    <NablaIcon className="h-[21px] w-auto translate-y-[1px]" />
    <span className="inline-flex items-baseline whitespace-nowrap leading-none">
      <span className="font-sans font-semibold text-[15px] tracking-[-0.025em] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]">
        Nabla
      </span>
      <span className="font-mono font-medium text-[11px] tracking-[0.02em] text-[#737373] sepia:text-[#8A7763] dark:text-[#A1A1AA] ml-[1.5px]">
        MD
      </span>
    </span>
  </span>
);
