import React from 'react';

interface AiAssistantIconProps {
  className?: string;
}

/**
 * Geometric NablaMD Assistant emblem: precision inverted delta (∇) with a centered vector node.
 * Purpose-built for technical & STEM note workflows (no generic sparkles).
 */
export const AiAssistantIcon: React.FC<AiAssistantIconProps> = ({ className = 'w-4 h-4' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={className}
  >
    <path
      d="M4.25 5.75H19.75L12 19.25L4.25 5.75Z"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinejoin="round"
    />
    <path
      d="M8.5 9.25H15.5L12 15.25L8.5 9.25Z"
      fill="currentColor"
      fillOpacity="0.18"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinejoin="round"
    />
    <circle cx="12" cy="11.2" r="1.25" fill="currentColor" />
  </svg>
);
