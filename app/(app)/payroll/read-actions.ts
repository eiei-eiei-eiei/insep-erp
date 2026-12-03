"use server";

import {
  getPeriodDetail,
  getPeriodCalcSource,
  getPayrollReportSource,
  getFilingPeriod,
  getFilingYear,
} from "./data";

/**
 * read wrapper สำหรับ client component (โหลดงวดตอนสลับงวด)
 * แยกไฟล์จาก actions.ts เพราะไฟล์นั้นเป็นฝั่ง "เขียน" ล้วน — อ่านคนละความเสี่ยง
 *
 * ★ D192: ทุกตัวรับ "กิจการของจอ" เป็นอาร์กิวเมนต์แรก แล้วอ่านเฉพาะของกิจการนั้น
 *   (แท็บค้างจอกิจการ A หลังสลับเป็น B ในอีกแท็บ = อ่านได้ว่าง ไม่เอาของ B มาโชว์ใต้ป้าย A)
 */
export async function getPeriodDetailAction(entityId: string, periodId: string) {
  return getPeriodDetail(entityId, periodId);
}

/** รายงานการคำนวณรายงวด (D196 · แท็บรายงาน) — ค่าที่แช่ไว้ทั้งงวด */
export async function getPeriodCalcAction(entityId: string, periodId: string) {
  return getPeriodCalcSource(entityId, periodId);
}

/** ข้อมูลรายงานของปีหนึ่ง (แท็บรายงาน) */
export async function getPayrollReportAction(entityId: string, year: number) {
  return getPayrollReportSource(entityId, year);
}

/** ข้อมูลเอกสารยื่นรายเดือน (ภงด.1 · สปส.1-10) — ในนามกิจการของงวด = กิจการของจอ */
export async function getFilingPeriodAction(entityId: string, periodId: string) {
  return getFilingPeriod(entityId, periodId);
}

/** ข้อมูลเอกสารยื่นรายปี (ภงด.1ก · 50ทวิ) — year เป็น ค.ศ. · ในนามกิจการของจอ */
export async function getFilingYearAction(entityId: string, year: number) {
  return getFilingYear(entityId, year);
}
