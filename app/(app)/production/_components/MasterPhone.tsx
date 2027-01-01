"use client";

/** จัดการข้อมูลบนมือถือ (D251) — สลับทะเบียนด้านบน · การ์ดเห็นครบทุกช่อง (ปัดซ้าย / ⋮ = แก้ไข · ลบ เป็นแผ่น) · ปุ่มเพิ่มค้างด้านล่าง */
import { useEffect, useState } from "react";
import { CellInput, FieldWarn, PK_LOCKED, type Crud } from "./MasterTab";
import { missingText } from "@/lib/shared/forms";
import { ListCard } from "@/lib/shared/listCard";
import { Button } from "@/lib/shared/page";
import { BIG, Dock } from "@/lib/shared/phoneBits";
import { SearchInput, SegmentedToggle } from "@/lib/shared/ui";
import { FormSheet, LineField } from "./ProdBits";

type Key = "materials" | "containers" | "products";
const NAME: Record<Key, string> = { materials: "วัตถุดิบ", containers: "ภาชนะ", products: "สุรา" };

export function MasterPhone({ active, canWrite, lists }: { active: boolean; canWrite: boolean; lists: Record<Key, Crud> }) {
  const [key, setKey] = useState<Key>("materials");
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const c = lists[key], { setEditPk } = c;
  useEffect(() => { if (!active) { setAdding(false); setEditPk(null); } }, [active, setEditPk]);
  const text = (row: Record<string, unknown>, k: string) => (row[k] == null ? "" : String(row[k]));
  // ชื่อเป็นหัวการ์ด: ช่องแรกที่ไม่ใช่รหัส (ชื่อวัตถุดิบ · ประเภทภาชนะ · ชื่อสุรา) ว่าง = ใช้รหัส
  const main = c.fields.find((f) => !f.pk)!;
  const rows = c.rows.filter((r) => c.fields.some((f) => text(r, f.key).toLowerCase().includes(q.trim().toLowerCase())));

  return (
    <div>
      <SegmentedToggle label="ทะเบียน" value={key} onChange={(v) => { setEditPk(null); setKey(v); setQ(""); }} options={(Object.keys(NAME) as Key[]).map((k) => ({ value: k, label: `${NAME[k]} ${lists[k].rows.length}` }))} />
      {c.rows.length > 8 && <SearchInput value={q} onChange={setQ} placeholder={`ค้น${NAME[key]}`} aria-label={`ค้น${NAME[key]}`} className="mt-3" />}
      <div className="mt-3 space-y-2">
        {rows.map((row, i) => {
          const id = text(row, c.pk), warns = c.fields.map((f) => f.warn?.(text(row, f.key)) ?? null).filter(Boolean);
          return (
            <ListCard key={id} hint={i === 0} title={text(row, main.key) || id} menuTitle={text(row, main.key) || id}
              sub={<>
                <div>{[`รหัส ${id}`, ...c.fields.filter((f) => !f.pk && f !== main && text(row, f.key)).map((f) => `${f.label} ${text(row, f.key)}`)].join(" · ")}</div>
                {warns.map((w) => <FieldWarn key={w} text={w} />)}
              </>}
              actions={canWrite ? c.actionsOf(row) : []} />
          );
        })}
        {c.rows.length === 0 && <p className="py-8 text-center text-sm text-muted">ยังไม่มี{NAME[key]}</p>}
        {c.rows.length > 0 && rows.length === 0 && <p className="py-8 text-center text-sm text-muted">ไม่พบ{NAME[key]}ที่ค้น</p>}
      </div>
      <Dock show={active && canWrite && !adding && c.editPk === null}>
        <Button tone="primary" className={`w-full ${BIG}`} onClick={() => setAdding(true)}>+ เพิ่ม{NAME[key]}</Button>
      </Dock>
      {active && canWrite && adding && <RowSheet key={`add-${key}`} c={c} name={NAME[key]} onClose={() => { c.setDraft({}); setAdding(false); }} />}
      {active && canWrite && c.editPk !== null && <RowSheet key={`${key}-${c.editPk}`} c={c} name={NAME[key]} edit={c.editPk} onClose={() => setEditPk(null)} />}
    </div>
  );
}

function RowSheet({ c, name, edit, onClose }: { c: Crud; name: string; edit?: string; onClose: () => void }) {
  const [first] = useState(() => JSON.stringify(c.editRow));
  const row = edit ? c.editRow : c.draft, set = edit ? c.setEditRow : c.setDraft;
  const val = (k: string) => (row[k] ?? "").trim();
  // 🚨 บันทึกเป็นแบบ "มีรหัสนี้แล้ว = เขียนทับ" ⇒ เพิ่มด้วยรหัสซ้ำต้องหยุดตั้งแต่บนจอ
  const taken = !edit && c.rows.find((r) => String(r[c.pk]) === val(c.pk));
  const missing = taken ? `รหัส ${val(c.pk)} มีอยู่แล้ว — ใช้รหัสอื่น หรือกดแก้ไขที่รายการเดิม`
    : missingText(c.fields.filter((f) => f.pk || f.required).map((f) => ({ label: f.label, ok: !!val(f.key) })));
  return (
    <FormSheet title={edit ? `แก้ไข${name}` : `เพิ่ม${name}`} dirty={edit ? JSON.stringify(row) !== first : c.fields.some((f) => val(f.key))} busy={c.pending}
      missing={missing} save={edit ? "บันทึก" : `เพิ่ม${name}`} onSave={() => (edit ? c.saveThen() : c.addThen(onClose))} onClose={onClose}>
      {c.fields.map((f) => (
        <LineField key={f.key} label={f.label} note={edit && f.pk ? PK_LOCKED : undefined}>
          <CellInput f={f} compact={false} locked={!!edit && !!f.pk} value={row[f.key] ?? ""} onChange={(v) => set({ ...row, [f.key]: v })} />
        </LineField>
      ))}
    </FormSheet>
  );
}
