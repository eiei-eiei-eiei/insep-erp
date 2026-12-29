"use client";

import { getBillDetailAction } from "../actions";
import { billInfoRows, type BillInfoTx } from "@/lib/accounting/billInfo";
import { entityLabel } from "@/lib/shared/entityWorkspace";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { Modal, ModalCancel } from "@/lib/shared/ui";
import { SkeletonText } from "@/lib/shared/page";
import { LoadError, fmt, useRead } from "./ui";
import type { Entity } from "./types";

export type BillDetailData = Awaited<ReturnType<typeof getBillDetailAction>>;

/** เนื้อรายละเอียดบิล (ดูอย่างเดียว) — ชุดเดียวใช้ทั้งค้นบิลและ statement (D243) */
export function BillDetailBody({ detail, entities }: { detail: BillDetailData; entities: Entity[] }) {
  const d = useDateFmt();
  if (!detail.tx) return null;
  const rows = billInfoRows(detail.tx as BillInfoTx, {
    money: fmt,
    date: d.date,
    entityText: entities.length > 1 && detail.tx.entity_id ? entityLabel(entities, detail.tx.entity_id) : "",
  });
  return (
    <>
      <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm md:grid-cols-3">
        {rows.map((r) => (
          <div key={r.k} className={`min-w-0 break-words ${r.wide ? "col-span-full" : ""}`}>
            <span className="text-faint">{r.k}: </span><span className="text-ink">{r.v}</span>
          </div>
        ))}
      </div>
      {detail.items.length > 0 && (
        <div className="overflow-x-auto">
          <table className="tbl tbl-cards mt-3">
            <thead><tr className="text-left text-faint"><th>รายการ</th><th>หมวด</th><th>งาน</th><th className="num">จำนวน</th><th className="num">ราคา(ex)</th><th className="num">รวม</th></tr></thead>
            <tbody>
              {detail.items.map((it) => (
                <tr key={it.item_id as string}><td className="c-t">{it.item_name as string}</td><td className="c-k" data-l="หมวด">{(it.item_category as string) ?? ""}</td><td className="c-k" data-l="งาน">{(it.item_job as string) ?? ""}</td><td className="c-k num" data-l="จำนวน">{fmt(it.quantity as number)}</td><td className="c-k num" data-l="ราคา (ex)">{fmt(it.ex_vat as number)}</td><td className="c-a num">{fmt(it.total_price as number)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/** ป๊อปอัพดูบิล 1 ใบ — โหลดเองจากเลขที่บิล */
export function BillDetailModal({ txId, entities, onClose }: { txId: string; entities: Entity[]; onClose: () => void }) {
  const { data, err, reload } = useRead(() => getBillDetailAction(txId), [txId]);
  return (
    <Modal title={`รายละเอียดบิล ${txId}`} size="lg" onClose={onClose} footer={<ModalCancel onClick={onClose}>ปิด</ModalCancel>}>
      <LoadError err={err} onRetry={reload} what="บิล" />
      {data?.tx ? <BillDetailBody detail={data} entities={entities} />
        : data ? <p className="text-sm text-warn">ไม่พบบิลนี้ — รีเฟรชหน้าแล้วลองใหม่</p>
        : err ? null : <SkeletonText lines={5} />}
    </Modal>
  );
}
