"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { saveEntityInfoAction, saveEntityLogoAction, saveSalesRevenueAction } from "../actions";
import { LogoField } from "../../_components/LogoField";
import { logoUrlError } from "@/lib/shared/logo";
import {
  DOC_LOGO_POSITIONS,
  DOC_LOGO_POSITION_LABEL,
  DOC_LOGO_SIZES,
  DOC_LOGO_SIZE_LABEL,
  toDocLogoPosition,
  toDocLogoSize,
  type DocLogoPosition,
  type DocLogoSize,
} from "@/lib/sales/docLogo";
import { LogoPreviews } from "./LogoPreviews";
import { PromptPayCard } from "./PromptPayCard";
import type { ScreenEntity } from "@/lib/shared/screenEntity";
import { ScreenEntityBadge } from "@/lib/shared/screenEntityContext";
import type { SettingsEntity } from "../settings-data";
import { Field, MissingHint, SaveButton, Select, TextArea, TextInput, useSaver } from "@/lib/shared/ui";
import { SettingsCard } from "@/lib/shared/settings";
import { companyFromEntity } from "@/lib/sales/company";
import { cashSettingText } from "@/lib/sales/cashAccount";
import { FILING_METHODS, FILING_METHOD_LABEL, toFilingMethod } from "@/lib/accounting/taxFiling";
import { RD_ONLINE_UNTIL } from "@/lib/shared/filingMethod";
import { useDateFmt } from "@/lib/shared/dateFormatContext";
import { companyHeaderPreviewHtml } from "../../sales/_components/print";
import type { CompanySections } from "@/lib/shared/moduleScope";
import { useUnsaved } from "@/lib/shared/pageGuardHost";
import { formDiffers } from "@/lib/shared/pageGuards";

/**
 * ข้อมูลกิจการ — ขึ้นหัวเอกสารการค้า (D44) + เลขทะเบียนสรรพสามิตที่ขึ้นหัวฟอร์ม ภส. (D64)
 *
 * เดิมชื่อบริษัท/ที่อยู่/เลขภาษี/เลขบัญชีธนาคาร ถูกฝังไว้ในโค้ด → ลูกค้ารายอื่นพิมพ์
 * ใบกำกับภาษีออกมาเป็นชื่อ + บัญชีธนาคารของโรงแรก (เงินเข้าผิดบัญชี · ใบกำกับผิดนิติบุคคล)
 * ตอนนี้อ่านจากตาราง `entities` — ตารางเดียวกับที่ฟอร์มราชการ (ภพ.30/ภงด./50ทวิ/ภส.) ใช้อยู่แล้ว
 *
 * 🔁 D190 (ทาง Y Q9) — เลิกการ์ด "กิจการที่ออกเอกสารการค้า" และช่อง "กิจการที่รับรายได้":
 *    กิจการของขาย = กิจการที่เลือกบนแถบบน · การ์ดบัญชีรับรายได้ตั้งให้กิจการนั้น (ค่าตั้งต่อกิจการ)
 * 🔁 D204 — เลิกช่อง "กิจการที่กำลังแก้" (เลือกเองได้ทุกกิจการ) → ข้อมูลกิจการ = กิจการบนแถบบนเหมือนการ์ดบัญชีรับรายได้
 *    (เดิมหน้าเดียวแก้ได้ 2 กิจการพร้อมกัน: การ์ดบนเลือกเอง การ์ดล่างตามแถบบน · หลัก D203 เลือกกิจการที่เดียว)
 *    page ใส่ key ตามแถบบน ⇒ สลับแล้วฟอร์มเริ่มใหม่ที่กิจการใหม่ (ไม่ค้างค่ากิจการเก่า)
 *
 * ★ ตัวอย่างด้านล่างเป็น "หัวกระดาษจริง" (เรียกฟังก์ชันเดียวกับตอนพิมพ์) — เห็นอย่างไรได้อย่างนั้น
 *
 * ★ D133 — ช่อง/การ์ดที่เป็นของโมดูลเดียวโชว์เฉพาะลูกค้าที่ซื้อโมดูลนั้น (`sections` จาก
 *   `companySectionsFor()`) · ซ่อนแค่บนจอ ค่าเดิมในฟอร์มยังถูกส่งกลับตอนบันทึก (ไม่ล้างให้)
 */
export function CompanyCard({
  entities,
  current,
  revenueAccountName,
  cashAccountName,
  accounts,
  sections,
}: {
  sections: CompanySections;
  entities: SettingsEntity[];
  /** D190 — กิจการที่เลือกบนแถบบน (การ์ดบัญชีรับรายได้ตั้งให้กิจการนี้) */
  current: ScreenEntity;
  revenueAccountName: string;
  cashAccountName: string;
  accounts: string[];
}) {
  const router = useRouter();
  const { pending, run } = useSaver();
  const df = useDateFmt();
  const rev = useSaver();

  const multiEntity = entities.length > 1;
  // D204 — กิจการที่แก้ = กิจการบนแถบบนเสมอ (ไม่มีตัวเลือกของการ์ดเองแล้ว)
  const entityId = current.entityId;
  const [form, setForm] = useState(() => toForm(entities.find((e) => e.entity_id === entityId)));
  const [revAcc, setRevAcc] = useState(revenueAccountName);
  const [cashAcc, setCashAcc] = useState(cashAccountName);
  // D205 — โลโก้ต่อกิจการ (การ์ดแยก บันทึกแยก — บันทึกแล้วเก็บกวาดไฟล์เก่า)
  const logo = useSaver();
  const ent = entities.find((e) => e.entity_id === entityId);
  const savedLogo = ent?.logo_url ?? "";
  // D208 — ตำแหน่ง/ขนาดบนหัวเอกสารขาย (ชุดปิด · ค่าแปลกจาก DB = ค่าเริ่มต้น)
  const savedPos = toDocLogoPosition(ent?.doc_logo_position);
  const savedSize = toDocLogoSize(ent?.doc_logo_size);
  const [logoUrl, setLogoUrl] = useState(savedLogo);
  const [logoPos, setLogoPos] = useState<DocLogoPosition>(savedPos);
  const [logoSize, setLogoSize] = useState<DocLogoSize>(savedSize);
  const logoDirty = logoUrl.trim() !== savedLogo.trim() || logoPos !== savedPos || logoSize !== savedSize;
  const logoErr = logoUrlError(logoUrl);

  // D173 งานค้าง ข้อ 2 — การ์ดนี้บันทึกแยก 2 ปุ่ม ⇒ ตัวเตือนแยก 2 ตัว
  //   ค่าอ้างอิงมาจาก props ซึ่งอัปเดตเองหลัง router.refresh() ⇒ บันทึกแล้วเตือนหายเอง
  const savedForm = useMemo(() => toForm(entities.find((e) => e.entity_id === entityId)), [entities, entityId]);
  useUnsaved(formDiffers(form, savedForm), "ข้อมูลกิจการ");
  useUnsaved(
    formDiffers({ revAcc, cashAcc }, { revAcc: revenueAccountName, cashAcc: cashAccountName }),
    "บัญชีที่รับรายได้ขาย",
  );
  useUnsaved(logoDirty, "โลโก้ของกิจการ");

  const preview = useMemo(
    () =>
      companyHeaderPreviewHtml(
        companyFromEntity({
          name: form.name,
          name_eng: form.nameEng,
          tax_id: form.taxId,
          branch: form.branch,
          address: form.address,
          phone: form.phone,
          bank_line: form.bankLine,
          // D208 — ตัวอย่างหัวกระดาษของข้อมูลกิจการแสดงโลโก้ตามค่าที่ **บันทึกแล้ว** (ปรับที่การ์ดโลโก้)
          logo_url: savedLogo,
          doc_logo_position: savedPos,
          doc_logo_size: savedSize,
        }),
      ),
    [form, savedLogo, savedPos, savedSize],
  );
  // พรีวิวในการ์ดโลโก้ = ข้อมูลกิจการที่บันทึกแล้ว + โลโก้/ตำแหน่ง/ขนาดที่กำลังเลือก
  const logoCompany = useMemo(() => companyFromEntity(ent ?? { name: current.name }), [ent, current.name]);

  // เลขสรรพสามิตพิมพ์ลงฟอร์มแบบแยกช่อง 13-1-3 (17 ตัวเลข) — ขีดคั่นไม่นับ
  const exciseDigits = form.exciseId.replace(/\D/g, "");
  const exciseWarn = form.exciseId.trim() !== "" && exciseDigits.length !== 17;

  const set = (k: keyof FormState) => (e: { target: { value: string } }) => setForm((p) => ({ ...p, [k]: e.target.value }));

  function save() {
    run(() => saveEntityInfoAction({ entityId, ...form }), "บันทึกข้อมูลกิจการแล้ว", () => router.refresh());
  }
  function saveLogo() {
    logo.run(
      () => saveEntityLogoAction({ entityId, logoUrl, position: logoPos, size: logoSize }),
      logoUrl.trim() ? "บันทึกโลโก้แล้ว" : "เอาโลโก้ออกแล้ว — แถบเมนูใช้ตัวอักษรแรกของชื่อแทน",
      () => router.refresh(),
    );
  }
  function saveRev() {
    rev.run(
      () => saveSalesRevenueAction({ entityId: current.entityId, accountName: revAcc, cashAccountName: cashAcc }),
      `ตั้งบัญชีที่รับรายได้ของกิจการ ${current.entityId} แล้ว`,
      () => router.refresh(),
    );
  }

  return (
    <div className="space-y-4">
      <SettingsCard
        title="ข้อมูลกิจการ"
        help={<>
          {sections.salesDocs
            ? "ค่าชุดนี้ขึ้นหัวใบเสนอราคา / ใบแจ้งหนี้ / ใบกำกับภาษี / ใบเสร็จรับเงิน และหัวฟอร์มราชการ"
            : "ค่าชุดนี้ขึ้นหัวเอกสารและฟอร์มราชการของระบบ"}
          {" "}(แก้ที่นี่ที่เดียว เอกสารทั้งระบบตรงกัน)
        </>}
      >
        <div className="grid grid-cols-1 gap-3 pt-2 sm:grid-cols-2">
          {multiEntity && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted sm:col-span-2">
              <span>กิจการที่กำลังแก้:</span>
              <ScreenEntityBadge entity={current} />
              <span className="text-faint">(จะแก้ของกิจการอื่น ให้สลับกิจการบนแถบบน)</span>
            </div>
          )}
          <Field label="ชื่อกิจการ (ไทย)">
            <TextInput value={form.name} onChange={set("name")} placeholder="เช่น บริษัท ตัวอย่าง จำกัด" />
          </Field>
          <Field label="สาขา (ขึ้นในวงเล็บหน้าที่อยู่)">
            <TextInput value={form.branch} onChange={set("branch")} placeholder="สำนักงานใหญ่ หรือเลขสาขา เช่น 00002" />
          </Field>
          <Field label="ชื่อกิจการ (อังกฤษ · ไม่ใส่ = ไม่ขึ้นบรรทัดนี้)">
            <TextInput value={form.nameEng} onChange={set("nameEng")} placeholder="EXAMPLE CO.,LTD." />
          </Field>
          <Field label="เลขประจำตัวผู้เสียภาษี">
            <TextInput inputMode="numeric" value={form.taxId} onChange={set("taxId")} placeholder="13 หลัก" />
          </Field>
          <div className="sm:col-span-2">
            <Field label="ที่อยู่ (ไม่ต้องใส่สาขา — ระบบเติมวงเล็บให้เอง)">
              <TextInput value={form.address} onChange={set("address")} placeholder="5/15 ม.8 ต.… อ.… จ.… 60130" />
            </Field>
          </div>
          <Field label="เบอร์โทร (ไม่ใส่ = ไม่ขึ้นท้ายบรรทัดเลขภาษี)">
            <TextInput type="tel" inputMode="tel" value={form.phone} onChange={set("phone")} placeholder="0X-XXX-XXXX" />
          </Field>
          {sections.excise && (
          <Field label="เลขทะเบียนสรรพสามิต (ขึ้นหัวฟอร์ม ภส.)">
            <TextInput value={form.exciseId} onChange={set("exciseId")} placeholder="เช่น 0605567002178-1-001" />
            <span className={`mt-1 block text-xs ${exciseWarn ? "text-warn" : "text-faint"}`}>
              {exciseWarn
                ? `นับตัวเลขได้ ${exciseDigits.length} ตัว — ฟอร์ม ภส. มีช่อง 17 ตัว (13-1-3) ตรวจอีกครั้งก่อนยื่น`
                : "พิมพ์ขีดคั่นได้ตามใบจริง — ระบบแยกลงช่อง 13-1-3 (17 ตัวเลข) ให้เอง"}
            </span>
          </Field>
          )}
          {/*
            D95 — วิธียื่นแบบตัดสิน **วันสุดท้ายจริง** ของกิจการนี้ ซึ่งเป็นวันที่ระบบใช้
            ยิงเตือนเข้ากลุ่ม LINE · ไม่ตั้ง = ใช้กำหนดของกระดาษ (เร็วกว่า) แล้วบอกในข้อความ
            🚨 บอกวันของทั้ง 2 แบบไว้ตรงนี้ด้วย เพราะเป็นจุดที่ผู้ใช้ต้องตัดสินใจ
          */}
          {sections.filingMethod && (
          <Field label="วิธียื่นแบบภาษี (ใช้คิดวันเตือนกำหนดยื่น)">
            <Select value={form.filingMethod} onChange={set("filingMethod")}>
              <option value="">— ยังไม่ได้ตั้ง (ระบบใช้กำหนดของกระดาษ) —</option>
              {FILING_METHODS.map((m) => (
                <option key={m} value={m}>{FILING_METHOD_LABEL[m]}</option>
              ))}
            </Select>
            <span className="mt-1 block text-xs text-faint">
              ยื่นกระดาษ: ภพ.30 ภายในวันที่ 15 · ภงด.3/53 วันที่ 7 —
              ยื่นออนไลน์ (e-Filing) ได้ถึงวันที่ 23 และ 15 ตามลำดับ
              เฉพาะแบบที่ครบกำหนดไม่เกิน {df.date(RD_ONLINE_UNTIL)} — หลังจากนั้นระบบใช้วันของกระดาษ จนกว่าจะมีประกาศต่ออายุ
              {form.filingMethod === "" && " · ยังไม่ตั้ง = เตือนตามกำหนดกระดาษ"}
            </span>
          </Field>
          )}
          {sections.ssoEmployer && (
          <Field label="เลขที่บัญชีนายจ้าง ประกันสังคม (ขึ้นหัว สปส.1-10)">
            <TextInput
              value={form.ssoEmployerNo}
              onChange={set("ssoEmployerNo")}
              placeholder="10 หลักตามที่ สปส. ออกให้"
            />
            <span className="mt-1 block text-xs text-faint">
              ไม่กรอก = ใช้เลขประจำตัวผู้เสียภาษีแทน (เหมือนที่เคยทำมา) —
              แต่เลขนี้เป็นคนละตัวกัน ถ้ามีใบของ สปส. อยู่ ควรกรอกให้ตรง
            </span>
          </Field>
          )}
          {sections.salesDocs && (
          <div className="sm:col-span-2">
            <Field label="ช่องทางการโอนเงิน (ขึ้นบรรทัดใหม่ได้ · ไม่ใส่ = ไม่ขึ้นกล่องนี้บนเอกสาร)">
              <TextArea
                value={form.bankLine}
                onChange={set("bankLine")}
                rows={2}
                placeholder={"ธนาคาร… เลขที่บัญชี …\nชื่อบัญชี …"}
              />
            </Field>
          </div>
          )}
        </div>

        {sections.salesDocs && (
        <div className="mt-4">
          <span className="mb-1 block text-xs font-medium tracking-wide text-muted">ตัวอย่างหัวกระดาษจริง</span>
          {/* พื้นขาวตายตัวโดยตั้งใจ (ไม่ใช้ token ธีม) — นี่คือกระดาษ ไม่ใช่หน้าจอแอป */}
          <div className="overflow-x-auto rounded border border-line" style={{ background: "#fff" }}>
            <div className="min-w-[190mm]" dangerouslySetInnerHTML={{ __html: preview }} />
          </div>
          <p className="mt-1 text-xs text-faint">
            กล่องนี้พื้นขาวเสมอ (เอกสารพิมพ์ลงกระดาษ ไม่ตามธีมแอป) · ถ้าเห็นสาขาซ้ำสองที่ ให้ลบคำว่าสาขา/สำนักงานใหญ่ออกจากช่องที่อยู่
          </p>
        </div>
        )}

        <div className="mt-4">
          <SaveButton pending={pending} onClick={save} disabled={!entityId || !form.name.trim()}>
            บันทึกข้อมูลกิจการ
          </SaveButton>
          <MissingHint checks={[{ label: "กิจการที่กำลังแก้", ok: !!entityId }, { label: "ชื่อกิจการ (ไทย)", ok: !!form.name.trim() }]} />
        </div>
      </SettingsCard>

      {/*
        D205 — โลโก้ต่อกิจการ (เดิมอยู่แท็บ "แบรนด์" เป็นค่าเดียวทั้งระบบ)
        ใช้ที่: แถบเมนูตอนเลือกกิจการนี้ · หน้า login (โลโก้ของกิจการหลัก) · บิลบาร์ที่ไม่ได้ใส่โลโก้ของบาร์เอง
        ★ การ์ดนี้ไม่ซ่อนตามโมดูล — แถบเมนูมีทุกลูกค้า
      */}
      <SettingsCard
        title={multiEntity ? `โลโก้ของกิจการ — ${current.entityId}` : "โลโก้ของกิจการ"}
        help={<>
          ขึ้นที่แถบเมนูเมื่อเลือกกิจการนี้ · หน้าเข้าสู่ระบบใช้โลโก้ของกิจการหลัก ·
          {sections.salesDocs && " หัวเอกสารขายทุกใบ (ตามตำแหน่ง/ขนาดที่เลือก) ·"}
          {" "}บิลบาร์ที่ไม่ได้ใส่โลโก้ของบาร์เองจะใช้โลโก้นี้ · ไม่ใส่ = ใช้ตัวอักษรแรกของชื่อ ·
          รูปย่อตามสัดส่วนให้พอดีกรอบของแต่ละที่ ไม่ตัด ไม่ยืด
        </>}
      >
        <LogoField
          label="โลโก้"
          value={logoUrl}
          onChange={setLogoUrl}
          purpose="entity"
          entityId={entityId}
          emptyText="ไม่มีโลโก้ (ใช้ตัวอักษรแรก)"
        />
        {/* D208 — ตำแหน่ง/ขนาดบนหัวเอกสารขาย (ชุดปิด — ทุกขนาดทดสอบแล้วว่าไม่ชนชื่อเอกสารฝั่งขวา) */}
        {sections.salesDocs && (
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="ตำแหน่งบนหัวเอกสารขาย">
              <Select value={logoPos} onChange={(e) => setLogoPos(toDocLogoPosition(e.target.value))}>
                {DOC_LOGO_POSITIONS.map((p) => (
                  <option key={p} value={p}>{DOC_LOGO_POSITION_LABEL[p]}</option>
                ))}
              </Select>
            </Field>
            <Field label="ขนาดบนหัวเอกสารขาย">
              <Select value={logoSize} disabled={logoPos === "none"} onChange={(e) => setLogoSize(toDocLogoSize(e.target.value))}>
                {DOC_LOGO_SIZES.map((s) => (
                  <option key={s} value={s}>{DOC_LOGO_SIZE_LABEL[s]}</option>
                ))}
              </Select>
              {logoPos === "none" && (
                <span className="mt-1 block text-xs text-faint">ไม่แสดงบนเอกสาร — ขนาดไม่มีผล</span>
              )}
            </Field>
          </div>
        )}
        <LogoPreviews
          url={logoErr ? "" : logoUrl.trim()}
          company={logoCompany}
          position={logoPos}
          size={logoSize}
          showDoc={sections.salesDocs}
          showBar={sections.barReceipt}
        />
        <div className="mt-4">
          <SaveButton pending={logo.pending} onClick={saveLogo} disabled={!logoDirty || !!logoErr}>
            บันทึกโลโก้
          </SaveButton>
          {logoDirty && !logoErr && (
            <p className="mt-2 text-xs text-warn">ยังไม่ได้บันทึก — กด บันทึกโลโก้ ก่อน โลโก้/ตำแหน่ง/ขนาดจึงจะเปลี่ยน</p>
          )}
        </div>
      </SettingsCard>

      {/*
        D222 — พร้อมเพย์ของกิจการ (QR บนใบเสนอราคา/ใบแจ้งหนี้) · ต่อกิจการ · บันทึกแยก (มีขั้นสแกนยืนยันชื่อบัญชี)
        key ตามกิจการ+ค่าที่บันทึก ⇒ สลับกิจการ/บันทึกแล้วฟอร์มเริ่มใหม่จากค่าใน DB
      */}
      {sections.salesDocs && (
        <PromptPayCard
          key={`${entityId}|${ent?.promptpay_type ?? ""}|${ent?.promptpay_id ?? ""}`}
          entityId={entityId}
          title={multiEntity ? `พร้อมเพย์บนใบเสนอราคา / ใบแจ้งหนี้ — ${current.entityId}` : "พร้อมเพย์บนใบเสนอราคา / ใบแจ้งหนี้"}
          savedType={ent?.promptpay_type ?? null}
          savedId={ent?.promptpay_id ?? null}
        />
      )}

      {/*
        🚨 การ์ดนี้คือสิ่งที่ทำให้ "ปิดการขายใบแรก" เป็นไปได้ (D80)
        ถ้ายังไม่ตั้ง ปุ่มรับเงินในแอปขายจะตันทั้งหมด — เดิมตั้งได้ทางเดียวคือยิง SQL
        🔁 D190 — ค่าต่อกิจการ: ตั้งให้กิจการที่เลือกบนแถบบน (สลับแถบบนเพื่อตั้งของกิจการอื่น)
      */}
      {sections.salesDocs && (
      <SettingsCard title={multiEntity ? `บัญชีที่รับรายได้จากการขาย — กิจการ ${current.entityId}` : "บัญชีที่รับรายได้จากการขาย"}>
        <p className="mb-3 text-xs text-faint">
          เวลารับเงินจากออเดอร์ ระบบจะลงบิลรายรับเข้าบัญชีนี้
          — <b>ไม่ตั้งค่า = กดรับเงินในแอปขายไม่ได้</b>
        </p>
        {multiEntity && (
          <p className="mb-3 rounded-lg border border-line bg-card px-3 py-2 text-xs text-ink">
            ตั้งค่าให้กิจการ <b>{current.entityId} · {current.name}</b> (กิจการที่เลือกบนแถบบน) —
            เอกสารขาย เลขเอกสาร และบิลรายรับของการขาย เป็นของกิจการที่เลือกบนแถบบนเสมอ ·
            จะตั้งของกิจการอื่น ให้สลับกิจการบนแถบบนก่อน
          </p>
        )}
        {accounts.length === 0 && (
          <p className="mb-3 rounded-lg border border-warn-line bg-warn-bg px-3 py-2 text-xs text-warn">
            ยังไม่มีบัญชีเงินในระบบ — เพิ่มก่อนที่ <b>บัญชี → ตั้งค่า → บัญชีเงิน</b>
          </p>
        )}
        <div className="flex flex-wrap items-end gap-3">
          <Field label="บัญชีที่เงินเข้า">
            <Select value={revAcc} onChange={(e) => setRevAcc(e.target.value)}>
              <option value="">— เลือกบัญชี —</option>
              {accounts.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </Select>
          </Field>
          {/* D142 — เงินสดเข้าธนาคารตอนเอาไปฝาก ไม่ใช่ตอนขาย ⇒ แยกบัญชีได้ (ไม่ตั้ง = เหมือนเดิม) */}
          <Field label="บัญชีที่เงินสดเข้า">
            <Select value={cashAcc} onChange={(e) => setCashAcc(e.target.value)}>
              {/* 🪤 ไม่เขียนว่า "ด้านซ้าย" — จอแคบช่องเรียงลงล่าง */}
              <option value="">— ใช้บัญชีเดียวกับบัญชีที่เงินเข้า —</option>
              {accounts.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </Select>
          </Field>
          <SaveButton pending={rev.pending} onClick={saveRev} disabled={!revAcc}>
            บันทึกบัญชีรับรายได้
          </SaveButton>
        </div>
        <MissingHint checks={[{ label: "บัญชีที่เงินเข้า", ok: !!revAcc }]} prefix="ยังเลือกไม่ครบ" />
        {/*
          🪤 ประโยคบอก "ค่าที่บันทึกไว้" เสมอ — เดิมเปลี่ยนตามดร็อปดาวน์ทันที แล้วขึ้นต้นว่า "ตอนนี้…"
             ทั้งที่ยังไม่ได้กดบันทึก = อ่านแล้วนึกว่ามีผลแล้ว (ตระกูล D80) · ค่าที่เลือกค้างไว้บอกแยกเป็นสีเหลือง
        */}
        <p className="mt-2 text-xs text-faint">
          {cashSettingText(revenueAccountName, cashAccountName)}
        </p>
        {/* เลือกบัญชีเดียวกับบัญชีหลัก = server เก็บเป็น "ไม่ตั้ง" → เทียบแบบเดียวกัน ไม่งั้นเตือนค้างหลังบันทึก */}
        {(revAcc !== revenueAccountName || (cashAcc === revAcc ? "" : cashAcc) !== cashAccountName) && (
          <p className="mt-1 text-xs text-warn">
            ยังไม่ได้บันทึก — กด บันทึกบัญชีรับรายได้ ก่อน ค่าที่เลือกจึงจะมีผล
          </p>
        )}
      </SettingsCard>
      )}
    </div>
  );
}

type FormState = {
  name: string;
  nameEng: string;
  taxId: string;
  branch: string;
  address: string;
  phone: string;
  bankLine: string;
  exciseId: string;
  ssoEmployerNo: string;
  filingMethod: string;
};

function toForm(e: SettingsEntity | undefined): FormState {
  return {
    name: e?.name ?? "",
    nameEng: e?.name_eng ?? "",
    taxId: e?.tax_id ?? "",
    branch: e?.branch ?? "",
    address: e?.address ?? "",
    phone: e?.phone ?? "",
    bankLine: e?.bank_line ?? "",
    exciseId: e?.excise_id ?? "",
    ssoEmployerNo: e?.sso_employer_no ?? "",
    // ★ ค่าที่ระบบไม่รู้จักถือว่า "ยังไม่ได้ตั้ง" ไม่ใช่เดาให้เป็นกระดาษเงียบ ๆ
    filingMethod: toFilingMethod(e?.filing_method) ?? "",
  };
}
