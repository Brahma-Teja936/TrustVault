export function SecurityHeroIllustration({ className = "w-36 h-28" }) {
  return (
    <svg
      viewBox="0 0 220 160"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role="img"
      aria-label="Protected digital document shielded in encrypted storage"
    >
      {/* Subtle Hilos pastel cloud backdrop */}
      <path
        d="M54 114H168C183.464 114 196 101.464 196 86C196 71.71 185.297 59.919 171.462 58.208C166.711 36.365 147.256 20 124 20C102.078 20 83.621 34.568 77.59 54.573C74.265 53.553 70.733 53 67.07 53C47.701 53 32 68.701 32 88.07C32 102.409 41.823 114 54 114Z"
        fill="#F0F6FB"
        stroke="#B6D4EF"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />

      {/* Confidential digital document */}
      <rect
        x="56"
        y="36"
        width="76"
        height="98"
        rx="10"
        fill="#FFFFFF"
        stroke="#171717"
        strokeWidth="2.4"
      />
      <path
        d="M112 36V54C112 56.209 113.791 58 116 58H132"
        fill="#F5F5F5"
        stroke="#171717"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      {/* Document security header & lines */}
      <rect x="68" y="52" width="34" height="6" rx="3" fill="#F6B39F" />
      <line x1="68" y1="70" x2="118" y2="70" stroke="#171717" strokeWidth="2.2" strokeLinecap="round" />
      <line x1="68" y1="82" x2="110" y2="82" stroke="#525252" strokeWidth="2.2" strokeLinecap="round" />
      <line x1="68" y1="94" x2="104" y2="94" stroke="#525252" strokeWidth="2.2" strokeLinecap="round" />
      <line x1="68" y1="106" x2="96" y2="106" stroke="#A3A3A3" strokeWidth="2.2" strokeLinecap="round" />

      {/* Protective Shield overlay */}
      <path
        d="M148 56L180 68V94C180 115.5 166.2 132.4 148 139C129.8 132.4 116 115.5 116 94V68L148 56Z"
        fill="#F5DF91"
        stroke="#171717"
        strokeWidth="2.6"
        strokeLinejoin="round"
      />
      <path
        d="M148 64L172 73.2V93.5C172 110.5 161.4 124.2 148 130C134.6 124.2 124 110.5 124 93.5V73.2L148 64Z"
        fill="#FFFFFF"
        stroke="#171717"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />

      {/* Padlock inside Shield */}
      <rect
        x="139"
        y="91"
        width="18"
        height="15"
        rx="3"
        fill="#F1C5D8"
        stroke="#171717"
        strokeWidth="2.2"
      />
      <path
        d="M143 91V86.5C143 83.739 145.239 81.5 148 81.5C150.761 81.5 153 83.739 153 86.5V91"
        stroke="#171717"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <circle cx="148" cy="98.5" r="1.8" fill="#171717" />

      {/* Encrypted accent sparkles */}
      <circle cx="42" cy="48" r="3" fill="#B6D4EF" />
      <circle cx="192" cy="44" r="3.5" fill="#F6B39F" />
      <path
        d="M36 128H190"
        stroke="#EBEBEB"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
