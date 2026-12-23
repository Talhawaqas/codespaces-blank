// src/components/ChatAvatar.js -- the docs assistant's face: a friendly robot with a headset, readable at small sizes on a
// dark or light page. Decorative; the button or heading around it carries the name.
export default function ChatAvatar({ className = "" }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true" focusable="false">
      <circle cx="32" cy="32" r="32" fill="#0b1a33" />
      <path d="M32 9v7" stroke="#00f2fe" strokeWidth="3" strokeLinecap="round" />
      <circle cx="32" cy="8.5" r="3.5" fill="#00f2fe" />
      <path d="M12 60a20 13 0 0 1 40 0 32 32 0 0 1-40 0z" fill="#4facfe" />
      <rect x="13" y="16" width="38" height="31" rx="12" fill="#fff" />
      <rect x="18" y="22" width="28" height="18" rx="8.5" fill="#0b1a33" />
      <circle cx="26" cy="29.5" r="3.2" fill="#00f2fe" />
      <circle cx="38" cy="29.5" r="3.2" fill="#00f2fe" />
      <path d="M27.5 35.2q4.5 3.2 9 0" fill="none" stroke="#00f2fe" strokeWidth="2" strokeLinecap="round" />
      <rect x="8" y="25" width="7" height="13" rx="3.5" fill="#4facfe" />
      <rect x="49" y="25" width="7" height="13" rx="3.5" fill="#4facfe" />
      <path d="M52.5 38q0 8-11 9" fill="none" stroke="#4facfe" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="41" cy="47" r="2.6" fill="#00f2fe" />
    </svg>
  );
}
