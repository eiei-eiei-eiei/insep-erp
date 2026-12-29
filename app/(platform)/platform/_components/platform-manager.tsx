"use client";

import { useState } from "react";
import {
  Card,
  Empty,
  Field,
  Help,
  RowBtn,
  SaveButton,
  Select,
  TableWrap,
  TextInput,
  Badge,
  useSaver, useConfirm } from "@/lib/shared/ui";
import { IconAlert, IconCheck, IconPlus } from "@/lib/shared/icons";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { BRAND_COLORS } from "@/lib/shared/branding";
import { MODULES, MODULE_LABEL, ROLE_LABEL, toRole, type ModuleKey } from "@/lib/shared/workspaces";
import type { TenantRow } from "@/lib/platform/provision";
import {
  addEntityAction,
  createTenantAction,
  renameTenantAction,
  setEntityVatAction,
  resetPasswordAction,
  setModulesAction,
  setQuotaAction,
} from "../actions";

/** ป้ายชื่อโมดูลภาษาไทย — ต้องตรงกับที่ลูกค้าเห็นในแถบเมนู ไม่งั้นคุยกันคนละเรื่องตอนซัพพอร์ต */
/**
 * คำต่อท้ายที่โชว์เฉพาะใน **ช่องติ๊กเลือกโมดูล** (มีที่ให้เขียนยาว)
 * ชื่อโมดูลตัวจริงมาจาก `MODULE_LABEL` ใน lib/shared/workspaces — 🚨 ห้ามก๊อปชื่อมาไว้ที่นี่อีก (D84)
 */
const MODULE_NOTE: Record<string, string> = {
  production: " (+ ฟอร์ม ภส.)",
};

/** ชื่อโมดูลบนจอนี้ — สั้นเสมอ ต่อคำอธิบายเฉพาะที่ที่มีที่พอ */
function moduleLabel(m: string, withNote = false): string {
  const base = MODULE_LABEL[m as ModuleKey] ?? m;
  return withNote ? base + (MODULE_NOTE[m] ?? "") : base;
}

/**
 * แผงแสดง "รหัสชั่วคราว" — ★ หัวใจของเฟส 1
 *
 * บทเรียนจาก 2026-08-12: รหัสถูกพิมพ์ลง terminal แล้วหายไปกับหน้าต่างที่ปิดไป
 * → ที่นี่ต้อง (1) เด่นจนมองข้ามไม่ได้ (2) ก๊อปได้ในคลิกเดียว (3) ไม่หายเองจนกว่าจะกดปิด
 * 🚨 ค่านี้ไม่ได้ถูกเก็บที่ไหนทั้งสิ้น — ปิดแล้วต้องรีเซ็ตใหม่เท่านั้น
 */
function SecretPanel({
  secret,
  onClose,
}: {
  secret: { title: string; username: string; password: string };
  onClose: () => void;
}) {
  const [copied, setCopied] = useState<"idle" | "ok" | "fail">("idle");
  const text = `ชื่อผู้ใช้: ${secret.username}\nรหัสผ่านชั่วคราว: ${secret.password}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("ok");
    } catch {
      setCopied("fail"); // เบราว์เซอร์ไม่อนุญาต (เช่นเปิดผ่าน http) → ให้ลากเลือกเอง
    }
  }

  return (
    <div className="rounded-lg border border-warn-line bg-warn-bg p-4">
      <div className="flex items-start gap-2">
        <IconAlert size={18} className="mt-0.5 shrink-0 text-warn" />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-bold text-warn">{secret.title}</div>
          <p className="mt-1 text-xs text-warn">
            รหัสนี้แสดง <strong>ครั้งเดียว</strong> — ไม่ได้ถูกเก็บไว้ที่ไหนเลย
            ปิดแผงนี้แล้วเรียกดูซ้ำไม่ได้ ต้องรีเซ็ตรหัสใหม่อย่างเดียว
            <br />
            ระบบจะบังคับให้ลูกค้าตั้งรหัสของตัวเองตอนล็อกอินครั้งแรก
          </p>

          <div className="mt-3 space-y-1 rounded border border-line bg-card p-3 font-mono text-sm text-ink">
            <div className="break-all">
              <span className="text-faint">ชื่อผู้ใช้ </span>
              {secret.username}
            </div>
            <div className="break-all">
              <span className="text-faint">รหัสผ่าน </span>
              <strong>{secret.password}</strong>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <RowBtn type="button" tone="primary" onClick={copy}>
              คัดลอกทั้งชุด
            </RowBtn>
            <RowBtn type="button" onClick={onClose}>
              ปิด (ก๊อปเก็บแล้ว)
            </RowBtn>
            {copied === "ok" && (
              <span className="flex items-center gap-1 text-xs text-ok">
                <IconCheck size={14} />
                คัดลอกแล้ว
              </span>
            )}
            {copied === "fail" && (
              <span className="text-xs text-crit">คัดลอกอัตโนมัติไม่ได้ — ลากเลือกข้อความด้านบนแทน</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** ติ๊กโมดูลที่ลูกค้าซื้อ — ใช้ทั้งตอนสร้างใหม่และตอนแก้แพ็กเกจ */
function ModulePicker({
  value,
  onChange,
  idPrefix,
}: {
  value: string[];
  onChange: (v: string[]) => void;
  idPrefix: string;
}) {
  return (
    <div className="flex flex-wrap gap-3">
      {MODULES.map((m) => (
        <label key={m} htmlFor={`${idPrefix}-${m}`} className="flex items-center gap-2 text-sm text-ink">
          <input
            id={`${idPrefix}-${m}`}
            type="checkbox"
            checked={value.includes(m)}
            onChange={(e) =>
              onChange(e.target.checked ? [...value, m] : value.filter((x) => x !== m))
            }
          />
          {moduleLabel(m, true)}
        </label>
      ))}
    </div>
  );
}

// ── ฟอร์มรับลูกค้าใหม่ ────────────────────────────────────────────────────────

function NewTenantForm({
  pending,
  onSubmit,
}: {
  pending: boolean;
  onSubmit: (input: {
    slug: string;
    name: string;
    color: string;
    entityId: string;
    maxEntities: number;
    modules: string[];
    isVat: boolean;
  }) => void;
}) {
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [color, setColor] = useState<string>("steel");
  const [entityId, setEntityId] = useState("EID01");
  const [maxEntities, setMaxEntities] = useState(1);
  const [modules, setModules] = useState<string[]>([...MODULES]);
  // ค่าปริยาย "จด VAT" — ตรงกับพฤติกรรมเดิมของระบบ ลูกค้าส่วนใหญ่จด
  const [isVat, setIsVat] = useState(true);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ slug, name, color, entityId, maxEntities, modules, isVat });
      }}
      className="space-y-4"
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="ชื่อย่อลูกค้า (slug) — ใช้เป็น subdomain + ชื่อผู้ใช้">
          <TextInput
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            placeholder="rongsomchai"
            autoCapitalize="off"
            spellCheck={false}
            required
          />
        </Field>
        <Field label="ชื่อกิจการที่จะแสดงในแอป">
          <TextInput
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="โรงกลั่นสมชาย"
            required
          />
        </Field>
        <Field label="ชุดสีแบรนด์">
          <Select value={color} onChange={(e) => setColor(e.target.value)}>
            {BRAND_COLORS.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="รหัสกิจการแรก">
            <TextInput
              value={entityId}
              onChange={(e) => setEntityId(e.target.value.toUpperCase())}
              spellCheck={false}
            />
          </Field>
          <Field label="โควตากิจการ">
            <TextInput
              type="number"
              min={1}
              value={maxEntities}
              onChange={(e) => setMaxEntities(Number(e.target.value))}
              className="tnum text-right"
            />
          </Field>
        </div>
      </div>

      <div>
        <div className="mb-1 text-xs font-medium tracking-wide text-muted">โมดูลที่ลูกค้าซื้อ</div>
        <ModulePicker value={modules} onChange={setModules} idPrefix="new" />

        {/* 🚨 ต้องถามตั้งแต่ตอนรับลูกค้า — ตั้งผิดแล้วเดิมแก้ไม่ได้เลย (ตอนนี้แก้ได้ที่การ์ดจัดการ) */}
        <div>
          <label className="flex items-center gap-2 text-sm text-ink">
            <input
              type="checkbox"
              checked={isVat}
              onChange={(e) => setIsVat(e.target.checked)}
              className="h-4 w-4"
            />
            กิจการแรกจดทะเบียน VAT
          </label>
          {!isVat && (
            <p className="mt-1 text-xs text-warn">
              ไม่จด VAT = ออกใบกำกับภาษีไม่ได้ (ระบบบล็อกที่ฐานข้อมูลตาม ม.86/13) ·
              เอกสารขายเป็น &ldquo;ใบเสร็จรับเงิน&rdquo; · ไม่มี ภพ.30 ให้ยื่น
            </p>
          )}
        </div>
        <p className="mt-1 text-xs text-faint">
          ต้องเลือกอย่างน้อย 1 โมดูล — ไม่เลือกเลยระบบจะถือว่าเปิดทุกโมดูล (ค่า fail-open ตาม D53)
        </p>
      </div>

      <div className="flex items-center gap-3">
        <SaveButton pending={pending} pendingText="กำลังสร้าง…">
          สร้างลูกค้าใหม่
        </SaveButton>
        <span className="text-xs text-faint">
          ได้ระบบเปล่า ไม่มีข้อมูลตัวอย่าง · ผู้ใช้ที่สร้างให้คือ <code>owner-{slug || "slug"}</code>
        </span>
      </div>
    </form>
  );
}

// ── แผงจัดการลูกค้า 1 ราย ─────────────────────────────────────────────────────

function TenantPanel({
  t,
  pending,
  onRename,
  onModules,
  onQuota,
  onAddEntity,
  onSetVat,
  onReset,
}: {
  t: TenantRow;
  pending: boolean;
  onRename: (slug: string, name: string) => void;
  onModules: (modules: string[]) => void;
  onQuota: (n: number) => void;
  onAddEntity: (e: { entityId: string; name: string; isVat: boolean }) => void;
  onSetVat: (entityId: string, isVat: boolean) => void;
  onReset: (userId: string, username: string) => void;
}) {
  const df = useDateFmt();
  const [modules, setModules] = useState<string[]>(t.modules.length ? t.modules : [...MODULES]);
  const [quota, setQuota] = useState(t.maxEntities);
  const [entityId, setEntityId] = useState("");
  const [entityName, setEntityName] = useState("");
  const [isVat, setIsVat] = useState(true);
  const [slug, setSlug] = useState(t.slug);
  const [name, setName] = useState(t.name);

  const quotaFull = t.entities.length >= t.maxEntities;
  const slugNorm = slug.trim().toLowerCase();
  const renameDirty = slugNorm !== t.slug || name.trim() !== t.name;
  const { confirmNode, ask } = useConfirm();

  return (
    <Card className="space-y-6">
      {confirmNode}
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line-soft pb-3">
        <div>
          <h2 className="text-base font-bold text-ink">{t.name}</h2>
          <div className="text-xs text-faint">
            {t.slug} · เปิดใช้เมื่อ {df.date(t.createdAt)}
          </div>
        </div>
        {!t.isActive && <Badge tone="crit">ปิดใช้งาน</Badge>}
      </div>

      {/* ── ชื่อย่อ / ชื่อลูกค้า — เปลี่ยนแค่แถว tenants (D122) ── */}
      <div>
        <h3 className="mb-2 text-sm font-semibold text-ink">ชื่อย่อ / ชื่อลูกค้า</h3>
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-48">
            <Field label="ชื่อย่อ (a-z 0-9 -)">
              <TextInput value={slug} onChange={(e) => setSlug(e.target.value)} />
            </Field>
          </div>
          <div className="min-w-56 flex-1">
            <Field label="ชื่อลูกค้า (ในหน้านี้)">
              <TextInput value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
          </div>
          <SaveButton
            pending={pending}
            disabled={!renameDirty}
            title={renameDirty ? undefined : "ยังไม่ได้แก้อะไร"}
            onClick={() => onRename(slug, name)}
            type="button"
          >
            บันทึกชื่อ
          </SaveButton>
          {!renameDirty && <span className="pb-2 text-xs text-faint">ยังไม่ได้แก้อะไร</span>}
        </div>
        <p className="mt-2 text-xs text-faint">
          ข้อมูลกิจการ การตั้งค่า แบรนด์ที่ลูกค้าเห็น และชื่อผู้ใช้ (เช่น owner-{t.slug}) ไม่เปลี่ยน
          · ชื่อแบรนด์บนแอปลูกค้าแก้ที่ ตั้งค่า → แบรนด์ ของลูกค้าเอง
        </p>
        {slugNorm !== t.slug && (
          <p className="mt-1 text-xs text-warn">
            เปลี่ยนชื่อย่อแล้ว ลิงก์หน้าล็อกอินแบบชื่อย่อ ({t.slug}.…) จะใช้ไม่ได้ ต้องใช้ชื่อใหม่แทน
            · ไฟล์สำรองข้อมูลที่ลูกค้าโหลดไว้ก่อนเปลี่ยน ตอนเอากลับต้องระบุ --tenant เอง
          </p>
        )}
      </div>

      {/* ── โมดูลตามแพ็กเกจ ── */}
      <div className="border-t border-line-soft pt-4">
        <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-ink">
          โมดูลที่เปิดใช้
          <Help>
            ลูกค้าเห็นเมนูใหม่ทันทีที่รีเฟรช · ลูกค้าเปลี่ยนค่านี้เองไม่ได้ (ตาราง tenants ไม่มี policy update)
          </Help>
        </h3>
        <ModulePicker value={modules} onChange={setModules} idPrefix={`m-${t.id}`} />
        <div className="mt-3">
          <SaveButton pending={pending} onClick={() => onModules(modules)} type="button">
            บันทึกโมดูล
          </SaveButton>
        </div>
      </div>

      {/* ── โควตากิจการ (แยกจากปุ่มเพิ่มกิจการโดยตั้งใจ — D53) ── */}
      <div className="border-t border-line-soft pt-4">
        <h3 className="mb-1 text-sm font-semibold text-ink">โควตากิจการ (add-on)</h3>
        <p className="mb-2 text-xs text-faint">
          ใช้ไป {t.entities.length} จาก {t.maxEntities} · ขยายโควตา = ยืนยันว่าลูกค้าจ่ายค่า add-on แล้ว
          จึงแยกจากปุ่ม “เพิ่มกิจการ” คนละขั้น
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-28">
            <TextInput
              type="number"
              min={1}
              value={quota}
              onChange={(e) => setQuota(Number(e.target.value))}
              className="tnum text-right"
            />
          </div>
          <SaveButton pending={pending} onClick={() => onQuota(quota)} type="button">
            บันทึกโควตา
          </SaveButton>
        </div>
      </div>

      {/* ── กิจการ ── */}
      <div className="border-t border-line-soft pt-4">
        <h3 className="mb-2 text-sm font-semibold text-ink">กิจการ</h3>
        <TableWrap minWidth={420}>
          <table className="tbl tbl-cards">
            <thead>
              <tr>
                <th>รหัส</th>
                <th>ชื่อ</th>
                <th>VAT</th>
                <th>ค่าเริ่มต้น</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {t.entities.map((e) => (
                <tr key={e.entityId}>
                  <td className="c-a font-medium text-ink">{e.entityId}</td>
                  <td className="c-t">{e.name}</td>
                  <td className="c-s">{e.isVat ? "จด VAT" : <span className="text-warn">ไม่จด VAT</span>}</td>
                  <td className="c-s">{e.isDefault && <><span className="hidden md:inline">✓</span><span className="md:hidden">กิจการค่าเริ่มต้น</span></>}</td>
                  <td className="c-x">
                    {/* 🚨 จุดเดียวที่แก้ is_vat ได้ — หน้าตั้งค่าฝั่งลูกค้าจงใจไม่มี (D55) */}
                    <RowBtn
                      type="button"
                      disabled={pending}
                      onClick={async () => {
                        const to = !e.isVat;
                        const warn = to
                          ? "จะออกใบกำกับภาษีได้ และมี ภพ.30 ให้ยื่น"
                          : "จะออกใบกำกับภาษีไม่ได้อีก (ระบบบล็อกที่ฐานข้อมูลตาม ม.86/13) เอกสารขายจะเป็นใบเสร็จรับเงินแทน";
                        const ok = await ask({
                          title: `เปลี่ยน ${e.entityId} เป็น "${to ? "จด VAT" : "ไม่จด VAT"}"?`,
                          detail: [warn, "", "เอกสารที่ออกไปแล้วไม่ถูกแก้ย้อนหลัง"].join("\n"),
                          confirmText: to ? "เปลี่ยนเป็นจด VAT" : "เปลี่ยนเป็นไม่จด VAT",
                          danger: !to,
                        });
                        if (!ok) return;
                        onSetVat(e.entityId, to);
                      }}
                    >
                      {e.isVat ? "เปลี่ยนเป็นไม่จด VAT" : "เปลี่ยนเป็นจด VAT"}
                    </RowBtn>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onAddEntity({ entityId, name: entityName, isVat });
            setEntityId("");
            setEntityName("");
          }}
          className="mt-3 flex flex-wrap items-end gap-3"
        >
          <div className="w-28">
            <Field label="รหัสใหม่">
              <TextInput
                value={entityId}
                onChange={(ev) => setEntityId(ev.target.value.toUpperCase())}
                placeholder="EID02"
                spellCheck={false}
                required
              />
            </Field>
          </div>
          <div className="min-w-[12rem] flex-1">
            <Field label="ชื่อกิจการ">
              <TextInput
                value={entityName}
                onChange={(ev) => setEntityName(ev.target.value)}
                placeholder="สมชาย (บุคคลธรรมดา)"
                required
              />
            </Field>
          </div>
          <label className="flex min-h-[44px] items-center gap-2 text-sm text-ink">
            <input
              type="checkbox"
              checked={isVat}
              onChange={(ev) => setIsVat(ev.target.checked)}
            />
            จด VAT
          </label>
          <SaveButton pending={pending} disabled={quotaFull} pendingText="กำลังเพิ่ม…">
            เพิ่มกิจการ
          </SaveButton>
        </form>

        {quotaFull && (
          <p className="mt-2 text-xs text-warn">
            โควตาเต็มแล้ว ({t.entities.length}/{t.maxEntities}) — ขยายโควตาด้านบนก่อน
          </p>
        )}
      </div>

      {/* ── ผู้ใช้ + รีเซ็ตรหัส ── */}
      <div className="border-t border-line-soft pt-4">
        <h3 className="mb-2 text-sm font-semibold text-ink">ผู้ใช้ของลูกค้ารายนี้</h3>
        <TableWrap minWidth={520}>
          <table className="tbl tbl-cards">
            <thead>
              <tr>
                <th>ชื่อผู้ใช้</th>
                <th>ชื่อที่แสดง</th>
                <th>สิทธิ์</th>
                <th>สถานะรหัส</th>
                <th className="act"></th>
              </tr>
            </thead>
            <tbody>
              {t.users.map((u) => (
                <tr key={u.id}>
                  <td className="c-t font-medium text-ink">{u.username ?? "—"}</td>
                  <td className="c-s">{u.displayName ?? "—"}</td>
                  <td className="c-s">{ROLE_LABEL[toRole(u.role)]}</td>
                  <td className="c-s">
                    {u.mustChangePassword ? (
                      <Badge tone="warn">รอเจ้าตัวตั้งรหัสเอง</Badge>
                    ) : (
                      <Badge tone="ok">ตั้งเองแล้ว</Badge>
                    )}
                  </td>
                  <td className="c-a act">
                    <RowBtn
                      type="button"
                      tone="red"
                      disabled={pending}
                      onClick={() => onReset(u.id, u.username ?? "")}
                    >
                      รีเซ็ตรหัส
                    </RowBtn>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
        {t.users.length === 0 && <Empty>— ยังไม่มีผู้ใช้ —</Empty>}
      </div>
    </Card>
  );
}

// ── หน้าหลัก ─────────────────────────────────────────────────────────────────

export function PlatformManager({ tenants }: { tenants: TenantRow[] }) {
  const df = useDateFmt();
  const { pending, run, setMsg } = useSaver();
  const { confirmNode, ask } = useConfirm();
  const [showNew, setShowNew] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [secret, setSecret] = useState<{ title: string; username: string; password: string } | null>(
    null,
  );

  const open = tenants.find((t) => t.id === openId) ?? null;

  /** แสดงรหัสชั่วคราวที่ action คืนมา — ค่านี้ไม่ได้ถูกเก็บที่ไหน ต้องขึ้นจอเดี๋ยวนั้น */
  function showSecret(title: string) {
    return (data?: unknown) => {
      const d = data as { username?: string; password?: string } | undefined;
      if (d?.password) setSecret({ title, username: d.username ?? "", password: d.password });
    };
  }

  return (
    <div className="space-y-5">
      {confirmNode}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-ink">ลูกค้าทั้งหมด</h1>
          <p className="text-sm text-faint">
            {tenants.length} ราย · รับลูกค้าใหม่ · เปลี่ยนแพ็กเกจ · รีเซ็ตรหัส — ไม่ต้องเปิด terminal
          </p>
        </div>
        <RowBtn type="button" tone="primary" onClick={() => setShowNew((v) => !v)}>
          <span className="inline-flex items-center gap-1">
            <IconPlus size={14} />
            {showNew ? "ปิดฟอร์ม" : "รับลูกค้าใหม่"}
          </span>
        </RowBtn>
      </div>

      {secret && <SecretPanel secret={secret} onClose={() => setSecret(null)} />}

      {showNew && (
        <Card title="รับลูกค้าใหม่">
          <NewTenantForm
            pending={pending}
            onSubmit={(input) =>
              run(() => createTenantAction(input), "สร้างลูกค้าใหม่แล้ว", showSecret("รหัสผ่านชั่วคราวของลูกค้าใหม่"))
            }
          />
        </Card>
      )}

      <Card>
        <TableWrap minWidth={760}>
          <table className="tbl tbl-cards">
            <thead>
              <tr>
                <th>ชื่อย่อ</th>
                <th>ชื่อกิจการ</th>
                <th>โมดูล</th>
                <th className="num">กิจการ</th>
                <th className="num">ผู้ใช้</th>
                <th>เปิดใช้เมื่อ</th>
                <th className="act"></th>
              </tr>
            </thead>
            <tbody>
              {tenants.map((t) => (
                <tr key={t.id} className={t.id === openId ? "editing" : undefined}>
                  <td className="c-s font-medium md:text-ink">{t.slug}</td>
                  <td className="c-t">{t.name}</td>
                  <td className="c-s">
                    <span className="flex flex-wrap gap-1">
                      {MODULES.filter((m) => t.modules.includes(m)).map((m) => (
                        <Badge key={m} tone="brand">
                          {moduleLabel(m)}
                        </Badge>
                      ))}
                      {t.modules.length === 0 && <Badge tone="warn">ไม่ได้ตั้ง = เปิดหมด</Badge>}
                    </span>
                  </td>
                  <td className="c-k num" data-l="กิจการ">
                    {t.entities.length}/{t.maxEntities}
                  </td>
                  <td className="c-k num" data-l="ผู้ใช้">{t.users.length}</td>
                  <td className="c-k" data-l="เปิดใช้เมื่อ">{df.date(t.createdAt)}</td>
                  <td className="c-a act">
                    <RowBtn type="button" onClick={() => setOpenId(t.id === openId ? null : t.id)}>
                      {t.id === openId ? "ปิด" : "จัดการ"}
                    </RowBtn>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
        {tenants.length === 0 && <Empty>— ยังไม่มีลูกค้า กด “รับลูกค้าใหม่” เพื่อเริ่ม —</Empty>}
      </Card>

      {open && (
        <TenantPanel
          key={open.id}
          t={open}
          pending={pending}
          onRename={(slug, name) =>
            run(
              () => renameTenantAction({ tenantId: open.id, slug, name }),
              "บันทึกชื่อแล้ว",
            )
          }
          onModules={(modules) =>
            run(
              () => setModulesAction({ tenantId: open.id, slug: open.slug, modules }),
              "บันทึกโมดูลแล้ว",
            )
          }
          onQuota={(maxEntities) =>
            run(
              () => setQuotaAction({ tenantId: open.id, slug: open.slug, maxEntities }),
              "บันทึกโควตาแล้ว",
            )
          }
          onAddEntity={(e) =>
            run(
              () => addEntityAction({ tenantId: open.id, slug: open.slug, ...e }),
              `เพิ่มกิจการ ${e.entityId} แล้ว`,
            )
          }
          onSetVat={(entityId, isVat) =>
            run(
              () => setEntityVatAction({ tenantId: open.id, slug: open.slug, entityId, isVat }),
              `${entityId} เปลี่ยนเป็น ${isVat ? "จด VAT" : "ไม่จด VAT"} แล้ว`,
            )
          }
          onReset={async (userId, username) => {
            setMsg(null);
            if (
              !(await ask({
                title: `รีเซ็ตรหัสผ่านของ "${username}"?`,
                detail: "รหัสเดิมจะใช้ไม่ได้ทันที และเจ้าตัวต้องตั้งรหัสใหม่ตอนล็อกอินครั้งถัดไป",
                confirmText: "รีเซ็ตรหัสผ่าน",
                danger: true,
              }))
            )
              return;
            run(
              () => resetPasswordAction({ tenantId: open.id, slug: open.slug, userId }),
              "ตั้งรหัสชั่วคราวใหม่แล้ว",
              showSecret(`รหัสผ่านชั่วคราวของ ${username}`),
            );
          }}
        />
      )}
    </div>
  );
}
