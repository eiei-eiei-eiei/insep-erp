"use client";

import { getBillDetailAction } from "../actions";
import { billCardText, billInfoRows, billSheetRows, type BillInfoTx } from "@/lib/accounting/billInfo";
import { advanceStatusLabel } from "@/lib/accounting/advance";
import { AMOUNT_DIR_CLASS, billAmount, billCardStatus } from "@/lib/accounting/rowActions";
import { entityLabel } from "@/lib/shared/entityWorkspace";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { Modal, ModalCancel } from "@/lib/shared/ui";
import type { CardAction } from "@/lib/shared/listCard";
import { Button, SkeletonText } from "@/lib/shared/page";
import { BIG, InfoLine, Row } from "@/lib/shared/phoneBits";
import { Lab, SumLine } from "./phoneParts";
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

/**
 * แผ่นดูบิล 1 ใบบนมือถือ (D251) — ยอดใหญ่ · รายการ · ที่มาของยอด · ข้อมูลที่เหลือ
 * `actions` = ปุ่มชุดเดียวกับการ์ดในรายการ (ไม่ส่ง = ดูอย่างเดียว เช่นเปิดจาก statement)
 */
export function BillSheet({ txId, entities, actions = [], onClose }: { txId: string; entities: Entity[]; actions?: CardAction[]; onClose: () => void }) {
  const d = useDateFmt();
  const { data, err, reload } = useRead(() => getBillDetailAction(txId), [txId]);
  const tx = data?.tx;
  const { money, info } = billSheetRows(tx ? billInfoRows(tx as BillInfoTx, {
    money: fmt, date: d.date, entityText: entities.length > 1 && tx.entity_id ? entityLabel(entities, tx.entity_id) : "",
  }) : []);
  const amt = tx ? billAmount(tx, fmt) : null;
  const act = (k: string) => actions.find((a) => a.key === k && !a.reason);
  const go = (a: CardAction) => () => { if (a.key !== "again") onClose(); a.onClick(); };
  // บิลจากค้นบิล = แก้ไข + ทำบิลแบบนี้อีก · จากลูกหนี้-เจ้าหนี้ = ชำระ
  const edit = act("edit") ?? act("meta"), main = act("again") ?? act("settle");
  /** บิลที่ล็อก: บอกเหตุผลบนแผ่น (ปุ่มที่กดได้เหลือแค่ แก้หมวด/บัญชี) */
  const lock = actions.find((a) => a.key === "edit" || a.key === "void")?.reason;
  const status = tx ? [billCardStatus(tx), advanceStatusLabel(tx.type, (tx as { advance_status?: string | null }).advance_status)].filter(Boolean).join(" · ") : "";
  return (
    <Modal
      title={tx ? billCardText(tx as BillInfoTx).title : "รายละเอียดบิล"}
      onClose={onClose}
      footer={edit || main ? (
        <>
          {edit && <Button className={main ? "min-h-[48px] px-5 text-base" : BIG} disabled={edit.disabled} onClick={go(edit)}>{edit.label}</Button>}
          {main && <Button tone="primary" className={BIG} pending={main.disabled} pendingText="กำลังเปิด…" onClick={go(main)}>{main.label}</Button>}
        </>
      ) : undefined}
    >
      <LoadError err={err} onRetry={reload} what="บิล" />
      {tx && amt ? (
        <>
          <div className="pb-3 text-center">
            <div className="text-sm text-muted">{tx.type} · {d.date(tx.transaction_date)}</div>
            <div className={`tnum text-3xl font-bold ${AMOUNT_DIR_CLASS[amt.dir ?? "none"] || "text-ink"}`}>{amt.text}</div>
            {status && <div className="mt-1 text-sm font-medium text-warn">{status}</div>}
          </div>
          {lock && <p className="mb-3 rounded-xl border border-line bg-raised p-3 text-sm text-muted">{lock}</p>}
          {data.items.length > 0 && (
            <div className="mb-3">
              <Lab>รายการ</Lab>
              {data.items.map((it) => (
                <Row key={it.item_id as string} title={(it.item_name as string) || "-"} amount={fmt(it.total_price as number)}
                  sub={[`${Number(it.quantity).toLocaleString("en-US")} × ${fmt(it.ex_vat as number)}${Number(tx.vat_amount) > 0 ? " ก่อน VAT" : ""}`, it.item_category as string, it.item_job as string].filter(Boolean).join(" · ")} />
              ))}
            </div>
          )}
          <div className="border-t border-line">{money.map((r) => <SumLine key={r.k} k={r.k} v={r.v} bold={r.k === "สุทธิ" || r.k === "ยอดโอน"} />)}</div>
          <InfoLine label="เลขที่บิล">{tx.tx_id}</InfoLine>
          {info.map((r) => <InfoLine key={r.k} label={r.k}>{r.v}</InfoLine>)}
        </>
      ) : data ? <p className="text-sm text-warn">ไม่พบบิลนี้ — รีเฟรชหน้าแล้วลองใหม่</p>
        : err ? null : <SkeletonText lines={5} />}
    </Modal>
  );
}
