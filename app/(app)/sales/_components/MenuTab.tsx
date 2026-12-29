"use client";

import { useConfirm, SuggestInput } from "@/lib/shared/ui";
import { useEffect, useRef, useState } from "react";
import { Card, Help, IconBtn, NumBox, NumInput, Select, TextInput, useSaver, fmt, LoadError } from "./ui";
import { IconEdit, IconTrash } from "@/lib/shared/icons";
import { getSaleMenuAction, getMenuLinkOptionsAction, saveSaleMenuAction, deleteSaleMenuAction } from "../actions";
import type { SaleMenuRow } from "../data";

import { ListCard } from "@/lib/shared/listCard";
import { usePhone } from "@/lib/shared/usePhone";
import { saleMenuRowActions, type SaleMenuActionKey } from "@/lib/sales/rowActions";
import { salesProductionText, menuCategoryOptions } from "@/lib/sales/productionText";
import { SkeletonTable, Button } from "@/lib/shared/page";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";

type LinkOpts = { products: { id: string; name: string }[]; warehouse: { id: string; name: string }[] };

const EMPTY = { id: 0, menuName: "", price: 0, category: "สุรา", productId: "", multiplier: 1 };

export function MenuTab({ active, canConfig, hasProduction }: { active: boolean; canConfig: boolean; hasProduction: boolean }) {
  // ทาง Y (D190) — กิจการของจอ: ส่งไปกับทุกปุ่มบันทึก (แท็บค้างกิจการเก่า = DB บล็อก ให้รีเฟรช)
  const { entityId } = useScreenEntity();
  // D133 — ไม่มีโมดูลผลิต = เมนูใหม่เป็นหมวด "ทั่วไป" และไม่มีหมวด "สุรา" ให้เลือก
  const empty = { ...EMPTY, category: salesProductionText(hasProduction).defaultMenuCategory };
  const [rows, setRows] = useState<SaleMenuRow[]>([]);
  const [opts, setOpts] = useState<LinkOpts>({ products: [], warehouse: [] });
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState<{ id: number; menuName: string; price: number; category: string; productId: string; multiplier: number }>({ ...empty });
  const { pending, run, setMsg } = useSaver();
  const { confirmNode, ask } = useConfirm();
  const [err, setErr] = useState(false);
  const firstLoad = useRef(true);
  const phone = usePhone();
  /** ฟอร์มอยู่ใต้รายการบนมือถือ — กดแก้แล้วต้องพาไปที่ฟอร์ม ไม่งั้นเหมือนกดไม่ติด */
  const formBox = useRef<HTMLDivElement>(null);

  function refresh() {
    if (firstLoad.current) setLoading(true);
    setErr(false);
    Promise.all([getSaleMenuAction(), getMenuLinkOptionsAction()])
      .then(([m, o]) => {
        setRows(m);
        setOpts(o as LinkOpts);
        setLoading(false);
        firstLoad.current = false;
      })
      .catch(() => {
        // 🚨 D89 — ต้องจบสถานะโหลดเสมอ ไม่งั้นค้างที่ "กำลังโหลด…" ตลอดกาล
        setErr(true);
        setLoading(false);
        firstLoad.current = false;
      });
  }
  useEffect(() => {
    if (active) refresh();
  }, [active]);

  function edit(r: SaleMenuRow) {
    setMsg(null);
    setForm({ id: r.id, menuName: r.menuName, price: r.price, category: r.category || empty.category, productId: r.productId, multiplier: r.multiplier });
    if (phone) formBox.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function reset() {
    setForm({ ...empty });
  }
  function save() {
    if (!form.menuName.trim()) return setMsg({ ok: false, text: "กรอกชื่อเมนู" });
    run(() => saveSaleMenuAction({ ...form, entityId }), form.id ? "แก้ไขเมนูแล้ว" : "เพิ่มเมนูแล้ว", () => {
      reset();
      refresh();
    });
  }
  async function del(r: SaleMenuRow) {
    if (!(await ask({ title: `ลบเมนู "${r.menuName}"?`, confirmText: "ลบเมนู", danger: true }))) return;
    run(() => deleteSaleMenuAction(entityId, r.id), "ลบเมนูแล้ว", () => {
      if (form.id === r.id) reset();
      refresh();
    });
  }

  // D244 — ปุ่ม + สิทธิ์ตัดสินที่ lib/sales/rowActions (จอคอม · ปัด · ⋮ ลิสต์เดียวกัน)
  const actionsOf = (r: SaleMenuRow) => {
    const does: Record<SaleMenuActionKey, { icon: React.ReactNode; onClick: () => void }> = {
      edit: { icon: <IconEdit size={16} />, onClick: () => edit(r) },
      delete: { icon: <IconTrash size={16} />, onClick: () => void del(r) },
    };
    return saleMenuRowActions(canConfig).map((a) => ({ ...a, ...does[a.key], disabled: pending }));
  };

  const linkList = form.category === "สุรา" ? opts.products : opts.warehouse;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
      {confirmNode}
      <Card title="เมนูขาย">
        {loading ? (
          <SkeletonTable rows={5} cols={5} what="เมนูขาย" />
        ) : err ? (
          <LoadError err onRetry={refresh} what="เมนูขาย" />
        ) : phone ? (
          <div>
            {rows.map((r, i) => (
              <ListCard
                key={r.id}
                flat
                hint={i === 0}
                title={r.menuName}
                amount={fmt(r.price)}
                sub={[r.category, r.productId && `เชื่อม ${r.productId}`, r.multiplier !== 1 && `×${r.multiplier} หน่วย`].filter(Boolean).join(" · ")}
                onOpen={canConfig ? () => edit(r) : undefined}
                openLabel={`แก้ไข ${r.menuName}`}
                actions={actionsOf(r)}
              />
            ))}
            {rows.length === 0 && <p className="p-6 text-center text-faint">ยังไม่มีเมนู</p>}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="tbl min-w-[560px]">
              <thead>
                <tr>
                  <th>ชื่อเมนู</th>
                  <th className="num">ราคา</th>
                  <th>ประเภท</th>
                  <th>เชื่อมสินค้า</th>
                  <th className="text-center">×หน่วย</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b hover:bg-raised">
                    <td className="font-medium text-ink">{r.menuName}</td>
                    <td className="num">฿{fmt(r.price)}</td>
                    <td>
                      <span className={`rounded px-1.5 py-0.5 text-[10px] ${r.category === "สุรา" ? "bg-warn-bg text-warn" : "bg-raised text-muted"}`}>{r.category || "-"}</span>
                    </td>
                    <td className="font-mono text-xs text-faint">{r.productId || "-"}</td>
                    <td className="text-center">{r.multiplier}</td>
                    <td className="num">
                      <div className="flex justify-end gap-1">
                        {actionsOf(r).map((a) => (
                          <IconBtn key={a.key} tone={a.tone === "danger" ? "red" : undefined} disabled={a.disabled} onClick={a.onClick} aria-label={`${a.label} ${r.menuName}`} title={a.label}>{a.icon}</IconBtn>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="p-6 text-center text-faint">
                      ยังไม่มีเมนู
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div ref={formBox} className="scroll-mt-20">
      <Card title={form.id ? `แก้ไขเมนู — ${rows.find((r) => r.id === form.id)?.menuName ?? ""}` : "เพิ่มเมนูใหม่"}>
        <div className="space-y-3 text-sm">
          <label className="block">
            <span className="mb-1 block text-muted">ชื่อเมนู *</span>
            <TextInput value={form.menuName} onChange={(e) => setForm({ ...form, menuName: e.target.value })} />
          </label>
          <label className="block">
            <span className="mb-1 flex items-center gap-1.5 text-muted">
              ราคาขายต่อหน่วย (รวม VAT แล้ว)
              <Help>ใส่ราคาที่ลูกค้าจ่ายจริง เช่น 210 → ระบบถอด VAT ให้เอง (196.26 + 13.74)</Help>
            </span>
            <NumBox value={form.price} blankZero onChange={(v) => setForm({ ...form, price: v === "" ? 0 : v })} />
          </label>
          <label className="block">
            <span className="mb-1 block text-muted">ประเภท</span>
            <Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              {menuCategoryOptions(hasProduction, form.category).map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </Select>
          </label>
          <label className="block">
            <span className="mb-1 block text-muted">เชื่อมรหัสสินค้า {form.category === "สุรา" ? "(สุราจากฝั่งผลิต)" : "(ของในคลังขาย)"}</span>
            <SuggestInput
              value={form.productId}
              onChange={(v) => setForm({ ...form, productId: v })}
              options={linkList.map((o) => ({ value: o.id, label: `${o.id} — ${o.name}` }))}
              placeholder="เลือกหรือพิมพ์รหัส"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-muted">จำนวนขวด/ชิ้นต่อ 1 หน่วยขาย</span>
            <NumInput value={form.multiplier} onChange={(e) => setForm({ ...form, multiplier: Number(e.target.value) || 1 })} />
            <span className="mt-1 block text-xs text-faint">เช่น ขาย &quot;ลัง&quot; = 12 ขวด → ใส่ 12 (สต็อกเก็บเป็นขวด)</span>
          </label>
          <div className="flex gap-2 pt-1">
            <Button tone="primary" onClick={save} disabled={pending} className="flex-1">
              {pending ? "…" : form.id ? "บันทึกการแก้ไข" : "เพิ่มเมนู"}
            </Button>
            {form.id > 0 && (
              <Button tone="secondary" onClick={reset}>
                ยกเลิก
              </Button>
            )}
          </div>
        </div>
      </Card>
      </div>
    </div>
  );
}
