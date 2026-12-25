"use client";

import { salesProductionText } from "@/lib/sales/productionText";
import { useState } from "react";
import type { CustomerRow } from "./types";
import { NumInput, TextInput, useSaver } from "./ui";
import { Modal, ModalCancel, TextArea } from "@/lib/shared/ui";
import { saveCustomerAction } from "../actions";
import { IconPlus } from "@/lib/shared/icons";
import { validateNewCustomer, branchToSave, taxIdToSave, hidesBranch } from "@/lib/sales/customer";
import { BranchRadios } from "@/lib/shared/branchRadios";
import { branchModeOnTaxIdChange, type BranchMode } from "@/lib/shared/taxCustomer";
import { Button } from "@/lib/shared/page";

/**
 * ฟอร์มเพิ่มลูกค้าใหม่ — **ใช้ร่วมกันระหว่างหน้าใบเสนอราคาและหน้าขายหน้าร้าน (D86)**
 *
 * 🚨 เดิมฝังอยู่ใน QuotationTab · ย้ายออกมาเพราะหน้าขายหน้าร้านต้องใช้ตัวเดียวกัน
 *    การก๊อปไปอีกชุด = กติกาตรวจเลขภาษี 13 หลัก / เลขสาขา 5 หลัก มี 2 ที่
 *    แล้ววันหนึ่งจะแก้ไปแค่ที่เดียวโดยไม่มีอะไรฟ้อง (ตระกูล D84)
 */
export function AddCustomerModal({ onClose, onAdded, hasProduction }: { onClose: () => void; onAdded: (c: CustomerRow) => void; hasProduction: boolean }) {
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [taxId, setTaxId] = useState("");
  const [branchMode, setBranchMode] = useState<BranchMode>("hq");
  const [branchNumber, setBranchNumber] = useState("");
  const [phone, setPhone] = useState("");
  const [creditTerm, setCreditTerm] = useState(0);
  const [isExport, setIsExport] = useState(false);
  const [noTaxId, setNoTaxId] = useState(false);
  const { pending, run, setMsg } = useSaver();

  // กติกาอยู่ใน lib/sales/customer (มีเทส) — ที่นี่เหลือแค่การวาดหน้าจอ
  const form = { name, taxId, branchMode, branchNumber, noTaxId, isExport };
  const showTaxFields = !hidesBranch(form);

  function save() {
    const err = validateNewCustomer(form);
    if (err) { setMsg({ ok: false, text: err }); return; }
    const branch = branchToSave(form);
    const tax = taxIdToSave(form);
    run(
      () => saveCustomerAction({ name, address, taxId: tax, branch, phone, creditTerm, isExport }),
      "เพิ่มลูกค้าแล้ว",
      (data) => {
        const { id } = data as { id: string };
        onAdded({ id, name, address, taxId: tax, branch, phone, creditTerm, saleName: "", isExport });
      },
    );
  }

  return (
    <Modal
      title={<><IconPlus size={15} className="mr-1 inline align-[-2px]" />เพิ่มลูกค้าใหม่</>}
      onClose={onClose}
      backdropClose={false}
      size="md"
      busy={pending}
      onSubmit={save}
      footer={
        <>
          <ModalCancel onClick={onClose} />
          <Button onClick={save} disabled={pending} tone="primary">
            {pending ? "กำลังบันทึก…" : "บันทึกข้อมูลลูกค้า"}
          </Button>
        </>
      }
    >
      <div>
        <div className="space-y-3">
          <TextInput placeholder="ชื่อบริษัท / ลูกค้า *" value={name} onChange={(e) => setName(e.target.value)} />
          <TextArea placeholder="ที่อยู่จดทะเบียน *" value={address} onChange={(e) => setAddress(e.target.value)} rows={2} />
          {/* D86 — ลูกค้าขาจรหน้าร้านไม่มีเลขประจำตัวผู้เสียภาษี · ติ๊กแล้วซ่อนทั้งเลขภาษีและสาขา
              (สาขาว่าง = ไม่พิมพ์วงเล็บสาขาบนเอกสาร ซึ่งถูกกว่าการพิมพ์ "(สำนักงานใหญ่)" ให้คนเดินเข้ามาซื้อ) */}
          <label className="flex items-center gap-3 rounded-lg border border-line bg-raised p-3 text-sm">
            <input type="checkbox" checked={noTaxId} onChange={(e) => setNoTaxId(e.target.checked)} />
            <span>
              <b className="text-ink">ไม่มีเลขประจำตัวผู้เสียภาษี</b> — ลูกค้าทั่วไป/ขาจรที่ซื้อหน้าร้าน
            </span>
          </label>

          {showTaxFields && (
            <div className="space-y-2">
              <TextInput
                placeholder={`เลขผู้เสียภาษี 13 หลัก${isExport ? "" : " *"}`}
                maxLength={13}
                inputMode="numeric"
                value={taxId}
                onChange={(e) => {
                  const next = e.target.value.replace(/\D/g, "");
                  setBranchMode(branchModeOnTaxIdChange(taxId, next, branchMode));
                  setTaxId(next);
                }}
              />
              <BranchRadios
                mode={branchMode}
                onMode={setBranchMode}
                branchNumber={branchNumber}
                onBranchNumber={setBranchNumber}
                taxId={taxId}
              />
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <TextInput type="tel" inputMode="tel" placeholder="เบอร์โทร" value={phone} onChange={(e) => setPhone(e.target.value)} />
            <NumInput placeholder="เครดิต (วัน)" value={creditTerm || ""} onChange={(e) => setCreditTerm(Number(e.target.value) || 0)} />
          </div>
          <label className="flex items-center gap-3 rounded-lg border border-warn-line bg-warn-bg p-3 text-sm">
            <input type="checkbox" checked={isExport} onChange={(e) => setIsExport(e.target.checked)} />
            <span>
              <b className="text-warn">ลูกค้าจำหน่ายต่างประเทศ (Export)</b> {salesProductionText(hasProduction).exportLabel}
              {isExport && showTaxFields && (
                <>
                  <br />
                  ผู้ซื้อต่างชาติไม่มีเลขภาษีไทย — เว้นว่างได้ · เป็นนิติบุคคลไทยที่ซื้อไปส่งออกก็ยังกรอกได้ตามปกติ
                </>
              )}
            </span>
          </label>
        </div>
      </div>
    </Modal>
  );
}
