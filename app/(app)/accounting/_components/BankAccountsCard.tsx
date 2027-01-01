"use client";

/**
 * D125 — การ์ดบัญชีเงินในแท็บตั้งค่า (แทนฟอร์ม "พิมพ์ชื่อเดิมแล้วกดเพิ่ม" แบบเก่า)
 *
 * · แต่ละแถวมีปุ่ม แก้ไข / ปิดใช้ / ลบ · เพิ่มบัญชีผ่านป๊อปอัพตัวเดียวกับแก้ไข
 * · เปลี่ยนชื่อ = ตามไปแก้ทุกบิล/ค่าตั้งที่อ้างชื่อเดิม (fn_rename_bank_account · 0089)
 * · ลบได้เฉพาะบัญชีที่ไม่มีอะไรอ้างถึง — นอกนั้นปุ่มเทา + บอกเหตุผล (ซ่อนปุ่มแย่กว่าปุ่มเทา D86)
 * ★ ประโยค/เงื่อนไขทุกตัวตัดสินใน lib/accounting/bankAccounts (มีเทส A25)
 */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  getBankAccountAdminAction,
  saveBankAccountAction,
  setBankAccountActiveAction,
  deleteBankAccountAction,
} from "../actions";
import type { BankAccountAdminRow } from "../data";
import type { Bootstrap } from "./types";
import { Badge, Field, IconBtn, NumBox, RowBtn, SaveButton, TextInput, fmt, useSaver, useRead, LoadError } from "./ui";
import { ListEmpty, ListRow, SettingsCard } from "@/lib/shared/settings";
import { IconEdit, IconPlus, IconTrash } from "@/lib/shared/icons";
import { Modal, ModalCancel, SuggestInput, useConfirm } from "@/lib/shared/ui";
import {
  accountNameError,
  usageText,
  deleteBlockReason,
  deactivateWarn,
  renameDoneText,
  renameWarnText,
} from "@/lib/accounting/bankAccounts";
import { Button, SkeletonText } from "@/lib/shared/page";
import { ListCard } from "@/lib/shared/listCard";
import { usePhone } from "@/lib/shared/usePhone";

const KIND_OPTIONS = ["ออมทรัพย์", "กระแสรายวัน", "ฝากประจำ", "เงินสด", "เงินสดย่อย", "บัตรเครดิต", "e-Wallet"];

type Form = {
  accountId?: string;
  originalName: string;
  name: string;
  kind: string;
  opening: number;
  openingDate: string;
  ents: string[];
};

export function BankAccountsCard({ boot, onCount }: { boot: Bootstrap; onCount?: (n: number | null) => void }) {
  const router = useRouter();
  const phone = usePhone();
  const { pending, run, setMsg } = useSaver();
  const { ask, confirmNode } = useConfirm();
  const { data, err, reload } = useRead(() => getBankAccountAdminAction(), []);
  const [form, setForm] = useState<Form | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  const multiEntity = boot.entities.length > 1;
  const entName = (id: string) => boot.entities.find((e) => e.entity_id === id)?.name ?? id;

  const rows = data ?? [];
  const inactiveCount = rows.filter((r) => !r.active).length;
  const shown = rows.filter((r) => showInactive || r.active);
  const activeCount = data ? rows.filter((r) => r.active).length : null;
  useEffect(() => { onCount?.(activeCount); }, [activeCount, onCount]);

  /** บันทึกสำเร็จ → โหลดการ์ดนี้ใหม่ + ให้แท็บอื่น (ช่องเลือกบัญชี) เห็นค่าใหม่ทันที */
  function refreshAll() {
    reload();
    router.refresh();
  }

  function openNew() {
    setMsg(null); setFormErr(null);
    setForm({ originalName: "", name: "", kind: "", opening: 0, openingDate: "", ents: [] });
  }
  function openEdit(r: BankAccountAdminRow) {
    setMsg(null); setFormErr(null);
    setForm({ accountId: r.accountId, originalName: r.accountName, name: r.accountName, kind: r.kind, opening: r.openingBalance, openingDate: r.openingDate, ents: r.entityIds });
  }

  function save() {
    if (!form) return;
    const e = accountNameError(form.name, rows.map((r) => r.accountName), form.originalName || null);
    if (e) { setFormErr(e); return; }
    setFormErr(null);
    run(
      () => saveBankAccountAction({
        accountId: form.accountId,
        accountName: form.name,
        entityIds: form.ents,
        kind: form.kind,
        openingBalance: form.opening,
        openingDate: form.openingDate || null,
      }),
      form.accountId ? "บันทึกบัญชีแล้ว" : "เพิ่มบัญชีแล้ว",
      (d) => {
        const renamed = (d as { renamed?: Record<string, number> | null } | undefined)?.renamed;
        if (renamed?.changed) setMsg({ ok: true, text: renameDoneText(renamed) });
        setForm(null);
        refreshAll();
      },
    );
  }

  async function toggleActive(r: BankAccountAdminRow) {
    if (r.active) {
      const warn = deactivateWarn(r.usage, r.balance);
      const ok = await ask({
        title: `ปิดใช้บัญชี "${r.accountName}"?`,
        detail: "บัญชีจะไม่โผล่ในช่องเลือกบัญชีของบิลใหม่ · บิลเก่า ยอดคงเหลือ และรายงานยังอยู่ครบ · เปิดใช้คืนได้ทุกเมื่อ" + (warn ? `\n\n⚠️ ${warn}` : ""),
        confirmText: "ปิดใช้",
      });
      if (!ok) return;
    }
    run(() => setBankAccountActiveAction(r.accountId, !r.active), r.active ? "ปิดใช้บัญชีแล้ว" : "เปิดใช้บัญชีแล้ว", refreshAll);
  }

  async function del(r: BankAccountAdminRow) {
    const ok = await ask({ title: `ลบบัญชี "${r.accountName}"?`, detail: "บัญชีนี้ยังไม่มีรายการ ลบแล้วไม่มีอะไรหาย", confirmText: "ลบ", danger: true });
    if (!ok) return;
    run(() => deleteBankAccountAction(r.accountName), "ลบบัญชีแล้ว", refreshAll);
  }

  const editing = form?.accountId ? rows.find((r) => r.accountId === form.accountId) : undefined;
  const renaming = !!form?.accountId && form.name.trim() !== form.originalName;

  return (
    <SettingsCard
      title="บัญชีเงิน"
      count={activeCount}
      unit="บัญชี"
      help={<>คงเหลือ = ยอดยกมา + เงินเข้า − เงินออก ถึงวันนี้ (ตัวเดียวกับแท็บ บัญชี &amp; เงินสด)</>}
      action={
        <Button onClick={openNew} tone="primary">
          <IconPlus size={16} /> เพิ่มบัญชี
        </Button>
      }
    >
      {confirmNode}
      <LoadError err={err} onRetry={reload} what="บัญชีเงิน" />
      {!data ? (err ? <ListEmpty>— โหลดไม่สำเร็จ —</ListEmpty> : <SkeletonText lines={3} what="บัญชีเงิน" />) : rows.length === 0 ? (
        <ListEmpty>ยังไม่มีบัญชีเงิน — กด เพิ่มบัญชี (บิลทุกใบต้องเลือกบัญชีที่เงินเข้า/ออก)</ListEmpty>
      ) : (
        <>
          {shown.map((r) => {
            const block = deleteBlockReason(r.usage);
            const sub = [
              r.kind || null,
              multiEntity ? (r.entityIds.length ? r.entityIds.map(entName).join(", ") : "ทุกกิจการ") : null,
              usageText(r.usage),
            ].filter(Boolean).join(" · ");
            // D251 — มือถือ: ชื่อ/ยอดได้เต็มบรรทัด ปุ่มอยู่หลัง ⋮ และปัดซ้าย (เดิม 3 ปุ่มบีบชื่อเหลือครึ่งจอ)
            if (phone) return (
              <ListCard
                key={r.accountId}
                flat
                faded={!r.active}
                title={<>{r.accountName}{!r.active && <Badge tone="neutral" className="ml-1.5">ปิดใช้</Badge>}</>}
                amount={r.balance == null ? "—" : fmt(r.balance)}
                sub={<><div>{sub}</div><div className="tnum">ยอดยกมา {fmt(r.openingBalance)}</div></>}
                menuTitle={r.accountName}
                actions={[
                  { key: "edit", label: "แก้ไข", onClick: () => openEdit(r) },
                  { key: "active", label: r.active ? "ปิดใช้" : "เปิดใช้", disabled: pending, onClick: () => void toggleActive(r) },
                  { key: "del", label: "ลบ", tone: "danger", disabled: pending, reason: block, onClick: () => void del(r) },
                ]}
                swipe={["edit", "active", "del"]}
              />
            );
            return (
              <ListRow
                key={r.accountId}
                dim={!r.active}
                title={<>{r.accountName}{!r.active && <Badge tone="neutral" className="ml-1.5">ปิดใช้</Badge>}</>}
                sub={sub}
                meta={
                  <span className="tnum">
                    <span className="font-semibold text-ink">{r.balance == null ? "—" : fmt(r.balance)}</span>
                    <span className="ml-2 text-xs text-faint sm:ml-0 sm:block">ยกมา {fmt(r.openingBalance)}</span>
                  </span>
                }
                actions={
                  <>
                    <RowBtn onClick={() => toggleActive(r)} disabled={pending}>{r.active ? "ปิดใช้" : "เปิดใช้"}</RowBtn>
                    <IconBtn onClick={() => openEdit(r)} aria-label={`แก้ไข ${r.accountName}`} title="แก้ไข"><IconEdit size={16} /></IconBtn>
                    <IconBtn tone="red" onClick={() => del(r)} disabled={pending || !!block} aria-label={`ลบ ${r.accountName}`} title={block ?? "ลบบัญชีนี้"}><IconTrash size={16} /></IconBtn>
                  </>
                }
              />
            );
          })}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line-soft py-2 text-xs text-muted">
            <span>บัญชีที่มีรายการแล้วลบไม่ได้ ให้กด ปิดใช้ แทน (ประวัติยังอยู่ครบ)</span>
            {inactiveCount > 0 && (
              <label className="ml-auto flex items-center gap-1.5">
                <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
                แสดงบัญชีที่ปิดใช้ ({inactiveCount})
              </label>
            )}
          </div>
        </>
      )}

      {form && (
        <Modal
          title={form.accountId ? "แก้ไขบัญชีเงิน" : "เพิ่มบัญชีเงิน"}
          onClose={() => setForm(null)}
          size="md"
          busy={pending}
          onSubmit={save}
          footer={
            <>
              <ModalCancel onClick={() => setForm(null)} />
              <SaveButton pending={pending} onClick={save}>บันทึก</SaveButton>
            </>
          }
        >
            <div className="space-y-3">
              <Field label="ชื่อบัญชี"><TextInput value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="เช่น กสิกร ออมทรัพย์ 123-4" /></Field>
              {renaming && <p className="text-xs text-warn">⚠️ {renameWarnText(form.originalName, editing?.usage)}</p>}
              <Field label="ประเภท">
                <SuggestInput value={form.kind} onChange={(v) => setForm({ ...form, kind: v })} options={KIND_OPTIONS} placeholder="เลือกหรือพิมพ์เอง" listId="acct-settings-bank-kind" />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="ยอดยกมา"><NumBox value={form.opening} blankZero onChange={(v) => setForm({ ...form, opening: v === "" ? 0 : v })} /></Field>
                <Field label="ยอดยกมา ณ วันที่ (ถ้ามี)"><TextInput type="date" value={form.openingDate} onChange={(e) => setForm({ ...form, openingDate: e.target.value })} /></Field>
              </div>
              {multiEntity ? (
                <div>
                  <span className="mb-1 block text-sm text-muted">กิจการที่ใช้บัญชีนี้ (ไม่ติ๊ก = ใช้ร่วมทุกกิจการ)</span>
                  <div className="flex flex-col gap-1">
                    {boot.entities.map((en) => (
                      <label key={en.entity_id} className="flex items-center gap-1.5 text-sm">
                        <input type="checkbox" checked={form.ents.includes(en.entity_id)} onChange={(e) => setForm({ ...form, ents: e.target.checked ? [...form.ents, en.entity_id] : form.ents.filter((x) => x !== en.entity_id) })} />
                        {en.name}
                      </label>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
            {formErr && <p className="mt-2 text-sm text-crit">{formErr}</p>}
        </Modal>
      )}
    </SettingsCard>
  );
}
