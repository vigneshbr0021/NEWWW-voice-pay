import React from 'react';

interface BrandMarkProps {
  variant?: 'dark' | 'light';
  size?: 'sm' | 'md' | 'lg';
}

export function BrandMark({ variant = 'dark', size = 'md' }: BrandMarkProps) {
  const iconDimensions =
    size === 'sm' ? 'w-8 h-8' : size === 'lg' ? 'w-12 h-12' : 'w-10 h-10';
  const textClasses =
    size === 'sm'
      ? 'text-lg'
      : size === 'lg'
        ? 'text-2xl sm:text-[26px]'
        : 'text-xl';

  const isLight = variant === 'light';

  return (
    <span className="inline-flex items-center gap-3 whitespace-nowrap shrink-0 select-none">
      <span
        className={`${iconDimensions} rounded-xl flex items-center justify-center shrink-0 ${
          isLight ? 'bg-[#F3E4C6]/12 border border-[#F3E4C6]/20' : 'bg-[#102342]'
        }`}
        aria-hidden="true"
      >
        <svg
          viewBox="0 0 36 36"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="w-[64%] h-[64%]"
        >
          {/* Minimalist voice waveform inside a shield contour */}
          <path
            d="M18 3.5L6.5 8V17.4C6.5 24.4 11.4 30.2 18 32.5C24.6 30.2 29.5 24.4 29.5 17.4V8L18 3.5Z"
            stroke="#F3E4C6"
            strokeWidth="2.1"
            strokeLinejoin="round"
          />
          <line
            x1="12.5"
            y1="15.5"
            x2="12.5"
            y2="20.5"
            stroke="#FFB020"
            strokeWidth="2.3"
            strokeLinecap="round"
          />
          <line
            x1="18"
            y1="11.5"
            x2="18"
            y2="24.5"
            stroke="#FFB020"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <line
            x1="23.5"
            y1="14.5"
            x2="23.5"
            y2="21.5"
            stroke="#FFB020"
            strokeWidth="2.3"
            strokeLinecap="round"
          />
        </svg>
      </span>
      <span
        className={`${textClasses} font-bold tracking-tight ${
          isLight ? 'text-[#F3E4C6]' : 'text-[#102342]'
        }`}
        style={{ fontFamily: 'var(--font-display)' }}
      >
        Voice<span className={isLight ? 'text-[#FFB020]' : 'text-[#102342]'}>Pay</span>
      </span>
    </span>
  );
}
