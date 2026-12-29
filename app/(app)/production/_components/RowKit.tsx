"use client";

/** ชิ้นส่วนร่วมของรายการในหน้าผลิต (D244 รอบ 3) — ปุ่มท้ายแถวจอคอม · ฟอร์มแก้ในการ์ดมือถือ · การ์ดค่าระหว่างกลั่น */
import { TextBtn } from "@/lib/shared/ui";
import { Button } from "@/lib/shared/page";
import { ListCard, type CardAction } from "@/lib/shared/listCard";

/** ปุ่มไอคอนท้ายแถวตารางจอคอม — วาดจากลิสต์เดียวกับปุ่มปัด/⋮ */
export function LogBtns({ actions, className = "" }: { actions: CardAction[]; className?: string }) {
  return (
    <>
      {actions.map((a, i) => (
        <TextBtn key={a.key} onClick={a.onClick} disabled={a.disabled || !!a.reason} tone={a.tone === "danger" ? "crit" : "muted"}
          className={`${i > 0 ? "ml-2" : ""} ${a.reason ? "disabled:opacity-40" : ""} ${className}`} title={a.reason ?? a.label} aria-label={a.label}>
          {a.icon}
        </TextBtn>
      ))}
    </>
  );
}

/** ฟอร์มแก้ที่กางใต้การ์ด (มือถือ) — ช่องละครึ่งจอ · ช่องกว้างใส่ `col-span-2` */
export function CardEdit({ children, onSave, onCancel, disabled }: {
  children: React.ReactNode; onSave: () => void; onCancel: () => void; disabled?: boolean;
}) {
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-2 border-t border-line-soft bg-raised p-3">
      {children}
      <div className="col-span-2 mt-1 flex gap-2">
        <Button tone="primary" className="flex-1" onClick={onSave} disabled={disabled}>บันทึก</Button>
        <Button tone="secondary" className="flex-1" onClick={onCancel}>ยกเลิก</Button>
      </div>
    </div>
  );
}

export type Reading = {
  id: number; pot_no: number; phase: string | null; abv_obs: number | null; temp_spirit: number | null;
  abv20: number | null; cum_vol: number | null; ferm_charge: number | null;
};
/** ค่าระหว่างกลั่นบนมือถือ (แท็บกลั่น + กลั่นซ้ำ) — บอกเฉพาะค่าที่กรอกไว้ */
export function ReadingCards<R extends Reading>({ rows, actionsOf }: { rows: R[]; actionsOf: (r: R) => CardAction[] }) {
  return (
    <div>
      {rows.map((r, i) => (
        <ListCard key={r.id} flat hint={i === 0}
          title={`หม้อ ${r.pot_no}${r.phase ? ` · ${r.phase}` : ""}`}
          amount={r.abv20 == null ? undefined : `${r.abv20}°`}
          meta={r.abv20 == null ? undefined : <span className="text-xs text-faint">@20°C</span>}
          sub={[
            r.abv_obs != null && `ดีกรีอ่าน ${r.abv_obs}`,
            r.temp_spirit != null && `${r.temp_spirit}°C`,
            r.cum_vol != null && `สะสม ${r.cum_vol} ล.`,
            r.ferm_charge != null && `เข้าหม้อ ${r.ferm_charge} ล.`,
          ].filter(Boolean).join(" · ") || "—"}
          actions={actionsOf(r)}
        />
      ))}
    </div>
  );
}
