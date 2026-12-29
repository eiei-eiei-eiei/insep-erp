"use client";

/**
 * ชิ้นส่วนของหน้าขายบาร์ที่จอคอมกับมือถือใช้ร่วมกัน (D247 — แยกออกจาก PosTab.tsx)
 */
import { useEffect, useState } from "react";
import { DEFAULT_PAY_METHOD, PAY_METHODS, wantsQr } from "@/lib/bar/payMethods";
import type { BarBoot, BarOpenSale } from "../data";
import type { CartLine } from "@/lib/bar/types";
import { lineAmount, type BarTotals } from "@/lib/bar/totals";
import { cashChange, NOTES } from "@/lib/bar/cash";
import { menuMode, cleanRecipe, blankRecipeRow, type RecipeDraftRow } from "@/lib/bar/recipe";
import type { DiscountInput } from "@/lib/bar/discount";
import { customerLabel } from "@/lib/bar/customerName";
import { recipeLines, refsOf } from "@/lib/bar/houseSlot";
import { trayRowActions, type TrayActionKey } from "@/lib/bar/rowActions";
import type { TaxInvoiceRecord } from "@/lib/bar/taxInvoice";
import { TextBtn, TextInput, NumBox, Select, Combobox, MissingHint, Modal, ModalCancel, fmt, SuggestInput } from "@/lib/shared/ui";
import { IconPrint, IconTrash, IconMoney, IconCheck, IconPlus } from "@/lib/shared/icons";
import { ListCard } from "@/lib/shared/listCard";
import { usePhone } from "@/lib/shared/usePhone";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { Button } from "@/lib/shared/page";
import type { saveMenuAction } from "../actions";
import { RecipeEditor } from "./RecipeEditor";

// D116 — เหลือ เงินสด · โอน/QR (ไม่รับบัตร · โอนกับ QR เคยทำงานเหมือนกันทุกอย่าง)
const METHODS: readonly string[] = PAY_METHODS;

export function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className="flex items-center">
      <span className={`flex-1 ${bold ? "font-medium text-ink" : "text-muted"}`}>{label}</span>
      <span className={bold ? "font-bold text-ink" : "text-ink"}>{value}</span>
    </div>
  );
}

/**
 * แถวในถาด
 *
 * 🐛 เดิมเป็น `[ช่องตัวเลข] ชื่อเมนู [ช่องตัวเลข] ☐แถม [ยอด]` — **ช่องตัวเลขเปล่า 2 ช่อง
 *    ติดกันโดยไม่มีป้ายบอกว่าอันไหนคืออะไร** (มีแค่ `title=` ที่บนทัชสกรีนไม่มีทางเห็น)
 *    ผู้ใช้บอกตรง ๆ ว่า "งงไปหมด"
 *
 * ⇒ แถวหลักเหลือ **− จำนวน + · ชื่อ · ยอด · ⋯**
 *   ส่วนลด/แถม ย้ายไปหลัง ⋯ (ใช้ไม่กี่ครั้งต่อคืน ไม่ควรกินที่ทุกบรรทัดตลอดเวลา)
 * 🚨 แต่ **ต้องเหลือร่องรอยบนแถวที่ยุบแล้ว** — ลดไว้แล้วมองไม่เห็นจะปิดบิลผิดยอด
 *    (ค่าที่มีผลจริงต้องมองเห็นเสมอ — ตระกูล D80)
 */
export function TrayRow({
  line, pct, canWrite, hint, onBump, onQty, onPatch, onDrop,
}: {
  /** บรรทัดที่ผ่าน `resolveLines()` แล้ว — `lineDiscount` เป็นบาทเสมอ */
  line: CartLine;
  canWrite: boolean;
  /** แถวแรก — ใบ้ให้เห็นว่าปัดได้ (ครั้งเดียวต่อเครื่อง) */
  hint: boolean;
  /** % ที่ผู้ใช้กรอกไว้ (ถ้ามี) — มาจากของดิบในถาด ไม่ใช่จากบรรทัดที่คิดแล้ว */
  pct: number | null;
  onBump: (by: number) => void;
  onQty: (v: number) => void;
  onPatch: (patch: Partial<CartLine>) => void;
  onDrop: () => void;
}) {
  const [open, setOpen] = useState(false);
  const disc = line.lineDiscount ?? 0;
  const mode: "baht" | "pct" = pct != null ? "pct" : "baht";
  const phone = usePhone();
  const stepper = (
    <div className="flex shrink-0 items-center rounded-lg bg-card">
      <TextBtn tone="inherit"
        type="button"
        onClick={() => onBump(-1)}
        aria-label="ลดจำนวน"
        className="grid h-8 w-8 place-items-center rounded-l-lg text-muted hover:bg-raised hover:text-ink"
      >
        −
      </TextBtn>
      <span className="w-7 text-center tabular-nums text-ink">{line.qty}</span>
      <TextBtn tone="inherit"
        type="button"
        onClick={() => onBump(1)}
        aria-label="เพิ่มจำนวน"
        className="grid h-8 w-8 place-items-center rounded-r-lg text-muted hover:bg-raised hover:text-ink"
      >
        ＋
      </TextBtn>
    </div>
  );
  /* ร่องรอยของสิ่งที่ซ่อนอยู่หลัง ⋯ / หลังการปัด */
  const marks = (
    <>
      {line.isComp && <span className="ml-1 text-xs font-normal text-muted">· แถม</span>}
      {!line.isComp && disc > 0 && (
        <span className="ml-1 text-xs font-normal text-warn">
          · ลด {pct != null ? `${pct}% (${fmt(disc)})` : fmt(disc)}
        </span>
      )}
    </>
  );
  // D244 — มือถือ: ปัด = ส่วนลด · แถม · เอาออก (ลิสต์เดียวกับ ⋮ · lib/bar/rowActions)
  const does: Record<TrayActionKey, { icon: React.ReactNode; onClick: () => void }> = {
    discount: { icon: <IconMoney size={16} />, onClick: () => setOpen(true) },
    comp: { icon: <IconCheck size={16} />, onClick: () => onPatch({ isComp: !line.isComp }) },
    drop: { icon: <IconTrash size={16} />, onClick: onDrop },
  };

  const panel = open && (
    <div className="mt-1 flex flex-wrap items-center gap-2 rounded bg-card px-2 py-1.5 text-xs">
      <span className="text-muted">จำนวน</span>
      <div className="w-16">
        <NumBox value={line.qty} onChange={(v) => v !== "" && onQty(v)} />
      </div>
      <span className="text-muted">ส่วนลด</span>
      <div className="w-24">
        {/* 🚨 ช่องเดียวสองความหมาย — ค่าที่กรอกต้องสลับตามหน่วยที่เลือก
            ไม่งั้นเปลี่ยนจาก "50 บาท" เป็นโหมด % แล้วกลายเป็น "ลด 50%" เงียบ ๆ */}
        <NumBox
          value={mode === "pct" ? (pct ?? 0) : disc}
          onChange={(v) => {
            const n = v === "" ? 0 : Math.max(0, v);
            if (mode === "pct") onPatch({ lineDiscountPct: n || null });
            else onPatch({ lineDiscount: n, lineDiscountPct: null });
          }}
          blankZero
        />
      </div>
      <div className="flex overflow-hidden rounded border border-line">
        {(["baht", "pct"] as const).map((m) => (
          <TextBtn tone="inherit"
            key={m}
            type="button"
            onClick={() =>
              m === "pct"
                ? onPatch({ lineDiscountPct: pct ?? 0, lineDiscount: 0 })
                : onPatch({ lineDiscountPct: null, lineDiscount: disc })
            }
            className={`px-2 py-1 ${mode === m ? "bg-brand text-on-brand" : "text-muted"}`}
          >
            {m === "baht" ? "บาท" : "%"}
          </TextBtn>
        ))}
      </div>
      <label className="flex items-center gap-1 text-muted">
        <input
          type="checkbox"
          checked={Boolean(line.isComp)}
          onChange={(e) => onPatch({ isComp: e.target.checked })}
        />
        แถม (ยอด 0 แต่ต้นทุนยังนับ)
      </label>
      <Button
        type="button"
        onClick={onDrop}
        tone="danger" className="ml-auto"
      >
        <IconTrash size={13} /> เอาออก
      </Button>
    </div>
  );

  if (phone) {
    return (
      <div className="mb-1.5 last:mb-0">
        <ListCard
          hint={hint}
          title={
            <div className="flex items-center gap-2">
              {stepper}
              <div className="min-w-0 break-words">
                {line.menuName}
                <div className="tnum">{fmt(lineAmount(line))}{marks}</div>
              </div>
            </div>
          }
          menuTitle={line.menuName}
          onOpen={canWrite ? () => setOpen((v) => !v) : undefined}
          openLabel={`ปรับส่วนลด / ของแถม ${line.menuName}`}
          actions={trayRowActions(line, canWrite).map((a) => ({ ...a, ...does[a.key] }))}
          below={panel}
        />
      </div>
    );
  }

  return (
    <div className="border-b border-line/50 py-1 last:border-0">
      <div className="flex items-center gap-2 text-sm">
        {stepper}
        <span className="flex-1 text-ink">
          {line.menuName}
          {marks}
        </span>
        <span className="w-16 text-right text-ink">{fmt(lineAmount(line))}</span>
        <TextBtn tone="inherit"
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-label="ปรับส่วนลด / ของแถม"
          className="grid h-8 w-7 place-items-center rounded text-muted hover:bg-raised hover:text-ink"
        >
          ⋯
        </TextBtn>
      </div>

      {panel}
    </div>
  );
}

/**
 * จอเก็บเงิน — เรียงตามลำดับที่เกิดจริงหน้าเคาน์เตอร์
 * ส่วนลด → วิธีรับเงิน → QR/พิมพ์ → ยืนยัน
 *
 * ★ แยกออกมาเป็นจอของตัวเองเพราะ 95% ของเวลาผู้ใช้กำลัง *สั่งของ* ไม่ใช่ *เก็บเงิน*
 *   ปุ่มพวกนี้เคยกองอยู่ใต้ตะกร้าตลอดเวลาจนหาปุ่มที่ใช้บ่อยไม่เจอ
 */
export function PayScreen({
  boot, booth, sale, waiting, syncing, stuck, onSync, totals, disc, discountBahtValue, onDiscount, ppError, ppPayload,
  busy, onPrintBill, onClose, onConfirm, dayChoice,
}: {
  boot: BarBoot;
  booth: boolean;
  sale: BarOpenSale | null;
  /** รายการที่ยังรอส่งเข้าบิล */
  waiting: number;
  /** ส่งเข้าบิลไปแล้วแต่จอยังโหลดบิลล่าสุดไม่เสร็จ (D247) */
  syncing: boolean;
  /** โหลดบิลล่าสุดอีกครั้ง — เน็ตหลุดตอนโหลดแล้วต้องมีทางไปต่อ ไม่ใช่ค้างที่ "กำลังโหลด" */
  onSync: () => void;
  /**
   * 🚨 ของที่ยังค้างในถาดต้องขวางการปิดบิล — ไม่ใช่ปิดไปเงียบ ๆ
   *    ผู้ใช้ยกประเด็นนี้เอง: *ปุ่มที่ต้องกดเป็นกิจวัตรคือปุ่มที่วันหนึ่งจะลืมกด* (D91)
   *    ลืมกด "ส่งเข้าบิล" แล้วปิดบิล = ของที่ชงไปแล้วหายทั้งจากบิลและจากสต็อก
   */
  stuck: boolean;
  totals: BarTotals;
  /** ส่วนลดท้ายบิลที่ผู้ใช้กรอก (บาท หรือ %) */
  disc: DiscountInput;
  /** ค่าเดียวกันที่แปลงเป็นบาทแล้ว — ไว้โชว์กำกับตอนกรอกเป็น % */
  discountBahtValue: number;
  onDiscount: (v: DiscountInput) => void;
  ppError: string | null;
  ppPayload: string | null;
  busy: boolean;
  onPrintBill: (method: string) => void;
  onClose: () => void;
  /** `businessDate` = วันขายที่ผู้ใช้เลือก (เฉพาะบิลข้ามวัน) · null = ให้ server คิดเป็นวันนี้ */
  onConfirm: (method: string, businessDate: string | null) => void;
  /** D163 — บิลเปิดตั้งแต่วันขายก่อน ต้องเลือกว่าลงยอดวันไหน · null = ไม่ต้องถาม */
  dayChoice: { openDate: string; nowDate: string } | null;
}) {
  const df = useDateFmt();
  const [method, setMethod] = useState<string>(DEFAULT_PAY_METHOD);
  // 🚨 ไม่เลือกให้ก่อน — ต้องตัดสินใจเองทุกครั้ง (เหตุผลอยู่ที่ crossDayChoice)
  const [pickDay, setPickDay] = useState<string | null>(null);
  const [svg, setSvg] = useState<string | null>(null);
  const wantQr = wantsQr(method);
  const phone = usePhone();
  /** มือถือ — ส่วนลดท้ายบิลใช้ไม่กี่ครั้งต่อคืน ยุบไว้ให้ QR อยู่ในจอแรก (มีส่วนลดอยู่แล้ว = กางเสมอ) */
  const [discOpen, setDiscOpen] = useState(false);

  useEffect(() => {
    if (!wantQr || !ppPayload) {
      setSvg(null);
      return;
    }
    let alive = true;
    void import("@/lib/bar/print80").then(async (m) => {
      const s = await m.qrSvg(ppPayload);
      if (alive) setSvg(s);
    });
    return () => {
      alive = false;
    };
  }, [wantQr, ppPayload]);

  const discountRow = (
    <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
      <span className="flex-1 text-muted">ส่วนลดท้ายบิล</span>
      <div className="w-24">
        <NumBox
          value={disc.value || ""}
          onChange={(v) => onDiscount({ mode: disc.mode, value: v === "" ? 0 : Math.max(0, v) })}
          blankZero
        />
      </div>
      <div className="flex overflow-hidden rounded border border-line">
        {(["baht", "pct"] as const).map((m) => (
          <TextBtn tone="inherit"
            key={m}
            type="button"
            onClick={() => onDiscount({ mode: m, value: disc.value })}
            className={`px-2.5 py-1.5 ${disc.mode === m ? "bg-brand text-on-brand" : "text-muted"}`}
          >
            {m === "baht" ? "บาท" : "%"}
          </TextBtn>
        ))}
      </div>
      {/* ★ กรอกเป็น % ต้องเห็นว่าคิดเป็นเงินเท่าไร — ไม่งั้นตัดสินใจให้ส่วนลดไม่ได้
          🚨 ฐานคือยอด**หลัง**หักส่วนลดรายรายการแล้ว (golden B10) */}
      {disc.mode === "pct" && disc.value > 0 && (
        <span className="w-full text-right text-xs text-muted">
          = {fmt(discountBahtValue)} บาท (คิดจากยอดหลังหักส่วนลดรายรายการ)
        </span>
      )}
    </div>
  );

  /** บิลข้ามวันขาย (D163) — มือถืออยู่ใต้ยอดเงิน: อยู่ท้ายจอแล้วตกขอบ คนกดเห็นแค่ปุ่มเทาโดยไม่รู้ว่าขาดอะไร */
  const dayRow = dayChoice && (
    <>
      <div className="mb-3 rounded-lg bg-warn-bg p-3 text-sm">
        <p className="mb-2 text-warn">
          บิลนี้เปิดตั้งแต่วันขาย <b>{df.date(dayChoice.openDate)}</b> แต่ตอนนี้เป็นวันขาย{" "}
          <b>{df.date(dayChoice.nowDate)}</b> แล้ว — ยอดของบิลนี้เป็นของวันไหน?
        </p>
        <div className="grid grid-cols-2 gap-2">
          {[
            { d: dayChoice.openDate, hint: "วันที่เปิดบิล" },
            { d: dayChoice.nowDate, hint: "วันนี้" },
          ].map((o) => (
            <TextBtn tone="inherit"
              key={o.d}
              type="button"
              onClick={() => setPickDay(o.d)}
              className={`rounded-lg px-3 py-2 text-sm ${
                pickDay === o.d ? "bg-brand text-on-brand" : "border border-line bg-card text-ink"
              }`}
            >
              {df.date(o.d)}
              <span className="block text-xs opacity-80">{o.hint}</span>
            </TextBtn>
          ))}
        </div>
      </div>
      <MissingHint checks={[{ ok: Boolean(pickDay), label: "ลงยอดเข้าวันไหน" }]} />
    </>
  );

  return (
    // 🚨 จอรับเงิน — ไม่ส่ง onSubmit (Enter ห้ามปิดบิล) · กดพื้นหลังไม่ปิด (เหมือนเดิม) · Esc/✕ ปิดได้ (ยังไม่มีเงินถูกรับ)
    <Modal
      title={<>เก็บเงิน {booth ? "(บูธ)" : sale ? sale.tabName || sale.saleNo : ""}</>}
      onClose={onClose}
      busy={busy}
      size="md"
      backdropClose={false}
      footer={
        <>
          <ModalCancel onClick={onClose}>ปิด</ModalCancel>
          <TextBtn tone="inherit"
            type="button"
            disabled={busy || stuck || Boolean(dayChoice && !pickDay)}
            onClick={() => onConfirm(method, dayChoice ? pickDay : null)}
            className="flex items-center justify-center gap-2 rounded-lg bg-brand px-3 py-2.5 text-sm font-medium text-on-brand disabled:opacity-50 max-md:flex-1"
          >
            <IconCheck size={17} /> ยืนยันรับเงินแล้ว → {booth ? "ขายเลย" : "ปิดบิล"}
          </TextBtn>
        </>
      }
    >
      <div>
        {stuck && waiting === 0 && syncing && (
          <div role="status" className="mb-3 flex items-center gap-2 rounded-lg bg-raised px-3 py-2 text-sm text-muted">
            <span className="min-w-0 flex-1">กำลังโหลดรายการล่าสุดของบิล… เสร็จแล้วปุ่มยืนยันจะกดได้</span>
            <Button size="sm" onClick={onSync}>โหลดใหม่</Button>
          </div>
        )}
        {waiting > 0 && stuck && (
          <div className="mb-3 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">
            ยังมี <b>{waiting} รายการ</b> ที่ยังไม่ได้ส่งเข้าบิล — ปิดบิลตอนนี้รายการพวกนั้นจะหายไป
            <div className="mt-1 text-xs">
              ปิดจอนี้แล้วกด <b>ส่งเข้าบิล</b> ก่อน หรือเอารายการที่ค้างออกจากถาด
            </div>
          </div>
        )}

        <div className="mb-3 rounded-lg bg-raised p-3 text-center">
          <div className="text-xs text-muted">ยอดที่ต้องเก็บ</div>
          <div className="text-3xl font-bold text-ink">{fmt(totals.grandTotal)}</div>
        </div>

        {phone && dayRow && <div className="mb-3">{dayRow}</div>}
        {!phone && discountRow}

        <div className="mb-3">
          <div className="mb-1 text-sm text-muted">รับเงินด้วย</div>
          <div className="grid grid-cols-2 gap-2">
            {METHODS.map((m) => (
              <TextBtn tone="inherit"
                key={m}
                type="button"
                onClick={() => setMethod(m)}
                className={`rounded-lg px-3 py-2.5 text-sm ${
                  method === m ? "bg-brand text-on-brand" : "border border-line bg-card text-ink"
                }`}
              >
                {m}
              </TextBtn>
            ))}
          </div>
        </div>

        {wantQr && (
          <div className="mb-3 text-center">
            {ppError ? (
              <p className="text-xs text-warn">{ppError}</p>
            ) : (
              <>
                <div className="mx-auto w-56 bg-white p-3" dangerouslySetInnerHTML={{ __html: svg ?? "" }} />
                <p className="mt-1 text-xs text-muted">พร้อมเพย์ · ยอดถูกกำหนดไว้ในคิวอาร์แล้ว</p>
              </>
            )}
          </div>
        )}

        {phone && !wantQr && <CashChange total={totals.grandTotal} />}
        {phone && (discOpen || disc.value > 0 ? discountRow : (
          <TextBtn onClick={() => setDiscOpen(true)} className="mb-2 w-full text-left text-sm underline">ใส่ส่วนลดท้ายบิล</TextBtn>
        ))}

        {!booth && sale && (
          <Button tone="secondary"
            type="button"
            disabled={busy}
            onClick={() => onPrintBill(method)}
            className="mb-2 w-full">
            <IconPrint size={16} /> พิมพ์ใบแจ้งรายการ{ppError ? "" : " + QR"}
          </Button>
        )}

        {!phone && dayRow}

        {/* 🚨 ระบบไม่ได้ตรวจการชำระเงินให้ — PromptPay ไม่มี callback */}
        {/* เทสเบราว์เซอร์ 2026-12-01 — เลือกเงินสดแล้วยังบอกให้ดู "สลิป" (เงินสดไม่มีสลิป) */}
        <p className="mt-2 text-xs text-faint">
          {wantQr
            ? "ระบบไม่ได้ตรวจสอบว่าเงินเข้าจริง — กดยืนยันเมื่อเห็นสลิปของลูกค้าแล้วเท่านั้น"
            : "รับเงินสดครบแล้วค่อยกดยืนยัน — ระบบไม่ได้นับเงินในลิ้นชักให้"}
        </p>
        {!boot.seller && (
          <p className="mt-1 text-xs text-warn">ยังไม่ได้ตั้งกิจการของบาร์ — พิมพ์เอกสารไม่ได้</p>
        )}
      </div>
    </Modal>
  );
}

/**
 * D247 — เงินทอน: แตะแบงก์ที่ลูกค้ายื่นมา (แตะซ้ำ = หลายใบ) · ตัวช่วยบนจอ ไม่บันทึก ไม่กระทบยอด
 * ★ ส่วนใหญ่ลูกค้าโอน (ผู้ใช้บอก) จึงขึ้นเฉพาะตอนเลือกเงินสด
 */
function CashChange({ total }: { total: number }) {
  const [got, setGot] = useState(0);
  const { change, short } = cashChange(total, got);
  return (
    <div className="mb-3 rounded-lg border border-line p-3">
      <div className="mb-2 flex items-center gap-2 text-sm">
        <span className="flex-1 text-muted">ลูกค้าให้มา <b className="tnum text-ink">{fmt(got)}</b></span>
        {got > 0 && <TextBtn onClick={() => setGot(0)} className="text-sm underline">ล้าง</TextBtn>}
      </div>
      <div className="grid grid-cols-3 gap-2">
        {NOTES.map((n) => (
          <Button key={n} size="sm" onClick={() => setGot((v) => v + n)}>{n.toLocaleString()}</Button>
        ))}
        <Button size="sm" onClick={() => setGot(total)}>พอดี</Button>
      </div>
      {got > 0 && (
        <p role="status" className="mt-2 text-center text-lg font-bold text-ink">
          {short > 0 ? <span className="text-warn">ยังขาด {fmt(short)}</span> : change > 0 ? <>เงินทอน {fmt(change)}</> : "พอดี ไม่ต้องทอน"}
        </p>
      )}
    </div>
  );
}

/** บิลที่เพิ่งปิด — ลูกค้ามักขอใบเสร็จหลังจ่ายไปแล้วสองสามวินาที */
export function ClosedPanel({
  info, booth, isVat, busy, canWrite, onPrint, onIssue, onClose, taxWhy, onTaxIssue, onTaxA4, onTax80,
}: {
  info: { sale: BarOpenSale; rcptNo: string | null; taxInv?: TaxInvoiceRecord | null };
  /** D224 — ทำไมออกใบเต็มรูปไม่ได้ (null = ได้) · บอกบนจอ ไม่ซ่อนปุ่ม (Q10 · D86) */
  taxWhy: string | null;
  onTaxIssue: () => void;
  onTaxA4: () => void;
  onTax80: () => void;
  /** โหมดบูธไม่เคยมี "บิล" ให้ผู้ใช้เห็น — คำว่า "ปิดบิล" จึงไม่ตรงกับสิ่งที่เขาเพิ่งทำ */
  booth: boolean;
  /** กิจการจด VAT — ใบเสร็จคือ **ใบกำกับภาษีอย่างย่อ** และออกเลขให้แล้วตั้งแต่ปิดบิล */
  isVat: boolean;
  busy: boolean;
  canWrite: boolean;
  onPrint: () => void;
  onIssue: () => void;
  /** ไม่ส่ง = ผู้เรียกมีปุ่มปิดของตัวเองแล้ว (แผ่น "รับเงินแล้ว" บนมือถือ) */
  onClose?: () => void;
}) {
  return (
    <div className="mb-3 rounded-lg bg-raised p-3">
      <div className="mb-2 text-sm text-ink">
        {booth ? "ขายแล้ว · เลขที่ " : "ปิดบิล "}
        <b>{booth ? info.sale.saleNo : info.sale.tabName || info.sale.saleNo}</b>
        {booth ? "" : " แล้ว"}
        {info.rcptNo && (
          <>
            {" "}
            · {isVat ? "ใบกำกับภาษีอย่างย่อเลขที่" : "ใบเสร็จเลขที่"} <b>{info.rcptNo}</b>
          </>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button tone="secondary"
          type="button"
          disabled={busy}
          onClick={onPrint}>
          <IconPrint size={15} /> พิมพ์ซ้ำ
        </Button>
        {/* ★ กิจการจด VAT ได้เลขมาแล้วตั้งแต่ปิดบิล — ปุ่มนี้จึงไม่มีอะไรให้ "ขอ" อีก
            🚨 ปล่อยปุ่มไว้ให้กดแล้วไม่มีอะไรเกิด = ผู้ใช้จะกดซ้ำแล้วสงสัยว่าพัง */}
        {!(isVat && info.rcptNo) && (
          <Button tone="secondary"
            type="button"
            disabled={busy || !canWrite}
            onClick={onIssue}>
            <IconPrint size={15} /> ลูกค้าขอใบเสร็จรับเงิน
          </Button>
        )}
        {/* D224 — ลูกค้าขอใบกำกับภาษีเต็มรูป (มีชื่อ/เลขภาษีบริษัท) · ออกแล้วปุ่มกลายเป็นพิมพ์ */}
        {info.taxInv ? (
          <>
            <Button tone="secondary" type="button" disabled={busy} onClick={onTaxA4}>
              <IconPrint size={15} /> ใบกำกับภาษี (A4)
            </Button>
            <Button tone="secondary" type="button" disabled={busy} onClick={onTax80}>
              <IconPrint size={15} /> ใบกำกับภาษี (80 มม.)
            </Button>
          </>
        ) : (
          <Button tone="secondary" type="button" disabled={busy || Boolean(taxWhy)} onClick={onTaxIssue}>
            ออกใบกำกับภาษีเต็มรูป
          </Button>
        )}
        {onClose && (
          <TextBtn tone="inherit" type="button" onClick={onClose} className="ml-auto text-sm text-muted underline">
            ปิด
          </TextBtn>
        )}
      </div>
      {info.taxInv && (
        <p className="mt-2 text-xs text-muted">
          ใบกำกับภาษีเต็มรูปเลขที่ <b>{info.taxInv.taxNo}</b> · {info.taxInv.buyer.name} — ใบอย่างย่อที่พิมพ์ซ้ำจะมีตรา &quot;ถูกแทนด้วย…&quot;
        </p>
      )}
      {!info.taxInv && taxWhy && <p className="mt-2 text-xs text-muted">ออกใบกำกับภาษีเต็มรูปไม่ได้: {taxWhy}</p>}
    </div>
  );
}

/** การ์ดสูตร — "เผื่อลูกค้ามาสั่งซ้ำจะได้เปิดดูได้ ให้จำเองคงไม่หมด" */
export function RecipeCard({ boot, menuId }: { boot: BarBoot; menuId: string }) {
  const m = boot.menus.find((x) => x.menuId === menuId);
  if (!m) return null;
  const mode = menuMode(m);
  return (
    <div className="mt-2 rounded bg-raised p-2 text-xs">
      {mode === "recipe" ? (
        <ul className="mb-1">
          {/* D127 — บรรทัดช่องเหล้าประจำบ้านแสดงทั้งชื่อช่องและขวดที่ชี้อยู่ */}
          {recipeLines(m.recipe, boot.items, refsOf(boot)).map((line, i) => (
            <li key={i} className="text-ink">
              {line}
            </li>
          ))}
        </ul>
      ) : (
        <div className="mb-1 text-muted">{mode === "fixed" ? "ต้นทุนตายตัว" : "ยังไม่ตั้งสูตร"}</div>
      )}
      {m.glass && <div className="text-muted">แก้ว: {m.glass}</div>}
      {m.method && <div className="whitespace-pre-wrap text-muted">วิธีชง: {m.method}</div>}
      {m.note && <div className="text-muted">โน้ต: {m.note}</div>}
    </div>
  );
}

export function NewTabButton({
  disabled, onOpen, channels, customers, onAddCustomer,
}: {
  disabled: boolean;
  onOpen: (name: string, channel: string, customerId: string | null) => void;
  channels: string[];
  customers: { customerId: string; name: string; nickname: string | null }[];
  /** เปิดฟอร์มเพิ่มลูกค้า แล้ว **เลือกคนที่เพิ่งเพิ่มให้เอง** (ไม่ต้องมาไล่หาในลิสต์อีกรอบ) */
  onAddCustomer: (pick: (id: string) => void) => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [channel, setChannel] = useState("บาร์");
  const [cust, setCust] = useState("");
  if (!open) {
    return (
      <Button tone="secondary"
        type="button"
        disabled={disabled}
        onClick={() => setOpen(true)}>
        <IconPlus size={15} /> เปิดบิลใหม่
      </Button>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <div className="w-32">
        <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="โต๊ะ 3 / พี่โอ๊ต" />
      </div>
      <div className="w-28">
        <Select value={channel} onChange={(e) => setChannel(e.target.value)}>
          <option>บาร์</option>
          {channels.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </Select>
      </div>
      {/* 🚨 ลูกค้าเป็นตัวเลือกเสมอ ห้ามบล็อกการขาย — ที่บูธเจอกันครั้งเดียว ไม่มีใครยอมให้เบอร์ */}
      <div className="w-36">
        <Combobox
          value={cust}
          onChange={setCust}
          options={[
            { value: "", label: "— ไม่ระบุลูกค้า —" },
            ...customers.map((c) => ({ value: c.customerId, label: customerLabel(c) })),
          ]}
        />
      </div>
      <TextBtn tone="inherit"
        type="button"
        disabled={disabled}
        title="เพิ่มลูกค้าใหม่"
        onClick={() => onAddCustomer((id) => setCust(id))}
        className="grid h-9 w-9 place-items-center rounded-lg border border-line bg-card text-ink disabled:opacity-50"
      >
        <IconPlus size={15} />
      </TextBtn>
      <Button
        type="button"
        onClick={() => {
          onOpen(name, channel, cust || null);
          setOpen(false);
          setName("");
          setCust("");
        }}
        tone="primary"
      >
        เปิด
      </Button>
    </div>
  );
}

/**
 * ＋ เมนูใหม่ ตอนยืนบาร์
 * 🎯 **ช่องสูตรกางรออยู่แล้ว ไม่ซ่อนหลังปุ่มอีกชั้น** — คนชงรู้สูตรดีที่สุด ณ วินาทีนั้น
 *    ซ่อนเมื่อไหร่ ทุกเมนูจะกลายเป็นโหมด "ยังไม่ตั้งต้นทุน" ทั้งที่ตั้งใจจะใส่สูตร
 */
export function NewMenuModal({
  boot, customerId, busy, onClose, onSave,
}: {
  boot: BarBoot;
  customerId: string | null;
  busy: boolean;
  onClose: () => void;
  onSave: (input: Parameters<typeof saveMenuAction>[1]) => void;
}) {
  const [name, setName] = useState("");
  const [price, setPrice] = useState<number | "">("");
  const [glass, setGlass] = useState("");
  const [method, setMethod] = useState("");
  const [note, setNote] = useState("");
  const [rows, setRows] = useState<RecipeDraftRow[]>([blankRecipeRow(), blankRecipeRow(), blankRecipeRow()]);
  const recipe = cleanRecipe(rows);

  const save = () => {
    if (busy || !name.trim()) return;
    onSave({
      name,
      price: price === "" ? 0 : price,
      glass,
      method,
      note,
      createdFor: customerId,
      recipe,
    });
  };

  return (
    <Modal
      title="เมนูใหม่"
      onClose={onClose}
      onSubmit={save}
      busy={busy}
      size="md"
      footer={
        <>
          <ModalCancel onClick={onClose} />
          <Button
            type="button"
            disabled={busy || !name.trim()}
            onClick={save}
            tone="primary"
          >
            บันทึกแล้วใส่ลงถาด
          </Button>
        </>
      }
    >
      <div>
        <div className="grid gap-2 sm:grid-cols-2">
          <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="ชื่อเมนู" />
          <NumBox value={price} onChange={setPrice} blankZero placeholder="ราคา" />
        </div>

        {/* D110 — ช่องสูตรชุดเดียวกับแท็บ เมนู & สูตร: พิมพ์ค้นวัตถุดิบ + ต้นทุน + ราคาแนะนำ */}
        <RecipeEditor
          items={boot.items}
          slots={boot.houseSlots}
          garnishes={boot.garnishes}
          rows={rows}
          setRows={setRows}
          canSeeCost={boot.canSeeCost}
          isVat={boot.seller?.isVat ?? false}
          price={price}
          onUsePrice={setPrice}
        />

        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <SuggestInput value={glass} onChange={setGlass} options={[...new Set(boot.menus.map((m) => m.glass ?? "").filter(Boolean))]} placeholder="แก้วที่ใช้ เช่น coupe" />
          <TextInput value={note} onChange={(e) => setNote(e.target.value)} placeholder="โน้ต เช่น ของพี่โอ๊ต ลดเวอร์มุท" />
        </div>
        <TextInput
          value={method}
          onChange={(e) => setMethod(e.target.value)}
          placeholder="วิธีชง เช่น shake 12 วิ · double strain"
          className="mt-2 w-full"
        />
      </div>
    </Modal>
  );
}
