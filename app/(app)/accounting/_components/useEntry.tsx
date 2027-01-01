"use client";

/**
 * สมองของหน้าบันทึกบิล (D251 — แยกออกจาก EntryTab.tsx) · จอคอม (`EntryDesk`) กับมือถือ (`EntryPhone`) ใช้ชุดนี้ชุดเดียว
 *
 * ★ มีสองหน้าตาได้ แต่ร่าง/ยอด/การตรวจ/ค่าที่ส่งบันทึก ต้องมีที่เดียว — ไม่งั้นบิลใบเดียวกันกรอกคนละจอได้เงินคนละยอด
 */
import { useDateFmt } from "@/lib/shared/dateFormatContext";

import { useUnsaved } from "@/lib/shared/pageGuardHost";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { inVatFromExVat, reverseWht, splitInstallments, WHT_BASE_INST_REASON, type VatMode } from "@/lib/accounting/calc";
import { taxDateOnNoChange, taxDateOnTxDateChange, shouldRefreshDraftDate, sellerHasNoTaxId, entryLacks, fillFromLastBill, fillText, pastItems, type FillField } from "@/lib/accounting/entryForm";
// ตรรกะแถวรายการ/ยอดบิล ใช้ร่วมกับฟอร์มแก้บิล (BillsTab → EditBillModal)
import { emptyItem, makeItemHandlers, buildItemInputs, useBillAmounts, hasContent, type BillItem } from "./billItems";
import { accountsFor } from "@/lib/accounting/bankAccounts";
import { saveTransactionAction, saveInstallmentsAction, getRecentBillsByContactAction, getItemHistoryAction } from "../actions";
import type { BillForm } from "@/lib/accounting/billForm";
import type { Bootstrap, Contact } from "./types";
import { todayISO, useSaver } from "./ui";
import { forwardEntityError, isForwardCat } from "@/lib/accounting/forwardCats";
import { ADVANCE_TYPE, advanceTargets } from "@/lib/accounting/advance";
import { PRICE_CHECK_TYPE, priceCheckHeader, priceCheckItems } from "@/lib/accounting/priceCheck";

type Item = BillItem;
/**
 * D119 — สำรองจ่าย = จ่ายเงินของกิจการนี้ (มักเป็นเงินส่วนตัว) แทนกิจการอื่นไปก่อน แล้วค่อยเบิกคืน
 * D218 — เช็คราคา = จดราคาไว้ดูในประวัติราคา (เดิมเป็นแท็บแยก) · ยอดเงิน 0 ทุกช่อง
 */
export type EntryType = "รายรับ" | "รายจ่าย" | typeof ADVANCE_TYPE | typeof PRICE_CHECK_TYPE;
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
  /** D251 — ช่องที่ผู้ใช้เลือกเองในบิลนี้ (เลือกคู่ค้าแล้วห้ามเติมทับ) · ร่างเก่าไม่มี = ถือว่าเลือกเองทุกช่องที่มีค่า */
  touched?: FillField[];
};
type ErrField = "entity" | "category" | "account" | "items" | "advance";

export type EntryProps = {
  boot: Bootstrap;
  entityId: string;
  ambiguous: boolean;
  /** D193 — กิจการบนแถบบน (รายชื่อวัตถุดิบเป็นของกิจการนี้ · รับวัตถุดิบได้เฉพาะบิลของกิจการนี้) */
  screenEntityId?: string | null;
  /** D218 — เข้ามาจากลิงก์แท็บเช็คราคาเดิม (?tab=price-check) → เลือกประเภทเช็คราคาไว้ให้ */
  startPriceCheck?: boolean;
  /** D251 — "ทำบิลแบบนี้อีก" จากค้นบิล: เติมฟอร์มจากบิลเดิม (n เปลี่ยน = กดครั้งใหม่) */
  again?: { n: number; form: BillForm; text: string } | null;
};

export function useEntry({ boot, entityId, ambiguous, screenEntityId = null, startPriceCheck = false, again = null }: EntryProps) {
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

  // D251 — เลือกคู่ค้าบนมือถือแล้วเติมจากบิลล่าสุดของเขา: `recentFor` = บิลใน recentBills เป็นของคู่ค้าคนไหน
  //   (ระหว่างรอโหลดลิสต์ยังเป็นของคนก่อน ห้ามเอามาเติม/ทำชิป)
  const [recentFor, setRecentFor] = useState<string | null>(null);
  const [wantFill, setWantFill] = useState<string | null>(null);
  const [touched, setTouched] = useState<FillField[]>([]);
  const [filled, setFilled] = useState<{ text: string; undo: () => void } | null>(null);
  /** นับบิลที่บันทึกสำเร็จ — มือถือใช้เลื่อนกลับขึ้นบนสุดพร้อมกรอกใบต่อไป */
  const [savedCount, setSavedCount] = useState(0);
  const mark = (f: FillField, on = true) => setTouched((t) => (t.includes(f) === on ? t : on ? [...t, f] : t.filter((x) => x !== f)));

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
  /** ร่าง → ช่องบนจอ (กู้ร่างตอนเปิดหน้า · เติมจากบิลเดิม · เลิกทำการเติม) — key ที่ไม่มี = ไม่แตะช่องนั้น */
  function putDraft(d: Partial<Draft>) {
    if (d.type) setType(d.type);
    if (d.category != null) setCategory(d.category);
    if (d.accountName != null) setAccountName(d.accountName);
    if (d.contactName != null) setContactName(d.contactName);
    if (d.description != null) setDescription(d.description);
    if (d.txDate) setTxDate(d.txDate);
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
    setTouched(d.touched ?? [d.category && "category", d.accountName && "account", d.hasVat && "vat", d.hasWht && "wht"].filter(Boolean) as FillField[]);
  }
  useEffect(() => {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (raw) {
        const d = JSON.parse(raw) as Partial<Draft>;
        // D114: ร่างข้ามวันที่ไม่มีบิลค้าง → วันที่รายการกลับเป็นวันนี้ (ค่าเริ่มของ state)
        const hasUnsaved = Boolean(d.description || d.taxInvoiceNo || (Array.isArray(d.items) && d.items.some((it) => hasContent(it, d.vatMode ?? "ex"))));
        putDraft(shouldRefreshDraftDate(d.savedOn, todayISO(), hasUnsaved) ? { ...d, txDate: undefined } : d);
      }
    } catch { /* ignore */ }
    // D218 — มาจากลิงก์แท็บเช็คราคาเดิม: เลือกประเภทนี้ทับร่าง (ร่างที่กรอกไว้ยังอยู่ครบ)
    if (startPriceCheck) { setType(PRICE_CHECK_TYPE); setIsApAr(false); setIsInst(false); }
    setHydrated(true);
    // กู้ร่างครั้งเดียวตอน mount · setter จาก useBillAmounts เสถียร (useState) ไม่ต้องใส่ deps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const draft = useMemo<Draft>(() => ({ savedOn: todayISO(), type, category, accountName, contactName, description, txDate, taxInvoiceNo, taxInvoiceDate, discount, hasVat, hasWht, whtRate, items, isApAr, dueDate, isInst, insts, branchId, manualAmt, ovAfterDisc, ovVat, ovWht, whtBaseInput, vatMode, advanceFor, touched }), [type, category, accountName, contactName, description, txDate, taxInvoiceNo, taxInvoiceDate, discount, hasVat, hasWht, whtRate, items, isApAr, dueDate, isInst, insts, branchId, manualAmt, ovAfterDisc, ovVat, ovWht, whtBaseInput, vatMode, advanceFor, touched]);
  useEffect(() => {
    if (!hydrated) return;
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch { /* ignore */ }
  }, [hydrated, draft]);
  /**
   * D251 — "ทำบิลแบบนี้อีก": แทนทั้งฟอร์มด้วยบิลเดิม · ของที่กรอกค้างไว้ก่อนหน้าได้คืนครบด้วย "เลิกทำ" (จึงไม่ถามก่อน)
   *   · บัญชีที่ปิดใช้/ไม่ใช่ของกิจการนี้ = เว้นว่างให้เลือกใหม่ · ทุกช่องถือว่าเลือกเอง เปลี่ยนคู่ค้าแล้วไม่ถูกเติมทับ
   *   · รอกู้ร่างเสร็จก่อน ไม่งั้นร่างเก่าเขียนทับบิลที่เติม
   */
  useEffect(() => {
    if (!again || !hydrated) return;
    const before = draft, pickedBefore = pickedEntity;
    const f = again.form;
    const ent = ambiguous ? (f.entityId || pickedEntity) : entityId;
    if (ambiguous) setPickedEntity(ent);
    putDraft({
      type: f.type, category: f.category, accountName: accountsFor(boot.accounts, ent).some((a) => a.account_name === f.accountName) ? f.accountName : "",
      contactName: f.contactName, branchId: f.contactId, description: f.description, txDate: f.txDate, taxInvoiceNo: "", taxInvoiceDate: "",
      discount: f.discount, hasVat: f.hasVat, hasWht: f.hasWht, whtRate: f.whtRate, items: f.items.length ? f.items : [emptyItem()],
      isApAr: false, dueDate: "", isInst: false, manualAmt: false, ovAfterDisc: 0, ovVat: 0, ovWht: 0,
      whtBaseInput: f.whtBaseInput, vatMode: f.vatMode, advanceFor: f.advanceFor, touched: ["category", "account", "vat", "wht"],
    });
    setWantFill(null);
    setMsg(null);
    setFilled({ text: again.text, undo: () => { putDraft(before); setPickedEntity(pickedBefore); setFilled(null); } });
    window.scrollTo({ top: 0 });
    // ทำครั้งเดียวต่อการกด 1 ครั้ง (n) — ค่าอื่นอ่านจากรอบ render นี้
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [again?.n, hydrated]);
  function clearDraft() { try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ } }
  function clearForm() {
    setType("รายจ่าย"); setCategory(""); setAccountName(""); setContactName(""); setDescription("");
    setTxDate(todayISO()); setTaxInvoiceNo(""); setTaxInvoiceDate(""); setDiscount(0); setHasVat(false);
    setHasWht(false); setWhtRate(0); setItems([emptyItem()]); setIsApAr(false); setDueDate("");
    setIsInst(false); setInsts([{ percent: 50, dueDate: "" }, { percent: 50, dueDate: "" }]); setBranchId("");
    setManualAmt(false); setOvAfterDisc(0); setOvVat(0); setOvWht(0); setWhtBaseInput(""); setVatMode("ex"); setAdvanceFor("");
    setRecentBills([]); setShowRecent(false); setTouched([]); setFilled(null); clearDraft(); setMsg(null);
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
    if (!name || nameMatches.length === 0) { setRecentBills([]); setShowRecent(false); setRecentFor(null); return; }
    let alive = true;
    const h = setTimeout(() => {
      getRecentBillsByContactAction(name, 5, effEntity, resolvedContactId).then((r) => { if (alive) { setRecentBills(r); setShowRecent(r.length > 0); setRecentFor(resolvedContactId ?? null); } })
        .catch(() => { if (alive) { setRecentBills([]); setShowRecent(false); setRecentFor(null); } }); // D245 — ไม่งั้นค้างบิลของคู่ค้าคนก่อน กดแล้วเติมค่าผิดคน
    }, 300);
    return () => { alive = false; clearTimeout(h); };
  }, [contactName, effEntity, nameMatches.length, resolvedContactId]);

  function applyRecentBill(b: RecentBill) {
    setDescription(b.description);
    if (b.category) { setCategory(b.category); mark("category"); }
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
  /** มือถือ: เลือกคู่ค้าจากทะเบียน (สาขาที่แน่นอน) แล้วเติมค่าจากบิลล่าสุดเมื่อโหลดมาถึง */
  function pickContact(c: Contact) { setContactName(c.name); setBranchId(c.contact_id); setFilled(null); setWantFill(c.contact_id); }
  /** บิลล่าสุดที่เป็นของคู่ค้าที่เลือกอยู่ตอนนี้จริง (ไม่ใช่ลิสต์ค้างของคนก่อน) */
  const contactBills = recentFor && recentFor === resolvedContactId ? recentBills : [];
  useEffect(() => {
    if (!wantFill || wantFill !== recentFor) return;
    setWantFill(null);
    const f = fillFromLastBill(recentBills, { type, accounts: accountOptions.map((a) => a.account_name), vatAllowed: entityIsVat && !noTaxSeller, skip: touched });
    if (!f) return;
    const before = { category, accountName, hasVat, hasWht, whtRate };
    if (f.category !== undefined) setCategory(f.category);
    if (f.accountName !== undefined) setAccountName(f.accountName);
    if (f.hasVat !== undefined) setHasVat(f.hasVat);
    if (f.whtRate !== undefined) { setHasWht(f.whtRate > 0); setWhtRate(f.whtRate); }
    const text = fillText(f, d.date(f.date));
    setFilled(text ? { text, undo: () => { setCategory(before.category); setAccountName(before.accountName); setHasVat(before.hasVat); setHasWht(before.hasWht); setWhtRate(before.whtRate); setFilled(null); } } : null);
    // เติมครั้งเดียวเมื่อบิลของคู่ค้าที่เพิ่งเลือกมาถึง — ค่าอื่นเป็นค่าล่าสุดของรอบ render นี้อยู่แล้ว
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantFill, recentFor, recentBills]);

  // คู่ค้า: รายรับ→ลูกค้า, รายจ่าย→ผู้ขาย · เว้นว่าง/"ทั้งสอง" = โผล่ทั้งคู่
  const contactOptions = contacts.filter((c) => {
    const t = (c.contact_type ?? "").trim();
    if (!t || t === "ทั้งสอง") return true;
    return type === "รายรับ" ? t === "ลูกค้า" : t === "ผู้ขาย";
  });
  // คู่ค้าหลายสาขาใช้ชื่อเดียวกัน ⇒ ยุบชื่อซ้ำ (สาขาเลือกใต้ช่อง)
  const contactNames = [...new Set(contactOptions.map((c) => c.name))];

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
        () => { resetItems(); refreshItemHist(); },
      );
      return;
    }
    const itemInputs = buildItemInputs(amt.calcItems, effVatMode, calc.baseAmount, hasVat && effVat > 0); // D188 — ชุดเดียวกับที่คิดยอดบิล · D207 ไม่มี VAT = in_vat เท่าราคา

    if (isInst && !isAdvance) {
      // D179 — งวดคิดหัก ณ ที่จ่ายจากยอดเต็มของแต่ละงวด (splitInstallments) ไม่รู้จักยอดที่กรอกเอง
      if (whtBaseSave != null) { setMsg({ ok: false, text: WHT_BASE_INST_REASON }); return; }
      if (Math.abs(instSumPct - 100) > 0.01) { setMsg({ ok: false, text: `ผลรวมงวด = ${instSumPct}% (ต้อง 100%)` }); return; }
      const rows = instRows.map((r) => ({ ...r, description: `${description}${description ? " " : ""}(งวด ${r.installmentNo}/${r.installmentTotal})` }));
      run(() => saveInstallmentsAction({ transaction_date: txDate, type, category, contact_name: contactName, contact_id: resolvedContactId, entity_id: effEntity }, rows, itemInputs), `บันทึก ${rows.length} งวดเรียบร้อย (เป็นหนี้ค้างทั้งหมด)`, () => { resetItems(); refreshItemHist(); });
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
      (data) => { const d = data as { warning?: string | null } | undefined; if (d?.warning) setMsg({ ok: true, warn: true, text: d.warning }); resetItems(); refreshItemHist(); },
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
    // หมวด/บัญชีที่คงไว้ = ของบิลก่อน ไม่ใช่ที่เลือกให้บิลใหม่ — เลือกคู่ค้ารายใหม่แล้วเติมทับได้ (D251)
    setTouched([]); setFilled(null); setSavedCount((n) => n + 1);
  }

  // ค่ารวมสำหรับดรอปดาวน์รายการสินค้า (ประวัติ + ที่กรอกในบิลปัจจุบัน)
  const itemCatOptions = useMemo(() => [...new Set([...itemHist.itemCategories, ...items.map((it) => it.itemCategory).filter(Boolean)])], [itemHist.itemCategories, items]);
  const itemJobOptions = useMemo(() => [...new Set([...itemHist.itemJobs, ...items.map((it) => it.itemJob).filter(Boolean)])], [itemHist.itemJobs, items]);

  // D173 เฟส 5 — เตือนก่อนออกหน้าตอนบิลที่กรอกยังไม่บันทึก · นับเฉพาะที่ผู้ใช้พิมพ์เอง
  // (คู่ค้า/หมวด/บัญชี/วันที่ที่คงไว้หลังบันทึกไม่นับ) · resetItems() ล้างทั้งสามอย่างนี้หลังบันทึกสำเร็จ
  useUnsaved(Boolean(description || taxInvoiceNo || items.some((it) => hasContent(it, effVatMode))), "บิลที่กำลังกรอก");

  /** เปลี่ยนประเภท — หมวดของรายรับกับรายจ่ายเป็นคนละชุด ล้างเมื่อข้ามฝั่งเท่านั้น (สำรองจ่ายใช้หมวดรายจ่าย) */
  function changeType(v: EntryType) {
    if ((v === "รายรับ") !== (type === "รายรับ")) { setCategory(""); mark("category", false); }
    setFilled(null);
    if (v === ADVANCE_TYPE || v === PRICE_CHECK_TYPE) { setIsApAr(false); setIsInst(false); }
    setType(v);
  }
  function changeTxDate(v: string) { setTaxInvoiceDate(taxDateOnTxDateChange(taxInvoiceNo, taxInvoiceDate, txDate, v)); setTxDate(v); }
  /** กรอกเลขใบกำกับ = ติ๊ก VAT ให้ (ลบเลข = เอาออก) */
  function changeInvoiceNo(v: string) { setTaxInvoiceNo(v); setHasVat(v.trim() !== ""); mark("vat"); setTaxInvoiceDate(taxDateOnNoChange(v, taxInvoiceDate, txDate)); }
  function toggleApAr(on: boolean) { setIsApAr(on); if (on) setIsInst(false); }
  function toggleInst(on: boolean) { setIsInst(on); if (on) setIsApAr(false); }
  const whtRateOptions = [...new Set([...boot.whtRates.map((r) => parseFloat(r)).filter((x) => !Number.isNaN(x)), 1, 2, 3, 5])].sort((a, b) => a - b);

  const lacks = entryLacks({
    entity: !!effEntity, type, advanceFor: !!effAdvanceFor, category: !!category, account: !!accountName,
    unpaid: (isApAr || isInst) && !isAdvance, hasItems: isPC ? pcItems.length > 0 : items.some((it) => hasContent(it, effVatMode)),
  });

  return {
    boot, ambiguous, d, pending, setPickedEntity, effEntity, effEntityName, type, changeType, isAdvance, isPC,
    setAdvanceFor, targetOptions, canAdvance, effAdvanceFor, advanceForName, entityIsVat,
    category, setCategory: (v: string) => { setCategory(v); mark("category", !!v); },
    accountName, setAccountName: (v: string) => { setAccountName(v); mark("account", !!v); },
    contactName, setContactName, description, setDescription, txDate, changeTxDate, taxInvoiceNo, changeInvoiceNo, taxInvoiceDate, setTaxInvoiceDate,
    discount, setDiscount, contacts, setContacts, noTaxSeller, effHasVat, setHasVat: (on: boolean) => { setHasVat(on); mark("vat"); },
    hasWht, setHasWht: (on: boolean) => { setHasWht(on); mark("wht"); }, whtRate, setWhtRate, whtRateOptions, items,
    isApAr, toggleApAr, dueDate, setDueDate, isInst, toggleInst, insts, setInsts, instRows, instSumPct,
    calc, manualAmt, ovAfterDisc, setOvAfterDisc, ovVat, setOvVat, ovWht, setOvWht, whtBaseInput, setWhtBaseInput, whtWarns,
    vatMode, effVatMode, effAfterDisc, effVat, effWht, effNet, unlockAmounts, lockAmounts,
    showContactModal, setShowContactModal, setBranchId, nameMatches, multiBranch, effBranchId, recentBills, showRecent, setShowRecent, applyRecentBill,
    itemHist, itemCatOptions, itemJobOptions, errField, setErrField, catRef, billCardRef, itemsCardRef,
    revNet, setRevNet, revRate, setRevRate, rev, isCost, forwardErr, cats, extraCats, accountOptions, contactNames,
    setItem, priceOf, onPrice, onQty, onDiscPct, onDiscBaht, removeItem, changeVatMode, addItem, clearForm, doSave,
    // มือถือ (D251)
    lacks, savedCount, pickContact, contactOptions, filled, contactBills,
    past: pastItems(contactBills, type, items.map((it) => it.itemName)),
    /** เพิ่มของที่เคยซื้อ: ราคาครั้งล่าสุด จำนวน 1 (แบบเดียวกับแถวใหม่) */
    addPast: (it: ReturnType<typeof pastItems>[number]) => {
      const row = { ...emptyItem(it.itemCategory, it.itemJob), itemName: it.itemName, exVat: it.exVat, inVat: it.inVat || inVatFromExVat(it.exVat) };
      const blank = items.findIndex((x) => !hasContent(x, effVatMode));
      setItems((p) => (blank < 0 ? [...p, row] : p.map((x, i) => (i === blank ? row : x))));
      return blank < 0 ? items.length : blank;
    },
  };
}
export type Entry = ReturnType<typeof useEntry>;
