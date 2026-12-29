/**
 * D246 — ไอคอนของ "หน้า" บนแถบล่างมือถือ / แผ่นเพิ่มเติม / แผ่นจัดแถบ
 *
 * แยกจาก `icons.tsx` (ไอคอนของโมดูล + ปุ่ม) เพราะที่นี่เลือกด้วย **ชื่อ** จากทะเบียนแท็บ (`tabs.ts`)
 * ★ `Record<PageIconKey, …>` — เพิ่มชื่อแล้วลืมวาด = build ไม่ผ่าน ไม่ใช่ช่องว่างบนจอ (D84/D96)
 * เส้น 1.75 · 24×24 · currentColor แบบเดียวกับชุดเดิม
 */

export const PAGE_ICON_KEYS = [
  "apps", "more", "sliders",
  "glass", "receipt", "box", "inbox", "check", "pot", "book", "people", "flask", "chart", "gear",
  "pen", "wallet", "swap", "calendar", "tag", "doc",
  "cart", "truck",
  "board", "leaf", "thermo", "still", "redo", "drop", "pour", "bottle", "compare",
  "home", "hash", "bell", "clock", "save",
] as const;
export type PageIconKey = (typeof PAGE_ICON_KEYS)[number];

const DRAW: Record<PageIconKey, React.ReactNode> = {
  apps: (
    <>
      <rect x="4" y="4" width="6" height="6" rx="1.5" />
      <rect x="14" y="4" width="6" height="6" rx="1.5" />
      <rect x="4" y="14" width="6" height="6" rx="1.5" />
      <rect x="14" y="14" width="6" height="6" rx="1.5" />
    </>
  ),
  more: <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth={3} />,
  sliders: <path d="M4 8h9M17 8h3M4 16h3M11 16h9M15 5.5v5M9 13.5v5" />,
  glass: <path d="M5 4h14l-7 9zM12 13v7M8 20h8" />,
  receipt: <path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6" />,
  box: <path d="M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8" />,
  inbox: <path d="M12 3v11M7 10l5 5 5-5M4 17v3h16v-3" />,
  check: (
    <>
      <path d="M8 4h8v3H8z" />
      <path d="M8 5.5H5.5V21h13V5.5H16M9 14l2.2 2.2L15.5 12" />
    </>
  ),
  pot: <path d="M5 9h14v8a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4zM3 9h18M9 5c0-1 1-1 1-2M14 5c0-1 1-1 1-2" />,
  book: <path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11M9 8h6" />,
  people: (
    <>
      <circle cx="9" cy="8.5" r="3.5" />
      <path d="M2.5 20c.7-3.7 3.2-5.5 6.5-5.5s5.8 1.8 6.5 5.5M16 5.3a3.5 3.5 0 0 1 0 6.4M18 14.9c2 .7 3.2 2.4 3.6 5.1" />
    </>
  ),
  flask: <path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3M8 15h8" />,
  chart: <path d="M4 20h16M7 16v-5M12 16V6M17 16v-8" />,
  gear: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.2 2.2M16.2 16.2l2.2 2.2M5.6 18.4l2.2-2.2M16.2 7.8l2.2-2.2" />
    </>
  ),
  pen: <path d="M4 20l1-5L16 4l4 4L9 19zM13 7l4 4" />,
  wallet: <path d="M4 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM4 7l11-4v4M16 13.5h.01" />,
  swap: <path d="M4 8h14l-4-4M20 16H6l4 4" />,
  calendar: (
    <>
      <rect x="4" y="5" width="16" height="16" rx="2" />
      <path d="M4 10h16M8 3v4M16 3v4" />
    </>
  ),
  tag: <path d="M4 4h8l8 8-8 8-8-8zM8 8h.01" />,
  doc: <path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5" />,
  cart: <path d="M3 4h2l2.2 11h11L20 8H6M9 20h.01M17 20h.01" />,
  truck: <path d="M3 6h11v10H3zM14 10h4l3 3v3h-7M7 19h.01M17 19h.01" />,
  board: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M9.5 4v16M14.5 4v16" />
    </>
  ),
  leaf: <path d="M5 19C4 9 10 4 20 4c0 10-5 16-15 15zM5 19c3-5 6-8 10-10" />,
  thermo: <path d="M10 14V5a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0zM12 9v8" />,
  still: <path d="M8 10c-1.6 1.6-2.5 3.4-2.5 5.2A5.5 5.5 0 0 0 11 21h1a5.5 5.5 0 0 0 5.5-5.8c0-1.8-.9-3.6-2.5-5.2M8 10h7M15 10V5h3.5v11M11.5 5H15" />,
  redo: <path d="M20 11a8 8 0 1 0-2.3 6.3M20 4.5V11h-6.5" />,
  drop: <path d="M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z" />,
  pour: <path d="M4 4h9v6a4.5 4.5 0 0 1-9 0zM13 5.5h3a2.5 2.5 0 0 1 2.5 2.5v3M18.5 14.5v.01M18.5 18v.01M5 20h8" />,
  bottle: <path d="M10 3h4v5l2 3v10H8V11l2-3zM8 15h8" />,
  compare: <path d="M4 20V4M4 20h16M7 15l4-5 3 3 5-7" />,
  home: <path d="M4 11l8-7 8 7v9H4zM10 20v-6h4v6" />,
  hash: <path d="M9 4L7 20M17 4l-2 16M4 9h16M4 15h16" />,
  bell: <path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  save: <path d="M4 7c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 7v10c0 1.7 3.6 3 8 3s8-1.3 8-3V7M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" />,
};

/** ไอคอนของหน้า — ของประดับเสมอ (ชื่อหน้าอยู่ข้างใต้/ใน aria-label ของปุ่ม) */
export function PageIcon({ name, size = 22, className }: { name: PageIconKey; size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      {DRAW[name]}
    </svg>
  );
}
