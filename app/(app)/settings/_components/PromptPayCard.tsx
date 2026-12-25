"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { saveEntityPromptPayAction } from "../actions";
import {
  PROMPTPAY_TYPES,
  PROMPTPAY_TYPE_LABEL,
  promptPayError,
  promptPayPayload,
  toPromptPayType,
  type PromptPayType,
} from "@/lib/shared/promptpay";
import { Field, MissingHint, SaveButton, Select, TextInput, useSaver } from "@/lib/shared/ui";
import { SettingsCard } from "@/lib/shared/settings";
import { Button } from "@/lib/shared/page";
import { useUnsaved } from "@/lib/shared/pageGuardHost";

/**
 * พร้อมเพย์ของกิจการ — QR สแกนจ่ายบนใบเสนอราคา / ใบแจ้งหนี้ (D222)
 *
 * ★ หน้าตาตามพร้อมเพย์ของบาร์ (ชนิด + เลข + QR ทดสอบ 1 บาท) · ต่อกิจการ (กิจการบนแถบบน)
 * ★ แยกจากพร้อมเพย์ของบาร์ — บาร์รับเงินหน้าร้านอาจเป็นคนละบัญชี · ไม่มี fallback ข้ามกัน
 * 🚨 ตาคนคือด่านเดียวที่ตรวจได้ว่าเลขถูกคน (CRC ถูกแต่เลขผิด = เงินเข้าบัญชีคนแปลกหน้า ไม่มีอะไรฟ้อง)
 *    ⇒ เปลี่ยนเลขแล้วต้อง **เปิด QR ทดสอบ + ติ๊กว่าสแกนดูชื่อบัญชีแล้ว** ปุ่มบันทึกจึงกดได้
 *    (บาร์แค่แนะนำให้สแกน — เอกสารขายยอดใหญ่กว่า ส่งให้ลูกค้าหลายรายพร้อมกัน จึงบังคับ)
 */
export function PromptPayCard({
  entityId,
  title,
  savedType,
  savedId,
}: {
  entityId: string;
  title: string;
  savedType: string | null;
  savedId: string | null;
}) {
  const router = useRouter();
  const { pending, run } = useSaver();
  const initType: PromptPayType = toPromptPayType(savedType) ?? "mobile";
  const initId = (savedId ?? "").trim();
  const [type, setType] = useState<PromptPayType>(initType);
  const [id, setId] = useState(initId);
  const [preview, setPreview] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);

  const trimmed = id.trim();
  const hasSaved = !!initId && !!toPromptPayType(savedType);
  const dirty = trimmed !== initId || (trimmed !== "" && type !== initType);
  useUnsaved(dirty, "พร้อมเพย์บนเอกสารขาย");

  const target = { type, id: trimmed };
  const err = trimmed ? promptPayError(target) : null;
  // เอาออก (ว่าง) ไม่ต้องสแกน · ตั้ง/เปลี่ยนเลข ต้องสแกนยืนยันก่อน
  const needsScan = dirty && trimmed !== "";

  const saveLabel = trimmed || !hasSaved ? "บันทึกพร้อมเพย์" : "เอาพร้อมเพย์ออก";

  function resetScan() {
    setPreview(null);
    setChecked(false);
  }

  async function showPreview() {
    const payload = promptPayPayload({ target, amount: 1 });
    if (!payload) return;
    const { qrSvgSync } = await import("@/lib/shared/qrSvg");
    setPreview(qrSvgSync(payload).replace("<svg", '<svg style="display:block;width:100%;height:100%;"'));
  }

  function save() {
    run(
      () => saveEntityPromptPayAction({ entityId, type, id: trimmed }),
      trimmed ? "บันทึกพร้อมเพย์แล้ว — ใบเสนอราคา/ใบแจ้งหนี้ที่พิมพ์ต่อจากนี้มี QR" : "เอาพร้อมเพย์ออกแล้ว — เอกสารขายไม่มี QR",
      () => {
        resetScan();
        router.refresh();
      },
    );
  }

  return (
    <SettingsCard
      title={title}
      help={<>
        ใบเสนอราคา: QR ฝัง<b>ยอดชำระสุทธิ</b> (แบ่งงวด = <b>ยอดงวดที่ 1</b>) · ใบแจ้งหนี้: ฝัง<b>ยอดค้างชำระของใบนั้น</b> ·
        ลูกค้าสแกนแล้วยอดขึ้นเอง · ไม่มี QR บนใบกำกับภาษี/ใบเสร็จ (รับเงินแล้ว) ใบที่ยกเลิก และใบเสนอราคาที่พิมพ์ซ้ำหลังรับเงินแล้ว ·
        แยกจากพร้อมเพย์ของบาร์ (ตั้งที่ บาร์ → ตั้งค่า)
      </>}
    >
      <div className="grid grid-cols-1 gap-3 pt-2 sm:grid-cols-2">
        <Field label="ปลายทาง">
          <Select
            value={type}
            onChange={(e) => {
              setType(toPromptPayType(e.target.value) ?? "mobile");
              resetScan();
            }}
          >
            {PROMPTPAY_TYPES.map((t) => (
              <option key={t} value={t}>{PROMPTPAY_TYPE_LABEL[t]}</option>
            ))}
          </Select>
        </Field>
        <Field label="เลขพร้อมเพย์ (เว้นว่าง = ไม่มี QR บนเอกสาร)">
          <TextInput
            inputMode="tel"
            value={id}
            onChange={(e) => {
              setId(e.target.value);
              resetScan();
            }}
            placeholder={type === "mobile" ? "081-234-5678" : type === "natid" ? "13 หลัก" : "15 หลัก"}
          />
        </Field>
      </div>

      {err && <p className="mt-2 text-xs text-warn">{err}</p>}

      {trimmed && !err && (
        <div className="mt-3 rounded-lg border border-line bg-card px-3 py-3">
          <p className="text-xs text-ink">
            🚨 สแกน QR ทดสอบ <b>1 บาท</b> ด้วยแอปธนาคาร แล้วดู<b>ชื่อบัญชีปลายทาง</b>ให้ตรงกับกิจการนี้ — ไม่ต้องกดโอนจริง ·
            เลขผิดตัวเดียว = เงินลูกค้าเข้าบัญชีคนอื่น และระบบไม่มีทางรู้
          </p>
          {preview ? (
            /* พื้นขาวตายตัวโดยตั้งใจ — QR ต้องดำบนขาวถึงจะสแกนติด (ไม่ตามธีมมืด) */
            <div className="mt-3 h-40 w-40 rounded p-1" style={{ background: "#fff" }} dangerouslySetInnerHTML={{ __html: preview }} />
          ) : (
            <Button tone="secondary" type="button" className="mt-2" onClick={showPreview}>
              แสดง QR ทดสอบ 1 บาท
            </Button>
          )}
          {needsScan && (
            <label className="mt-3 flex items-start gap-2 text-sm text-ink">
              <input
                type="checkbox"
                className="mt-1"
                checked={checked}
                disabled={!preview}
                onChange={(e) => setChecked(e.target.checked)}
              />
              <span>
                สแกน QR ทดสอบแล้ว ชื่อบัญชีปลายทางถูกต้อง
                {!preview && <span className="block text-xs text-faint">กด แสดง QR ทดสอบ 1 บาท ก่อน แล้วจึงติ๊กได้</span>}
              </span>
            </label>
          )}
        </div>
      )}

      <div className="mt-4">
        <SaveButton pending={pending} onClick={save} disabled={!dirty || !!err || (needsScan && !checked)}>
          {saveLabel}
        </SaveButton>
        {dirty && (
          <MissingHint
            checks={[
              { label: "เลขพร้อมเพย์ที่ใช้ได้", ok: !err },
              ...(needsScan ? [{ label: "ติ๊กว่าสแกนดูชื่อบัญชีแล้ว", ok: checked }] : []),
            ]}
          />
        )}
        <p className="mt-2 text-xs text-faint">
          {hasSaved
            ? `บันทึกไว้: ${PROMPTPAY_TYPE_LABEL[toPromptPayType(savedType)!]} ${initId}`
            : "ยังไม่ได้ตั้ง — ใบเสนอราคา/ใบแจ้งหนี้ยังไม่มี QR"}
        </p>
        {dirty && (
          <p className="mt-1 text-xs text-warn">ยังไม่ได้บันทึก — กด {saveLabel} ก่อน เอกสารจึงจะเปลี่ยน</p>
        )}
      </div>
    </SettingsCard>
  );
}
