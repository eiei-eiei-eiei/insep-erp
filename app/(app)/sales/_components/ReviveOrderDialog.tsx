"use client";

import { useEffect, useState } from "react";
import { Modal, ModalCancel, useConfirm } from "@/lib/shared/ui";
import { showToast } from "@/lib/shared/toast";
import { fmt, TextInput, LoadError } from "./ui";
import type { OrderRow } from "./types";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { Button, SkeletonText } from "@/lib/shared/page";
import { bangkokDateISO } from "@/lib/shared/datetime";
import {
  reviveBlockText, reviveEffects, reviveNegativeStock, reviveReasonError, reviveResultText, REVIVE_BUTTON,
} from "@/lib/sales/reviveOrder";
import { getRevivePlanAction, reviveOrderAction } from "../actions";

type Plan = Awaited<ReturnType<typeof getRevivePlanAction>>;

/**
 * D234 — ฟื้นออเดอร์ที่ยกเลิกผิด
 * ★ บอกผลครบก่อนกด (สถานะ/ยอดค้างที่จะกลับ · บิลที่กลับมา · ใบลดหนี้ที่จะยกเลิก · ของที่ตัดคลัง · แถวสุรา)
 * ★ ตัวตัดสินปุ่ม/ประโยคอยู่ lib/sales/reviveOrder.ts · ด่านจริง fn_sales_revive_order (0139)
 * ★ ปุ่มเทาบอกเหตุผลบนจอ (D83) · ยืนยันด้วย useConfirm (D134) · คลังติดลบ = เตือนเหลืองก่อนกด + toast เหลืองหลังกด (Q5)
 * 🚨 อ่านไม่ได้ = ฟ้อง (D89) — ไม่เดาว่ากดได้
 */
export function ReviveOrderDialog({
  order, onClose, onDone,
}: {
  order: OrderRow;
  onClose: () => void;
  onDone: () => void;
}) {
  // ทาง Y (D190) — กิจการของจอ: แท็บค้างกิจการเก่า = DB บล็อก
  const { entityId } = useScreenEntity();
  const d = useDateFmt();
  const { confirmNode, ask } = useConfirm();
  const [plan, setPlan] = useState<Plan | null>(null);
  const [err, setErr] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function load() {
    setErr(false);
    getRevivePlanAction(order.quNo)
      .then(setPlan)
      .catch(() => setErr(true));
  }
  useEffect(load, [order.quNo]);

  const facts = plan?.facts ?? null;
  const block = facts ? reviveBlockText(true, facts, d.month) : null;
  const effects = facts ? reviveEffects(facts, (n) => fmt(n), d.date) : [];
  const negative = facts ? reviveNegativeStock(facts) : [];
  const reasonErr = reviveReasonError(reason);

  async function submit() {
    if (!facts || block) return;
    if (reasonErr) { setError(reasonErr); return; }
    const ok = await ask({
      title: `${REVIVE_BUTTON} ${order.quNo}?`,
      detail: effects.join(" · "),
      confirmText: "ฟื้นออเดอร์",
      cancelText: "กลับ",
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    const r = await reviveOrderAction({ entityId, quNo: order.quNo, reason });
    setBusy(false);
    if (!r.ok) { setError(r.error ?? "ฟื้นออเดอร์ไม่สำเร็จ"); return; }
    const res = reviveResultText(order.quNo, r.data as Parameters<typeof reviveResultText>[1]);
    showToast({ ok: true, warn: res.warn, text: res.text });
    onDone();
    onClose();
  }

  return (
    <Modal
      title={<>{REVIVE_BUTTON} · {order.quNo}</>}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <ModalCancel onClick={onClose}>ปิด</ModalCancel>
          <Button tone="primary" pending={busy} disabled={!facts || Boolean(block) || Boolean(reasonErr)} onClick={submit}>
            ฟื้นออเดอร์
          </Button>
        </>
      }
    >
      <div className="space-y-2 text-sm">
        {confirmNode}
        {err ? (
          <LoadError err onRetry={load} what="ข้อมูลการฟื้นออเดอร์" />
        ) : !facts ? (
          <div className="py-2"><SkeletonText lines={4} what="ข้อมูลการฟื้นออเดอร์" /></div>
        ) : block ? (
          <div className="rounded border border-line bg-raised p-3 text-muted">
            <div className="font-medium text-ink">ฟื้นออเดอร์นี้ไม่ได้</div>
            <div>{block}</div>
          </div>
        ) : (
          <>
            <div className="text-muted">
              {order.customerName} · ยกเลิกเมื่อ {facts.cancelled_at ? d.date(bangkokDateISO(new Date(facts.cancelled_at))) : "-"}
              {facts.source === "edit_log" && " (ภาพก่อนยกเลิกจากประวัติการแก้ไข)"}
            </div>
            <div className="rounded-lg border border-line p-3">
              <div className="mb-1 font-medium text-ink">สิ่งที่จะเกิด</div>
              <ul className="list-disc space-y-0.5 pl-5 text-muted">
                {effects.map((e) => <li key={e}>{e}</li>)}
              </ul>
            </div>
            {negative.length > 0 && (
              <div className="rounded border border-warn-line bg-warn-bg p-2 text-warn">
                คลังจะติดลบ: {negative.map((n) => `${n.item} (${n.after})`).join(", ")} — ของออกไปจริงแล้ว ฟื้นได้ แต่ต้องตรวจนับแล้วปรับยอดคลังให้ตรง
              </div>
            )}
            <TextInput
              placeholder="เหตุผลที่ฟื้น (เช่น กดยกเลิกผิดใบ)"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              aria-label="เหตุผลที่ฟื้นออเดอร์"
              data-autofocus
            />
            {reasonErr && <p className="text-xs text-faint">{reasonErr}</p>}
          </>
        )}
        {error && <div className="rounded border border-crit-line bg-crit-bg p-2 text-crit">{error}</div>}
      </div>
    </Modal>
  );
}
