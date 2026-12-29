"use client";

/**
 * ของทำเองในร้าน — ส่วนที่ 4 ของแท็บสต็อก (D130)
 *
 * · ตั้งของทำเอง: ชื่อ · หน่วย · สูตรมาตรฐานต่อ 1 ล็อต · 1 ล็อตได้ประมาณเท่าไร (แก้ได้ตลอด — มีผลกับล็อตถัดไป)
 * · ทำล็อต: กี่ล็อต (0.3 ได้) → วัตถุดิบ/ปริมาณที่ได้เติมให้ แก้ได้ → 2 ปุ่ม
 *     ทำเสร็จแล้ว (เข้าสต็อกเลย) · เริ่มแช่ (ตัดวัตถุดิบวันนี้ ของยังไม่เข้า → กด เสร็จแล้ว ทีหลัง)
 * · ประวัติล็อต · ยกเลิกล็อต (แช่อยู่ = ได้เสมอ · เสร็จแล้ว = ได้เฉพาะตอนยังเป็นการเคลื่อนไหวล่าสุด)
 *
 * ★ ตรรกะ/ประโยคตัดสินใน lib/bar/prep.ts (golden B27) · ช่องกรอกวัตถุดิบใช้ RecipeEditor ชุดเดียวกับเมนู (mode="prep")
 * 🚨 ห้ามประกาศคอมโพเนนต์ซ้อนข้างในคอมโพเนนต์ (D71)
 */
import { useState } from "react";
import type { BarBoot } from "../data";
import type { BarItem } from "@/lib/bar/types";
import { cleanRecipe, blankRecipeRow, type RecipeDraftRow } from "@/lib/bar/recipe";
import {
  scaleInputs, scaledYield, prepRecipeText, batchPreview, batchPerUnit, lastFinished, perUnitChange, soakDays,
  batchesOf, soakingBatches, cancelBlock, cancelConfirmText, prepEditError, batchError,
  type PrepDef, type PrepBatch,
} from "@/lib/bar/prep";
import { stockText, numText } from "@/lib/bar/units";
import {
  Card, TextInput, NumBox, Field, Badge, Empty, Help, Modal, ModalCancel, SuggestInput, LoadError,
  fmt, useSaver, useRead, useConfirm,
} from "@/lib/shared/ui";
import {
  prepDataAction, prepSaveAction, prepDeleteAction, prepStartAction, prepFinishAction, prepCancelAction,
} from "../actions";
import { RecipeEditor } from "./RecipeEditor";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { Button, SkeletonCard } from "@/lib/shared/page";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { TextBtn } from "@/lib/shared/ui";
import { IconCheck, IconClock, IconEdit, IconFlask, IconTrash } from "@/lib/shared/icons";
import { ListCard } from "@/lib/shared/listCard";
import { usePhone } from "@/lib/shared/usePhone";
import { prepRowActions, soakingRowActions, type PrepActionKey, type SoakingActionKey } from "@/lib/bar/rowActions";

type PrepData = { canSeeCost: boolean; preps: PrepDef[]; batches: PrepBatch[] };
type Res = { ok: boolean; error?: string; data?: unknown };

async function loadPrep(entityId: string): Promise<PrepData> {
  const r = await prepDataAction(entityId);
  if (!r.ok) throw new Error(r.error ?? "อ่านข้อมูลของทำเองไม่สำเร็จ");
  return r.data as PrepData;
}

const UNITS = ["ml", "g", "ชิ้น"];

/**
 * ทุนต่อหน่วยของของทำเองมักเป็นสตางค์ (0.0375 บาท/ml) — ปัด 2 ตำแหน่งแบบเงินแล้วเทียบล็อตไม่ได้
 * 🐛 เจอตอนเทสเบราว์เซอร์: 0.1667 กับ 0.1786 ขึ้นเป็น 0.17/0.18 · ใช้ 4 ตำแหน่งให้ตรงกับประวัติราคารับของ (D126)
 */
const perUnitText = (v: number) => numText(v, 4);

export function PrepView({ boot, onReload }: { boot: BarBoot; onReload: () => Promise<void> }) {
  // ทาง Y (D191) — กิจการของจอ ส่งไปกับทุก action (แท็บค้างจอกิจการเก่า = DB บล็อก ไม่บันทึกผิดกิจการ)
  const { entityId } = useScreenEntity();
  const df = useDateFmt();
  const prep = useRead(() => loadPrep(boot.entityId), [boot.entityId], { skip: !boot.entityId });
  const { setMsg } = useSaver();
  const { confirmNode, ask } = useConfirm();
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<{ def: PrepDef | null } | null>(null);
  const [making, setMaking] = useState<PrepDef | null>(null);
  const [finishing, setFinishing] = useState<PrepBatch | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const phone = usePhone();
  const data = prep.data;
  const byId = new Map(boot.items.map((i) => [i.itemId, i]));
  const now = Date.now();

  async function run(fn: () => Promise<Res>, okText: string | ((d: unknown) => string)): Promise<boolean> {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fn();
      if (!r.ok) {
        setMsg({ ok: false, text: r.error ?? "บันทึกไม่สำเร็จ" });
        return false;
      }
      prep.reload();
      await onReload();
      setMsg({ ok: true, text: typeof okText === "function" ? okText(r.data) : okText });
      return true;
    } finally {
      setBusy(false);
    }
  }

  async function cancel(b: PrepBatch) {
    const unit = byId.get(b.itemId)?.unit ?? "";
    const ok = await ask({
      title: `ยกเลิกล็อต ${b.batchId}?`,
      detail: cancelConfirmText(b, unit),
      confirmText: "ยกเลิกล็อต",
      cancelText: "กลับ",
      danger: true,
    });
    if (ok) await run(() => prepCancelAction(entityId, b.batchId), `ยกเลิกล็อต ${b.batchId} แล้ว`);
  }

  if (!data) {
    return (
      <>
        <LoadError err={prep.err} onRetry={prep.reload} what="ของทำเอง" />
        {!prep.err && <SkeletonCard rows={3} cols={4} what="ของทำเอง" />}
      </>
    );
  }

  const soaking = soakingBatches(data.batches);
  const defs = [...data.preps].sort((a, b) =>
    (byId.get(a.itemId)?.name ?? "").localeCompare(byId.get(b.itemId)?.name ?? "", "th"),
  );

  async function removePrep(d: PrepDef, name: string) {
    const ok = await ask({
      title: `ลบ ${name}?`,
      detail: "ยังไม่เคยทำล็อต · ลบทั้งสูตรและวัตถุดิบตัวนี้ (สูตรเมนูที่ใช้อยู่จะทำให้ลบไม่ได้)",
      confirmText: "ลบ",
      danger: true,
    });
    if (ok) await run(() => prepDeleteAction(entityId, d.itemId), `ลบ ${name} แล้ว`);
  }
  // D244 — ปุ่ม + สิทธิ์ตัดสินที่ lib/bar/rowActions (จอคอม · ปัด · ⋮ ลิสต์เดียวกัน)
  const soakActions = (b: PrepBatch) => {
    const does: Record<SoakingActionKey, { icon: React.ReactNode; onClick: () => void }> = {
      finish: { icon: <IconCheck size={16} />, onClick: () => setFinishing(b) },
      cancel: { icon: <IconTrash size={16} />, onClick: () => void cancel(b) },
    };
    return soakingRowActions(boot.canWrite).map((a) => ({ ...a, ...does[a.key], disabled: busy }));
  };
  const defActions = (d: PrepDef, name: string, batches: number) => {
    const does: Record<PrepActionKey, { icon: React.ReactNode; onClick: () => void }> = {
      make: { icon: <IconFlask size={16} />, onClick: () => setMaking(d) },
      edit: { icon: <IconEdit size={16} />, onClick: () => setEdit({ def: d }) },
      history: { icon: <IconClock size={16} />, onClick: () => setOpen(open === d.itemId ? null : d.itemId) },
      delete: { icon: <IconTrash size={16} />, onClick: () => void removePrep(d, name) },
    };
    return prepRowActions({ canWrite: boot.canWrite, batches, historyOpen: open === d.itemId }).map((a) => ({ ...a, ...does[a.key], disabled: busy && a.key !== "history" }));
  };

  return (
    <div className="space-y-4">
      {confirmNode}

      {soaking.length > 0 && (
        <Card title={`กำลังแช่ ${soaking.length} ล็อต`}>
          {soaking.map((b) => {
            const it = byId.get(b.itemId);
            const acts = soakActions(b);
            const info = `${b.batchId} · ${numText(b.multiplier)} ล็อต · เริ่ม ${df.date(b.startDate)} · แช่มาแล้ว ${soakDays(b.startedAt, now)} วัน${data.canSeeCost ? ` · ทุน ${fmt(b.costTotal)}` : ""}`;
            if (phone) {
              const finish = acts.find((a) => a.key === "finish");
              return (
                <ListCard key={b.batchId} flat title={it?.name ?? b.itemId} sub={info} openLabel={`ล็อต ${b.batchId}`} actions={acts} swipe={["cancel"]}>
                  {finish && <Button type="button" tone="primary" className="w-full" disabled={finish.disabled} onClick={finish.onClick}>{finish.label}</Button>}
                </ListCard>
              );
            }
            return (
              <div key={b.batchId} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line-soft py-2 text-sm last:border-0">
                <b className="text-ink">{it?.name ?? b.itemId}</b>
                <span className="text-xs text-muted">{info}</span>
                <span className="ml-auto flex gap-3">
                  {acts.map((a) =>
                    a.tone === "primary" ? (
                      <Button key={a.key} type="button" disabled={a.disabled} onClick={a.onClick} tone="primary" size="sm">{a.label}</Button>
                    ) : (
                      <TextBtn key={a.key} tone="inherit" type="button" disabled={a.disabled} onClick={a.onClick} className="text-xs text-crit underline">{a.label}</TextBtn>
                    ),
                  )}
                </span>
              </div>
            );
          })}
        </Card>
      )}

      <Card
        title="ของทำเองในร้าน"
        help={
          <>
            ไซรัป · infused · cordial — ตั้งสูตรต่อ 1 ล็อตไว้ แล้วกด <b>ทำล็อต</b> ทุกครั้งที่ทำ (ทำทีละน้อยได้ เช่น 0.3 ล็อต)
            · ระบบตัดวัตถุดิบ แล้วเอาของทำเองเข้าสต็อก คิดทุนต่อหน่วยจากของที่ใช้จริง · ใช้ในสูตรเมนูได้เหมือนวัตถุดิบทั่วไป
            · ไม่นับค่าแรง/ค่าแก๊ส
          </>
        }
      >
        <Button
          type="button"
          disabled={busy || !boot.canWrite}
          onClick={() => setEdit({ def: null })}
          tone="primary"
        >
          ＋ ของทำเองใหม่
        </Button>
        {defs.length === 0 && <Empty>— ยังไม่มีของทำเอง —</Empty>}

        <div className="mt-3 space-y-3">
          {defs.map((d) => {
            const it = byId.get(d.itemId);
            if (!it) return null;
            const last = lastFinished(d.itemId, data.batches);
            const all = batchesOf(d.itemId, data.batches);
            const acts = defActions(d, it.name, all.length);
            const history = open === d.itemId && (
              <BatchHistory batches={all} unit={it.unit} canSeeCost={data.canSeeCost} busy={busy} canWrite={boot.canWrite} onCancel={cancel} />
            );
            const lastText = data.canSeeCost && last ? `ล็อตล่าสุด ${perUnitText(batchPerUnit(last) ?? 0)} บาท/${it.unit}` : "";
            if (phone) {
              const make = acts.find((a) => a.key === "make");
              return (
                <ListCard
                  key={d.itemId}
                  title={it.name}
                  amount={stockText(it)}
                  sub={lastText || undefined}
                  meta={it.active === false ? <Badge tone="neutral">ปิดใช้</Badge> : undefined}
                  onOpen={() => setOpen(open === d.itemId ? null : d.itemId)}
                  openLabel={`ประวัติล็อต ${it.name}`}
                  actions={acts}
                  swipe={["edit", "history", "delete"]}
                  below={history && <div className="border-t border-line-soft px-3 pb-3">{history}</div>}
                >
                  <div className="text-xs text-ink">{prepRecipeText(d, boot.items, it.unit)}</div>
                  {d.note && <div className="text-xs text-muted">โน้ต: {d.note}</div>}
                  {make && <Button type="button" tone="primary" className="mt-2 w-full" disabled={make.disabled} onClick={make.onClick}>{make.label}</Button>}
                </ListCard>
              );
            }
            return (
              <div key={d.itemId} className="rounded-lg border border-line p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <b className="text-ink">{it.name}</b>
                  {it.active === false && <Badge tone="neutral">ปิดใช้</Badge>}
                  <span className="text-xs text-muted">คงเหลือ {stockText(it)}</span>
                  {lastText && <span className="text-xs text-muted">· {lastText}</span>}
                </div>
                <div className="mt-1 text-xs text-ink">{prepRecipeText(d, boot.items, it.unit)}</div>
                {d.note && <div className="text-xs text-muted">โน้ต: {d.note}</div>}
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  {acts.map((a) =>
                    a.tone === "primary" ? (
                      <Button key={a.key} type="button" disabled={a.disabled} onClick={a.onClick} tone="primary">{a.label}</Button>
                    ) : (
                      <TextBtn key={a.key} tone="inherit" type="button" disabled={a.disabled} onClick={a.onClick} className={`text-sm underline ${a.tone === "danger" ? "text-crit" : "text-muted"}`}>{a.label}</TextBtn>
                    ),
                  )}
                </div>
                {history}
              </div>
            );
          })}
        </div>
      </Card>

      {edit && (
        <PrepModal
          boot={boot}
          def={edit.def}
          canSeeCost={data.canSeeCost}
          busy={busy}
          onClose={() => setEdit(null)}
          onSave={async (input) => {
            if (await run(() => prepSaveAction(entityId, input), edit.def ? "บันทึกสูตรแล้ว — มีผลกับล็อตถัดไป" : "เพิ่มของทำเองแล้ว — กด ทำล็อต ตอนทำได้เลย"))
              setEdit(null);
          }}
        />
      )}

      {making && byId.get(making.itemId) && (
        <BatchModal
          boot={boot}
          def={making}
          item={byId.get(making.itemId)!}
          last={lastFinished(making.itemId, data.batches)}
          canSeeCost={data.canSeeCost}
          busy={busy}
          onClose={() => setMaking(null)}
          onSubmit={async (input) => {
            const unit = byId.get(making.itemId)!.unit;
            const ok = await run(
              () => prepStartAction(entityId, { ...input, itemId: making.itemId, window: boot.settings.window }),
              (d) => {
                const x = d as { batch_id?: string; finished?: boolean; cost?: number };
                return x.finished
                  ? `ทำล็อต ${x.batch_id} เสร็จ · ${numText(input.yieldQty ?? 0)} ${unit} เข้าสต็อกแล้ว`
                  : `เริ่มแช่ล็อต ${x.batch_id} แล้ว · ตัดวัตถุดิบแล้ว — กรองเสร็จแล้วกด เสร็จแล้ว ที่กล่อง กำลังแช่`;
              },
            );
            if (ok) setMaking(null);
          }}
        />
      )}

      {finishing && (
        <FinishModal
          batch={finishing}
          def={data.preps.find((p) => p.itemId === finishing.itemId)}
          item={byId.get(finishing.itemId)}
          canSeeCost={data.canSeeCost}
          busy={busy}
          onClose={() => setFinishing(null)}
          onSubmit={async (yieldQty) => {
            const ok = await run(
              () => prepFinishAction(entityId, { batchId: finishing.batchId, yieldQty, window: boot.settings.window }),
              `ล็อต ${finishing.batchId} เสร็จแล้ว · เข้าสต็อกแล้ว`,
            );
            if (ok) setFinishing(null);
          }}
        />
      )}
    </div>
  );
}

function BatchHistory({
  batches, unit, canSeeCost, busy, canWrite, onCancel,
}: {
  batches: PrepBatch[];
  unit: string;
  canSeeCost: boolean;
  busy: boolean;
  canWrite: boolean;
  onCancel: (b: PrepBatch) => void;
}) {
  const df = useDateFmt();
  if (batches.length === 0) return <p className="mt-2 text-xs text-faint">— ยังไม่เคยทำล็อต —</p>;
  const finished = batches.filter((b) => b.status === "เสร็จแล้ว");
  return (
    <div className="mt-2 overflow-x-auto">
      <table className="tbl tbl-cards">
        <thead>
          <tr>
            <th>ล็อต</th>
            <th>วันที่</th>
            <th>สถานะ</th>
            <th className="num">ล็อต</th>
            <th className="num">ได้</th>
            {canSeeCost && <th className="num">ทุน</th>}
            {canSeeCost && <th className="num">ต่อ {unit}</th>}
            <th />
          </tr>
        </thead>
        <tbody>
          {batches.map((b) => {
            const pu = batchPerUnit(b);
            const prev = finished[finished.indexOf(b) + 1];
            const ch = b.status === "เสร็จแล้ว" && prev ? perUnitChange(pu, batchPerUnit(prev)) : null;
            const block = cancelBlock(b);
            return (
              <tr key={b.batchId} className={b.status === "ยกเลิก" ? "opacity-50" : ""}>
                <td className="c-t text-xs">{b.batchId}</td>
                <td className="c-s text-xs">
                  {df.date(b.startDate)}
                  {b.finishDate && b.finishDate !== b.startDate && ` → ${df.date(b.finishDate)}`}
                </td>
                <td className="c-a">
                  <Badge tone={b.status === "เสร็จแล้ว" ? "ok" : b.status === "กำลังแช่" ? "warn" : "neutral"}>{b.status}</Badge>
                </td>
                <td className="num c-k" data-l="ล็อต">{numText(b.multiplier)}</td>
                <td className="num c-k" data-l="ได้">{b.yieldQty === null ? "—" : `${numText(b.yieldQty)} ${unit}`}</td>
                {canSeeCost && <td className="num c-k" data-l="ทุน">{fmt(b.costTotal)}</td>}
                {canSeeCost && (
                  <td className="num c-k" data-l={`ต่อ ${unit}`}>
                    {pu === null ? "—" : perUnitText(pu)}
                    {ch !== null && ch !== 0 && (
                      <div className={`text-xs ${ch > 0 ? "text-crit" : "text-ok"}`}>
                        {ch > 0 ? "▲" : "▼"} {Math.abs(ch)}%
                      </div>
                    )}
                  </td>
                )}
                <td className="act c-x">
                  {canWrite && b.status !== "ยกเลิก" &&
                    (block === null ? (
                      <TextBtn tone="inherit" type="button" disabled={busy} onClick={() => onCancel(b)} className="text-xs text-crit underline">
                        ยกเลิก
                      </TextBtn>
                    ) : (
                      <span className="block whitespace-normal text-xs text-faint md:max-w-56">
                        ยกเลิกไม่ได้ — {block}
                      </span>
                    ))}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** ตั้ง/แก้ของทำเอง — ชื่อ · หน่วย (ตอนสร้าง) · 1 ล็อตได้เท่าไร · สูตรต่อ 1 ล็อต */
function PrepModal({
  boot, def, canSeeCost, busy, onClose, onSave,
}: {
  boot: BarBoot;
  def: PrepDef | null;
  canSeeCost: boolean;
  busy: boolean;
  onClose: () => void;
  onSave: (input: { itemId: string | null; name: string; unit: string; stdYield: number; inputs: { itemId: string; qty: number }[]; note: string }) => void;
}) {
  const cur = def ? boot.items.find((i) => i.itemId === def.itemId) : undefined;
  const [name, setName] = useState(cur?.name ?? "");
  const [unit, setUnit] = useState(cur?.unit ?? "ml");
  const [stdYield, setStdYield] = useState<number | "">(def?.stdYield ?? "");
  const [note, setNote] = useState(def?.note ?? "");
  const [rows, setRows] = useState<RecipeDraftRow[]>(
    def ? scaleInputs(def, 1) : [blankRecipeRow(), blankRecipeRow(), blankRecipeRow()],
  );
  // 🚨 ใช้ตัวเองในสูตรไม่ได้ — ไม่เสนอให้เลือกตั้งแต่แรก (DB กันซ้ำอีกชั้น)
  const items = boot.items.filter((i) => i.itemId !== def?.itemId);
  const err = prepEditError({ itemId: def?.itemId ?? null, name, unit, stdYield, rows, items: boot.items });
  const pv = batchPreview(rows, boot.items, stdYield, undefined);
  const u = cur?.unit ?? unit;

  const save = () => {
    if (busy || err !== "") return;
    onSave({
      itemId: def?.itemId ?? null,
      name,
      unit,
      stdYield: stdYield as number,
      inputs: cleanRecipe(rows).flatMap((r) => (r.itemId !== undefined ? [{ itemId: r.itemId, qty: r.qty }] : [])),
      note,
    });
  };

  return (
    <Modal
      title={def ? `แก้สูตร — ${cur?.name ?? ""}` : "ของทำเองใหม่"}
      onClose={onClose}
      onSubmit={save}
      busy={busy}
      size="md"
      footer={
        <>
          <ModalCancel onClick={onClose} />
          <Button
            type="button"
            disabled={busy || err !== ""}
            onClick={save}
            tone="primary"
          >
            บันทึก
          </Button>
        </>
      }
    >
      <div>
        <div className="grid gap-2 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <Field label="ชื่อ">
              <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="ไซรัปฟักทอง" />
            </Field>
          </div>
          <Field label="หน่วย">
            {def ? (
              <div className="py-2 text-sm text-muted" title="เปลี่ยนหน่วยได้ที่ส่วน วัตถุดิบ → แก้ไข (ตอนยอดเป็น 0 และไม่มีสูตรเมนูใช้)">
                {u}
                <p className="text-xs text-faint">เปลี่ยนหน่วยได้ที่ส่วน วัตถุดิบ → แก้ไข (ตอนยอดเป็น 0 และไม่มีสูตรเมนูใช้)</p>
              </div>
            ) : (
              <SuggestInput value={unit} onChange={setUnit} options={UNITS} listId="prep-units" />
            )}
          </Field>
        </div>
        <div className="mt-2 flex items-center gap-1.5 text-sm font-medium text-muted">
          วัตถุดิบต่อ 1 ล็อต
          {def && <Help tone="warn">แก้สูตรแล้วมีผลกับล็อตถัดไปเท่านั้น — ล็อตที่ทำไปแล้วไม่ขยับ</Help>}
        </div>
        <RecipeEditor
          mode="prep"
          items={items}
          slots={[]}
          garnishes={[]}
          rows={rows}
          setRows={setRows}
          canSeeCost={canSeeCost}
          isVat={false}
          price=""
          onUsePrice={() => undefined}
        />
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          <Field label={`1 ล็อตได้ประมาณ (${u})`}>
            <NumBox value={stdYield} onChange={setStdYield} blankZero placeholder="800" />
          </Field>
          <div className="sm:col-span-2">
            <Field label="โน้ต (วิธีทำ)">
              <TextInput value={note} onChange={(e) => setNote(e.target.value)} placeholder="เคี่ยว 20 นาที กรองผ้าขาวบาง" />
            </Field>
          </div>
        </div>
        {canSeeCost && cleanRecipe(rows).length > 0 && (
          <p className="mt-2 text-sm text-muted">
            ทุนต่อล็อตโดยประมาณ <b className="text-ink">{fmt(pv.cost)}</b> บาท
            {pv.perUnit !== null && ` · ${perUnitText(pv.perUnit)} บาท/${u}`}
            {pv.missing > 0 && <span className="text-warn"> · มี {pv.missing} วัตถุดิบที่ยังไม่มีทุน</span>}
          </p>
        )}
        {err && <p className="mt-1 text-xs text-warn">{err}</p>}
      </div>
    </Modal>
  );
}

/** ทำล็อต — กี่ล็อต · วัตถุดิบ (แก้ได้) · ปริมาณที่ได้ · 2 ปุ่ม */
function BatchModal({
  boot, def, item, last, canSeeCost, busy, onClose, onSubmit,
}: {
  boot: BarBoot;
  def: PrepDef;
  item: BarItem;
  last: PrepBatch | undefined;
  canSeeCost: boolean;
  busy: boolean;
  onClose: () => void;
  onSubmit: (input: { multiplier: number; inputs: { itemId: string; qty: number }[]; yieldQty: number | null; note: string }) => void;
}) {
  const [mult, setMult] = useState<number | "">(1);
  const [rows, setRows] = useState<RecipeDraftRow[]>(() => scaleInputs(def, 1));
  const [yieldQty, setYieldQty] = useState<number | "">(scaledYield(def, 1));
  const [note, setNote] = useState("");
  const pv = batchPreview(rows, boot.items, yieldQty, item);
  const ch = perUnitChange(pv.perUnit, last ? batchPerUnit(last) : null);
  const inputs = cleanRecipe(rows).flatMap((r) => (r.itemId !== undefined ? [{ itemId: r.itemId, qty: r.qty }] : []));
  const errNow = batchError({ multiplier: mult, rows, yieldQty, finishNow: true });
  const errSoak = batchError({ multiplier: mult, rows, yieldQty, finishNow: false });
  const items = boot.items.filter((i) => i.itemId !== def.itemId);

  /** เปลี่ยนจำนวนล็อต = คิดวัตถุดิบ/ปริมาณที่ได้ใหม่จากสูตรมาตรฐาน (ที่แก้มือไว้จะถูกแทน — บอกบนจอ) */
  const changeMult = (v: number | "") => {
    setMult(v);
    if (v !== "" && v > 0) {
      setRows(scaleInputs(def, v));
      setYieldQty(scaledYield(def, v));
    }
  };

  return (
    <Modal
      title={<>ทำล็อต — {item.name}</>}
      onClose={onClose}
      busy={busy}
      size="md"
      footer={
        <>
          <ModalCancel onClick={onClose} />
          <Button tone="secondary"
            type="button"
            disabled={busy || errSoak !== ""}
            onClick={() => onSubmit({ multiplier: mult as number, inputs, yieldQty: null, note })}>
            เริ่มแช่ — ยังไม่ได้ของ
          </Button>
          <Button
            type="button"
            disabled={busy || errNow !== ""}
            title={errNow || undefined}
            onClick={() => onSubmit({ multiplier: mult as number, inputs, yieldQty: yieldQty as number, note })}
            tone="primary"
          >
            ทำเสร็จแล้ว — เข้าสต็อกเลย
          </Button>
        </>
      }
    >
      <div>
        <div className="grid gap-2 sm:grid-cols-3">
          <Field label="กี่ล็อต" help="ทำทีละน้อยใส่ 0.3 ได้">
            <NumBox value={mult} onChange={changeMult} blankZero placeholder="1" />
          </Field>
          <p className="self-end pb-2 text-xs text-faint sm:col-span-2">เปลี่ยนตัวเลขนี้แล้วปริมาณข้างล่างคิดใหม่จากสูตร</p>
        </div>
        <div className="mt-2 text-sm font-medium text-muted">วัตถุดิบที่ใช้จริง (แก้ได้ถ้าวันนี้ใส่ต่างไป)</div>
        <RecipeEditor
          mode="prep"
          items={items}
          slots={[]}
          garnishes={[]}
          rows={rows}
          setRows={setRows}
          canSeeCost={canSeeCost}
          isVat={false}
          price=""
          onUsePrice={() => undefined}
        />
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          <Field label={`ได้จริง (${item.unit})`}>
            <NumBox value={yieldQty} onChange={setYieldQty} blankZero />
          </Field>
          <div className="sm:col-span-2">
            <Field label="โน้ต">
              <TextInput value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </div>
        </div>
        {canSeeCost && inputs.length > 0 && (
          <p className="mt-2 text-sm text-muted">
            ทุนล็อตนี้ <b className="text-ink">{fmt(pv.cost)}</b> บาท
            {pv.perUnit !== null && (
              <>
                {" "}
                · <b className="text-ink">{perUnitText(pv.perUnit)}</b> บาท/{item.unit}
              </>
            )}
            {ch !== null && last && ` (ล็อตก่อน ${perUnitText(batchPerUnit(last) ?? 0)} ${ch > 0 ? "▲" : ch < 0 ? "▼" : ""} ${Math.abs(ch)}%)`}
            {pv.missing > 0 && <span className="text-warn"> · มี {pv.missing} วัตถุดิบที่ยังไม่มีทุน — ทุนต่ำกว่าความจริง</span>}
          </p>
        )}
        <p className="mt-2 text-xs text-faint">
          <b>ทำเสร็จแล้ว</b> = ตัดวัตถุดิบ + ของเข้าสต็อกเลย · <b>เริ่มแช่</b> = ตัดวัตถุดิบวันนี้ (สต็อกตรงของจริงตั้งแต่วันเทลงโหล)
          ของยังไม่เข้า — กรองเสร็จแล้วค่อยกด เสร็จแล้ว ที่กล่องกำลังแช่ · ขวดไม่พอก็ตัดได้ (ติดลบ)
        </p>
        {errSoak && <p className="mt-1 text-xs text-warn">{errSoak}</p>}
        {errNow && errNow !== errSoak && <p className="mt-1 text-xs text-warn">ทำเสร็จแล้วไม่ได้: {errNow}</p>}
      </div>
    </Modal>
  );
}

/** แช่เสร็จแล้ว — ใส่ปริมาณที่ได้จริง (เติมค่ามาตรฐาน × จำนวนล็อตไว้ให้) */
function FinishModal({
  batch, def, item, canSeeCost, busy, onClose, onSubmit,
}: {
  batch: PrepBatch;
  def: PrepDef | undefined;
  item: BarItem | undefined;
  canSeeCost: boolean;
  busy: boolean;
  onClose: () => void;
  onSubmit: (yieldQty: number) => void;
}) {
  const df = useDateFmt();
  const [yieldQty, setYieldQty] = useState<number | "">(def ? scaledYield(def, batch.multiplier) : "");
  const unit = item?.unit ?? "";
  const pu = yieldQty !== "" && yieldQty > 0 ? Math.round((batch.costTotal / yieldQty) * 10000) / 10000 : null;

  return (
    <Modal
      title={<>แช่เสร็จแล้ว — {item?.name ?? batch.itemId}</>}
      onClose={onClose}
      busy={busy}
      size="sm"
      footer={
        <>
          <ModalCancel onClick={onClose} />
          <Button
            type="button"
            disabled={busy || yieldQty === "" || !(yieldQty > 0)}
            onClick={() => onSubmit(yieldQty as number)}
            tone="primary"
          >
            เสร็จแล้ว — เข้าสต็อก
          </Button>
        </>
      }
    >
      <div>
        <p className="mb-3 text-xs text-muted">
          {batch.batchId} · เริ่ม {df.date(batch.startDate)} · {numText(batch.multiplier)} ล็อต
        </p>
        <Field label={`ได้จริง (${unit})`}>
          <NumBox value={yieldQty} onChange={setYieldQty} blankZero />
        </Field>
        {canSeeCost && (
          <p className="mt-2 text-sm text-muted">
            ทุนล็อต {fmt(batch.costTotal)} บาท{pu !== null && ` · ${perUnitText(pu)} บาท/${unit}`}
          </p>
        )}
      </div>
    </Modal>
  );
}
