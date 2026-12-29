"use client";

import { Modal, fmt } from "@/lib/shared/ui";
import { taxExplain, taxWarnings } from "@/lib/payroll/taxYear";
import type { TaxDetail } from "@/lib/payroll/types";

/** ที่มาของภาษีหัก ณ ที่จ่ายของคนหนึ่งในงวด (D242) — ตัวเลข/ประโยคมาจาก lib/payroll/taxYear ที่นี่แค่วาด */
export function TaxDetailModal({
  name,
  tax,
  charged,
  onClose,
}: {
  name: string;
  tax: TaxDetail;
  /** ยอดที่หักจริงในงวด (ต่างจากที่ระบบคิดเมื่อพิมพ์ทับ) */
  charged: number;
  onClose: () => void;
}) {
  const { title, rows } = taxExplain(tax);
  const warnings = taxWarnings(tax);
  return (
    <Modal title={`ที่มาของภาษี — ${name}`} onClose={onClose}>
      <p className="mb-2 text-sm text-muted">{title}</p>
      <div className="overflow-x-auto">
      <table className="tbl">
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className={r.strong ? "font-semibold" : ""}>
              <td>{r.label}</td>
              <td className="num">{fmt(r.amount)}</td>
            </tr>
          ))}
          {charged !== tax.wht && (
            <tr className="font-semibold text-warn">
              <td>หักจริง (พิมพ์ทับไว้)</td>
              <td className="num">{fmt(charged)}</td>
            </tr>
          )}
        </tbody>
      </table>
      </div>
      {warnings.length > 0 && (
        <ul className="mt-3 list-disc space-y-1 rounded-lg bg-warn-bg py-2 pl-7 pr-3 text-sm text-warn">
          {warnings.map((w) => <li key={w}>{w}</li>)}
        </ul>
      )}
    </Modal>
  );
}
