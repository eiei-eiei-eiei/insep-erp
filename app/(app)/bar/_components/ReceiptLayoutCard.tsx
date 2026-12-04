"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { BarBoot } from "../data";
import {
  BLOCK_LABEL,
  TEXT_BLOCKS,
  TOKENS,
  defaultLayout,
  filledButOff,
  moveBlock,
  resolveLayout,
  legalNameLine,
  shopNameOf,
  type BlockKey,
  type PaperWidth,
  type ReceiptLayout,
  type TextBlock,
} from "@/lib/bar/layout";
import { buildReceipt } from "@/lib/bar/receipt";
import { barTotals } from "@/lib/bar/totals";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { Field, Help, TextInput, Select, useConfirm } from "@/lib/shared/ui";
import { SettingsCard } from "@/lib/shared/settings";
import { LogoField } from "../../_components/LogoField";

/** ตัวอย่างที่ใช้พรีวิว — ★ ตั้งใจให้มีครบทุกอย่างที่บล็อกต่าง ๆ ต้องใช้ */
const SAMPLE_LINES = [
  { menuId: "x1", menuName: "Negroni", qty: 2, price: 260, lineDiscount: 52, lineDiscountPct: 10 },
  { menuId: "x2", menuName: "ถั่วทอด", qty: 1, price: 80, isComp: true },
];

type PreviewKind = "unpaid" | "paid" | "receipt";

const PREVIEW_LABEL: Record<PreviewKind, string> = {
  unpaid: "ใบแจ้งรายการ (มี QR)",
  paid: "หลังจ่ายแล้ว",
  receipt: "ใบเสร็จ / ใบกำกับอย่างย่อ",
};

/**
 * รูปแบบบิล (D96 เฟส G)
 *
 * ── 🚨 พรีวิวต้องเรนเดอร์ด้วย `receiptHtml()` ตัวเดียวกับที่พิมพ์จริง ───────────
 * ห้ามวาดจำลอง — **พรีวิวที่ไม่ตรงกระดาษแย่กว่าไม่มีพรีวิว** เพราะผู้ใช้จะเชื่อมัน
 * แล้วไปรู้ตอนพิมพ์ออกมาเป็นม้วน
 *
 * ── 🚨 บรรทัดที่กฎหมายบังคับ = สวิตช์เทาพร้อมเหตุผล ไม่ใช่ซ่อนสวิตช์ ─────────
 * ซ่อนไปเลยแล้วผู้ใช้จะหาไม่เจอและไม่รู้ว่าทำไม (D86: ปุ่มเทาดีกว่าซ่อนปุ่ม)
 */
export function ReceiptLayoutCard({
  boot,
  value,
  onChange,
}: {
  boot: BarBoot;
  value: ReceiptLayout;
  onChange: (v: ReceiptLayout) => void;
}) {
  const df = useDateFmt();
  const { confirmNode, ask } = useConfirm();
  const [kind, setKind] = useState<PreviewKind>("receipt");
  const [html, setHtml] = useState("");
  const [css, setCss] = useState("");

  const isVat = Boolean(boot.seller?.isVat);
  const L = useMemo(() => resolveLayout(value, { isVat }), [value, isVat]);
  const offButFilled = filledButOff(value, L);
  /**
   * ชื่อทะเบียนที่จะถูกพิมพ์กำกับใต้ชื่อร้าน — `null` = ไม่มี
   * 🚨 ตัดสินด้วย `legalNameLine()` ตัวเดียวกับกระดาษ **ห้ามเขียนเงื่อนไขซ้ำที่นี่**
   *    ไม่งั้นคำอธิบายบนจอกับสิ่งที่พิมพ์จริงหลุดจากกันได้ (ตระกูล D91/0059)
   */
  const legalHint = legalNameLine({
    shopName: shopNameOf(value.shopName, boot.seller?.name ?? ""),
    sellerName: boot.seller?.name ?? "",
    isVat,
  });

  const set = (patch: Partial<ReceiptLayout>) => onChange({ ...value, ...patch });
  const toggle = (k: BlockKey) => {
    const off = new Set(L.order.filter((x) => !L.on(x)));
    if (off.has(k)) off.delete(k);
    else off.add(k);
    set({ off: [...off] });
  };
  /**
   * คืนผังกลับเป็นค่าเริ่มต้นทั้งก้อน
   * 🚨 **ถามก่อนเสมอ** — ล้างชื่อร้าน/ข้อความหัว-ท้าย/ลิงก์โลโก้ที่พิมพ์ไว้ทิ้งหมด
   * 🪤 ใช้ `useConfirm()` ไม่ใช่ `window.confirm()` — เบราว์เซอร์บล็อกแล้วคืน false
   *    เงียบ ๆ จนปุ่มกลายเป็นปุ่มที่กดแล้วไม่มีอะไรเกิดขึ้น (บั๊กที่เจอใน D96 ภาค 2)
   * ★ ยังไม่เขียนลง DB จนกว่าจะกด "บันทึกการตั้งค่า" — บอกไว้บนป๊อปอัพด้วย
   */
  async function resetAll() {
    const ok = await ask({
      title: "คืนค่าเริ่มต้นรูปแบบบิล?",
      detail:
        "ชื่อร้านและข้อความที่พิมพ์ไว้จะหายไปด้วย\n" +
        "ยังไม่บันทึกจนกว่าจะกด “บันทึกการตั้งค่า”",
      confirmText: "คืนค่าเริ่มต้น",
    });
    if (ok) onChange(defaultLayout());
  }

  /**
   * แทรกตัวแปรต่อท้ายข้อความ แล้ว **คืนเคอร์เซอร์ไปท้ายช่อง**
   *
   * 🐛 เจอบนจอตอนเทสเฟส G: ไม่คืนโฟกัสเอง แต่เบราว์เซอร์คืนให้หลัง re-render
   *    โดยเคอร์เซอร์ไปอยู่ **ตำแหน่ง 0** ⇒ พิมพ์ต่อแล้วตัวอักษรไปแทรกหัวช่อง
   *    ("ขอบคุณ" + แทรก {ชื่อร้าน} + " แล้วพบกันใหม่" ได้ " แล้วพบกันใหม่ขอบคุณ{ชื่อร้าน}")
   * 🚨 ข้อความนี้ถูกพิมพ์ลงบิลจริงทุกใบ — เพี้ยนแล้วเสียทั้งม้วนกว่าจะมีคนสังเกต
   */
  const boxes = useRef<Partial<Record<TextBlock, HTMLDivElement | null>>>({});
  const insertToken = (field: TextBlock, t: string) => {
    const next = `${value[field] ?? ""}{${t}}`;
    set({ [field]: next } as Partial<ReceiptLayout>);
    requestAnimationFrame(() => {
      const el = boxes.current[field]?.querySelector("input");
      if (!el) return;
      el.focus();
      el.setSelectionRange(next.length, next.length);
    });
  };

  // ── พรีวิว — เรนเดอร์ใหม่ทุกครั้งที่ผังเปลี่ยน
  useEffect(() => {
    let alive = true;
    void (async () => {
      const { receiptHtml, receiptCss, qrSvg } = await import("@/lib/bar/print80");
      const totals = barTotals(SAMPLE_LINES, { discount: 20 });
      const doc = buildReceipt({
        status: kind === "unpaid" ? "เปิดอยู่" : "ปกติ",
        saleNo: "B260913-001",
        rcptNo: kind === "receipt" ? "BR260913-001" : null,
        wantReceipt: kind === "receipt",
        lines: SAMPLE_LINES,
        totals,
        seller: boot.seller ?? { name: "ชื่อร้านของคุณ" },
        buyer: { name: "คุณลูกค้า (ตัวอย่าง)", taxId: "0105558123456" },
        closedAt: kind === "unpaid" ? null : "2026-09-13T23:50:00+07:00",
        printedAt: "2026-09-13T23:51:00+07:00",
        // D161 เฟส 3 — พรีวิวใช้รูปแบบเอกสารของกิจการจริง (ตัวเดียวกับกระดาษ)
        dateFormat: df.docFmt,
        // 🚨 QR ยังตัดสินที่ `receipt.ts` จุดเดียว — พรีวิวส่ง payload ปลอมมาก็ถูกทิ้ง
        //    ถ้าเอกสารนั้นไม่ควรมี QR (ใบที่จ่ายแล้ว)
        qrPayload: "00020101021129370016A000000677010111011300660000000005802TH530376463047A9E",
        discountLabel: "10%",
        layout: value,
        channel: "บูธ Craft Fest",
      });
      const markup = doc.hasQr && doc.qrPayload ? await qrSvg(doc.qrPayload) : null;
      if (!alive) return;
      setHtml(receiptHtml(doc, markup));
      setCss(receiptCss(L.paper, L.fontLarge));
    })();
    return () => {
      alive = false;
    };
  }, [value, kind, boot.seller, L.paper, L.fontLarge, df.docFmt]);

  return (
    <SettingsCard title="รูปแบบบิล">
      {confirmNode}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        {/* ───────── ซ้าย: ตัวตั้งค่า ───────── */}
        <div>
          {/**
            * 🚨 **ชื่อร้านกรอกเอง ไม่ใช่ชื่อกิจการ** — ชื่อกิจการเป็นชื่อทางทะเบียน
            *    ที่ลูกค้าหน้าบาร์ไม่รู้จัก · ปล่อยว่าง = ใช้ชื่อกิจการไปก่อน
            *    (กระดาษต้องมีชื่อร้านเสมอ จึงไม่ปล่อยให้ว่างจริง ๆ ได้)
            */}
          <Field label="ชื่อร้านบนหัวบิล">
            <TextInput
              value={value.shopName ?? ""}
              onChange={(e) => set({ shopName: e.target.value })}
              placeholder={boot.seller?.name ?? "ชื่อร้านของคุณ"}
            />
          </Field>
          <p className="mb-3 mt-1 text-xs text-faint">
            ★ <b>คนละตัวกับชื่อกิจการ</b> — ปล่อยว่างจะใช้ชื่อกิจการ (
            <b>{boot.seller?.name ?? "ยังไม่ได้ตั้งกิจการ"}</b>)
            {legalHint && (
              <>
                <br />
                🚨 กิจการนี้จด VAT — ใบกำกับภาษีอย่างย่อต้องมีชื่อผู้ประกอบการตามทะเบียน
                ระบบจึงพิมพ์ <b>{legalHint}</b> เป็นบรรทัดเล็กใต้ชื่อร้านให้เอง
              </>
            )}
          </p>

          <div className="mb-3 flex flex-wrap items-end gap-3">
            <Field label="ขนาดกระดาษ">
              <Select
                value={String(L.paper)}
                onChange={(e) => set({ paper: Number(e.target.value) as PaperWidth })}
              >
                <option value="80">80 มม. (มาตรฐาน)</option>
                <option value="58">58 มม. (เครื่องพกพา)</option>
              </Select>
            </Field>
            <label className="flex items-center gap-2 pb-2 text-sm text-ink">
              <input
                type="checkbox"
                checked={L.fontLarge}
                onChange={(e) => set({ fontLarge: e.target.checked })}
              />
              ตัวหนังสือใหญ่
            </label>
          </div>

          <div className="mb-1 text-sm font-medium text-muted">
            บล็อกบนกระดาษ — ▲▼ เรียงลำดับ · ติ๊กเพื่อเปิด/ปิด
          </div>
          <div className="rounded-lg border border-line">
            {L.order.map((k, i) => {
              const locked = L.locked(k);
              return (
                <div
                  key={k}
                  className="flex items-center gap-2 border-b border-line-soft px-2 py-1 text-sm last:border-0"
                >
                  <input
                    type="checkbox"
                    checked={L.on(k)}
                    disabled={locked}
                    onChange={() => toggle(k)}
                  />
                  <span className={`flex-1 ${L.on(k) ? "text-ink" : "text-faint"}`}>
                    {BLOCK_LABEL[k]}
{/*
                      * 🚨 ปิดไม่ได้ต้องบอกว่าทำไม — เทาเฉย ๆ = ผู้ใช้นึกว่าระบบพัง (D83)
                      * 🚨 **ห้ามแต่งประโยคที่นี่** ต้องถาม `L.lockReason()` เสมอ
                      *    เหตุผลขึ้นกับว่า *ชุดไหน* เป็นคนล็อก ไม่ใช่ว่ากิจการจด VAT ไหม
                      *    (เคยเขียนเป็น `isVat ? … : …` แล้วชื่อร้านขึ้นว่า "ใบกำกับภาษีต้องมี"
                      *     ทั้งที่มันถูกล็อกด้วย ALWAYS_ON — ตระกูล D91/0059)
                      */}
                    {L.lockReason(k) && (
                      <span className="ml-2 text-xs text-warn">{L.lockReason(k)}</span>
                    )}
                    {k === "logo" && !L.logoUrl && (
                      <span className="ml-2 text-xs text-faint">
                        {boot.seller?.logoUrl ? "ใช้โลโก้ของกิจการ (เปลี่ยนได้ที่ช่องด้านล่าง)" : "ยังไม่มีโลโก้ (ช่องด้านล่าง)"}
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    aria-label="เลื่อนขึ้น"
                    disabled={i === 0}
                    onClick={() => set({ order: moveBlock(L.order, k, -1) })}
                    className="grid h-7 w-7 place-items-center rounded text-muted hover:bg-raised hover:text-ink disabled:opacity-30"
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    aria-label="เลื่อนลง"
                    disabled={i === L.order.length - 1}
                    onClick={() => set({ order: moveBlock(L.order, k, 1) })}
                    className="grid h-7 w-7 place-items-center rounded text-muted hover:bg-raised hover:text-ink disabled:opacity-30"
                  >
                    ▼
                  </button>
                </div>
              );
            })}
          </div>

          {/**
            * โลโก้บนบิลบาร์ (D205) — ใส่ของบาร์เองได้ (เช่นแบบขาวดำสำหรับกระดาษความร้อน)
            * ไม่ใส่ = ใช้โลโก้ของกิจการ (ตั้งค่า → กิจการ) · 🔁 เดิมห้ามยืมเพราะโลโก้เคยเป็นของทั้ง tenant
            *   (บิลบาร์ EID02 จะขึ้นโลโก้โรงกลั่น) — ตอนนี้โลโก้เป็นต่อกิจการ = ของผู้ขายบิลนี้จริง
            * ★ อัปโหลดแล้วยังไม่บันทึก — กด บันทึกการตั้งค่า ของแท็บนี้ (ไฟล์เก่าถูกเก็บกวาดตอนนั้น)
            */}
          <div className="mt-3">
            <LogoField
              label="โลโก้บนบิลบาร์"
              help={<>ไม่ใส่ = ใช้โลโก้ของกิจการ (ตั้งค่า → กิจการ) · ใส่ตรงนี้เมื่ออยากได้แบบเฉพาะบิล เช่นขาวดำ</>}
              value={value.logoUrl ?? ""}
              onChange={(url) => set({ logoUrl: url })}
              purpose="bar"
              entityId={boot.entityId}
              emptyText={boot.seller?.logoUrl ? "ใช้โลโก้ของกิจการ" : "ไม่มีโลโก้"}
            />
            <p className="mt-1 text-xs text-faint">
              🚨 กระดาษความร้อนพิมพ์ <b>ขาวดำล้วน 203dpi</b> — ภาพสีเทาจะออกมาเป็นด่าง
              ใช้โลโก้ที่เป็นเส้นทึบคอนทราสต์สูง แล้ว<b>พิมพ์จริงดูหนึ่งใบ</b>ก่อนใช้งาน
            </p>
          </div>

          {TEXT_BLOCKS.map((f) => (
            <div
              key={f}
              className="mt-3"
              ref={(el) => {
                boxes.current[f] = el;
              }}
            >
              <Field label={f === "headText" ? "ข้อความหัวบิล" : "ข้อความท้ายบิล"}>
                <TextInput
                  value={value[f] ?? ""}
                  onChange={(e) => set({ [f]: e.target.value } as Partial<ReceiptLayout>)}
                  placeholder={f === "headText" ? "ยินดีต้อนรับ" : "ขอบคุณครับ แล้วพบกันใหม่"}
                />
              </Field>
              {/* 🚨 ชุดปิด · กดปุ่มแทรกอย่างเดียว — ห้ามให้พิมพ์ชื่อตัวแปรเอง
                  ไม่งั้นกลายเป็นภาษาสูตรที่ห้ามทำ (D67/D70) */}
              <div className="mt-1 flex flex-wrap items-center gap-1 text-xs text-muted">
                แทรก:
                {TOKENS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => insertToken(f, t)}
                    className="rounded border border-line px-1.5 py-0.5 text-muted hover:text-ink"
                  >
                    {t}
                  </button>
                ))}
              </div>
              {/* 🚨 กรอกไว้แต่บล็อกปิดอยู่ = ไม่ขึ้นบนกระดาษ ต้องบอกว่าทำไม (D92) */}
              {offButFilled.includes(f) && (
                <p className="mt-1 text-xs text-warn">
                  ⚠ ยังไม่ขึ้นบนบิล — บล็อก <b>{BLOCK_LABEL[f]}</b> ปิดอยู่ ติ๊กเปิดในรายการด้านบนก่อน
                </p>
              )}
            </div>
          ))}

          {/* ★ วางไว้ท้ายสุดของคอลัมน์ตั้งค่า — ปุ่มล้างค่าไม่ควรอยู่ใกล้ปุ่มที่กดบ่อย */}
          <div className="mt-4 flex items-center gap-1.5">
            <button
              type="button"
              onClick={resetAll}
              className="rounded-lg border border-line bg-card px-3 py-1.5 text-sm text-ink hover:bg-raised"
            >
              คืนค่าเริ่มต้น
            </button>
            <Help>
              คืนทุกอย่างในการ์ดนี้กลับเป็นค่าเริ่มต้น — ยังไม่มีผลจนกว่าจะกด
              <b> บันทึกการตั้งค่า</b>
            </Help>
          </div>
        </div>

        {/* ───────── ขวา: พรีวิวขนาดเท่ากระดาษจริง ───────── */}
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            {(Object.keys(PREVIEW_LABEL) as PreviewKind[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKind(k)}
                className={`rounded-lg px-2 py-1 text-xs ${
                  kind === k ? "bg-brand text-on-brand" : "bg-raised text-muted"
                }`}
              >
                {PREVIEW_LABEL[k]}
              </button>
            ))}
          </div>
          {/* ★ ใส่ใน iframe เพื่อให้ CSS ของกระดาษไม่ชนกับ CSS ของแอป
              และความกว้างเป็นมิลลิเมตรจริงเหมือนตอนพิมพ์ */}
          <iframe
            title="ตัวอย่างบิล"
            className="h-[520px] w-full rounded-lg border border-line bg-white"
            srcDoc={`<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><style>${css}</style></head><body>${html}</body></html>`}
          />
          <p className="mt-1 text-xs text-faint">
            ตัวอย่างนี้เรนเดอร์ด้วย<b>ตัวเดียวกับที่พิมพ์จริง</b> — ที่เห็นคือที่จะได้บนกระดาษ
            {isVat && <> · กิจการนี้จด VAT จึงมีบรรทัดที่ปิดไม่ได้</>}
          </p>
        </div>
      </div>
    </SettingsCard>
  );
}
