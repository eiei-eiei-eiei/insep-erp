"use client";

import { useState } from "react";
import type { BarBoot } from "../data";
import { promptPayError, promptPayPayload } from "@/lib/bar/promptpay";
import { hasSaleWindow } from "@/lib/bar/businessDate";
import { Field, TextInput, TextArea, Select, useSaver, MissingHint, SuggestInput } from "@/lib/shared/ui";
import { SettingsCard, SettingsShell } from "@/lib/shared/settings";
import { useUnsaved } from "@/lib/shared/pageGuardHost";
import { formDiffers } from "@/lib/shared/pageGuards";
import { saveBarSettingsAction } from "../actions";
import { ReceiptLayoutCard } from "./ReceiptLayoutCard";
import { QuickPickSettings } from "./QuickPickSettings";
import { LabCategoriesCard } from "./LabTab";
import type { ReceiptLayout } from "@/lib/bar/layout";
import { Button } from "@/lib/shared/page";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";

/** ชวนเลือก — ★ พิมพ์เองได้เสมอ ผังบัญชีของแต่ละเจ้าไม่เหมือนกัน (บทเรียน D80-B2) */
const INCOME_CATS = ["รายได้บาร์", "รายได้จากการขาย", "ขายสินค้า"];

const PP_TYPES: { value: string; label: string }[] = [
  { value: "mobile", label: "เบอร์มือถือ" },
  { value: "natid", label: "เลขบัตรประชาชน / เลขผู้เสียภาษี" },
  { value: "ewallet", label: "e-Wallet" },
];

/**
 * ตั้งค่าบาร์ (D96)
 *
 * 🚨 **หน้านี้ต้องมาพร้อมหน้าขายตั้งแต่เฟสแรก** — ไม่มีที่ตั้งเลขพร้อมเพย์
 *    = ปุ่ม QR ปิดตายตลอดกาล และเทสกับแอปธนาคารจริงไม่ได้เลย
 */
export function BarSettingsTab({ boot, onReload }: { boot: BarBoot; onReload: () => Promise<void> }) {
  const data = boot;
  const { setMsg } = useSaver();
  const [busy, setBusy] = useState(false);

  const s = data.settings;
  // ทาง Y (D191) — ค่าตั้งบาร์เป็นของ "กิจการของจอ" (= กิจการที่เลือกบนแถบบน) · เลิกดร็อปดาวน์กิจการของบาร์ (Q9)
  const { entityId, name: entityName } = useScreenEntity();
  const [ppType, setPpType] = useState(s.promptPayType as string);
  const [ppId, setPpId] = useState(s.promptPayId);
  const [channels, setChannels] = useState(s.channels.join("\n"));
  const [dayStart, setDayStart] = useState(s.window.start);
  const [dayEnd, setDayEnd] = useState(s.window.end);
  const [roundCash, setRoundCash] = useState(s.roundCash);
  const [blockNegative, setBlockNegative] = useState(s.blockNegative);
  const [footer, setFooter] = useState(s.footer);
  const [revenueAccount, setRevenueAccount] = useState(s.revenueAccount);
  const [cashAccount, setCashAccount] = useState(s.cashAccount);
  const [incomeCat, setIncomeCat] = useState(s.incomeCat);
  const [layout, setLayout] = useState<ReceiptLayout>(data.layout);
  const [preview, setPreview] = useState<string | null>(null);

  // D173 งานค้าง ข้อ 2 — ตั้งค่าบาร์ (รวมผังบิล) บันทึกด้วยปุ่มเดียว ⇒ ตัวเตือนตัวเดียว
  //   ค่าอ้างอิง = boot ที่ onReload() โหลดใหม่หลังบันทึก ⇒ บันทึกแล้วเตือนหายเอง
  useUnsaved(
    formDiffers(
      { ppType, ppId, channels, dayStart, dayEnd, roundCash, blockNegative, footer, revenueAccount, cashAccount, incomeCat, layout: JSON.stringify(layout) },
      {
        ppType: s.promptPayType as string, ppId: s.promptPayId, channels: s.channels.join("\n"),
        dayStart: s.window.start, dayEnd: s.window.end, roundCash: s.roundCash, blockNegative: s.blockNegative,
        footer: s.footer, revenueAccount: s.revenueAccount, cashAccount: s.cashAccount, incomeCat: s.incomeCat,
        layout: JSON.stringify(data.layout),
      },
    ),
    "ตั้งค่าบาร์",
  );

  const target = { type: ppType as "mobile" | "natid" | "ewallet", id: ppId };
  const ppErr = promptPayError(target);

  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await saveBarSettingsAction(entityId, {
        promptPayType: ppType,
        promptPayId: ppId,
        channels: channels.split("\n"),
        dayStart,
        dayEnd,
        roundCash,
        blockNegative,
        footer,
        revenueAccount,
        cashAccount,
        incomeCat,
        layout,
      });
      if (!r.ok) {
        setMsg({ ok: false, text: r.error ?? "บันทึกไม่สำเร็จ" });
        return;
      }
      await onReload();
      setMsg({ ok: true, text: "บันทึกแล้ว" });
    } finally {
      setBusy(false);
    }
  }

  /**
   * 🚨 ตาคนคือด่านเดียวที่ตรวจได้ว่าเลขพร้อมเพย์ถูกคน
   *    CRC ผิด = QR สแกนไม่ติด (รู้ตัวทันที) แต่ **เลขผิด = เงินเข้าบัญชีคนแปลกหน้า
   *    โดยไม่มีอะไรฟ้อง** → บังคับให้สแกนยืนยันชื่อบัญชีหนึ่งครั้งตอนตั้งค่า
   */
  async function showPreview() {
    const payload = promptPayPayload({ target, amount: 1 });
    if (!payload) return;
    const { qrSvg } = await import("@/lib/bar/print80");
    setPreview(await qrSvg(payload));
  }

  // ── หัวข้อ 1: กิจการ + รอบขาย + อื่น ๆ ─────────────────────────────────────
  const generalBody = (
    <div className="space-y-4">
      <SettingsCard title="กิจการของบาร์">
        {/* ★ D191 (ทาง Y Q9): เลิกช่องเลือก "รายได้บาร์เข้ากิจการไหน" — บาร์ = กิจการที่เลือกบนแถบบน
            ค่าตั้งทุกช่องในหน้านี้ (พร้อมเพย์ · บัญชีรับเงิน · รอบขาย · ผังบิล) เป็นของกิจการนี้เท่านั้น */}
        <p className="text-sm text-ink">
          บาร์ของกิจการ <b>{entityId}</b> · {entityName}
        </p>
        <p className="mt-1 text-xs text-faint">
          บาร์ทำตามกิจการที่เลือกบน<b>แถบบน</b> — จะตั้งบาร์ของกิจการอื่น ให้สลับกิจการที่แถบบนก่อน ·
          🚨 ค่าตั้งในหน้านี้ (พร้อมเพย์ · บัญชีรับเงิน) เป็นของกิจการนี้เท่านั้น แต่ละกิจการตั้งแยกกัน
        </p>
        {data.seller && (
          <p className="mt-2 text-xs text-muted">
            เอกสารจะออกในนาม <b>{data.seller.name}</b>
            {data.seller.isVat ? " (จด VAT)" : " (ไม่จด VAT — ออกใบเสร็จรับเงิน)"}
          </p>
        )}
      </SettingsCard>

      <SettingsCard title="รอบขาย (วันขายของบิลที่ข้ามเที่ยงคืน)">
        <div className="grid grid-cols-2 gap-2">
          <Field label="เริ่มรอบ">
            <TextInput value={dayStart} onChange={(e) => setDayStart(e.target.value)} placeholder="18:00" />
          </Field>
          <Field label="ปิดรอบ">
            <TextInput value={dayEnd} onChange={(e) => setDayEnd(e.target.value)} placeholder="03:00" />
          </Field>
        </div>
        <p className="mt-1 text-xs text-faint">
          {hasSaleWindow({ start: dayStart, end: dayEnd })
            ? "บิลที่ปิดในรอบจะนับเป็นวันที่รอบเริ่ม · บิลนอกรอบ (เช่น ออกบูธกลางวัน) ใช้วันตามปฏิทินและขายได้ตามปกติ"
            : "เวลาเริ่มเท่ากับเวลาปิด = ไม่ได้ตั้งรอบ → ใช้วันตามปฏิทินเสมอ"}
        </p>
      </SettingsCard>

      <SettingsCard title="อื่น ๆ">
        <Field label="ป้ายช่องทาง/งาน (บรรทัดละ 1 ชื่อ)" help="ใช้ดูรายงานว่างานไหนคุ้ม — 🚫 ไม่พิมพ์ลงบิลของลูกค้า">
          <TextArea
            value={channels}
            onChange={(e) => setChannels(e.target.value)}
            rows={4}
            placeholder={"บูธ Craft Fest\nงานวันเกิดพี่โอ๊ต"}
          />
        </Field>

        <label className="mt-3 flex items-center gap-2 text-sm text-ink">
          <input type="checkbox" checked={roundCash} onChange={(e) => setRoundCash(e.target.checked)} />
          ปัดเศษยอดสุทธิเป็นจำนวนเต็มบาท
        </label>
        <label className="mt-1 flex items-center gap-2 text-sm text-ink">
          <input type="checkbox" checked={blockNegative} onChange={(e) => setBlockNegative(e.target.checked)} />
          บล็อกการขายเมื่อของไม่พอ (ปริยาย: เตือนอย่างเดียว)
        </label>

        <Field label="ข้อความท้ายสลิป">
          <TextInput value={footer} onChange={(e) => setFooter(e.target.value)} placeholder="ขอบคุณครับ" />
        </Field>
      </SettingsCard>
    </div>
  );

  // ── หัวข้อ 2: รับเงิน (พร้อมเพย์ + ลงบัญชี) ─────────────────────────────────
  const moneyBody = (
    <div className="space-y-4">
      <SettingsCard title="พร้อมเพย์ (QR รับเงิน)">
        <Field label="ปลายทาง">
          <Select value={ppType} onChange={(e) => setPpType(e.target.value)}>
            {PP_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="เลขพร้อมเพย์">
          <TextInput value={ppId} onChange={(e) => setPpId(e.target.value)} placeholder="081-234-5678" />
        </Field>
        {ppErr ? (
          <p className="mt-1 text-xs text-warn">{ppErr}</p>
        ) : (
          <>
            <button
              type="button"
              onClick={showPreview}
              className="mt-2 rounded-lg bg-raised px-3 py-1.5 text-sm text-ink"
            >
              ทดสอบ — สร้าง QR 1 บาท
            </button>
            <p className="mt-1 text-xs text-warn">
              🚨 <b>สแกนด้วยแอปธนาคารจริงหนึ่งครั้ง แล้วอ่านชื่อบัญชีปลายทางด้วยตา</b> —
              เลขผิดจะไม่มีอะไรในระบบฟ้องเลย เงินจะเข้าบัญชีคนอื่นเงียบ ๆ
            </p>
          </>
        )}
        {preview && (
          <div className="mt-3 w-48 bg-white p-3" dangerouslySetInnerHTML={{ __html: preview }} />
        )}
      </SettingsCard>

      {/**
        * 🐛 **B-3 — บั๊กที่ทำให้ปุ่มลงบัญชีรายวันกดยังไงก็ไม่ผ่าน (D96)**
        *    `postDayAction` อ่าน `bar_revenue_account` ก่อน ไม่มีก็ตอบว่า
        *    *"ไปตั้งที่แท็บ ตั้งค่าบาร์ ก่อน"* — **แต่แท็บนี้ไม่เคยมีช่องนั้นเลย**
        *    server action รับค่าได้ · `data.ts` อ่านได้ · CHECK whitelist อนุญาตแล้ว
        *    ขาดแค่ช่องกรอกบนจอ ⇒ ยอดขายบาร์เข้าบัญชีไม่ได้เลยตั้งแต่วันแรก
        *    (ตระกูล D93-B1 `sales_revenue_entity` เป๊ะ · D74/D77)
        *
        * 🚨 การ์ดนี้หายไปทั้งใบเมื่อไม่ได้ซื้อโมดูลบัญชี — **บาร์ต้องขายแยกได้** (แผนข้อ 8)
        */}
      {data.hasAccounting && (
        <SettingsCard title="ลงบัญชียอดขายบาร์">
          <Field label="บัญชีที่รายได้บาร์เข้า (โอน/QR)">
            <Select value={revenueAccount} onChange={(e) => setRevenueAccount(e.target.value)}>
              <option value="">— ยังไม่ได้ตั้ง —</option>
              {data.bankAccounts.map((b) => (
                <option key={b.name} value={b.name}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
          {data.bankAccounts.length === 0 && (
            <p className="mt-1 text-xs text-warn">
              ยังไม่มีบัญชีเงินในระบบ — ไปเพิ่มที่ <b>บัญชี → บัญชี &amp; เงินสด</b> ก่อน
            </p>
          )}

          {/* D116 — เงินสดเก็บหมุนในร้าน ไม่ได้ฝากธนาคาร → ลงบัญชีแยกได้ */}
          <Field
            label="บัญชีที่ยอดเงินสดเข้า"
            help="ถ้าเงินสดเก็บไว้หมุนในร้าน ให้เลือกบัญชีเงินสด (เช่น เงินสดในร้าน) — ยอดในบัญชีธนาคารของแอปจะตรงกับเงินที่เข้าธนาคารจริง"
          >
            <Select value={cashAccount} onChange={(e) => setCashAccount(e.target.value)}>
              <option value="">— ใช้บัญชีเดียวกับข้างบน —</option>
              {data.bankAccounts.map((b) => (
                <option key={b.name} value={b.name}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>

          <Field
            label="หมวดรายรับ"
            help={
              <>
                ไม่กรอก = ใช้ <b>รายได้บาร์</b> · บิลบัญชีจะถูกสร้าง <b>1 ใบต่อ 1 วิธีรับเงินต่อวัน</b>
                (เงินสด กับ โอน/QR แยกใบ)
              </>
            }
          >
            <SuggestInput
              value={incomeCat}
              onChange={setIncomeCat}
              options={INCOME_CATS}
              placeholder="รายได้บาร์"
              listId="bar-income-cat"
            />
          </Field>
        </SettingsCard>
      )}
    </div>
  );

  // ── หัวข้อ 3: รูปแบบบิล ───────────────────────────────────────────────────
  const receiptBody = <ReceiptLayoutCard boot={data} value={layout} onChange={setLayout} />;

  // ── หัวข้อ 4: เมนูและสต็อก (บันทึกแยกทีละการ์ด) ────────────────────────────
  // D127 — เหล้าประจำบ้าน · ชุดตกแต่ง · ใช้บ่อย · ต้องตั้งกิจการก่อน (ของผูกกิจการ)
  const quickBody = entityId ? (
    <div className="space-y-4">
      <QuickPickSettings boot={data} onReload={onReload} />
      {/* D129 — หมวดการใช้ของห้องทดลอง */}
      <LabCategoriesCard boot={data} />
    </div>
  ) : (
    <p className="text-xs text-faint">
      ไม่รู้ว่าหน้านี้เป็นของกิจการไหน — รีเฟรชหน้านี้ก่อน
    </p>
  );

  return (
    <SettingsShell
      intro={
        // ปุ่มนี้อยู่เหนือทุกหัวข้อ — บันทึกค่าของหัวข้อ ทั่วไป · รับเงิน · รูปแบบบิล ทีเดียว (ไม่รวมการ์ดใน เมนูและสต็อก)
        <div className="rounded-lg border border-line bg-card p-3 sm:p-4">
          <Button
            type="button"
            disabled={busy || !data.canConfig}
            onClick={save}
            tone="primary"
          >
            บันทึกการตั้งค่า
          </Button>
          <p className="mt-1 text-xs text-muted">
            ปุ่มนี้บันทึกหัวข้อ <b>ทั่วไป · รับเงิน · รูปแบบบิล</b> พร้อมกัน — การ์ดในหัวข้อ <b>เมนูและสต็อก</b> มีปุ่มบันทึกของตัวเอง
          </p>
          <MissingHint checks={[{ ok: data.canConfig, label: "สิทธิ์ตั้งค่าบาร์" }]} />
        </div>
      }
      sections={[
        { key: "general", label: "ทั่วไป", body: generalBody },
        { key: "money", label: "รับเงิน", body: moneyBody },
        { key: "receipt", label: "รูปแบบบิล", body: receiptBody },
        { key: "quick", label: "เมนูและสต็อก", body: quickBody },
      ]}
    />
  );
}

