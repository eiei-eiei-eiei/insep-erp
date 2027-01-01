"use client";

/**
 * เมนูขายบนมือถือ (D251) — แตะ = ดู · ปัดซ้าย = แก้/ลบ · ฟอร์มเปิดเป็นแผ่น
 * ข้อมูล/การบันทึก/ช่องกรอกอยู่ `MenuTab` (ช่องชุดเดียวกับจอคอม) — ไฟล์นี้แค่วาง
 */
import { useRef, useState } from "react";
import { Empty, Modal, ModalCancel, TextBtn } from "@/lib/shared/ui";
import { Button } from "@/lib/shared/page";
import { BIG, FilterStrip, Group, InfoLine } from "@/lib/shared/phoneBits";
import { ListCard, type CardAction } from "@/lib/shared/listCard";
import { PullRefresh } from "@/lib/shared/pullRefresh";
import { IconPlus } from "@/lib/shared/icons";
import type { SaleMenuRow } from "../data";
import { BigMoney } from "./phoneParts";
import { fmt } from "./ui";

const ALL = "", UNLINKED = "@unlinked";

export function MenuPhone({ rows, linkName, actionsOf, active, canConfig, form, onNew, onRefresh }: {
  rows: SaleMenuRow[];
  /** ชื่อสินค้าของรหัสที่ผูกไว้ — null = ไม่รู้จักรหัสนี้ */
  linkName: (r: SaleMenuRow) => string | null;
  actionsOf: (r: SaleMenuRow) => CardAction[];
  active: boolean;
  canConfig: boolean;
  /** แผ่นฟอร์มเพิ่ม/แก้ — null = ปิดอยู่ */
  form: { title: string; fields: React.ReactNode; saveLabel: string; pending: boolean; onSave: () => void; onClose: () => void } | null;
  onNew: () => void;
  onRefresh: () => Promise<void>;
}) {
  const [chip, setChip] = useState(ALL);
  const [finding, setFinding] = useState(false);
  const [q, setQ] = useState("");
  const [viewId, setViewId] = useState<number | null>(null);
  const list = useRef<HTMLDivElement>(null);

  const text = q.trim().toLowerCase();
  const cats = [...new Set(rows.map((r) => r.category).filter(Boolean))];
  const unlinked = rows.filter((r) => !r.productId.trim());
  const shown = finding ? rows.filter((r) => `${r.menuName} ${r.productId}`.toLowerCase().includes(text))
    : chip === UNLINKED ? unlinked : rows.filter((r) => chip === ALL || r.category === chip);
  const view = viewId === null ? undefined : rows.find((r) => r.id === viewId);

  return (
    <PullRefresh onRefresh={onRefresh}>
      <FilterStrip what="เมนูขาย" placeholder="ค้นชื่อเมนูหรือรหัสสินค้า" list={list} on={chip} onPick={setChip} finding={finding} onFinding={setFinding} q={q} onQuery={setQ}
        chips={[
          { value: ALL, label: "ทั้งหมด", n: rows.length },
          ...(unlinked.length ? [{ value: UNLINKED, label: "ยังไม่ผูกสินค้า", n: unlinked.length }] : []),
          ...cats.map((c) => ({ value: c, label: c, n: rows.filter((r) => r.category === c).length })),
        ]} />
      <div ref={list} className="pt-1">
        {canConfig && (
          <div className="flex justify-end">
            <TextBtn onClick={onNew} className="flex items-center gap-1 px-1 text-sm font-semibold"><IconPlus size={16} /> เมนูใหม่</TextBtn>
          </div>
        )}
        {shown.length > 0 && (
          <Group>
            {shown.map((r, i) => (
              <ListCard
                key={r.id}
                flat
                hint={i === 0}
                title={r.menuName}
                amount={fmt(r.price)}
                sub={[r.category, r.productId ? `ผูก ${r.productId}` : "ยังไม่ผูกสินค้า", r.multiplier !== 1 && `ตัด ${r.multiplier} หน่วย`].filter(Boolean).join(" · ")}
                onOpen={() => setViewId(r.id)}
                openLabel={`ดู ${r.menuName}`}
                actions={actionsOf(r)}
                menuTitle={r.menuName}
              />
            ))}
          </Group>
        )}
        {shown.length === 0 && <Empty>{rows.length === 0 ? "ยังไม่มีเมนู" : "ไม่พบเมนู"}</Empty>}
      </div>

      {active && view && !form && (
        <Modal title={view.menuName} onClose={() => setViewId(null)}
          footer={<><ModalCancel onClick={() => setViewId(null)}>ปิด</ModalCancel>{actionsOf(view).filter((a) => a.key === "edit").map((a) => <Button key={a.key} tone="primary" className={BIG} disabled={a.disabled} onClick={() => { setViewId(null); a.onClick?.(); }}>แก้ไข</Button>)}</>}>
          <BigMoney top="ราคาขายต่อหน่วย" value={fmt(view.price)} bottom="รวม VAT แล้ว" />
          <InfoLine label="ประเภท">{view.category || "-"}</InfoLine>
          <InfoLine label="สินค้าที่ผูก">{view.productId ? [view.productId, linkName(view)].filter(Boolean).join(" · ") : "ยังไม่ผูก"}</InfoLine>
          <InfoLine label="ตัดสต็อก">{`${view.multiplier} ขวด/ชิ้น ต่อการขาย 1 หน่วย`}</InfoLine>
          {!view.productId.trim() && <p className="mt-3 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">ยังไม่ผูกสินค้า — ขายแล้วไม่ตัดสต็อก และไม่ขึ้นในหน้าขายหน้าร้าน</p>}
        </Modal>
      )}
      {active && form && (
        <Modal title={form.title} onClose={form.onClose} backdropClose={false} busy={form.pending}
          footer={<><ModalCancel onClick={form.onClose} /><Button tone="primary" className={BIG} disabled={form.pending} onClick={form.onSave}>{form.pending ? "กำลังบันทึก…" : form.saveLabel}</Button></>}>
          <div className="space-y-4 text-sm">{form.fields}</div>
        </Modal>
      )}
    </PullRefresh>
  );
}
