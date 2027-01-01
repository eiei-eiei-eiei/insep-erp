"use client";

/** ป๊อปอัพ "เพิ่มคู่ค้าใหม่" ของหน้าบันทึก (จอคอม + มือถือ) — ฟอร์มเดียวกับ ตั้งค่า → คู่ค้า */
import { useState } from "react";
import { addContactAction } from "../actions";
import type { Contact } from "./types";
import { SaveButton, useSaver } from "./ui";
import { ContactFields, blankContactForm, contactPayload, type ContactForm } from "./ContactFields";
import { Modal, ModalCancel } from "@/lib/shared/ui";

export function ContactModal({ defaultName, onClose, onSaved }: { defaultName: string; onClose: () => void; onSaved: (c: Contact) => void }) {
  const { pending, run } = useSaver();
  const [form, setForm] = useState<ContactForm>(() => blankContactForm(defaultName));
  const [formErr, setFormErr] = useState<string | null>(null);

  // กติกาเดียวกับหน้า ตั้งค่า → คู่ค้า (ติ๊ก "ไม่มีเลขผู้เสียภาษี" ได้ · D173)
  function save() {
    const res = contactPayload(form);
    if ("error" in res) { setFormErr(res.error); return; }
    setFormErr(null);
    const p = res.payload;
    run(() => addContactAction(p), "เพิ่มคู่ค้าเรียบร้อย", (data) => {
      const id = (data as { contactId: string }).contactId;
      onSaved({ contact_id: id, name: p.name, tax_id: p.taxId, branch: p.branch, address: p.address, contact_type: p.contactType, roles: [] });
    });
  }

  return (
    // วางนอกกล่องฟอร์มบันทึก (ที่ดัก Ctrl+Enter = บันทึกบิล) — Enter ในนี้ = เพิ่มคู่ค้าอย่างเดียว
    <Modal
      title="เพิ่มคู่ค้าใหม่"
      onClose={onClose}
      onSubmit={save}
      size="md"
      busy={pending}
      footer={
        <>
          <ModalCancel onClick={onClose} />
          <SaveButton pending={pending} onClick={save}>เพิ่ม</SaveButton>
        </>
      }
    >
      <ContactFields value={form} onChange={setForm} error={formErr} />
    </Modal>
  );
}
