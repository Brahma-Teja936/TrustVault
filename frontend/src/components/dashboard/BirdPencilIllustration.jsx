export function BirdPencilIllustration({ className = "w-28 h-24" }) {
  return (
    <svg
      viewBox="0 0 180 140"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Cute minimal line-art bird holding a pencil matching Reference Screenshot 45 */}
      <path
        d="M52 54C52 30 70 16 90 16C110 16 124 30 124 52C124 68 118 82 108 92C98 102 82 106 66 100C52 95 44 82 46 66L52 54Z"
        fill="#FFFFFF"
        stroke="#171717"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Beak */}
      <path
        d="M123 36L137 40L124 47"
        fill="#FFFFFF"
        stroke="#171717"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Eyes */}
      <circle cx="96" cy="36" r="2.6" fill="#171717" />
      <circle cx="111" cy="37" r="2.6" fill="#171717" />
      {/* Tail feathers */}
      <path
        d="M46 74L28 66L36 80L25 84L44 88"
        fill="#FFFFFF"
        stroke="#171717"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Legs */}
      <path
        d="M78 103L73 124M73 124L63 126M73 124L79 128"
        stroke="#171717"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M98 100L106 122M106 122L99 126M106 122L115 123"
        stroke="#171717"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Pencil held diagonally */}
      <g transform="rotate(-24 95 72)">
        <rect
          x="36"
          y="64"
          width="98"
          height="18"
          rx="3"
          fill="#FFFFFF"
          stroke="#171717"
          strokeWidth="2.6"
        />
        <line x1="48" y1="64" x2="48" y2="82" stroke="#171717" strokeWidth="2.4" />
        <line x1="56" y1="64" x2="56" y2="82" stroke="#171717" strokeWidth="2.4" />
        <line x1="56" y1="73" x2="134" y2="73" stroke="#171717" strokeWidth="2" />
        <path
          d="M134 64L154 73L134 82Z"
          fill="#FFFFFF"
          stroke="#171717"
          strokeWidth="2.6"
          strokeLinejoin="round"
        />
        <path d="M146 69.5L154 73L146 76.5Z" fill="#171717" />
      </g>
      {/* Wing holding pencil */}
      <path
        d="M78 58C88 54 98 60 95 71C92 79 80 80 73 73"
        fill="#FFFFFF"
        stroke="#171717"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
    </svg>
  );
}
