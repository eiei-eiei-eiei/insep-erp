"use client";

import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { emitDataChanged } from "@/lib/shared/dataChanged";
import { useUnsaved } from "@/lib/shared/pageGuardHost";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  itemTotal,
  inVatFromExVat,
  reverseWht,
  splitInstallments,
  lineTotalHeader,
  unitPriceHeader,
  itemsHintText,
  missingInvoiceWarn,
  WHT_BASE_INST_REASON,
  type VatMode,
} from "@/lib/accounting/calc";
import { taxDateOnNoChange, taxDateOnTxDateChange, shouldRefreshDraftDate, isAddRowKey, ITEM_KEYS_HINT, sellerHasNoTaxId, NO_TAX_ID_VAT_REASON } from "@/lib/accounting/entryForm";
// ตรรกะแถวรายการ/ยอดบิล ใช้ร่วมกับฟอร์มแก้บิล (BillsTab → EditBillModal)
import { qn, emptyItem, makeItemHandlers, buildItemInputs, useBillAmounts, hasContent, type BillItem } from "./billItems";
import { VatModeCard } from "./VatModeCard";
import { accountsFor } from "@/lib/accounting/bankAccounts";
import { MissingInvoiceWarn } from "./MissingInvoiceWarn";
import { WhtBaseField } from "./WhtBaseField";
import {
  saveTransactionAction,
  saveInstallmentsAction,
  addContactAction,
  getRecentBillsByContactAction,
  getItemHistoryAction,
} from "../actions";
import type { Bootstrap, Contact } from "./types";
import { Card, Field, NumBox, NumInput, SaveButton, Select, TextInput, fmt, todayISO, useSaver } from "./ui";
import { ContactFields, blankContactForm, contactPayload, type ContactForm } from "./ContactFields";
import { Modal, ModalCancel, SuggestInput, Combobox, TextBtn } from "@/lib/shared/ui";
import { IconTrash } from "@/lib/shared/icons";
import { forwardEntityError, isForwardCat } from "@/lib/accounting/forwardCats";
import { ADVANCE_TYPE, advanceTargets } from "@/lib/accounting/advance";
import { PRICE_CHECK_TYPE, PRICE_CHECK_OPTION_LABEL, PRICE_CHECK_NOTE, priceCheckHeader, priceCheckItems, priceCheckHint } from "@/lib/accounting/priceCheck";

type Item = BillItem;
/**
 * D119 — สำรองจ่าย = จ่ายเงินของกิจการนี้ (มักเป็นเงินส่วนตัว) แทนกิจการอื่นไปก่อน แล้วค่อยเบิกคืน
 * D218 — เช็คราคา = จดราคาไว้ดูในประวัติราคา (เดิมเป็นแท็บแยก) · ยอดเงิน 0 ทุกช่อง
 */
type EntryType = "รายรับ" | "รายจ่าย" | typeof ADVANCE_TYPE | typeof PRICE_CHECK_TYPE;
type Inst = { percent: number; dueDate: string };
type RecentBill = Awaited<ReturnType<typeof getRecentBillsByContactAction>>[number];
type ItemHist = Awaited<ReturnType<typeof getItemHistoryAction>>;

const DRAFT_KEY = "acc-entry-draft-v1";
type Draft = {
  type: EntryType; category: string; accountName: string; contactName: string; description: string;
  txDate: string; taxInvoiceNo: string; taxInvoiceDate: string; discount: number; hasVat: boolean; hasWht: boolean;
  whtRate: number; items: Item[]; isApAr: boolean; dueDate: string; isInst: boolean; insts: Inst[]; branchId: string;
  manualAmt: boolean; ovAfterDisc: number; ovVat: number; ovWht: number;
  whtBaseInput?: number | ""; // D179 — ร่างเก่าไม่มี key นี้ = ตามยอดบิล
  /** D114 — วันที่เก็บร่าง (ใช้ตัดสินว่าวันที่รายการค้างข้ามวันไหม) · ร่างเก่าไม่มี = ถือว่าวันอื่น */
  savedOn?: string;
  /** D98 — ไม่มีใน draft เก่า = "ex" (พฤติกรรมเดิม) */
  vatMode?: VatMode;
  /** D119 — สำรองจ่ายให้กิจการไหน */
  advanceFor?: string;
};

export function EntryTab({ boot, entityId, ambiguous, screenEntityId = null, startPriceCheck = false }: {
  boot: Bootstrap;
  entityId: string;
  ambiguous: boolean;
  /** D193 — กิจการบนแถบบน (รายชื่อวัตถุดิบเป็นของกิจการนี้ · รับวัตถุดิบได้เฉพาะบิลของกิจการนี้) */
  screenEntityId?: string | null;
  /** D218 — เข้ามาจากลิงก์แท็บเช็คราคาเดิม (?tab=price-check) → เลือกประเภทเช็คราคาไว้ให้ */
  startPriceCheck?: boolean;
}) {
  const { pending, run, setMsg } = useSaver();
  const d = useDateFmt();
  // เมื่อ header เลือก "ทุกกิจการ" → กิจการปลายทางกำกวม ให้ผู้ใช้เลือกชัดเจนในฟอร์ม (กันบันทึกเข้ากิจการผิดเงียบ ๆ)
  const [pickedEntity, setPickedEntity] = useState(entityId);
  const effEntity = ambiguous ? (pickedEntity || entityId) : entityId;
  const effEntityName = boot.entities.find((e) => e.entity_id === effEntity)?.name ?? "";
  const [type, setType] = useState<EntryType>("รายจ่าย");
  // D119 — สำรองจ่าย: บิลอยู่ในกิจการของคนจ่าย (effEntity) · advanceFor = กิจการที่ซื้อให้
  const isAdvance = type === ADVANCE_TYPE;
  // D218 — ใบเช็คราคา: ซ่อนช่องเงิน/ภาษีทั้งหมด · หัวบิลประกอบที่ priceCheckHeader (ยอด 0 เสมอ)
  const isPC = type === PRICE_CHECK_TYPE;
  const [advanceFor, setAdvanceFor] = useState("");
  const targetOptions = advanceTargets(boot.entities, effEntity);
  // กิจการเดียวในระบบ = ไม่มีใครให้สำรองจ่ายให้ → ไม่เสนอตัวเลือกนี้เลย (D51: ไม่โชว์ทางเลือกที่ไม่มีจริง)
  const canAdvance = targetOptions.length > 0;
  const effAdvanceFor = targetOptions.some((e) => e.entity_id === advanceFor)
    ? advanceFor
    : targetOptions.length === 1 ? targetOptions[0].entity_id : "";
  const advanceForName = boot.entities.find((e) => e.entity_id === effAdvanceFor)?.name ?? "";
  // 4.3 — กิจการที่ไม่จดทะเบียน VAT บันทึกรายการที่มี VAT ไม่ได้ (trigger ใน 0036 บล็อกที่ DB ด้วย)
  // 🪤 D119: ใบกำกับของบิลสำรองจ่ายออกในนาม "กิจการที่ซื้อให้" → ดู VAT ของกิจการนั้น ไม่ใช่คนจ่าย
  const vatEntity = isAdvance ? effAdvanceFor : effEntity;
  const entityIsVat = (boot.entities.find((e) => e.entity_id === vatEntity)?.is_vat ?? true) !== false;
  const [category, setCategory] = useState("");
  const [accountName, setAccountName] = useState("");
  const [contactName, setContactName] = useState("");
  const [description, setDescription] = useState("");
  const [txDate, setTxDate] = useState(todayISO());
  const [taxInvoiceNo, setTaxInvoiceNo] = useState("");
  const [taxInvoiceDate, setTaxInvoiceDate] = useState("");
  const [discount, setDiscount] = useState(0);
  const [hasVat, setHasVat] = useState(false); // ออโต้ติ๊กเมื่อกรอกเลขใบกำกับ (ผู้ใช้ override เองได้)
  // ★ ปิดช่องติ๊กอย่างเดียวไม่พอ — ค่า hasVat ค้างมาจาก draft ที่บันทึกไว้ได้
  //   ทุกที่ที่คิดเงินต้องใช้ effHasVat ไม่ใช่ hasVat (4.3)
  const [contacts, setContacts] = useState<Contact[]>(boot.contacts);
  // D173 — ผู้ขายไม่มีเลขภาษี = ออกใบกำกับไม่ได้ ⇒ ติ๊ก VAT ไม่ได้ (เฉพาะรายจ่าย · กติกาที่ lib/accounting/entryForm)
  const noTaxSeller = sellerHasNoTaxId(type, contactName, contacts);
  const effHasVat = hasVat && entityIsVat && !noTaxSeller;
  const [hasWht, setHasWht] = useState(false);
  const [whtRate, setWhtRate] = useState(0);
  const [items, setItems] = useState<Item[]>([emptyItem()]);
  const [isApAr, setIsApAr] = useState(false);
  const [dueDate, setDueDate] = useState("");
  const [isInst, setIsInst] = useState(false);
  const [insts, setInsts] = useState<Inst[]>([{ percent: 50, dueDate: "" }, { percent: 50, dueDate: "" }]);

  // ยอดของบิล: ปกติคำนวณอัตโนมัติ · โหมด "แก้ยอดเอง" ล็อกไว้ ต้องกดปลดล็อกก่อนแก้ (กันเผลอ)
  // ตรรกะร่วมกับฟอร์มแก้บิล (billItems.ts) — สูตรจริงยังอยู่ lib/accounting/calc
  // D179 — แบ่งงวดคิดหักจากยอดเต็มของแต่ละงวด ⇒ สรุปยอดต้องไม่ใช้ฐานที่กรอกไว้ (ไม่งั้นการ์ดโชว์ 300 แต่งวดรวมกันได้ 315)
  // D218 — ใบเช็คราคา: แถวมีชื่อ + ไม่มีส่วนลด · ปุ่ม รวม/ไม่รวม VAT มีผลเสมอ (ราคาที่ร้านเสนอ ไม่ขึ้นกับติ๊ก VAT)
  //   ยอดบนหัวบิลไม่ใช้ (priceCheckHeader = 0) — คิดผ่าน useBillAmounts เพื่อให้รายการเก็บด้วยสูตรเดียวกับบิลจริง
  const pcItems = useMemo(() => (isPC ? priceCheckItems(items) : items), [isPC, items]);
  const amt = useBillAmounts({
    items: pcItems,
    discount: isPC ? 0 : discount,
    hasVat: isPC ? true : effHasVat,
    hasWht: isPC ? false : hasWht,
    whtRate,
    ignoreWhtBase: isInst && !isAdvance,
  });
  const {
    calc, manualAmt, setManualAmt, ovAfterDisc, setOvAfterDisc, ovVat, setOvVat, ovWht, setOvWht,
    whtBaseInput, setWhtBaseInput, whtBaseSave, whtWarns,
    vatMode, setVatMode, effVatMode,
    effAfterDisc, effVat, effWht, effNet, unlockAmounts, lockAmounts,
  } = amt;

  // คู่ค้า (state ท้องถิ่น — เพิ่มใหม่ได้ทันที)
  const [showContactModal, setShowContactModal] = useState(false);
  const [branchId, setBranchId] = useState(""); // สาขาที่เลือก (เมื่อชื่อซ้ำหลายสาขา, D30)

  // ประวัติ (บิลล่าสุดของคู่ค้า + ค่าไม่ซ้ำของรายการสินค้า → ดรอปดาวน์)
  const [recentBills, setRecentBills] = useState<RecentBill[]>([]);
  const [showRecent, setShowRecent] = useState(false);
  const [itemHist, setItemHist] = useState<ItemHist>({ itemNames: [], itemCategories: [], itemJobs: [] });

  // validate: ไฮไลต์ช่องที่ผิด + เลื่อนไปหา
  const [errField, setErrField] = useState<string | null>(null);
  const catRef = useRef<HTMLInputElement>(null);
  const billCardRef = useRef<HTMLDivElement>(null);
  const itemsCardRef = useRef<HTMLDivElement>(null);

  // reverse WHT
  const [revNet, setRevNet] = useState(0);
  const [revRate, setRevRate] = useState(3);
  const rev = useMemo(() => reverseWht(revNet, revRate), [revNet, revRate]);

  // D80: หมวดที่จุดชนวนรับวัตถุดิบ ตั้งเองได้ที่แท็บตั้งค่า (เดิมฮาร์ดโค้ด "ต้นทุนสุรา")
  const isCost = type === "รายจ่าย" && isForwardCat(category, boot.forwardCats);
  // D193 — วัตถุดิบเข้าคลังของกิจการบนแถบบนเท่านั้น (fn_receive_material 0116) ⇒ บอก + กันกดตั้งแต่ฟอร์ม
  const forwardErr = forwardEntityError(isCost, effEntity, screenEntityId);
  const cats = type === "รายรับ" ? boot.incomeCats : boot.expenseCats;
  // หมวดจุดชนวนที่ยังไม่อยู่ในผังบัญชี — เติมเป็นตัวเลือกให้ ไม่งั้นผู้ใช้ต้องพิมพ์เองเป๊ะ ๆ ทุกครั้ง
  const extraCats = type === "รายจ่าย" ? boot.forwardCats.filter((c) => !cats.includes(c)) : [];

  // ── กู้/เก็บร่างที่ยังไม่บันทึก (localStorage) — สลับแท็บ/รีเฟรชแล้วข้อมูลไม่หาย ──
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (raw) {
        const d = JSON.parse(raw) as Partial<Draft>;
        if (d.type) setType(d.type);
        if (d.category != null) setCategory(d.category);
        if (d.accountName != null) setAccountName(d.accountName);
        if (d.contactName != null) setContactName(d.contactName);
        if (d.description != null) setDescription(d.description);
        // D114: ร่างข้ามวันที่ไม่มีบิลค้าง → วันที่รายการกลับเป็นวันนี้ (ค่าเริ่มของ state)
        const hasUnsaved = Boolean(d.description || d.taxInvoiceNo || (Array.isArray(d.items) && d.items.some((it) => hasContent(it, d.vatMode ?? "ex"))));
        if (d.txDate && !shouldRefreshDraftDate(d.savedOn, todayISO(), hasUnsaved)) setTxDate(d.txDate);
        if (d.taxInvoiceNo != null) setTaxInvoiceNo(d.taxInvoiceNo);
        if (d.taxInvoiceDate != null) setTaxInvoiceDate(d.taxInvoiceDate);
        if (d.discount != null) setDiscount(d.discount);
        if (d.hasVat != null) setHasVat(d.hasVat);
        if (d.hasWht != null) setHasWht(d.hasWht);
        if (d.whtRate != null) setWhtRate(d.whtRate);
        if (Array.isArray(d.items) && d.items.length) setItems(d.items);
        if (d.isApAr != null) setIsApAr(d.isApAr);
        if (d.dueDate != null) setDueDate(d.dueDate);
        if (d.isInst != null) setIsInst(d.isInst);
        if (Array.isArray(d.insts) && d.insts.length) setInsts(d.insts);
        if (d.branchId != null) setBranchId(d.branchId);
        if (d.manualAmt != null) setManualAmt(d.manualAmt);
        if (d.vatMode != null) setVatMode(d.vatMode);
        if (d.advanceFor != null) setAdvanceFor(d.advanceFor);
        if (d.ovAfterDisc != null) setOvAfterDisc(d.ovAfterDisc);
        if (d.ovVat != null) setOvVat(d.ovVat);
        if (d.ovWht != null) setOvWht(d.ovWht);
        if (d.whtBaseInput != null) setWhtBaseInput(d.whtBaseInput);
      }
    } catch { /* ignore */ }
    // D218 — มาจากลิงก์แท็บเช็คราคาเดิม: เลือกประเภทนี้ทับร่าง (ร่างที่กรอกไว้ยังอยู่ครบ)
    if (startPriceCheck) { setType(PRICE_CHECK_TYPE); setIsApAr(false); setIsInst(false); }
    setHydrated(true);
    // กู้ร่างครั้งเดียวตอน mount · setter จาก useBillAmounts เสถียร (useState) ไม่ต้องใส่ deps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!hydrated) return;
    const draft: Draft = { savedOn: todayISO(), type, category, accountName, contactName, description, txDate, taxInvoiceNo, taxInvoiceDate, discount, hasVat, hasWht, whtRate, items, isApAr, dueDate, isInst, insts, branchId, manualAmt, ovAfterDisc, ovVat, ovWht, whtBaseInput, vatMode, advanceFor };
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch { /* ignore */ }
  }, [hydrated, type, category, accountName, contactName, description, txDate, taxInvoiceNo, taxInvoiceDate, discount, hasVat, hasWht, whtRate, items, isApAr, dueDate, isInst, insts, branchId, manualAmt, ovAfterDisc, ovVat, ovWht, whtBaseInput, vatMode, advanceFor]);
  function clearDraft() { try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ } }
  function clearForm() {
    setType("รายจ่าย"); setCategory(""); setAccountName(""); setContactName(""); setDescription("");
    setTxDate(todayISO()); setTaxInvoiceNo(""); setTaxInvoiceDate(""); setDiscount(0); setHasVat(false);
    setHasWht(false); setWhtRate(0); setItems([emptyItem()]); setIsApAr(false); setDueDate("");
    setIsInst(false); setInsts([{ percent: 50, dueDate: "" }, { percent: 50, dueDate: "" }]); setBranchId("");
    setManualAmt(false); setOvAfterDisc(0); setOvVat(0); setOvWht(0); setWhtBaseInput(""); setVatMode("ex"); setAdvanceFor("");
    setRecentBills([]); setShowRecent(false); clearDraft(); setMsg(null);
  }

  // ── ประวัติค่าไม่ซ้ำของรายการสินค้า (โหลดตอนเข้า + รีเฟรชหลังบันทึกบิล) ──
  const refreshItemHist = useCallback(() => { getItemHistoryAction(effEntity).then(setItemHist); }, [effEntity]);
  useEffect(() => { refreshItemHist(); }, [refreshItemHist]);

  const norm = (s: string) => s.trim().toLowerCase();
  // multi-branch (D30): คู่ค้าที่ชื่อตรงกับที่พิมพ์ — ถ้ามีหลายสาขาให้เลือกสาขา → ส่ง contact_id ที่แน่นอน
  const nameMatches = contacts.filter((c) => norm(c.name) === norm(contactName));
  const multiBranch = nameMatches.length > 1;
  const effBranchId = multiBranch
    ? (nameMatches.some((c) => c.contact_id === branchId) ? branchId : nameMatches[0].contact_id)
    : "";
  const resolvedContactId =
    nameMatches.length === 1 ? nameMatches[0].contact_id : multiBranch ? effBranchId : undefined;

  // ── บิลล่าสุดของคู่ค้า (เมื่อชื่อตรงกับคู่ค้าในระบบ) — ผูกสาขาที่เลือกไว้ ไม่ปนสาขาอื่น ──
  useEffect(() => {
    const name = contactName.trim();
    if (!name || nameMatches.length === 0) { setRecentBills([]); setShowRecent(false); return; }
    let alive = true;
    const h = setTimeout(() => {
      getRecentBillsByContactAction(name, 5, effEntity, resolvedContactId).then((r) => { if (alive) { setRecentBills(r); setShowRecent(r.length > 0); } });
    }, 300);
    return () => { alive = false; clearTimeout(h); };
  }, [contactName, effEntity, nameMatches.length, resolvedContactId]);

  function applyRecentBill(b: RecentBill) {
    setDescription(b.description);
    if (b.category) setCategory(b.category);
    if (b.items.length) {
      setItems(b.items.map((it) => ({
        itemName: it.itemName, itemCategory: it.itemCategory, itemJob: it.itemJob,
        quantity: it.quantity || 1, exVat: it.exVat, inVat: it.inVat || inVatFromExVat(it.exVat),
        discPct: it.discountPct, discBaht: it.discountBaht,
      })));
    }
    setShowRecent(false);
  }

  // บัญชี: แสดงเฉพาะที่ผูกกับกิจการนี้ (entity_ids ว่าง = ใช้ร่วมทุกกิจการ)
  // ★ D125: ตัดบัญชีที่ปิดใช้ออก แต่คงค่าที่เลือกอยู่ (ร่างที่ค้างไว้) ไม่ให้หายเงียบ ๆ
  const accountOptions = accountsFor(boot.accounts, effEntity, accountName);
  // คู่ค้า: รายรับ→ลูกค้า, รายจ่าย→ผู้ขาย · เว้นว่าง/"ทั้งสอง" = โผล่ทั้งคู่
  const contactOptions = contacts.filter((c) => {
    const t = (c.contact_type ?? "").trim();
    if (!t || t === "ทั้งสอง") return true;
    return type === "รายรับ" ? t === "ลูกค้า" : t === "ผู้ขาย";
  });

  const instRows = useMemo(() => splitInstallments(effAfterDisc, insts, effHasVat, hasWht ? whtRate : 0), [effAfterDisc, insts, effHasVat, hasWht, whtRate]);
  const instSumPct = insts.reduce((s, i) => s + (Number(i.percent) || 0), 0);

  // แก้ราคา: in↔ex VAT สลับกัน · ส่วนลด %↔บาท (ตรรกะร่วมกับ EditBillModal — billItems.ts)
  const { setItem, priceOf, onPrice, onQty, onDiscPct, onDiscBaht, removeItem, changeVatMode } = makeItemHandlers(items, setItems, effVatMode, setVatMode, vatMode);
  // D117 — เพิ่มแถวแล้วย้ายเคอร์เซอร์ไปช่องชื่อของแถวใหม่ (เดิมเพิ่มแถวแต่เคอร์เซอร์ค้างแถวเดิม)
  const focusNewRow = useRef(false);
  function addItem() { const last = items[items.length - 1]; focusNewRow.current = true; setItems((p) => [...p, emptyItem(last?.itemCategory ?? "", last?.itemJob ?? "")]); }
  useEffect(() => {
    if (!focusNewRow.current) return;
    focusNewRow.current = false;
    // ตาราง (จอกว้าง) กับการ์ด (มือถือ) render คู่กัน ซ่อนด้วย CSS → เลือกตัวที่มองเห็นจริง
    const firsts = [...(itemsCardRef.current?.querySelectorAll<HTMLElement>("[data-item-first]") ?? [])].filter((el) => el.offsetParent !== null);
    firsts[firsts.length - 1]?.focus();
  }, [items.length]);
  // D117 — Enter ในแถวรายการ (ทุกช่อง รวมช่องชื่อ) = เพิ่มรายการใหม่ · Ctrl+Enter = บันทึก (จับที่ระดับบน)
  function onItemsKeyDown(e: React.KeyboardEvent) {
    // D185 — Enter ที่ดร็อปดาวน์ใช้ไปแล้ว (เลือกรายการที่ไฮไลต์) ไม่นับเป็น "เพิ่มแถว"
    if (e.defaultPrevented) return;
    const el = e.target as HTMLElement;
    const inItemRow = (el.tagName === "INPUT" || el.tagName === "SELECT") && el.closest("[data-item-row]") !== null;
    if (!isAddRowKey({ key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing, inItemRow })) return;
    e.preventDefault();
    addItem();
  }

  type ErrField = "entity" | "category" | "account" | "items" | "advance";
  function validate(): { text: string; field: ErrField } | null {
    if (!effEntity) return { text: "เลือกกิจการก่อน", field: "entity" };
    // D218 — ใบเช็คราคาไม่มีหมวด/บัญชี · ต้องมีแถวที่มีชื่อรายการ (แถวไม่มีชื่อไม่ถูกบันทึก)
    if (isPC) return pcItems.length === 0 ? { text: "พิมพ์ชื่อรายการอย่างน้อย 1 รายการ", field: "items" } : null;
    if (isAdvance && !effAdvanceFor) return { text: "เลือกว่าสำรองจ่ายให้กิจการไหน", field: "advance" };
    if (!category) return { text: "เลือกหมวดหมู่", field: "category" };
    if (forwardErr) return { text: forwardErr, field: "category" };
    if (!isApAr && !isInst && !accountName && type !== "รายรับ") return { text: "เลือกบัญชี (หรือติ๊กตั้งค้าง)", field: "account" };
    if (items.every((it) => !hasContent(it, effVatMode))) return { text: "เพิ่มรายการอย่างน้อย 1 รายการ", field: "items" };
    return null;
  }
  function flagError(field: ErrField) {
    setErrField(field);
    const target = field === "items" ? itemsCardRef.current : field === "category" ? catRef.current : billCardRef.current;
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
    if (field === "category") catRef.current?.focus();
  }

  function doSave() {
    const err = validate();
    if (err) { setMsg({ ok: false, text: err.text }); flagError(err.field); return; }
    if (isPC) {
      // D218 — รายการจากชุดเดียวกับที่คิดยอด (amt.calcItems = pcItems) · ราคารวม VAT = ×1.07 แบบแท็บเช็คราคาเดิม
      const pcInputs = buildItemInputs(amt.calcItems, effVatMode, calc.baseAmount, true);
      run(
        () => saveTransactionAction(priceCheckHeader({
          transaction_date: txDate, contact_name: contactName, contact_id: resolvedContactId, description, entity_id: effEntity,
        }), pcInputs),
        "บันทึกเช็คราคาเรียบร้อย (ไม่กระทบบัญชี/ภาษี) — ดูได้ที่แท็บประวัติราคา",
        () => { resetItems(); refreshItemHist(); emitDataChanged("accounting"); },
      );
      return;
    }
    const itemInputs = buildItemInputs(amt.calcItems, effVatMode, calc.baseAmount, hasVat && effVat > 0); // D188 — ชุดเดียวกับที่คิดยอดบิล · D207 ไม่มี VAT = in_vat เท่าราคา

    if (isInst && !isAdvance) {
      // D179 — งวดคิดหัก ณ ที่จ่ายจากยอดเต็มของแต่ละงวด (splitInstallments) ไม่รู้จักยอดที่กรอกเอง
      if (whtBaseSave != null) { setMsg({ ok: false, text: WHT_BASE_INST_REASON }); return; }
      if (Math.abs(instSumPct - 100) > 0.01) { setMsg({ ok: false, text: `ผลรวมงวด = ${instSumPct}% (ต้อง 100%)` }); return; }
      const rows = instRows.map((r) => ({ ...r, description: `${description}${description ? " " : ""}(งวด ${r.installmentNo}/${r.installmentTotal})` }));
      run(() => saveInstallmentsAction({ transaction_date: txDate, type, category, contact_name: contactName, contact_id: resolvedContactId, entity_id: effEntity }, rows, itemInputs), `บันทึก ${rows.length} งวดเรียบร้อย (เป็นหนี้ค้างทั้งหมด)`, () => { resetItems(); refreshItemHist(); emitDataChanged("accounting"); });
      return;
    }
    run(
      () => saveTransactionAction({
        transaction_date: txDate, type, account_name: isApAr && !isAdvance ? "" : accountName, category, contact_name: contactName, contact_id: resolvedContactId, description,
        base_amount: calc.baseAmount, discount, amount_after_discount: effAfterDisc, vat_amount: effVat,
        wht_rate: calc.whtRate, wht_amount: effWht, wht_base: whtBaseSave, net_amount: effNet,
        tax_invoice_no: taxInvoiceNo, tax_invoice_date: taxInvoiceDate, entity_id: effEntity,
        ap_ar_status: isApAr && !isAdvance ? (type === "รายรับ" ? "AR" : "AP") : "", due_date: isApAr && !isAdvance ? dueDate : "", forward_material: isCost,
        advance_for_entity: isAdvance ? effAdvanceFor : "",
      }, itemInputs),
      isAdvance
        ? `บันทึกสำรองจ่ายแล้ว — รอเบิกคืนจาก ${advanceForName || effAdvanceFor} (เคลียได้ที่แท็บลูกหนี้-เจ้าหนี้)`
        : "บันทึกข้อมูลเรียบร้อยแล้ว",
      // forward วัตถุดิบพลาด = บิลลงบัญชีแล้วแต่สต็อกผลิตไม่ได้รับ → ต้องขึ้น "เหลือง" ไม่ใช่เขียว
      (data) => { const d = data as { warning?: string | null } | undefined; if (d?.warning) setMsg({ ok: true, warn: true, text: d.warning }); resetItems(); refreshItemHist(); emitDataChanged("accounting"); },
    );
  }
  /**
   * หลังบันทึก (D114):
   * · คงไว้ = ค่าที่มักเหมือนเดิมเวลาคีย์บิลเจ้าเดิมต่อกัน และเห็นชัดบนหัวฟอร์ม:
   *   ประเภท · หมวดหมู่ · บัญชี · คู่ค้า/สาขา · กิจการ · วันที่รายการ · ปุ่ม รวม/ไม่รวม VAT
   *   (ปุ่ม VAT เลือกผิด = ยอดต่าง 7% เห็นบนจอทันที · วันที่รายการข้ามวันกลับเป็นวันนี้ — shouldRefreshDraftDate)
   * · ล้าง = ค่าที่ติดไปบิลถัดไปแล้วผิดเงียบ ๆ:
   *   🚨 ตั้งค้าง/แบ่งงวด (บิลจ่ายสดกลายเป็นหนี้ค้าง → ยอดเงินสดไม่ขยับ)
   *   🚨 หัก ณ ที่จ่าย + อัตรา (ไหลเข้า ภงด.3/53) · เลข+วันที่ใบกำกับ + ติ๊ก VAT · ส่วนลด · โหมดแก้ยอดเอง
   */
  function resetItems() {
    setItems([emptyItem()]); setDescription(""); setTaxInvoiceNo(""); setTaxInvoiceDate(""); setHasVat(false);
    setManualAmt(false); setOvAfterDisc(0); setOvVat(0); setOvWht(0); setDiscount(0);
    setHasWht(false); setWhtRate(0); setWhtBaseInput("");
    setIsApAr(false); setDueDate(""); setIsInst(false); setInsts([{ percent: 50, dueDate: "" }, { percent: 50, dueDate: "" }]);
  }

  // ค่ารวมสำหรับดรอปดาวน์รายการสินค้า (ประวัติ + ที่กรอกในบิลปัจจุบัน)
  const itemCatOptions = useMemo(() => [...new Set([...itemHist.itemCategories, ...items.map((it) => it.itemCategory).filter(Boolean)])], [itemHist.itemCategories, items]);
  const itemJobOptions = useMemo(() => [...new Set([...itemHist.itemJobs, ...items.map((it) => it.itemJob).filter(Boolean)])], [itemHist.itemJobs, items]);

  // D173 เฟส 5 — เตือนก่อนออกหน้าตอนบิลที่กรอกยังไม่บันทึก · นับเฉพาะที่ผู้ใช้พิมพ์เอง
  // (คู่ค้า/หมวด/บัญชี/วันที่ที่คงไว้หลังบันทึกไม่นับ) · resetItems() ล้างทั้งสามอย่างนี้หลังบันทึกสำเร็จ
  useUnsaved(Boolean(description || taxInvoiceNo || items.some((it) => hasContent(it, effVatMode))), "บิลที่กำลังกรอก");

  return (
    <div className="space-y-4" onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); doSave(); } }}>
      <div ref={billCardRef}>
      <Card title="ข้อมูลบิล">
        {ambiguous ? (
          <div className={`mb-3 rounded-lg border p-2 ${errField === "entity" ? "border-crit-line bg-crit-bg" : "border-warn-line bg-warn-bg"}`}>
            <span className="mb-1 block text-xs font-medium text-warn">หน้านี้ดู “ทุกกิจการ” อยู่ — เลือกกิจการที่จะบันทึกเข้าให้ชัดเจนก่อน (ตั้งต้น = กิจการบนแถบบน)</span>
            <Select value={effEntity} onChange={(e) => { setPickedEntity(e.target.value); setErrField(null); }}>
              {boot.entities.map((en) => (<option key={en.entity_id} value={en.entity_id}>{en.entity_id} — {en.name}</option>))}
            </Select>
          </div>
        ) : (
          <div className="mb-3 text-xs text-faint">{isAdvance ? "จ่ายโดยกิจการ" : "บันทึกเข้ากิจการ"}: <b className="text-muted">{effEntity}{effEntityName ? ` — ${effEntityName}` : ""}</b></div>
        )}
        {isAdvance && (
          // D119 — บอกให้ชัดว่าบิลนี้ "ยังไม่เป็นของ" กิจการที่ซื้อให้ (ไม่งั้นนึกว่าบันทึกเข้าบริษัทแล้ว)
          <p className="mb-3 rounded-lg border border-warn-line bg-warn-bg p-2 text-xs text-warn">
            สำรองจ่าย: เงินออกจากบัญชีที่เลือกทันที แต่ <b>ยังไม่เข้าค่าใช้จ่ายและภาษีของใครเลย</b>
            {advanceForName ? ` และ ${advanceForName} จะยังไม่เห็นบิลนี้` : ""} จนกว่าจะกดเคลียที่แท็บ <b>ลูกหนี้-เจ้าหนี้</b>{" "}
            — ตอนเคลียระบบจะสร้างบิลรายจ่ายของกิจการนั้น (ลงวันที่เคลีย) และรับเงินคืนเข้าบัญชีของคุณ
          </p>
        )}
        {isPC && <p className="mb-3 rounded-lg border border-warn-line bg-warn-bg p-2 text-xs text-warn">{PRICE_CHECK_NOTE}</p>}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <Field label="ประเภท">
            <Select value={type} onChange={(e) => {
              const v = e.target.value as EntryType;
              // หมวดของรายรับกับรายจ่ายเป็นคนละชุด — ล้างเมื่อข้ามฝั่งเท่านั้น (สำรองจ่ายใช้หมวดรายจ่าย)
              if ((v === "รายรับ") !== (type === "รายรับ")) setCategory("");
              if (v === ADVANCE_TYPE || v === PRICE_CHECK_TYPE) { setIsApAr(false); setIsInst(false); }
              setType(v);
            }}>
              <option value="รายจ่าย">รายจ่าย</option>
              <option value="รายรับ">รายรับ</option>
              {(canAdvance || isAdvance) && <option value={ADVANCE_TYPE}>สำรองจ่าย (จ่ายแทนกิจการอื่นไปก่อน)</option>}
              <option value={PRICE_CHECK_TYPE}>{PRICE_CHECK_OPTION_LABEL}</option>
            </Select>
          </Field>
          {isAdvance && (
            <Field label="สำรองจ่ายให้กิจการ">
              <Select value={effAdvanceFor} onChange={(e) => { setAdvanceFor(e.target.value); setErrField(null); }} className={errField === "advance" ? "border-crit-line ring-2 ring-crit-line" : ""}>
                <option value="">— เลือก —</option>
                {targetOptions.map((en) => (<option key={en.entity_id} value={en.entity_id}>{en.entity_id} — {en.name}</option>))}
              </Select>
            </Field>
          )}
          {!isPC && <Field label="หมวดหมู่">
            <input ref={catRef} list="bill-cat-list" value={category} onChange={(e) => { setCategory(e.target.value); setErrField(null); }} placeholder="พิมพ์เพื่อค้นหา / เลือก" className={`w-full rounded-lg border px-3 py-2 text-ink outline-none focus:ring-2 pointer-coarse:min-h-[44px] ${errField === "category" ? "border-crit-line ring-2 ring-crit-line" : "border-line focus:border-brand focus:ring-brand-soft"}`} />
            <datalist id="bill-cat-list">
              {cats.map((c) => (<option key={c} value={c} />))}
              {extraCats.map((c) => (<option key={c} value={c} />))}
            </datalist>
          </Field>}
          {!isPC && <Field label={isAdvance ? "จ่ายจากบัญชี (ของคนจ่าย)" : "บัญชี"}>
            <Select value={accountName} onChange={(e) => { setAccountName(e.target.value); setErrField(null); }} disabled={(isApAr || isInst) && !isAdvance} className={errField === "account" ? "border-crit-line ring-2 ring-crit-line" : ""}>
              <option value="">{(isApAr || isInst) && !isAdvance ? "(ตั้งค้าง — เติมตอนชำระ)" : "— เลือก —"}</option>
              {accountOptions.map((a) => (<option key={a.account_name} value={a.account_name}>{a.account_name}</option>))}
            </Select>
          </Field>}
          <Field label={isPC ? "คู่ค้า/ร้าน" : "คู่ค้า"}>
            <div className="flex gap-1">
              <TextInput list="contact-list" value={contactName} onChange={(e) => setContactName(e.target.value)} />
              <TextBtn type="button" onClick={() => setShowContactModal(true)} title="เพิ่มคู่ค้าใหม่" tone="inherit" className="rounded-lg border border-line px-2 text-muted hover:bg-raised">＋</TextBtn>
            </div>
            <datalist id="contact-list">{contactOptions.map((c) => (<option key={c.contact_id} value={c.name} />))}</datalist>
            {multiBranch && (
              <div className="mt-1">
                <Select value={effBranchId} onChange={(e) => setBranchId(e.target.value)}>
                  {nameMatches.map((c) => (
                    <option key={c.contact_id} value={c.contact_id}>
                      สาขา {c.branch || "สำนักงานใหญ่"}
                    </option>
                  ))}
                </Select>
                <p className="mt-0.5 text-xs text-warn">คู่ค้านี้มี {nameMatches.length} สาขา — เลือกสาขาให้ถูกก่อนบันทึก (ออกเอกสาร/ภพ.30 ตามสาขานี้)</p>
              </div>
            )}
          </Field>
          <Field label="วันที่รายการ"><TextInput type="date" value={txDate} onChange={(e) => { setTaxInvoiceDate(taxDateOnTxDateChange(taxInvoiceNo, taxInvoiceDate, txDate, e.target.value)); setTxDate(e.target.value); }} /></Field>
          {!isPC && <Field label="เลขที่ใบกำกับภาษี"><TextInput value={taxInvoiceNo} onChange={(e) => { setTaxInvoiceNo(e.target.value); setHasVat(e.target.value.trim() !== ""); setTaxInvoiceDate(taxDateOnNoChange(e.target.value, taxInvoiceDate, txDate)); }} placeholder="มีเลข = ติ๊ก VAT อัตโนมัติ" /></Field>}
          {!isPC && <Field label="วันที่ใบกำกับ"><TextInput type="date" value={taxInvoiceDate} onChange={(e) => setTaxInvoiceDate(e.target.value)} /></Field>}
          <div className="col-span-2 md:col-span-3"><Field label={isPC ? "หมายเหตุ" : "รายละเอียด"}><TextInput value={description} onChange={(e) => setDescription(e.target.value)} /></Field></div>
        </div>

        {showRecent && recentBills.length > 0 && (
          <div className="mt-3 rounded-lg border border-brand-line bg-brand-soft/50 p-2">
            <div className="mb-1 flex items-center justify-between text-xs text-brand">
              <span>บิลล่าสุดของคู่ค้านี้ — กดเพื่อเติมรายละเอียด/หมวดหมู่/รายการ</span>
              <TextBtn type="button" onClick={() => setShowRecent(false)} tone="brand">ซ่อน</TextBtn>
            </div>
            <div className="divide-y divide-line-soft">
              {recentBills.map((b) => (
                <TextBtn key={b.txId} type="button" onClick={() => applyRecentBill(b)} tone="inherit" className="flex w-full items-center gap-2 px-1 py-1.5 text-left text-xs hover:bg-brand-soft/60">
                  <span className="flex-shrink-0 text-faint">{d.date(b.date)}</span>
                  <span className="flex-1 truncate font-medium text-muted">{b.description || "-"}</span>
                  <span className="flex-shrink-0 text-faint">{b.category}</span>
                  <span className="flex-shrink-0 font-semibold text-brand">฿{fmt(b.netAmount)}</span>
                </TextBtn>
              ))}
            </div>
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-3">
          {/* D204 — ผู้ใช้ขอ: กดแล้วล้างทันที ไม่ต้องยืนยันอีกที */}
          <TextBtn type="button" onClick={clearForm} tone="faint" className="inline-flex items-center gap-1 text-xs transition hover:text-crit"><IconTrash size={14} />ล้างฟอร์ม</TextBtn>
          {isCost && !forwardErr && <span className="text-xs text-warn">{category} — จะรับวัตถุดิบเข้าสต็อกผลิตอัตโนมัติ (ชื่อรายการต้องตรง master)</span>}
          {forwardErr && <span className="text-xs text-crit">{forwardErr}</span>}
        </div>
      </Card>
      </div>

      <div ref={itemsCardRef} onKeyDown={onItemsKeyDown}>
      <Card title="รายการสินค้า" help={ITEM_KEYS_HINT}>
        <VatModeCard mode={vatMode} effMode={effVatMode} hasVat={isPC || effHasVat} onChange={changeVatMode} />
        {/* Desktop: ตาราง */}
        <div className="hidden overflow-x-auto md:block">
          <table className="tbl">
            <thead>
              <tr className="text-left text-faint">
                <th>ชื่อรายการ</th>
                <th className="w-28">หมวดหมู่</th>
                <th className="w-24">งาน</th>
                <th className="w-16">จำนวน</th>
                <th className="w-32">{unitPriceHeader(vatMode)}</th>
                {!isPC && <th className="w-16">ลด %</th>}
                {!isPC && <th className="w-24">ลด บาท</th>}
                <th className="w-28 num">{lineTotalHeader(effVatMode)}</th>
                <th className="w-8"></th>
              </tr>
            </thead>
            <tbody>
              {items.map((it, i) => (
                <tr key={i} data-item-row>
                  <td>
                    {isCost ? (
                      <Combobox inputAttrs={{ "data-item-first": "" }} aria-label="วัตถุดิบ" placeholder="— เลือกวัตถุดิบ —" value={it.itemName} onChange={(v) => setItem(i, { itemName: v })}
                        options={boot.materials.map((m) => ({ value: m.name, label: m.name }))} />
                    ) : (
                      <SuggestInput data-item-first options={itemHist.itemNames} value={it.itemName} onChange={(v) => setItem(i, { itemName: v })} placeholder="ชื่อสินค้า/บริการ" aria-label="ชื่อสินค้า/บริการ" />
                    )}
                  </td>
                  <td><SuggestInput options={itemCatOptions} value={it.itemCategory} onChange={(v) => setItem(i, { itemCategory: v })} placeholder="หมวดหมู่" aria-label="หมวดหมู่สินค้า" /></td>
                  <td><SuggestInput options={itemJobOptions} value={it.itemJob} onChange={(v) => setItem(i, { itemJob: v })} placeholder="งาน" aria-label="งาน" /></td>
                  <td><NumBox value={it.quantity} onChange={(v) => onQty(i, v)} /></td>
                  <td><NumBox value={priceOf(it)} blankZero onChange={(v) => onPrice(i, v === "" ? 0 : v)} /></td>
                  {!isPC && <td><NumBox value={it.discPct} blankZero onChange={(v) => onDiscPct(i, v === "" ? 0 : v)} /></td>}
                  {!isPC && <td><NumBox value={it.discBaht} blankZero onChange={(v) => onDiscBaht(i, v === "" ? 0 : v)} /></td>}
                  <td className="font-medium num">{fmt(itemTotal(qn(it.quantity), priceOf(it), isPC ? 0 : it.discBaht))}</td>
                  <td><TextBtn type="button" onClick={() => removeItem(i)} title="ลบรายการนี้" tone="crit">✕</TextBtn></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Mobile: การ์ดต่อรายการ */}
        <div className="space-y-3 md:hidden">
          {items.map((it, i) => (
            <div key={i} data-item-row className="rounded-lg border border-line p-3">
              <div className="mb-2 flex items-start gap-2">
                <div className="flex-1">
                  {isCost ? (
                    <Combobox inputAttrs={{ "data-item-first": "" }} aria-label="วัตถุดิบ" placeholder="— เลือกวัตถุดิบ —" value={it.itemName} onChange={(v) => setItem(i, { itemName: v })}
                      options={boot.materials.map((m) => ({ value: m.name, label: m.name }))} />
                  ) : (
                    <SuggestInput data-item-first options={itemHist.itemNames} value={it.itemName} onChange={(v) => setItem(i, { itemName: v })} placeholder="ชื่อสินค้า/บริการ" aria-label="ชื่อสินค้า/บริการ" />
                  )}
                </div>
                <TextBtn type="button" onClick={() => removeItem(i)} title="ลบรายการนี้" tone="crit" className="px-2 py-1">✕</TextBtn>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <label className="block"><span className="mb-0.5 block text-faint">จำนวน</span><NumBox value={it.quantity} onChange={(v) => onQty(i, v)} /></label>
                <label className="block"><span className="mb-0.5 block text-faint">{unitPriceHeader(vatMode)}</span><NumBox value={priceOf(it)} blankZero onChange={(v) => onPrice(i, v === "" ? 0 : v)} /></label>
                <label className="block"><span className="mb-0.5 block text-faint">หมวดหมู่</span><SuggestInput options={itemCatOptions} value={it.itemCategory} onChange={(v) => setItem(i, { itemCategory: v })} /></label>
                <label className="block"><span className="mb-0.5 block text-faint">งาน</span><SuggestInput options={itemJobOptions} value={it.itemJob} onChange={(v) => setItem(i, { itemJob: v })} /></label>
                {!isPC && <label className="block"><span className="mb-0.5 block text-faint">ลด %</span><NumBox value={it.discPct} blankZero onChange={(v) => onDiscPct(i, v === "" ? 0 : v)} /></label>}
                {!isPC && <label className="block"><span className="mb-0.5 block text-faint">ลด บาท</span><NumBox value={it.discBaht} blankZero onChange={(v) => onDiscBaht(i, v === "" ? 0 : v)} /></label>}
              </div>
              <div className="mt-2 text-right text-sm font-medium text-muted">{lineTotalHeader(effVatMode)} ฿{fmt(itemTotal(qn(it.quantity), priceOf(it), isPC ? 0 : it.discBaht))}</div>
            </div>
          ))}
        </div>

        <TextBtn type="button" onClick={addItem} tone="muted" className="mt-2 text-sm">+ เพิ่มรายการ</TextBtn>
        <p className="mt-1 text-xs text-faint">{isPC ? priceCheckHint(effVatMode) : itemsHintText(effVatMode)}</p>
      </Card>
      </div>

      {/* D218 — ใบเช็คราคาไม่มียอดเงิน/ภาษี/ตั้งค้าง ⇒ เหลือแค่ปุ่มบันทึก */}
      {isPC ? (
        <Card title="บันทึกเช็คราคา">
          <p className="text-xs text-faint">{PRICE_CHECK_NOTE}</p>
          <div className="mt-3"><SaveButton pending={pending} onClick={doSave}>บันทึกเช็คราคา</SaveButton><span className="ml-2 text-xs text-faint">หรือกด Ctrl+Enter</span></div>
        </Card>
      ) : (
      /* สรุป + ออปชัน (ย้ายมาไว้ล่าง เพื่อให้ตารางรายการสินค้าเต็มความกว้าง) */
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card title="สรุปยอด">
          <div className="grid grid-cols-2 gap-2">
            <Field label="ยอดก่อนหักส่วนลดบิล"><TextInput readOnly value={fmt(calc.baseAmount)} /></Field>
            <Field label="ส่วนลดบิล"><NumBox value={discount} blankZero onChange={(v) => setDiscount(v === "" ? 0 : v)} /></Field>
          </div>
          <div className="mt-2 flex items-center gap-4 text-sm">
            <label className={`flex items-center gap-2 ${entityIsVat ? "" : "opacity-50"}`} title={entityIsVat ? undefined : "กิจการนี้ไม่ได้จดทะเบียน VAT"}>
              <input type="checkbox" checked={effHasVat} disabled={!entityIsVat || noTaxSeller} onChange={(e) => setHasVat(e.target.checked)} /> มี VAT 7%
              {!entityIsVat && <span className="text-xs text-faint">(กิจการนี้ไม่ได้จดทะเบียน VAT)</span>}
            </label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={hasWht} onChange={(e) => setHasWht(e.target.checked)} /> หัก ณ ที่จ่าย</label>
          </div>
          {noTaxSeller && entityIsVat && <p className="mt-1 text-xs text-warn">ติ๊ก VAT ไม่ได้ — {NO_TAX_ID_VAT_REASON}</p>}
          {/* D124 — บิลซื้อมี VAT ไม่มีเลขใบกำกับ ยังนับเข้า ภพ.30 (ทาง ก) — เตือน ไม่บล็อก */}
          <MissingInvoiceWarn text={missingInvoiceWarn(type, effHasVat, taxInvoiceNo)} />
          {hasWht && (
            <div className="mt-2"><Field label="อัตรา WHT (%)">
              <Select value={whtRate} onChange={(e) => setWhtRate(Number(e.target.value))}>
                <option value={0}>— เลือก —</option>
                {[...new Set([...boot.whtRates.map((r) => parseFloat(r)).filter((x) => !Number.isNaN(x)), 1, 2, 3, 5])].sort((a, b) => a - b).map((r) => (<option key={r} value={r}>{r}%</option>))}
              </Select>
            </Field></div>
          )}
          {hasWht && (
            <WhtBaseField
              value={whtBaseInput}
              onChange={setWhtBaseInput}
              afterDiscount={effAfterDisc}
              warns={whtWarns}
              blockedReason={isInst && !isAdvance ? WHT_BASE_INST_REASON : null}
            />
          )}
          <div className="mt-3 flex items-center justify-between">
            <span className="text-xs text-faint">ยอดคำนวณ</span>
            {manualAmt
              ? <TextBtn type="button" onClick={lockAmounts} tone="faint" className="text-xs hover:underline">กลับไปคำนวณอัตโนมัติ</TextBtn>
              : <TextBtn type="button" onClick={unlockAmounts} tone="brand" className="text-xs hover:underline">แก้ยอดเอง</TextBtn>}
          </div>
          <dl className="mt-1 space-y-1 text-sm">
            {manualAmt ? (
              <>
                <RowEdit k="ยอดหลังหักส่วนลด" value={ovAfterDisc} onChange={setOvAfterDisc} />
                <RowEdit k="VAT" value={ovVat} onChange={setOvVat} />
                <RowEdit k="หัก ณ ที่จ่าย" value={ovWht} onChange={setOvWht} />
              </>
            ) : (
              <>
                <Row k="ยอดหลังหักส่วนลด" v={fmt(effAfterDisc)} />
                <Row k="VAT" v={fmt(effVat)} />
                <Row k="หัก ณ ที่จ่าย" v={fmt(effWht)} />
              </>
            )}
            <Row k="ยอดสุทธิ" v={fmt(effNet)} bold />
          </dl>
          {manualAmt && <p className="mt-1 text-xs text-warn">โหมดแก้ยอดเอง — 3 ค่านี้จะไม่คำนวณอัตโนมัติจนกดกลับ (ยอดสุทธิ = หลังหักส่วนลด + VAT − หัก ณ ที่จ่าย)</p>}
        </Card>

        <Card title="ออปชัน">
          {/* D119 — สำรองจ่ายคือเงินที่จ่ายไปแล้วจริง ตั้งค้าง/แบ่งงวดไม่ได้ (DB บล็อกด้วย) · ปุ่มเทาพร้อมเหตุผล ไม่ซ่อน (D86) */}
          <label className={`flex items-center gap-2 text-sm ${isAdvance ? "opacity-50" : ""}`} title={isAdvance ? "สำรองจ่ายคือเงินที่จ่ายไปแล้วจริง ตั้งเป็นบิลค้างไม่ได้" : undefined}><input type="checkbox" checked={isApAr && !isAdvance} disabled={isAdvance} onChange={(e) => { setIsApAr(e.target.checked); if (e.target.checked) setIsInst(false); }} /> ตั้งเป็นบิลค้าง ({type === "รายรับ" ? "ลูกหนี้ AR" : "เจ้าหนี้ AP"})</label>
          {isApAr && !isAdvance && <div className="mt-2"><Field label="วันครบกำหนด"><TextInput type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></Field></div>}
          <label className={`mt-3 flex items-center gap-2 text-sm ${isAdvance ? "opacity-50" : ""}`} title={isAdvance ? "สำรองจ่ายคือเงินที่จ่ายไปแล้วจริง แบ่งงวดไม่ได้" : undefined}><input type="checkbox" checked={isInst && !isAdvance} disabled={isAdvance} onChange={(e) => { setIsInst(e.target.checked); if (e.target.checked) setIsApAr(false); }} /> แบ่งจ่ายหลายงวด (ทุกงวดเป็นหนี้ค้าง)</label>
          {isAdvance && <p className="mt-1 text-xs text-faint">สำรองจ่ายตั้งค้างหรือแบ่งงวดไม่ได้ — เป็นเงินที่จ่ายออกไปแล้วจริง</p>}
          {isInst && !isAdvance && (
            <div className="mt-2 space-y-2">
              {insts.map((it, i) => (
                <div key={i} className="flex items-center gap-2">
                  <NumInput value={it.percent || ""} onChange={(e) => setInsts((p) => p.map((x, idx) => idx === i ? { ...x, percent: Number(e.target.value) } : x))} placeholder="%" className="w-20" />
                  <TextInput type="date" value={it.dueDate} onChange={(e) => setInsts((p) => p.map((x, idx) => idx === i ? { ...x, dueDate: e.target.value } : x))} />
                  <span className="w-24 text-right text-sm">{fmt(instRows[i]?.netAmount ?? 0)}</span>
                  <TextBtn type="button" onClick={() => setInsts((p) => p.filter((_, idx) => idx !== i))} tone="crit">✕</TextBtn>
                </div>
              ))}
              <TextBtn type="button" onClick={() => setInsts((p) => [...p, { percent: 0, dueDate: "" }])} tone="inherit" className="text-sm text-muted">+ เพิ่มงวด</TextBtn>
              <div className={`text-xs ${Math.abs(instSumPct - 100) < 0.01 ? "text-faint" : "text-crit"}`}>รวม {instSumPct}% (ต้อง 100%)</div>
            </div>
          )}
          <div className="mt-4"><SaveButton pending={pending} onClick={doSave}>บันทึก</SaveButton><span className="ml-2 text-xs text-faint">หรือกด Ctrl+Enter</span></div>
        </Card>

        <Card title="เครื่องคิดถอด WHT (จากยอดสุทธิ)">
          <div className="grid grid-cols-2 gap-2">
            <Field label="ยอดสุทธิที่จ่าย"><NumInput value={revNet || ""} onChange={(e) => setRevNet(Number(e.target.value))} /></Field>
            <Field label="อัตรา (%)"><NumInput value={revRate} onChange={(e) => setRevRate(Number(e.target.value))} /></Field>
          </div>
          <dl className="mt-2 space-y-1 text-sm"><Row k="ยอดก่อนหัก (ฐาน)" v={fmt(rev.base)} /><Row k="ภาษีหัก" v={fmt(rev.wht)} /></dl>
        </Card>
      </div>
      )}

      {showContactModal && (
        <ContactModal
          defaultName={contactName}
          onClose={() => setShowContactModal(false)}
          onSaved={(c) => { setContacts((p) => [...p, c]); setContactName(c.name); setShowContactModal(false); }}
        />
      )}
    </div>
  );
}

// 🪤 D179 — สองตัวนี้ต้องอยู่นอก EntryTab (D71): ประกาศไว้ข้างในแล้ว React เห็นเป็น component ใหม่ทุก render
//    ⇒ ช่องกรอกถูกถอด-ใส่ใหม่ทุกครั้งที่พิมพ์ = เคอร์เซอร์หลุดหลังพิมพ์ได้ทีละตัว (เทส entry-row-edit.test.ts ล็อกไว้)
function Row({ k, v, bold }: { k: string; v: string; bold?: boolean }) {
  return <div className={`flex justify-between ${bold ? "border-t border-line pt-1 font-semibold text-ink" : "text-muted"}`}><dt>{k}</dt><dd>{v}</dd></div>;
}
function RowEdit({ k, value, onChange }: { k: string; value: number; onChange: (n: number) => void }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <dt className="text-muted">{k}</dt>
      <dd className="w-32"><NumBox value={value} onChange={(v) => onChange(v === "" ? 0 : v)} className="py-1 text-right" /></dd>
    </div>
  );
}

function ContactModal({ defaultName, onClose, onSaved }: { defaultName: string; onClose: () => void; onSaved: (c: Contact) => void }) {
  const { pending, run } = useSaver();
  const [form, setForm] = useState<ContactForm>(() => blankContactForm(defaultName));
  const [formErr, setFormErr] = useState<string | null>(null);

  // กติกาเดียวกับหน้า ตั้งค่า → คู่ค้า (ติ๊ก "ไม่มีเลขผู้เสียภาษี" ได้ · D173)
  function save() {
    const res = contactPayload(form);
    if ("error" in res) { setFormErr(res.error); return; }
    setFormErr(null);
    const p = res.payload;
    run(() => addContactAction(p), "เพิ่มคู่ค้าเรียบร้อย", (data) => {
      const id = (data as { contactId: string }).contactId;
      onSaved({ contact_id: id, name: p.name, tax_id: p.taxId, branch: p.branch, address: p.address, contact_type: p.contactType, roles: [] });
    });
  }

  return (
    // ป๊อปอัพนี้ render อยู่ใต้กล่องฟอร์มบันทึกที่ดัก Ctrl+Enter = บันทึกบิล —
    // Modal กันปุ่มที่กดข้างในไม่ให้ไหลขึ้นไปถึงหน้าหลังแล้ว (Enter ในนี้ = เพิ่มคู่ค้าอย่างเดียว)
    <Modal
      title="เพิ่มคู่ค้าใหม่"
      onClose={onClose}
      onSubmit={save}
      size="md"
      busy={pending}
      footer={
        <>
          <ModalCancel onClick={onClose} />
          <SaveButton pending={pending} onClick={save}>เพิ่ม</SaveButton>
        </>
      }
    >
      <ContactFields value={form} onChange={setForm} error={formErr} />
    </Modal>
  );
}
