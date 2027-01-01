"use client";

import { useConfirm } from "@/lib/shared/ui";
import { useState } from "react";
import { saveMaster, deleteMaster } from "../master-actions";
import type { MasterTable } from "@/lib/production/masterSave";
import { SettingsCard, SettingsShell } from "@/lib/shared/settings";
import { IconEdit, IconTrash } from "@/lib/shared/icons";
import { IconBtn, NumInput, Select, TextInput, useSaver } from "./ui";
import type { Container, Material, Product } from "./types";
import { LIQUOR_PROCESS } from "@/lib/production/calc";
import { Button } from "@/lib/shared/page";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { usePhone } from "@/lib/shared/usePhone";
import { logRowActions } from "@/lib/production/rowActions";
import { MasterPhone } from "./MasterPhone";
import { Faces } from "./ProdBits";

export type Field = {
  key: string;
  label: string;
  pk?: boolean;
  num?: boolean;
  required?: boolean;
  /**
   * D78 — ชุดค่าที่เลือกได้ (แสดงเป็นดร็อปดาวน์แทนช่องพิมพ์)
   * 🚨 ค่าที่บันทึกไว้เดิมซึ่งไม่อยู่ในชุดนี้ **ต้องยังแสดงและแก้ได้** (เติมเป็น option พิเศษให้)
   *    ไม่งั้นเปิดหน้าแก้แล้วค่าเดิมหายเงียบ ๆ กลายเป็นค่าแรกของชุด
   */
  options?: readonly string[];
  /**
   * D80 — เตือนค่าที่ "กรอกได้แต่แทบแน่ว่าผิด" · คืน null = ไม่เตือน
   * 🚨 **เตือนอย่างเดียว ไม่แก้ค่าให้** (ผู้ใช้เลือกเอง) — แปลงหน่วยให้อัตโนมัติเสี่ยงกว่า
   *    เพราะถังใหญ่ 20 ล. ก็จะโดนหารด้วย
   */
  warn?: (v: string) => string | null;
};

// ช่องในตารางแก้ตรง ๆ — ตัวกลางมี px-3 py-2 · ใช้ `!` ให้ชนะเพื่อคงแถวกะทัดรัดเหมือนเดิม
// min-w: ช่องในตารางไม่ถูกบีบจนอ่านไม่ออกบนจอแคบ (ตารางเลื่อนแนวนอนได้อยู่แล้ว)
const cellCls = "px-2! py-1! text-sm min-w-[5.5rem]";

/**
 * ขนาดขวดที่ดูเหมือนกรอกเป็นมิลลิลิตร (D80)
 *
 * 🚨 ทำไมต้องเตือน: `bottle_size_l` เป็นตัวคูณปริมาตรบนฟอร์ม ภส.๐๗-๐๒/๑(๒)
 *    กรอก 330 (ตั้งใจว่า 330 มล.) แล้วบรรจุ 113 ขวด → ฟอร์มรายงาน **37,290 ลิตร**
 *    แทน 79.1 ลิตร = เลขที่ยื่นสรรพสามิตผิดพันเท่า และไม่มีอะไรฟ้องเลย
 *    (เจอจริงตอนเทส — คอลัมน์เขียนว่า "(ล.)" อยู่แล้ว แต่คนคิดเป็น มล. เป็นธรรมชาติ)
 */
export function bottleSizeWarn(v: string): string | null {
  const n = parseFloat(v);
  if (!isFinite(n) || n <= 5) return null; // ไม่มีขวดขายปลีกใหญ่กว่า 5 ลิตร
  const ml = Math.round(n);
  return `${v} ล./ขวด = ${(n * 1000).toLocaleString("th-TH")} มล. — ถ้าหมายถึง ${ml} มล. ให้กรอก ${(n / 1000).toString()}`;
}

/** ป้ายเตือนใต้ช่อง — เหลือง ไม่บล็อกการบันทึก */
export function FieldWarn({ text, small }: { text: string | null; small?: boolean }) {
  if (!text) return null;
  return <span className={`mt-0.5 block leading-tight text-warn ${small ? "text-[11px]" : "text-sm"}`}>⚠ {text}</span>;
}

export const PK_LOCKED = "รหัสเป็นกุญแจของแถว แก้ไม่ได้ — ถ้าพิมพ์ผิด ให้ลบแถวนี้แล้วสร้างใหม่";

/** ช่องกรอก 1 ช่อง — แถวตารางจอคอม (กะทัดรัด) กับแผ่นฟอร์มมือถือ ใช้ตัวเดียวกัน · `locked` = รหัสตอนแก้ */
export function CellInput({ f, value, onChange, locked, compact }: {
  f: Field; value: string; onChange: (v: string) => void; locked?: boolean; compact: boolean;
}) {
  const p = {
    className: compact ? cellCls : "",
    disabled: locked,
    title: locked ? PK_LOCKED : undefined,
    "aria-label": compact ? undefined : f.label,
    value,
    onChange: (e: { target: { value: string } }) => onChange(e.target.value),
  };
  if (f.options) {
    return (
      <Select {...p}>
        <option value="">— เลือก —</option>
        {/* ★ ค่าเดิมที่ไม่อยู่ในชุด (ของลูกค้าที่พิมพ์เองไว้ก่อน) ต้องไม่หาย */}
        {value && !f.options.includes(value) && <option value={value}>{value} (ค่าเดิม)</option>}
        {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
      </Select>
    );
  }
  return (
    <>
      {f.num ? <NumInput {...p} placeholder={compact && !locked ? f.label : undefined} /> : <TextInput {...p} placeholder={compact && !locked ? f.label : undefined} />}
      <FieldWarn small={compact} text={f.warn?.(value) ?? null} />
    </>
  );
}

function buildPayload(fields: Field[], row: Record<string, string>) {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = (row[f.key] ?? "").trim();
    out[f.key] = f.num ? (v === "" ? null : Number(v)) : v === "" ? null : v;
  }
  return out;
}

/** สมองของทะเบียน 1 ตาราง — จอคอม (ตารางแก้ในแถว) กับมือถือ (แผ่นฟอร์ม) ใช้ชุดเดียวกัน (D251) */
function useCrud(title: string, table: MasterTable, fields: Field[], rows: Record<string, unknown>[]) {
  // ทาง Y (D189) — กิจการของจอ: ส่งไปกับทุกปุ่มบันทึก (แท็บค้างจอกิจการเก่า = DB บล็อกให้รีเฟรช)
  const { entityId } = useScreenEntity();
  const pk = fields.find((f) => f.pk)!.key;
  const { pending, run } = useSaver();
  const { confirmNode, ask } = useConfirm();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [editPk, setEditPk] = useState<string | null>(null);
  const [editRow, setEditRow] = useState<Record<string, string>>({});

  function validate(row: Record<string, string>): string | null {
    for (const f of fields) {
      if ((f.pk || f.required) && !(row[f.key] ?? "").trim()) return `กรอก "${f.label}" ก่อน`;
    }
    return null;
  }

  function addThen(done?: () => void) {
    const err = validate(draft);
    if (err) return run(async () => ({ ok: false, error: err }), "");
    run(() => saveMaster(entityId, table, buildPayload(fields, draft), true), "เพิ่มแล้ว", () => { setDraft({}); done?.(); });
  }
  function saveThen(done?: () => void) {
    const err = validate(editRow);
    if (err) return run(async () => ({ ok: false, error: err }), "");
    run(() => saveMaster(entityId, table, buildPayload(fields, editRow), false), "บันทึกแล้ว", () => { setEditPk(null); done?.(); });
  }
  function startEdit(row: Record<string, unknown>) {
    const r: Record<string, string> = {};
    for (const f of fields) r[f.key] = row[f.key] == null ? "" : String(row[f.key]);
    setEditPk(String(row[pk]));
    setEditRow(r);
  }

  // ★ แท็บนี้เปิดได้เฉพาะคนที่มี prod.write (ทะเบียนแท็บ) ⇒ ปุ่มครบเสมอ
  const actionsOf = (row: Record<string, unknown>) => {
    const id = String(row[pk]);
    return logRowActions(true).map((a) => ({
      ...a, disabled: pending,
      icon: a.key === "edit" ? <IconEdit size={16} /> : <IconTrash size={16} />,
      onClick: async () => {
        if (a.key === "edit") return startEdit(row);
        if (await ask({ title: `ลบ "${id}" ?`, confirmText: "ลบ", danger: true })) run(() => deleteMaster(entityId, table, id), "ลบแล้ว");
      },
    }));
  };

  return {
    title, fields, rows, pk, pending, confirmNode, draft, setDraft, editPk, setEditPk, editRow, setEditRow, startEdit, actionsOf,
    add: () => addThen(), addThen, save: () => saveThen(), saveThen,
  };
}
export type Crud = ReturnType<typeof useCrud>;

function CrudSection({ c }: { c: Crud }) {
  const { title, fields, rows, pk, pending, draft, setDraft, editPk, setEditPk, editRow, setEditRow, actionsOf, add, save } = c;
  const phone = usePhone();
  return (
    <SettingsCard title={title} count={rows.length}>
      {!phone && <div className="overflow-x-auto">
        <table className="tbl">
          <thead>
            <tr>
              {fields.map((f) => <th key={f.key}>{f.label}</th>)}
              <th className="num">จัดการ</th>
            </tr>
          </thead>
          <tbody>
            {/* แถวเพิ่มใหม่ */}
            <tr className="bg-raised">
              {fields.map((f) => (
                <td key={f.key}>
                  <CellInput f={f} compact value={draft[f.key] ?? ""} onChange={(v) => setDraft({ ...draft, [f.key]: v })} />
                </td>
              ))}
              <td className="num">
                <Button disabled={pending} onClick={add} tone="primary">
                  + เพิ่ม
                </Button>
              </td>
            </tr>

            {/* แถวข้อมูล */}
            {rows.map((row) => {
              const id = String(row[pk]);
              const editing = editPk === id;
              return (
                <tr key={id}>
                  {fields.map((f) => (
                    <td key={f.key}>
                      {editing ? (
                        <CellInput f={f} compact locked={!!f.pk} value={editRow[f.key] ?? ""} onChange={(v) => setEditRow({ ...editRow, [f.key]: v })} />
                      ) : (
                        <span className={f.pk ? "font-medium text-muted" : "text-muted"}>
                          {row[f.key] == null || row[f.key] === "" ? "—" : String(row[f.key])}
                          {/* แถวที่ยังไม่ได้กดแก้ก็ต้องเห็นว่าค่าน่าสงสัย ไม่งั้นไม่มีวันรู้ว่าต้องแก้ */}
                          <FieldWarn small text={f.warn?.(row[f.key] == null ? "" : String(row[f.key])) ?? null} />
                        </span>
                      )}
                    </td>
                  ))}
                  <td className="whitespace-nowrap num">
                    {editing ? (
                      <>
                        <Button tone="primary" size="sm" disabled={pending} onClick={save} className="mr-1">บันทึก</Button>
                        <Button tone="secondary" size="sm" onClick={() => setEditPk(null)}>ยกเลิก</Button>
                      </>
                    ) : (
                      actionsOf(row).map((a) => (
                        <IconBtn key={a.key} tone={a.tone === "danger" ? "red" : "slate"} disabled={a.disabled} onClick={a.onClick} title={a.label}
                          aria-label={`${a.label} ${id}`} className={`inline-grid ${a.key === "delete" ? "ml-1" : ""}`}>{a.icon}</IconBtn>
                      ))
                    )}
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr><td colSpan={fields.length + 1} className="py-3 text-center text-faint">ยังไม่มีข้อมูล — เพิ่มในแถวบนสุด</td></tr>
            )}
          </tbody>
        </table>
      </div>}
    </SettingsCard>
  );
}

const MATERIAL_FIELDS: Field[] = [
  { key: "material_id", label: "รหัส", pk: true },
  { key: "name", label: "ชื่อวัตถุดิบ", required: true },
  { key: "unit", label: "หน่วยนับ" },
];
const CONTAINER_FIELDS: Field[] = [
  { key: "container_id", label: "รหัส", pk: true },
  { key: "container_type", label: "ประเภทภาชนะ" },
  { key: "capacity_l", label: "ความจุ (ล.)", num: true },
];
const PRODUCT_FIELDS: Field[] = [
  { key: "product_id", label: "รหัส", pk: true },
  { key: "name", label: "ชื่อสุรา", required: true },
  { key: "degree", label: "ดีกรี", num: true },
  { key: "bottle_size_l", label: "ขนาดขวด (ล.)", num: true, warn: bottleSizeWarn },
  // D78: ประเภทสุราเป็นตัวเลือกฟอร์ม ภส. ให้ระบบ (กลั่น = ๐๗-๐๒/๑(๑) ฉบับกลั่น · แช่ = ฉบับแช่)
  //   → ต้องเป็นชุดปิด ไม่ใช่ข้อความอิสระ ไม่งั้นพิมพ์คลาดตัวเดียว = ออกฟอร์มผิดใบเงียบ ๆ
  { key: "liquor_type", label: "ประเภทสุรา", options: LIQUOR_PROCESS },
  { key: "liquor_kind", label: "ชนิดสุรา" },
];

export function MasterTab({ active, canWrite, materials, containers, products }: {
  active: boolean;
  canWrite: boolean;
  materials: Material[];
  containers: Container[];
  products: Product[];
}) {
  const mat = useCrud("วัตถุดิบ", "materials", MATERIAL_FIELDS, materials as unknown as Record<string, unknown>[]);
  const con = useCrud("ภาชนะ", "containers", CONTAINER_FIELDS, containers as unknown as Record<string, unknown>[]);
  const pro = useCrud("สินค้า / สุรา", "products", PRODUCT_FIELDS, products as unknown as Record<string, unknown>[]);
  return (<>
    {mat.confirmNode}{con.confirmNode}{pro.confirmNode}
    <Faces
      phone={<MasterPhone active={active} canWrite={canWrite} lists={{ materials: mat, containers: con, products: pro }} />}
      desk={<SettingsShell
        sections={[
          { key: "materials", label: "วัตถุดิบ", count: materials.length, body: <CrudSection c={mat} /> },
          { key: "containers", label: "ภาชนะ", count: containers.length, body: <CrudSection c={con} /> },
          { key: "products", label: "สินค้า (สุรา)", count: products.length, body: <CrudSection c={pro} /> },
        ]}
      />}
    />
  </>);
}
