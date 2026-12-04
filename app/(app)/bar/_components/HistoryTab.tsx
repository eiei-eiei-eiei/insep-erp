"use client";

import { Fragment, useEffect, useState } from "react";
import type { BarBoot } from "../data";
import type { CartLine } from "@/lib/bar/types";
import { barTotals } from "@/lib/bar/totals";
import { buildReceipt } from "@/lib/bar/receipt";
import { customerLabel } from "@/lib/bar/customerName";
import { Card, TextInput, Field, Badge, Empty, fmt, useSaver, useConfirm } from "@/lib/shared/ui";
import { PeriodPicker, usePeriod } from "@/lib/shared/periodPicker";
import { searchSalesAction, issueReceiptAction, voidSaleAction, voidLineAction, editSaleAction } from "../actions";
import { businessDate } from "@/lib/bar/businessDate";
import { EditSaleModal } from "./EditSaleModal";
import { useReloadWhenShown } from "./useReloadWhenShown";
import { LoadMore } from "@/lib/shared/loadMoreButton";

/** D202 — ค้นบิลบาร์โชว์ทีละเท่านี้ (ตรงกับ SALE_SEARCH_CAP ฝั่ง server) */
const SALE_STEP = 300;
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { Button } from "@/lib/shared/page";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";

type SaleRow = {
  sale_no: string;
  status: "เปิดอยู่" | "ปกติ" | "ยกเลิก";
  tab_name: string | null;
  customer_id: string | null;
  channel: string;
  opened_at: string;
  closed_at: string | null;
  business_date: string | null;
  method: string | null;
  sub_total: number;
  discount: number;
  rounding: number;
  grand_total: number;
  rcpt_no: string | null;
};

type LineRow = {
  sale_no: string;
  line_no: number;
  menu_id: string | null;
  menu_name: string;
  qty: number;
  price: number;
  line_discount: number;
  is_comp: boolean;
  amount: number;
  voided_at: string | null;
};

/**
 * ประวัติบิล (D96)
 *
 * ── สิ่งที่ทำได้ตามสถานะบิล (กติกาข้อ D ของแผน) ──────────────────────────
 * · ยังไม่ออกใบเสร็จ + ยังไม่ลงบัญชี → ยกเลิกรายการทีละแถวได้
 * · 🚨 ออกใบเสร็จแล้ว **หรือ** ลงบัญชีแล้ว → DB บล็อก · ต้องยกเลิกทั้งบิลแล้วออกใหม่
 *   หน้าจอขึ้นปุ่มเทาพร้อมบอกว่าต้องกดอะไรแทน (ซ่อนปุ่มแย่กว่าปุ่มเทา · D86)
 */
export function HistoryTab({
  boot, onReload, active = true,
}: {
  boot: BarBoot;
  onReload: () => Promise<void>;
  /** แท็บนี้กำลังแสดงอยู่ไหม — ใช้ตัดสินจังหวะค้นใหม่ (D163) */
  active?: boolean;
}) {
  // ทาง Y (D191) — กิจการของจอ ส่งไปกับทุก action (แท็บค้างจอกิจการเก่า = DB บล็อก ไม่บันทึกผิดกิจการ)
  const { entityId } = useScreenEntity();
  const df = useDateFmt();
  const { setMsg } = useSaver();
  const { confirmNode, ask } = useConfirm();
  const [busy, setBusy] = useState(false);
  // D201 — ตัวเลือกช่วงเวลาตัวกลาง (บาร์มีปุ่ม "วันนี้") · ค่าเริ่มต้นเดือนนี้ (เดิม 7 วันล่าสุด)
  const period = usePeriod(businessDate(new Date(), boot.settings.window), { clampToToday: true });
  const { from, to } = period.range;
  const [q, setQ] = useState("");
  const [total, setTotal] = useState(0);
  const [sales, setSales] = useState<SaleRow[]>([]);
  const [lines, setLines] = useState<LineRow[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  // D163 — แก้วันขาย/วิธีรับเงิน · วันที่ลงบัญชีแล้วมากับผลค้น
  const [posted, setPosted] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<SaleRow | null>(null);

  // D202 — ปุ่ม "โหลดเพิ่ม" ทีละ 300 บิล · ค้นใหม่ (เปลี่ยนช่วง/กดค้น) = กลับไปเริ่ม 300 · โหลดซ้ำหลังแก้บิล = คงจำนวนเดิม
  const [limit, setLimit] = useState(SALE_STEP);
  async function search(lim = SALE_STEP) {
    if (period.error) return;
    setLimit(lim);
    setBusy(true);
    setMsg(null);
    try {
      const r = await searchSalesAction(entityId, { from, to, q, limit: lim });
      if (!r.ok) {
        setMsg({ ok: false, text: r.error ?? "ค้นไม่สำเร็จ" });
        return;
      }
      const d = r.data as { sales: SaleRow[]; lines: LineRow[]; postedDates?: string[]; total?: number };
      setSales(d.sales);
      setTotal(d.total ?? d.sales.length);
      setLines(d.lines);
      setPosted(new Set(d.postedDates ?? []));
      setLoaded(true);
    } finally {
      setBusy(false);
    }
  }

  // D163 — บิลที่ปิดจากแท็บขายต้องโผล่เมื่อกลับมาหน้านี้ (เดิมค้นครั้งเดียวตอนเปิด)
  useReloadWhenShown(active, boot, () => void search(limit));

  // D201 — เปลี่ยนช่วงเวลาแล้วค้นเอง (เหมือนทุกหน้า) · ข้อความค้นยังกด "ค้น"/Enter
  useEffect(() => {
    void search();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to]);

  async function run(fn: () => Promise<{ ok: boolean; error?: string; data?: unknown }>, okText: string) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fn();
      if (!r.ok) {
        setMsg({ ok: false, text: r.error ?? "ทำรายการไม่สำเร็จ" });
        return null;
      }
      await Promise.all([search(limit), onReload()]);
      setMsg({ ok: true, text: okText });
      return r;
    } finally {
      setBusy(false);
    }
  }

  async function reprint(s: SaleRow, wantReceipt: boolean) {
    if (!boot.seller) {
      setMsg({ ok: false, text: "ยังไม่ได้ตั้งกิจการของบาร์ — พิมพ์เอกสารไม่ได้" });
      return;
    }
    const ls: (CartLine & { voidedAt?: string | null })[] = lines
      .filter((l) => l.sale_no === s.sale_no)
      .map((l) => ({
        menuId: l.menu_id,
        menuName: l.menu_name,
        qty: Number(l.qty),
        price: Number(l.price),
        lineDiscount: Number(l.line_discount),
        isComp: l.is_comp,
        voidedAt: l.voided_at,
      }));
    // 🔴 R4 (D182) — ยอดบนใบพิมพ์ซ้ำต้องเท่ายอดในบิลที่แช่ไว้ ⇒ ใช้ส่วนลด/ปัดเศษ "ที่บันทึกไว้" ไม่คิดใหม่
    const t = barTotals(ls.filter((l) => !l.voidedAt), { discount: Number(s.discount), savedRounding: Number(s.rounding) });
    const cust = boot.customers.find((c) => c.customerId === s.customer_id) ?? null;
    const doc = buildReceipt({
      status: s.status,
      saleNo: s.sale_no,
      rcptNo: s.rcpt_no,
      wantReceipt,
      lines: ls,
      totals: t,
      seller: boot.seller,
      buyer: cust ? { name: cust.name, address: cust.address, taxId: cust.taxId, branch: cust.branch } : null,
      closedAt: s.closed_at ?? null,
      printedAt: new Date().toISOString(),
      dateFormat: df.docFmt, // D161 เฟส 3
      footer: boot.settings.footer,
      // 🚨 บิลที่ปิดแล้วจะไม่มี QR อยู่แล้วเพราะ `receipt.ts` ตัดสินจาก status
      //    ส่ง payload มาก็ถูกทิ้ง — เขียนแบบนี้เพื่อให้กติกาอยู่ที่เดียวจริง ๆ
      qrPayload: null,
      layout: boot.layout,
      channel: s.channel,
    });
    const { receiptHtml, openPrint80, receiptCss } = await import("@/lib/bar/print80");
    if (
      !openPrint80(receiptHtml(doc, null), doc.title, receiptCss(doc.layout.paper, doc.layout.fontLarge), {
        docNo: doc.docNo,
        paper: doc.layout.paper,
      })
    ) {
      setMsg({ ok: false, text: "เบราว์เซอร์บล็อกหน้าต่างพิมพ์ — อนุญาต pop-up ให้เว็บนี้ก่อน" });
    }
  }

  if (!boot.entityId) return null;

  return (
    <div className="space-y-4">
      {confirmNode}
      {editing && (
        <EditSaleModal
          sale={editing}
          today={businessDate(new Date(), boot.settings.window)}
          posted={posted}
          busy={busy}
          onClose={() => setEditing(null)}
          onSave={async (v) => {
            const r = await run(
              () => editSaleAction(entityId, { saleNo: editing.sale_no, businessDate: v.businessDate, method: v.method }),
              "แก้บิลแล้ว",
            );
            if (r) setEditing(null);
          }}
        />
      )}

      <Card
        title="ค้นบิล"
        help={
          <>
            กรองด้วย <b>วันขาย</b> (คิดจากรอบขายที่ตั้งไว้) ไม่ใช่เวลาเปิดบิล — บิลที่ข้ามเที่ยงคืนจึงอยู่กับคืนที่มันเกิด
          </>
        }
      >
        <PeriodPicker value={period.value} onChange={period.setValue} today={period.today} withDay clampToToday dateLabel="วันขาย" />
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <Field label="ค้น (เลขบิล · ชื่อโต๊ะ · ช่องทาง · เลขใบเสร็จ)">
            <TextInput value={q} onChange={(e) => setQ(e.target.value)} />
          </Field>
          <Button
            type="button"
            disabled={busy || !!period.error}
            onClick={() => search()}
            tone="primary"
          >
            ค้น
          </Button>
        </div>
        <p className="mt-1 text-xs text-faint">
          {/* 🚨 บิลที่ยังเปิดอยู่ **ยังไม่มีวันขาย** (เซ็ตตอนปิดบิล) จึงไม่มีวันโผล่ในลิสต์นี้
              ไม่บอกไว้ = ผู้ใช้จะสรุปว่าบิลหาย แล้วไปเปิดใหม่จนได้บิลซ้ำ (ตระกูล D86 ข้อ 2) */}
          บิลที่ <b>ยังเปิดอยู่</b> จะยังไม่มีวันขาย จึงไม่อยู่ในลิสต์นี้ — ดูได้ที่แท็บ <b>ขาย</b>
        </p>
      </Card>

      <Card title={total > sales.length ? `บิล ${total.toLocaleString("en-US")} ใบ · แสดง ${sales.length} ใบล่าสุด` : `บิล ${sales.length} ใบ`}>
        {total > sales.length && <p className="mb-2 text-xs text-warn">แสดง {sales.length} ใบล่าสุดจากทั้งหมด {total.toLocaleString("en-US")} ใบ — ดูต่อได้ที่ปุ่ม &quot;โหลดเพิ่ม&quot; ท้ายตาราง หรือพิมพ์ค้น</p>}
        {loaded && sales.length === 0 && <Empty>— ไม่พบบิลในช่วงนี้ —</Empty>}
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>เลขที่</th>
                <th>วันขาย</th>
                <th>โต๊ะ/ช่องทาง</th>
                <th>ลูกค้า</th>
                <th>รับเงิน</th>
                <th className="text-right">ยอดสุทธิ</th>
                <th>สถานะ</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {sales.map((s) => {
                const mine = lines.filter((l) => l.sale_no === s.sale_no);
                const canEditLines = s.status === "ปกติ" && !s.rcpt_no;
                return (
                  // 🐛 D96 — เดิม map คืน <> ซึ่ง **ใส่ key ไม่ได้** → React ฟ้อง
                  //    "unique key prop" ทุกครั้งที่เปิดแท็บนี้ · key ที่ใส่ไว้อยู่ที่ลูก ไม่ใช่ตัวนอกสุด
                  //    (อาการเดียวกับที่ D81 เจอ — คีย์ซ้ำ/หายทำให้ React reuse แถวผิดตัวได้)
                  <Fragment key={s.sale_no}>
                    <tr>
                      <td className="font-medium text-ink">{s.sale_no}</td>
                      <td className="text-sm">{s.business_date ? df.date(s.business_date) : "—"}</td>
                      <td className="text-sm">
                        {s.tab_name || "—"}
                        <div className="text-xs text-faint">{s.channel}</div>
                      </td>
                      {/* 🔴 เดิมไม่มีคอลัมน์นี้เลย ทั้งที่บิลเก็บ customer_id ไว้ครบ
                          ⇒ ย้อนดูว่า "คืนนั้นลูกค้าคนนี้กินอะไร" จากแท็บนี้ไม่ได้
                          ★ ลูกค้าที่ถูกลบไปแล้ว (PDPA) จะหาไม่เจอ → ขึ้น "—" ตามจริง */}
                      <td className="text-sm">
                        {customerLabel(boot.customers.find((c) => c.customerId === s.customer_id)) || "—"}
                      </td>
                      <td className="text-sm">{s.method ?? "—"}</td>
                      <td className="text-right">{fmt(Number(s.grand_total))}</td>
                      <td>
                        <Badge tone={s.status === "ยกเลิก" ? "crit" : s.status === "เปิดอยู่" ? "warn" : "neutral"}>
                          {s.status}
                        </Badge>
                        {s.rcpt_no && <div className="text-xs text-muted">ใบเสร็จ {s.rcpt_no}</div>}
                      </td>
                      <td className="text-right text-xs">
                        <button type="button" onClick={() => setOpen(open === s.sale_no ? null : s.sale_no)} className="text-muted underline">
                          รายการ
                        </button>
                      </td>
                    </tr>
                    {open === s.sale_no && (
                      <tr>
                        <td colSpan={8}>
                          <div className="rounded-lg bg-raised p-3">
                            {mine.map((l) => (
                              <div key={l.line_no} className="flex items-center gap-2 py-0.5 text-sm">
                                <span className="w-8 text-muted">{l.qty}×</span>
                                <span className={`flex-1 ${l.voided_at ? "text-faint line-through" : "text-ink"}`}>
                                  {l.menu_name}
                                  {l.is_comp && <span className="ml-1 text-xs text-muted">(แถม)</span>}
                                </span>
                                <span className="text-ink">{l.is_comp ? "—" : fmt(Number(l.amount))}</span>
                                {!l.voided_at && boot.canWrite && (
                                  <button
                                    type="button"
                                    disabled={busy || !canEditLines}
                                    title={
                                      canEditLines
                                        ? undefined
                                        : s.rcpt_no
                                          ? "ออกใบเสร็จไปแล้ว — ใบอยู่ในมือลูกค้า ต้องยกเลิกทั้งบิลแล้วออกใหม่"
                                          : "บิลนี้ยังไม่ปิด หรือถูกยกเลิกไปแล้ว"
                                    }
                                    onClick={async () => {
                                      // 🪤 D136 — เดิมกดครั้งเดียวยกเลิกทันที (บิลปิดแล้ว · ยอดขายลด · คืนสต็อก) โดยไม่ถาม
                                      //    ปุ่มเป็นลิงก์ตัวเล็กติดชื่อเมนู กดพลาดง่าย และกู้กลับไม่ได้
                                      const ok = await ask({
                                        title: `ยกเลิก ${l.qty}× ${l.menu_name} ในบิล ${s.sale_no}?`,
                                        detail: l.is_comp
                                          ? "รายการแถม — ยอดบิลไม่เปลี่ยน · สต็อกที่ตัดไปจะถูกคืน"
                                          : `ยอดบิลลดลง ${fmt(Number(l.amount))} บาท · สต็อกที่ตัดไปจะถูกคืน · กู้กลับไม่ได้ (ต้องขายใหม่)`,
                                        confirmText: "ยกเลิกรายการ",
                                        cancelText: "กลับ",
                                        danger: true,
                                      });
                                      if (ok) void run(() => voidLineAction(entityId, { saleNo: s.sale_no, lineNo: l.line_no }), "ยกเลิกรายการแล้ว");
                                    }}
                                    className="text-xs text-crit underline disabled:opacity-40"
                                  >
                                    ยกเลิกรายการ
                                  </button>
                                )}
                              </div>
                            ))}

                            {/* 🚨 ทุกครั้งที่ปิดปุ่ม ต้องบอกว่าผู้ใช้ต้องกดอะไรแทน (D88) */}
                            {s.status === "ปกติ" && s.rcpt_no && (
                              <p className="mt-2 text-xs text-warn">
                                ออกใบเสร็จเลขที่ <b>{s.rcpt_no}</b> ไปแล้ว — แก้รายการไม่ได้เพราะใบอยู่ในมือลูกค้า ·
                                ถ้าผิดจริงต้อง <b>ยกเลิกทั้งบิล</b> แล้วเปิดใหม่
                              </p>
                            )}

                            <div className="mt-3 flex flex-wrap gap-2">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => reprint(s, false)}
                                className="rounded-lg bg-card px-3 py-1.5 text-sm text-ink disabled:opacity-50"
                              >
                                พิมพ์ซ้ำ
                              </button>
                              {s.status === "ปกติ" && (
                                <button
                                  type="button"
                                  disabled={busy || !boot.canWrite}
                                  onClick={async () => {
                                    const r = await run(() => issueReceiptAction(entityId, s.sale_no), "ออกใบเสร็จแล้ว");
                                    if (r) await reprint({ ...s, rcpt_no: (r.data as { rcpt_no?: string })?.rcpt_no ?? null }, true);
                                  }}
                                  className="rounded-lg bg-card px-3 py-1.5 text-sm text-ink disabled:opacity-50"
                                >
                                  {s.rcpt_no ? "พิมพ์ใบเสร็จซ้ำ" : "ออกใบเสร็จรับเงิน"}
                                </button>
                              )}
                              {s.status === "ปกติ" && (
                                <button
                                  type="button"
                                  disabled={busy || !boot.canConfig}
                                  title={boot.canConfig ? "แก้วันขาย / วิธีรับเงิน" : "แก้บิลเป็นสิทธิ์ของหัวหน้าบาร์ขึ้นไป"}
                                  onClick={() => setEditing(s)}
                                  className="rounded-lg bg-card px-3 py-1.5 text-sm text-ink disabled:opacity-40"
                                >
                                  แก้ไขบิล
                                </button>
                              )}
                              {s.status !== "ยกเลิก" && (
                                <button
                                  type="button"
                                  disabled={busy || !boot.canConfig}
                                  title={boot.canConfig ? undefined : "ยกเลิกทั้งบิลเป็นสิทธิ์ของหัวหน้าบาร์ขึ้นไป"}
                                  onClick={async () => {
                                    const ok = await ask({
                                      title: `ยกเลิกบิล ${s.sale_no} ทั้งใบ?`,
                                      detail: "สต็อกจะถูกคืนกลับทุกรายการ · บิลถูกทำเครื่องหมายว่ายกเลิก ไม่ได้ลบทิ้ง",
                                      confirmText: "ยกเลิกทั้งบิล",
                                      cancelText: "กลับ",
                                      danger: true,
                                    });
                                    if (ok) void run(() => voidSaleAction(entityId, s.sale_no), "ยกเลิกบิลแล้ว");
                                  }}
                                  className="rounded-lg bg-card px-3 py-1.5 text-sm text-crit disabled:opacity-40"
                                >
                                  ยกเลิกทั้งบิล
                                </button>
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        <LoadMore shown={sales.length} total={total} hasMore={total > sales.length} step={SALE_STEP} onMore={() => void search(limit + SALE_STEP)} pending={busy} unit="บิล" />
      </Card>
    </div>
  );
}
