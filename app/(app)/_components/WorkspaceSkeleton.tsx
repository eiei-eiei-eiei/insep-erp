import { SlowLoadNotice } from "./SlowLoadNotice";

/**
 * โครงหน้าว่างระหว่างโหลด workspace (ใช้ใน loading.tsx ทุกโดเมน) — กดเมนูแล้ว "ไปทันที" ไม่ค้างจอเดิม
 * D135: ค้างนานผิดปกติ → ป้ายบอกทางออก (อยู่นอก animate-pulse ไม่งั้นป้ายกะพริบตาม)
 */
export function WorkspaceSkeleton() {
  return (
    <div>
      <SlowLoadNotice />
      <div className="animate-pulse" aria-label="กำลังโหลด" role="status">
        {/* มือถือ: ชื่อหน้า/แท็บอยู่บนแถบบน-ล่างแล้ว (D246) */}
        <div className="mb-4 flex items-center gap-3 max-md:hidden">
          <div className="h-8 w-8 rounded bg-line" />
          <div className="h-7 w-40 rounded bg-line" />
        </div>
        <div className="mb-5 flex flex-wrap gap-2 border-b border-line pb-2 max-md:hidden">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-8 w-24 rounded-lg bg-raised" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="rounded-lg border border-line bg-card p-5">
              <div className="mb-4 h-5 w-32 rounded bg-line" />
              <div className="space-y-2">
                <div className="h-4 w-full rounded bg-raised" />
                <div className="h-4 w-5/6 rounded bg-raised" />
                <div className="h-4 w-2/3 rounded bg-raised" />
              </div>
            </div>
          ))}
        </div>
        <span className="sr-only">กำลังโหลด…</span>
      </div>
    </div>
  );
}
