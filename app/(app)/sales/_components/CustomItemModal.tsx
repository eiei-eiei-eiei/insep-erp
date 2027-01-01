"use client";

/** กล่อง "สินค้านอกระบบ / สั่งทำ" ของใบเสนอราคา — ย้ายออกจาก QuotationTab (D251) ให้จอคอมกับมือถือใช้ตัวเดียว */
import { useState } from "react";
import { Modal, ModalCancel, TextArea } from "@/lib/shared/ui";
import { Button } from "@/lib/shared/page";
import { IconPlus } from "@/lib/shared/icons";
import { inclFromExVat } from "@/lib/sales/calc";
import { NumBox, Select, fmt } from "./ui";

export function CustomItemModal({ onClose, onAdd, isVat }: { onClose: () => void; onAdd: (name: string, priceIncl: number) => void; isVat: boolean }) {
  const [name, setName] = useState("");
  const [price, setPrice] = useState<number | "">("");
  const [vatType, setVatType] = useState<"incl" | "excl">("incl");
  const [err, setErr] = useState("");

  // แปลงเป็นราคารวม VAT ก่อนใส่ตะกร้า (ระบบทำงานแบบ inclusive)
  // ไม่จด VAT: ไม่มีตัวเลือก "ก่อน VAT" ให้เลือก → ราคาที่กรอกคือราคาที่ลูกค้าจ่าย
  const priceIncl = price === "" ? 0 : vatType === "excl" ? inclFromExVat(Number(price), isVat) : Number(price);

  function add() {
    const p = Number(price);
    if (!name.trim() || isNaN(p) || p <= 0) { setErr("กรอกรายละเอียดสินค้า + ราคาให้ถูกต้อง (มากกว่า 0)"); return; }
    onAdd(name.trim(), priceIncl);
  }

  return (
    <Modal
      title={<><IconPlus size={15} className="mr-1 inline align-[-2px]" />เพิ่มสินค้านอกระบบ / สั่งทำ</>}
      onClose={onClose}
      backdropClose={false}
      size="md"
      onSubmit={add}
      footer={
        <>
          <ModalCancel onClick={onClose} />
          <Button onClick={add} tone="primary">
            เพิ่มลงตะกร้า
          </Button>
        </>
      }
    >
      <div>
        <div className="space-y-3 text-sm">
          <label className="block">
            <span className="mb-1 block font-bold text-muted">รายละเอียดสินค้า/บริการ</span>
            <TextArea value={name} onChange={(e) => setName(e.target.value)} rows={4} placeholder="ระบุรายละเอียด (ขึ้นบรรทัดใหม่ได้)" />
          </label>
          <div>
            <span className="mb-1 block font-bold text-muted">ราคาต่อหน่วย (บาท)</span>
            <div className="flex gap-2">
              <NumBox value={price} blankZero onChange={(v) => setPrice(v)} className="flex-1" />
              {isVat && (
                <div className="w-36 shrink-0">
                  <Select value={vatType} onChange={(e) => setVatType(e.target.value as "incl" | "excl")}>
                    <option value="incl">รวม VAT แล้ว</option>
                    <option value="excl">ก่อน VAT</option>
                  </Select>
                </div>
              )}
            </div>
            {isVat && price !== "" && vatType === "excl" && <div className="mt-1 text-xs text-faint">= รวม VAT ฿{fmt(priceIncl)} (จะใส่ราคานี้ลงตะกร้า)</div>}
          </div>
          <div className="text-xs text-faint">สินค้านอกระบบไม่ตัดสต็อก (ไม่มีในเมนูขาย) — ใช้กับงานสั่งทำ/บริการ</div>
          {err && <div className="rounded-lg bg-crit-bg px-3 py-2 text-xs text-crit">{err}</div>}
        </div>
      </div>
    </Modal>
  );
}
