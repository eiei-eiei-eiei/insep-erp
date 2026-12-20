"use client";

/**
 * ตัวเลือกสาขาของคู่ค้า/ลูกค้า — สำนักงานใหญ่ · สาขาที่ · ไม่ระบุ (บุคคลธรรมดา) (D223)
 *
 * ★ ชุดเดียวใช้ทั้งฟอร์มลูกค้าฝั่งขาย (`sales/CustomerFields`) และฟอร์มคู่ค้าฝั่งบัญชี (`accounting/ContactFields`)
 *   — เดิมต่างคนต่างเขียน radio เอง 2 ชุด (สนญ./สาขา) แล้วไม่มีทาง "ไม่ระบุ"
 *   ⇒ ลูกค้าบุคคลธรรมดาที่กรอกเลขบัตรประชาชน ถูกพิมพ์ "(สำนักงานใหญ่)" ต่อท้ายบนใบกำกับ
 * กติกา (ค่าที่บันทึก · ค่าตั้งต้นตามเลข · คำอธิบาย) อยู่ `lib/shared/taxCustomer.ts` ที่มีเทสคุม
 * 🚨 คำอธิบายเรื่องเอกสารภาษีอยู่บนจอ ไม่ย้ายเข้า ⓘ (DESIGN_SYSTEM "คำอธิบาย ⓘ")
 */

import { branchNoneHint, type BranchMode } from "./taxCustomer";
import { TextInput } from "./ui";

/** ป้ายของแต่ละตัวเลือก — Record ตาม key (กติกา D84) */
const BRANCH_LABEL: Record<BranchMode, string> = {
  hq: "สำนักงานใหญ่",
  branch: "สาขาที่",
  none: "ไม่ระบุ (บุคคลธรรมดา)",
};
const ORDER: BranchMode[] = ["hq", "branch", "none"];

export function BranchRadios({ mode, onMode, branchNumber, onBranchNumber, taxId }: {
  mode: BranchMode;
  onMode: (m: BranchMode) => void;
  branchNumber: string;
  onBranchNumber: (v: string) => void;
  /** ใช้เลือกคำอธิบายใต้ "ไม่ระบุ" (เลขนิติบุคคล = เตือน) */
  taxId: string;
}) {
  const hint = mode === "none" ? branchNoneHint(taxId) : null;
  return (
    <div className="text-sm text-ink">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {ORDER.map((m) => (
          <label key={m} className="flex items-center gap-1.5">
            <input type="radio" checked={mode === m} onChange={() => onMode(m)} /> {BRANCH_LABEL[m]}
          </label>
        ))}
        {mode === "branch" && (
          <div className="w-28">
            <TextInput
              value={branchNumber}
              inputMode="numeric"
              maxLength={5}
              placeholder="เช่น 00001"
              aria-label="เลขสาขา"
              onChange={(e) => onBranchNumber(e.target.value.replace(/\D/g, "").slice(0, 5))}
            />
          </div>
        )}
      </div>
      {hint && <p className={`mt-1 text-xs ${hint.tone === "warn" ? "text-warn" : "text-faint"}`}>{hint.text}</p>}
    </div>
  );
}
