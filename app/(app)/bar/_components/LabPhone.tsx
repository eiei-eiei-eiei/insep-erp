"use client";

/**
 * สูตรที่กำลังลอง บนมือถือ (D249 · รอบ 4)
 *
 * · แตะ = แผ่นของสูตร: ทุกรอบ + โน้ต · ปัดขวา = ฟอร์มลองรอบใหม่ (ตัดสต็อกตอนกดบันทึกในฟอร์มเท่านั้น) · ปัดซ้าย = ส่งขึ้นเมนู/เลิกลอง
 * · โน้ตที่เขียนค้างไว้ ปิดแผ่นหรือไปงานอื่นต้องถามก่อนทิ้ง
 * ข้อมูล/ปุ่ม/การบันทึกอยู่ `LabTab` (RecipesView) — ไฟล์นี้แค่วาง
 */
import { useEffect, useRef, useState } from "react";
import type { BarBoot } from "../data";
import { RECIPE_FILTERS, RECIPE_FILTER_LABEL, deleteBlock, filterRecipes, recipeSpent, roundBlock, roundLinesText, roundsOf, type LabRecipe, type LabUse, type RecipeFilter } from "@/lib/bar/lab";
import { LAB_LEAD, LAB_SWIPE, labRecipeActions, type LabRecipeActionKey } from "@/lib/bar/rowActions";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { IconCart, IconClose, IconEdit, IconFlask, IconPlus, IconRefresh } from "@/lib/shared/icons";
import { ListCard } from "@/lib/shared/listCard";
import { Button } from "@/lib/shared/page";
import { Badge, Empty, Field, Modal, ModalCancel, TextBtn, TextInput, fmt } from "@/lib/shared/ui";
import { STATUS_TONE, type LabData } from "./LabTab";
import { BIG, EditSheet, FilterStrip, Group } from "@/lib/shared/phoneBits";

const ICON: Record<LabRecipeActionKey, React.ReactNode> = {
  retry: <IconFlask size={18} />,
  promote: <IconCart size={16} />,
  drop: <IconClose size={16} />,
  resume: <IconRefresh size={16} />,
  rename: <IconEdit size={16} />,
};
type Act = (key: Exclude<LabRecipeActionKey, "rename">, r: LabRecipe) => void;
type Bag = {
  boot: BarBoot;
  data: LabData;
  busy: boolean;
  now: number;
  act: Act;
  onNote: (u: LabUse, note: string) => Promise<boolean>;
  onPromoteRound: (r: LabRecipe, u: LabUse) => void;
  onDelete: (u: LabUse) => void;
};

export function RecipesPhone({ query, onQuery, filter, onFilter, onNew, onRename, ...bag }: Bag & {
  query: string;
  onQuery: (q: string) => void;
  filter: RecipeFilter;
  onFilter: (f: RecipeFilter) => void;
  onNew: () => void;
  onRename: (r: LabRecipe, name: string) => Promise<boolean>;
}) {
  const { boot, data, busy, act } = bag;
  const [finding, setFinding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [naming, setNaming] = useState<LabRecipe | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const chips = RECIPE_FILTERS.map((f) => ({ value: f, label: RECIPE_FILTER_LABEL[f], n: filterRecipes(data.recipes, "", f).length })).filter((c) => c.value === "all" || c.n > 0);
  const on = chips.some((c) => c.value === filter) ? filter : "all";
  const shown = filterRecipes(data.recipes, finding ? query : "", finding ? "all" : on);
  const open = openId === null ? undefined : data.recipes.find((r) => r.recipeId === openId);

  return (
    <div>
      <FilterStrip what="สูตร" placeholder="ค้นชื่อสูตร…" chips={chips} on={on} onPick={onFilter} finding={finding} onFinding={setFinding} q={query} onQuery={onQuery} list={list} />
      {boot.canWrite && <TextBtn disabled={busy} onClick={onNew} className="flex items-center gap-1 px-1 text-sm font-semibold"><IconPlus size={16} /> ลองสูตรใหม่</TextBtn>}
      <div ref={list}>
        {shown.length > 0 && (
          <Group>
            {shown.map((r, i) => {
              const latest = roundsOf(r.recipeId, data.uses)[0];
              const spent = recipeSpent(r.recipeId, data.uses);
              return (
                <ListCard
                  key={r.recipeId}
                  flat
                  hint={i === 0}
                  title={<>{r.name} {(finding || on === "all") && <Badge tone={STATUS_TONE[r.status]}>{r.status}</Badge>}</>}
                  menuTitle={r.name}
                  amount={`${spent.rounds} รอบ`}
                  meta={data.canSeeCost ? `ทุน ${fmt(spent.cost)}` : `${spent.glasses} แก้ว`}
                  sub={latest && <span className="line-clamp-2">{[latest.note && `“${latest.note}”`, roundLinesText(latest)].filter(Boolean).join(" · ")}</span>}
                  faded={r.status === "เลิกลอง"}
                  onOpen={() => setOpenId(r.recipeId)}
                  openLabel={`ดูสูตร ${r.name}`}
                  actions={labRecipeActions({ status: r.status, rounds: spent.rounds }, boot.canWrite).map(({ key, ...a }) => ({
                    ...a, key, icon: ICON[key], disabled: busy, onClick: () => (key === "rename" ? setNaming(r) : act(key, r)),
                  }))}
                  swipe={LAB_SWIPE}
                  lead={boot.canWrite ? LAB_LEAD : undefined}
                />
              );
            })}
          </Group>
        )}
      </div>
      {shown.length === 0 && <Empty>{data.recipes.length === 0 ? "— ยังไม่มีสูตรที่ลอง —" : "— ไม่พบสูตร —"}</Empty>}

      {open && <RecipeSheet key={open.recipeId} {...bag} recipe={open} onRename={() => setNaming(open)} onClose={() => setOpenId(null)} />}
      {naming && <RenameSheet recipe={naming} busy={busy} onSave={onRename} onClose={() => setNaming(null)} />}
    </div>
  );
}

/** แผ่นของสูตรหนึ่งตัว — ทุกรอบใหม่สุดก่อน */
function RecipeSheet({ boot, data, recipe: r, busy, now, act, onNote, onPromoteRound, onDelete, onRename, onClose }: Bag & { recipe: LabRecipe; onRename: () => void; onClose: () => void }) {
  const rounds = roundsOf(r.recipeId, data.uses);
  const spent = recipeSpent(r.recipeId, data.uses);
  const actions = labRecipeActions({ status: r.status, rounds: rounds.length }, boot.canWrite);
  const menu = r.menuId ? boot.menus.find((m) => m.menuId === r.menuId) : undefined;
  const block = roundBlock(r.status);
  return (
    <EditSheet
      title={r.name}
      busy={busy}
      onClose={onClose}
      footer={(leave) => actions.length === 0 ? <ModalCancel onClick={() => void leave()}>ปิด</ModalCancel> : (
        <>
          {actions.map((a) => {
            const { key } = a;
            // ปุ่มหลักใบเดียว: ลองรอบใหม่ · เลิกลองแล้ว = กลับมาลองต่อ
            if (key !== "promote" && key !== (r.status === "เลิกลอง" ? "resume" : "retry")) return null;
            const main = key !== "promote";
            return (
              <Button key={key} tone={main ? "primary" : "secondary"} className={main ? BIG : "min-h-[48px]"} disabled={busy || Boolean(a.reason)}
                onClick={() => (key === "resume" ? act(key, r) : void leave(() => act(key, r)))}>
                {main ? a.label : "ส่งขึ้นเมนู"}
              </Button>
            );
          })}
        </>
      )}
    >
      {(onDirty, leave) => (
        <>
          <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
            <Badge tone={STATUS_TONE[r.status]}>{r.status}</Badge>
            {spent.rounds} รอบ · {spent.glasses} แก้ว{data.canSeeCost && <> · ทุนพัฒนา <b className="tnum text-ink">{fmt(spent.cost)}</b></>}
          </p>
          {r.status === "ขึ้นเมนูแล้ว" && <p className="mt-1 text-sm text-ok">ขึ้นเมนูขายแล้ว{menu ? `: ${menu.name}` : " (เมนูถูกลบไปแล้ว)"}</p>}
          {block && <p className="mt-1 text-sm text-muted">{block}</p>}
          <div className="mt-3 space-y-3">
            {rounds.map((u) => (
              <RoundCard key={u.useId} use={u} boot={boot} data={data} busy={busy} now={now} onDirty={onDirty} onNote={onNote}
                onPromote={() => void leave(() => onPromoteRound(r, u))} onDelete={() => onDelete(u)} />
            ))}
          </div>
          {boot.canWrite && (
            <div className="mt-3 flex flex-wrap gap-x-5">
              {actions.map((a) => (a.key === "rename" || a.key === "drop") && (
                <TextBtn key={a.key} tone="muted" disabled={busy} onClick={() => (a.key === "rename" ? onRename() : act("drop", r))} className="text-sm underline">{a.label}</TextBtn>
              ))}
            </div>
          )}
        </>
      )}
    </EditSheet>
  );
}

function RoundCard({ use: u, boot, data, busy, now, onDirty, onNote, onPromote, onDelete }: Pick<Bag, "boot" | "data" | "busy" | "now" | "onNote"> & {
  use: LabUse;
  onDirty: (key: string, dirty: boolean) => void;
  onPromote: () => void;
  onDelete: () => void;
}) {
  const df = useDateFmt();
  const [note, setNote] = useState(u.note ?? "");
  const dirty = note.trim() !== (u.note ?? "");
  useEffect(() => { onDirty(u.useId, dirty); return () => onDirty(u.useId, false); }, [onDirty, u.useId, dirty]);
  const block = deleteBlock(u, data.me, now, boot.canConfig);
  return (
    <section className="rounded-xl bg-raised p-3">
      <div className="flex items-baseline gap-2">
        <h4 className="font-semibold text-ink">รอบ {u.roundNo}</h4>
        <span className="min-w-0 flex-1 text-sm text-muted">{df.date(u.businessDate)} · {u.glasses} แก้ว</span>
        {data.canSeeCost && <span className="tnum text-sm text-muted">ทุน {fmt(u.costTotal)}</span>}
      </div>
      <p className="mt-1 break-words text-sm text-ink">{roundLinesText(u)}</p>
      {boot.canWrite ? (
        <div className="mt-2">
          <TextInput value={note} onChange={(e) => setNote(e.target.value)} placeholder="ชิมแล้วเป็นยังไง เช่น หวานไป" aria-label={`โน้ตรอบ ${u.roundNo}`} />
          {dirty && <Button tone="primary" className="mt-2 min-h-[44px] w-full" disabled={busy} onClick={() => void onNote(u, note)}>บันทึกโน้ต</Button>}
        </div>
      ) : u.note && <p className="mt-1 text-sm text-muted">โน้ต: {u.note}</p>}
      <div className="mt-1 flex flex-wrap items-center gap-x-5">
        {boot.canWrite && <TextBtn disabled={busy} onClick={onPromote} className="text-sm underline">ใช้สูตรรอบนี้ขึ้นเมนู</TextBtn>}
        {block === null
          ? <TextBtn tone="crit" disabled={busy} onClick={onDelete} className="text-sm underline">ลบรอบ</TextBtn>
          : <span className="py-2 text-sm text-muted">ลบไม่ได้ — {block}</span>}
      </div>
    </section>
  );
}

function RenameSheet({ recipe, busy, onSave, onClose }: { recipe: LabRecipe; busy: boolean; onSave: (r: LabRecipe, name: string) => Promise<boolean>; onClose: () => void }) {
  const [name, setName] = useState(recipe.name);
  const can = !busy && name.trim() !== "" && name.trim() !== recipe.name;
  const save = async () => { if (can && (await onSave(recipe, name))) onClose(); };
  return (
    <Modal title="เปลี่ยนชื่อสูตร" busy={busy} onClose={onClose} onSubmit={() => void save()}
      footer={<><ModalCancel onClick={onClose} /><Button tone="primary" className={BIG} disabled={!can} onClick={() => void save()}>บันทึกชื่อ</Button></>}>
      <Field label="ชื่อสูตร"><TextInput autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
    </Modal>
  );
}
