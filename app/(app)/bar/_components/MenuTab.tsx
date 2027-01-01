"use client";

import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from "react";
import type { BarBoot } from "../data";
import type { BarMenu } from "@/lib/bar/types";
import { CUSTOM_CATEGORY_ID } from "@/lib/bar/types";
import { moveCategory, categoryEditsError, categoryNameUpdates } from "@/lib/bar/categoryOrder";
import { menuMode, menuWarning, unsetMenus, cleanRecipe, blankRecipeRow, draftFromRecipe, type RecipeDraftRow } from "@/lib/bar/recipe";
import { recipeText, refsOf } from "@/lib/bar/houseSlot";
import { RecipeEditor, PriceSuggest } from "./RecipeEditor";
import { lineCost } from "@/lib/bar/cost";
import { searchMenus } from "@/lib/bar/menuFilter";
import { customerLabel } from "@/lib/bar/customerName";
import { TextBtn, Card, TextInput, TextArea, NumBox, Select, Combobox, Field, Badge, Empty, Help, Modal, ModalCancel, fmt, useSaver, useConfirm, SearchInput, SuggestInput } from "@/lib/shared/ui";
import { useUnsaved } from "@/lib/shared/pageGuardHost";
import {
  saveMenuAction, saveCategoryAction, deleteCategoryAction, saveCategoriesAction,
  getMenuUsageAction, setMenuActiveAction, deleteMenuAction,
} from "../actions";
import { MenuOrderEditor, SHEET_SAVE } from "./MenuOrderEditor";
import { menuRemoveState, menuRemoveNotes, deleteBlockedShort, menuDeleteConfirm, menuToggleDoneText, menuDeletedText, inactiveToggleLabel } from "@/lib/bar/menuRemove";
import { Button } from "@/lib/shared/page";
import { useScreenEntity } from "@/lib/shared/screenEntityContext";
import { IconEdit, IconEye, IconEyeOff, IconTrash } from "@/lib/shared/icons";
import { usePhone } from "@/lib/shared/usePhone";
import { NO_REPLY_TEXT, thrownText } from "@/lib/shared/dbError";
import { barMenuRowActions, type BarMenuActionKey } from "@/lib/bar/rowActions";
import { MenuPhone } from "./MenuPhone";
import { EditSheet } from "@/lib/shared/phoneBits";

const MODE_LABEL: Record<string, string> = {
  recipe: "มีสูตร",
  fixed: "ต้นทุนตายตัว",
  unset: "ยังไม่ตั้งต้นทุน",
};

/**
 * เมนู & สูตร (D96)
 *
 * 🚨 **แถบรวม "ยังไม่ตั้งต้นทุน N รายการ" ต้องมีเสมอ** — ไม่มีแถบนี้ เมนูโหมด unset
 *    จะค้างตลอดกาลแล้วกำไรพองขึ้นเรื่อย ๆ โดยไม่มีใครรู้ (บทเรียน D83/D86)
 */
export function MenuTab({ boot, onReload }: { boot: BarBoot; onReload: () => Promise<void> }) {
  // ทาง Y (D191) — กิจการของจอ ส่งไปกับทุก action (แท็บค้างจอกิจการเก่า = DB บล็อก ไม่บันทึกผิดกิจการ)
  const { entityId } = useScreenEntity();
  const data = boot;
  const { setMsg } = useSaver();
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [edit, setEdit] = useState<string | null | "new">(null);
  const [showCats, setShowCats] = useState(false);
  const [showOrder, setShowOrder] = useState(false);
  // D138 — เมนูที่ปิดใช้ซ่อนไว้ก่อน (ผู้ใช้เลือก) · รหัสเมนูที่เคยขาย/ใช้ทำคอนเทนต์ (null = ยังไม่รู้)
  const [showInactive, setShowInactive] = useState(false);
  const [used, setUsed] = useState<Set<string> | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const { confirmNode, ask } = useConfirm();

  const canWrite = data.canWrite;
  // 🪤 D138 — เมนูที่ปิดใช้ไม่ขึ้นหน้าขายแล้ว ไม่ต้องเตือนให้ตั้งต้นทุน
  const phone = usePhone();
  const unset = unsetMenus(data.menus.filter((m) => m.active !== false));
  const inactiveCount = data.menus.filter((m) => m.active === false).length;

  const loadUsage = useCallback(async () => {
    if (!data.canConfig) return; // ไม่มีสิทธิ์ลบ = ไม่ต้องรู้
    setUsageLoading(true);
    try {
      const r = await getMenuUsageAction(entityId);
      // อ่านไม่ได้ ≠ ไม่เคยขาย (D89) → ปล่อยเป็น null ปุ่มลบเทาพร้อมบอกว่าตรวจไม่ได้
      setUsed(r.ok ? new Set(r.data as string[]) : null);
    } catch {
      setUsed(null);
    } finally {
      setUsageLoading(false);
    }
  }, [data.canConfig, entityId]);

  useEffect(() => {
    void loadUsage();
  }, [loadUsage]);

  async function run(fn: () => Promise<{ ok: boolean; error?: string }>, okText: string) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fn();
      if (!r.ok) {
        setMsg({ ok: false, text: r.error ?? "บันทึกไม่สำเร็จ" });
        return false;
      }
      await onReload();
      setMsg({ ok: true, text: okText });
      return true;
    } catch (e) {
      setMsg({ ok: false, text: thrownText(e, NO_REPLY_TEXT) });
      return false;
    } finally {
      setBusy(false);
    }
  }

  /** D111 — ชื่อลูกค้าที่เมนูนี้ถูกสร้างให้ ("" = ไม่ได้สร้างให้ใคร) · รูปแบบชื่อเดียวกับที่อื่นในบาร์ (D97) */
  const ownerOf = (m: BarMenu) =>
    m.createdFor ? customerLabel(data.customers.find((c) => c.customerId === m.createdFor)) : "";

  const shown = useMemo(() => {
    let list = showInactive ? data.menus : data.menus.filter((m) => m.active !== false);
    if (cat) list = list.filter((m) => m.categoryId === cat);
    // D111 — ค้นด้วยชื่อลูกค้าที่เมนูถูกสร้างให้ได้ด้วย
    return searchMenus(list, q, (m) => ownerOf(m)).sort((a, b) => a.name.localeCompare(b.name, "th"));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ownerOf อ่านจาก data.customers ที่อยู่ใน deps แล้ว
  }, [data.menus, data.customers, cat, q, showInactive]);

  const catName = (id: string) => data.categories.find((c) => c.categoryId === id)?.name ?? id;

  async function toggleActive(m: BarMenu) {
    const next = m.active === false;
    await run(() => setMenuActiveAction(entityId, m.menuId, next), menuToggleDoneText(m.name, next, phone));
  }

  async function removeMenu(m: BarMenu) {
    const c = menuDeleteConfirm(m.name, m.recipe.length > 0);
    if (!(await ask({ ...c, cancelText: "กลับ", danger: true }))) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await deleteMenuAction(entityId, m.menuId);
      if (!r.ok) {
        setMsg({ ok: false, text: r.error ?? "ลบเมนูไม่สำเร็จ" });
        return;
      }
      await onReload();
      const d = (r.data ?? {}) as { lab_cards_reset?: number };
      setMsg({ ok: true, text: menuDeletedText(m.name, Number(d.lab_cards_reset ?? 0)) });
    } catch (e) {
      setMsg({ ok: false, text: thrownText(e, NO_REPLY_TEXT) });
    } finally {
      setBusy(false);
      void loadUsage();
    }
  }

  if (!data.entityId) return null;

  const removeStateOf = (m: BarMenu) =>
    menuRemoveState(
      {
        name: m.name,
        active: m.active !== false,
        used: used ? used.has(m.menuId) : null,
        canWrite,
        canConfig: data.canConfig,
      },
      usageLoading,
    );

  // D244 — ปุ่ม + สิทธิ์ตัดสินที่ lib/bar/rowActions (จอคอม · ปัด · ⋮ ลิสต์เดียวกัน)
  const actionsOf = (m: BarMenu) => {
    const does: Record<BarMenuActionKey, { icon: React.ReactNode; onClick: () => void; cls: string }> = {
      edit: { icon: <IconEdit size={16} />, onClick: () => setEdit(m.menuId), cls: "text-muted underline" },
      toggle: { icon: m.active === false ? <IconEye size={16} /> : <IconEyeOff size={16} />, onClick: () => void toggleActive(m), cls: "ml-3 text-muted underline disabled:opacity-40" },
      delete: { icon: <IconTrash size={16} />, onClick: () => void removeMenu(m), cls: "ml-3 text-crit underline disabled:text-faint disabled:no-underline" },
    };
    return barMenuRowActions(removeStateOf(m), canWrite).map((a) => ({ ...a, ...does[a.key], disabled: busy && a.key !== "edit" }));
  };
  const costOf = (m: BarMenu) =>
    lineCost({ menuId: m.menuId, menuName: m.name, qty: 1, price: m.price }, data.menus, data.items, refsOf(data));
  /** ใต้ชื่อเมนู: สูตร · โน้ต · แก้ว · สร้างให้ใคร */
  const notesOf = (m: BarMenu) => (
    <>
      {/* D127 — ผู้ใช้ขอ: แสดงทั้งชื่อช่องเหล้าประจำบ้านและขวดที่ช่องชี้อยู่ตอนนี้ */}
      {m.recipe.length > 0 && (
        <div className="text-xs text-muted">{recipeText(m.recipe, data.items, refsOf(data))}</div>
      )}
      {m.note && <div className="text-xs text-muted">{m.note}</div>}
      {m.glass && <div className="text-xs text-faint">แก้ว: {m.glass}</div>}
      {/* D111 — เดิมเก็บไว้ใน DB แต่ไม่มีหน้าจอไหนแสดงเลย (ตระกูล D74/D101) */}
      {ownerOf(m) && <div className="text-xs text-muted">สร้างให้: {ownerOf(m)}</div>}
    </>
  );

  const modal = edit && (
    <MenuModal
      boot={data}
      menuId={edit === "new" ? null : edit}
      busy={busy}
      onClose={() => setEdit(null)}
      onSave={async (input) => {
        if (await run(() => saveMenuAction(entityId, input), "บันทึกเมนูแล้ว")) setEdit(null);
      }}
    />
  );

  return (
    <div className={phone ? undefined : "space-y-4"}>
      {confirmNode}
      {phone && (
        <>
          <MenuPhone
            boot={data}
            unset={unset.length}
            ownerOf={ownerOf}
            costOf={costOf}
            actionsOf={actionsOf}
            onNew={() => setEdit("new")}
            onEdit={setEdit}
            onCats={() => setShowCats(true)}
            onOrder={() => setShowOrder(true)}
          />
          {showCats && canWrite && (
            <EditSheet title="จัดการหมวดเมนู" busy={busy} onClose={() => setShowCats(false)}>
              {(onDirty) => <CategoryEditor boot={data} busy={busy} onRun={run} onDirty={onDirty} />}
            </EditSheet>
          )}
          {showOrder && canWrite && (
            <EditSheet title="เรียงเมนูบนหน้าขาย" busy={busy} onClose={() => setShowOrder(false)}>
              {(onDirty) => <MenuOrderEditor boot={data} busy={busy} onRun={run} onDirty={onDirty} />}
            </EditSheet>
          )}
        </>
      )}

      {/* 🚨 แถบตามเก็บ — ต้องบอกจำนวนและกดเข้าไปดูได้ ไม่ใช่แค่เตือนลอย ๆ */}
      {!phone && unset.length > 0 && (
        <TextBtn tone="inherit"
          type="button"
          onClick={() => {
            setCat("");
            setQ("");
          }}
          className="block w-full rounded-lg bg-warn-bg px-3 py-2 text-left text-sm text-warn"
        >
          ⚠️ เมนูที่ยังไม่ตั้งต้นทุน <b>{unset.length} รายการ</b> — ขายได้แต่{" "}
          <b>ไม่ตัดสต็อกและกำไรจะเกินจริง</b>: {unset.map((m) => m.name).join(" · ")}
        </TextBtn>
      )}

      {!phone && <Card title="เมนู">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <SearchInput value={q} onChange={setQ} placeholder="ค้นชื่อ · โน้ต · แก้ว · ลูกค้า" className="max-w-xs" />
          <div className="w-44">
            <Select value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="">ทุกหมวด</option>
            {data.categories.map((c) => (
              <option key={c.categoryId} value={c.categoryId}>
                {c.name}
              </option>
              ))}
            </Select>
          </div>
          {inactiveToggleLabel(inactiveCount, showInactive) && (
            <Button tone="secondary"
              type="button"
              onClick={() => setShowInactive((v) => !v)}>
              {inactiveToggleLabel(inactiveCount, showInactive)}
            </Button>
          )}
          {canWrite && (
            <>
              <Button tone="primary"
                type="button"
                onClick={() => setEdit("new")}>
                ＋ เมนูใหม่
              </Button>
              <Button tone="secondary"
                type="button"
                onClick={() => setShowCats((v) => !v)}
                className="ml-auto">
                จัดการหมวด
              </Button>
              <Button tone="secondary"
                type="button"
                onClick={() => setShowOrder((v) => !v)}>
                จัดลำดับบนหน้าขาย
              </Button>
            </>
          )}
        </div>

        {showCats && canWrite && <CategoryEditor boot={data} busy={busy} onRun={run} />}
        {showOrder && canWrite && <MenuOrderEditor boot={data} busy={busy} onRun={run} />}

        {/* D238 — เหตุผลที่ลบไม่ได้ขึ้นครั้งเดียวตรงนี้ (เดิมซ้ำทุกแถว แถวละ 3-4 บรรทัด) */}
        {menuRemoveNotes(shown.map(removeStateOf)).map((n) => (
          <p key={n} className="mb-2 text-xs text-faint">{n}</p>
        ))}
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>เมนู</th>
                <th>หมวด</th>
                <th className="text-right">ราคา</th>
                {data.canSeeCost && <th className="text-right">ต้นทุน</th>}
                {data.canSeeCost && <th className="text-right">กำไร</th>}
                <th>โหมด</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((m) => {
                const cost = costOf(m);
                const warn = menuWarning(m);
                const inactive = m.active === false;
                const rm = removeStateOf(m);
                return (
                  <tr key={m.menuId} className={inactive ? "opacity-60" : undefined}>
                    <td>
                      <span className="text-ink">{m.name}</span>
                      {inactive && (
                        <span className="ml-2">
                          <Badge tone="neutral">ปิดใช้ · ไม่ขึ้นหน้าขาย</Badge>
                        </span>
                      )}
                      {notesOf(m)}
                    </td>
                    <td className="text-sm">{catName(m.categoryId)}</td>
                    <td className="text-right">{fmt(m.price)}</td>
                    {data.canSeeCost && <td className="text-right">{fmt(cost)}</td>}
                    {data.canSeeCost && (
                      <td className="text-right">{m.price > 0 ? fmt(m.price - cost) : "—"}</td>
                    )}
                    <td>
                      <Badge tone={menuMode(m) === "unset" ? "warn" : "neutral"}>{MODE_LABEL[menuMode(m)]}</Badge>
                      {warn && menuMode(m) !== "unset" && <div className="text-xs text-warn">{warn}</div>}
                    </td>
                    <td className="whitespace-nowrap text-right text-xs">
                      {actionsOf(m).map((a) => (
                        <TextBtn key={a.key} tone="inherit" type="button" disabled={a.disabled || Boolean(a.reason)} onClick={a.onClick} className={a.cls}>
                          {a.label}
                        </TextBtn>
                      ))}
                      {rm.showDelete && rm.deleteBlocked !== null && (
                        <div className="text-xs text-faint">{deleteBlockedShort(rm.deleteBlocked)}</div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {shown.length === 0 && <Empty>— ไม่พบเมนู —</Empty>}
      </Card>}

      {modal}
    </div>
  );
}

/**
 * จัดการหมวด (D101 → 🔄 D109)
 * ★ ลำดับ + ชื่อ แก้ในจอทั้งหมดแล้วกด **บันทึก** ปุ่มเดียว — ผู้ใช้ขอ: เดิม ▲▼ บันทึกทุกคลิก ต้องรอระบบทุกครั้ง
 *   และแก้ชื่อมีปุ่มบันทึกรายหมวด (ตอนนี้แบบเดียวกับจัดลำดับเมนู D108)
 * 🪤 เพิ่ม/ลบหมวดยังทำงานทันทีแล้วโหลดข้อมูลใหม่ → ถ้ามีที่แก้ค้างจะหายเงียบ ๆ
 *    ⇒ ระหว่างยังไม่บันทึก ปุ่มเพิ่ม/ลบกดไม่ได้ พร้อมบอกเหตุผลบนจอ (D83)
 * 🚨 ลบหมวด = ถามยืนยันก่อน (`useConfirm` — ห้าม window.confirm() เบราว์เซอร์บล็อกแล้วคืน false เงียบ ๆ · D96)
 *    หมวดที่ยังมีเมนู ลบไม่ได้ (FK) → บอกเหตุผลแทนปุ่ม ไม่ต้องรอ server ตอบ error
 * ★ ช่องชื่อเป็น <TextInput> ตรง ๆ ในคอมโพเนนต์นี้ ห้ามประกาศคอมโพเนนต์ซ้อนข้างใน (โฟกัสหลุดทุกตัวอักษร · D71)
 */
function CategoryEditor({
  boot, busy, onRun, onDirty,
}: {
  boot: BarBoot;
  busy: boolean;
  onRun: (fn: () => Promise<{ ok: boolean; error?: string }>, okText: string) => Promise<boolean>;
  /** อยู่ในแผ่นบนมือถือ (D249) — บอกว่ามีของแก้ค้าง ปิดแผ่นแล้วต้องถาม */
  onDirty?: (key: string, dirty: boolean) => void;
}) {
  const sheet = Boolean(onDirty);
  // ทาง Y (D191) — กิจการของจอ ส่งไปกับทุก action (แท็บค้างจอกิจการเก่า = DB บล็อก ไม่บันทึกผิดกิจการ)
  const { entityId } = useScreenEntity();
  const { confirmNode, ask } = useConfirm();
  const [newName, setNewName] = useState("");
  const [order, setOrder] = useState<string[] | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const count = (id: string) => boot.menus.filter((m) => m.categoryId === id).length;
  const baseIds = boot.categories.map((c) => c.categoryId);
  const ids = order ?? baseIds;
  const byId = new Map(boot.categories.map((c) => [c.categoryId, c]));
  const nameOf = (id: string) => names[id] ?? byId.get(id)?.name ?? "";
  const renamed = categoryNameUpdates(names, new Map(boot.categories.map((c) => [c.categoryId, c.name])));
  const blank = Object.values(names).some((n) => !n.trim());
  const dirty = ids.join("|") !== baseIds.join("|") || renamed.length > 0 || blank;
  useUnsaved(dirty, "ลำดับ/ชื่อหมวดเมนู");
  const held = dirty || newName.trim() !== "";
  useEffect(() => onDirty?.("cats", held), [onDirty, held]);
  const problem = dirty ? categoryEditsError(ids, names, baseIds) : "";
  const reset = () => {
    setOrder(null);
    setNames({});
  };
  // D198 — Enter = กดปุ่มข้าง ๆ (ช่องชื่อหมวด → บันทึก · ช่องหมวดใหม่ → เพิ่มหมวด) · เงื่อนไขเดียวกับปุ่ม (ปุ่มเทา = Enter ไม่ทำอะไร)
  const canSave = !busy && dirty && problem === "";
  const canAdd = !busy && !dirty && newName.trim() !== "";
  async function saveAll() {
    if (!canSave) return;
    if (await onRun(() => saveCategoriesAction(entityId, { order: ids, names }), "บันทึกหมวดแล้ว")) reset();
  }
  async function addNew() {
    if (!canAdd) return;
    if (await onRun(() => saveCategoryAction(entityId, { name: newName }), "เพิ่มหมวดแล้ว")) setNewName("");
  }
  const onEnter = (fn: () => void) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      fn();
    }
  };

  const btn =
    "grid h-7 w-7 place-items-center rounded text-muted hover:bg-card hover:text-ink disabled:opacity-30";

  return (
    <div className={sheet ? "flex flex-col" : "mb-3 rounded-lg bg-raised p-3"}>
      {confirmNode}
      <div className={`mb-2 flex items-center gap-1.5 text-sm ${sheet ? "text-muted" : "font-medium text-ink"}`}>
        {sheet ? "เรียงตามลำดับที่โชว์ในหน้าขาย" : "หมวดเมนู (เรียงตามลำดับที่โชว์ในหน้าขาย)"}
        <Help>
          ▲▼ เลื่อนลำดับ · แก้ชื่อในช่อง · เสร็จแล้วกด <b>บันทึก</b> ทีเดียว
        </Help>
      </div>
      {ids.map((id, i) => {
        const c = byId.get(id);
        if (!c) return null;
        const n = count(id);
        return (
          <div key={id} className={`flex flex-wrap items-center gap-2 text-sm ${sheet ? "border-t border-line-soft py-2" : "py-0.5"}`}>
            <TextBtn tone="inherit"
              type="button"
              aria-label="เลื่อนขึ้น"
              disabled={busy || i === 0}
              onClick={() => setOrder(moveCategory(ids, id, -1))}
              className={btn}
            >
              ▲
            </TextBtn>
            <TextBtn tone="inherit"
              type="button"
              aria-label="เลื่อนลง"
              disabled={busy || i === ids.length - 1}
              onClick={() => setOrder(moveCategory(ids, id, 1))}
              className={btn}
            >
              ▼
            </TextBtn>
            <div className={sheet ? "min-w-0 flex-1" : "w-48"}>
              <TextInput
                value={nameOf(id)}
                onChange={(e) => setNames((p) => ({ ...p, [id]: e.target.value }))}
                onKeyDown={onEnter(saveAll)}
                aria-label={`ชื่อหมวด ${c.name}`}
              />
            </div>
            {sheet && <span className="basis-full" />}
            <span className="text-muted">{n} เมนู</span>
            {c.isSystem ? (
              // ★ หมวด custom เป็นที่ลงจอดของเมนูใหม่จากหน้าขาย → ลบไม่ได้ (บอกเหตุผล ดีกว่าซ่อน · D86/D96)
              <span className="text-xs text-faint">หมวดตั้งต้นของเมนูที่สร้างจากหน้าขาย — เปลี่ยนชื่อได้ ลบไม่ได้</span>
            ) : n > 0 ? (
              <span className="text-xs text-faint">ลบไม่ได้จนกว่าจะย้ายเมนูออกจากหมวดนี้</span>
            ) : (
              <TextBtn tone="inherit"
                type="button"
                disabled={busy || dirty}
                onClick={async () => {
                  const ok = await ask({
                    title: `ลบหมวด "${c.name}"?`,
                    detail: "หมวดนี้ไม่มีเมนูอยู่แล้ว · ลบแล้วเอากลับคืนไม่ได้ ต้องสร้างใหม่",
                    confirmText: "ลบหมวด",
                    danger: true,
                  });
                  if (ok) await onRun(() => deleteCategoryAction(entityId, id), "ลบหมวดแล้ว");
                }}
                className="text-xs text-crit underline disabled:opacity-50"
              >
                ลบ
              </TextBtn>
            )}
          </div>
        );
      })}

      <div className={sheet ? `${SHEET_SAVE} -mb-4 order-last` : "mt-2 flex flex-wrap items-center gap-2"}>
        <Button type="button" disabled={!canSave} onClick={saveAll} tone="primary" className={sheet ? "min-h-[48px] w-full text-base" : ""}>
          บันทึก
        </Button>
        {dirty && (
          <>
            <TextBtn tone="inherit" type="button" onClick={reset} className="text-xs text-muted underline">
              เลิกแก้
            </TextBtn>
            <span className="text-xs text-warn">{problem || "ยังไม่ได้บันทึก"}</span>
          </>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <div className={sheet ? "min-w-0 flex-1" : "w-48"}>
          <TextInput
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="ชื่อหมวดใหม่"
            aria-label="ชื่อหมวดใหม่"
            disabled={dirty}
            onKeyDown={onEnter(addNew)}
          />
        </div>
        <Button type="button" disabled={!canAdd} onClick={addNew} tone="primary">
          เพิ่มหมวด
        </Button>
        {dirty && <span className="text-xs text-warn">เพิ่ม/ลบหมวดได้หลังบันทึกหรือเลิกแก้ที่ค้างอยู่</span>}
      </div>
    </div>
  );
}

/**
 * ★ D129 — ห้องทดลองใช้ป๊อปอัพนี้ตอน "ส่งขึ้นเมนูขาย" (`prefill` = ชื่อ + สูตรรอบที่เลือก)
 *   ห้ามก๊อปไปทำป๊อปอัพใหม่ (บทเรียน billItems D42 · แก้ที่หนึ่งแล้วอีกที่ไม่ตาม)
 */
export function MenuModal({
  boot, menuId, busy, onClose, onSave, prefill, title,
}: {
  boot: BarBoot;
  menuId: string | null;
  busy: boolean;
  onClose: () => void;
  onSave: (input: Parameters<typeof saveMenuAction>[1]) => void;
  prefill?: { name: string; rows: RecipeDraftRow[] };
  title?: string;
}) {
  const cur: BarMenu | undefined = boot.menus.find((m) => m.menuId === menuId);
  const [name, setName] = useState(cur?.name ?? prefill?.name ?? "");
  // 🐛 D96 — เดิมเป็น input type=number ดิบ: ลบเลข 0 ที่ค้างอยู่ไม่ได้เลย (ผู้ใช้แจ้งเอง)
  const [price, setPrice] = useState<number | "">(cur?.price ?? "");
  const [categoryId, setCategoryId] = useState(cur?.categoryId ?? CUSTOM_CATEGORY_ID);
  const [useFixed, setUseFixed] = useState(cur ? menuMode(cur) === "fixed" : false);
  const [fixedCost, setFixedCost] = useState<number | "">(cur?.fixedCost ?? "");
  const [glass, setGlass] = useState(cur?.glass ?? "");
  const [method, setMethod] = useState(cur?.method ?? "");
  const [note, setNote] = useState(cur?.note ?? "");
  // D111 — แก้/เอาออกได้ (สร้างจากบิลผิดคน = เดิมแก้ไม่ได้เลย)
  const [createdFor, setCreatedFor] = useState(cur?.createdFor ?? "");
  const [rows, setRows] = useState<RecipeDraftRow[]>(
    cur?.recipe.length
      ? draftFromRecipe(cur.recipe)
      : prefill?.rows.length
        ? prefill.rows.map((r) => ({ ...r }))
        : [blankRecipeRow(), blankRecipeRow()],
  );
  const recipe = cleanRecipe(rows);
  const nPrice = price === "" ? 0 : price;
  const isVat = boot.seller?.isVat ?? false;

  const save = () => {
    if (busy || !name.trim()) return;
    onSave({
      menuId,
      name,
      price: nPrice,
      categoryId,
      fixedCost: useFixed ? (fixedCost === "" ? 0 : fixedCost) : null,
      glass,
      method,
      note,
      createdFor: createdFor || null,
      recipe: useFixed ? [] : recipe,
    });
  };

  return (
    <Modal
      title={title ?? (cur ? "แก้เมนู" : "เมนูใหม่")}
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
            บันทึก
          </Button>
        </>
      }
    >
      <div>
        <div className="grid gap-2 sm:grid-cols-3">
          <Field label="ชื่อเมนู">
            <TextInput value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="ราคาขาย">
            <NumBox value={price} onChange={setPrice} blankZero placeholder="0" />
          </Field>
          <Field label="หมวด">
            <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              {boot.categories.map((c) => (
                <option key={c.categoryId} value={c.categoryId}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <label className="mt-3 flex items-center gap-2 text-sm text-ink">
          <input type="checkbox" checked={useFixed} onChange={(e) => setUseFixed(e.target.checked)} />
          ใช้ต้นทุนตายตัวแทนสูตร (สำหรับอาหาร/กับแกล้มที่คีย์ BOM ไม่คุ้ม)
        </label>

        {useFixed ? (
          <>
            <Field label="ต้นทุนต่อจาน (บาท)">
              <NumBox value={fixedCost} onChange={setFixedCost} blankZero placeholder="0" />
            </Field>
            <p className="text-xs text-faint">โหมดนี้ <b>ไม่ตัดสต็อก</b> — ใช้ตอนที่รู้ต้นทุนแต่ไม่อยากคีย์ส่วนผสม</p>
            {fixedCost !== "" && fixedCost > 0 && (
              <PriceSuggest cost={fixedCost} canSeeCost={boot.canSeeCost} isVat={isVat} price={price} onUsePrice={setPrice} />
            )}
          </>
        ) : (
          <>
            <RecipeEditor
              items={boot.items}
              slots={boot.houseSlots}
              garnishes={boot.garnishes}
              rows={rows}
              setRows={setRows}
              canSeeCost={boot.canSeeCost}
              isVat={isVat}
              price={price}
              onUsePrice={setPrice}
            />
          </>
        )}

        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <Field label="แก้วที่ใช้">
            <SuggestInput value={glass} onChange={setGlass} options={[...new Set(boot.menus.map((m) => m.glass ?? "").filter(Boolean))]} placeholder="coupe" />
          </Field>
          <Field label="โน้ต">
            <TextInput value={note} onChange={(e) => setNote(e.target.value)} placeholder="ของพี่โอ๊ต — ลดเวอร์มุท" />
          </Field>
        </div>
        <Field
          label="สร้างให้ลูกค้า"
          help={<>แค่ป้ายบอกที่มา + ใช้กับชิป &quot;ดูเฉพาะเมนูของ…&quot; ในหน้าขาย · ลูกค้าคนอื่นยังสั่งเมนูนี้ได้ตามปกติ</>}
        >
          <Combobox
            value={createdFor}
            onChange={setCreatedFor}
            options={[
              { value: "", label: "— ไม่ได้สร้างให้ใคร —" },
              ...boot.customers.map((c) => ({ value: c.customerId, label: customerLabel(c) })),
            ]}
          />
        </Field>
        <div className="mt-2">
          <Field label="วิธีชง">
            <TextArea
              value={method}
              onChange={(e) => setMethod(e.target.value)}
              rows={2}
              placeholder="shake 12 วิ · double strain · เหล้าบ๊วยลอยหน้า"
            />
          </Field>
        </div>
      </div>
    </Modal>
  );
}
