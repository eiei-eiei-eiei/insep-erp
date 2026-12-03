import type { MenuRow, CustomerRow, OrderRow } from "../data";
import type { CompanyInfo } from "@/lib/sales/company";
import type { SalesPayment } from "@/lib/sales/payments";

export type { MenuRow, CustomerRow, OrderRow };

export type SalesBoot = {
  role: string;
  /** ชื่อผู้ใช้ที่ล็อกอิน (display_name → username) — ใช้เป็นผู้ทำรายการ/ผู้ขาย (D86) */
  userName: string;
  customers: CustomerRow[];
  menu: MenuRow[];
  /** ผู้ขายบนหัวเอกสาร (มาจากตาราง entities — ตั้งที่ บัญชี › ตั้งค่า) */
  company: CompanyInfo;
  /** กิจการที่ออกเอกสารจดทะเบียน VAT ไหม (4.3)
   *  ★ ใช้แสดงผลเท่านั้น — ตอนบันทึก server อ่าน `entities.is_vat` ใหม่เองเสมอ */
  isVat: boolean;
  /** contact_id ของ "ลูกค้าทั่วไป" ที่ตั้งไว้สำหรับหน้าขายหน้าร้าน (D86)
   *  ว่าง = ยังไม่ได้ตั้ง หรือถูกลบไปแล้ว → หน้าขายหน้าร้านขึ้นการ์ดให้ไปตั้งก่อน */
  posWalkinId: string;
  /** D133 — ซื้อโมดูลผลิตไหม (ไม่ซื้อ = ประโยคไม่พูดถึงสุรา/ฟอร์ม ภส. · ไม่มีหมวดเมนู "สุรา") */
  hasProduction: boolean;
  /** D148 — หมวดหมู่รายรับที่ตั้งไว้ในบัญชี (ค่าที่ตั้งจริง · ว่าง = ใช้ค่าเริ่มต้นใน lib/sales/revenueCats) */
  revenueCats: string[];
  /** ซื้อโมดูลบัญชีไหม (ไม่ซื้อ = ไม่บอกให้ไปตั้งที่บัญชี) */
  hasAccounting: boolean;
  /** D196 — กิจการของจอตั้งบัญชีที่รับรายได้จากการขายแล้วไหม (แสดงผลเท่านั้น · ด่านจริงอยู่ server) */
  hasRevenueAccount: boolean;
};

export type OrderItem = { name: string; qty: number; price: number };

export type WarehouseOrder = OrderRow & { items: OrderItem[]; payments: SalesPayment[] };

export type StockItem = {
  itemCode: string;
  itemName: string;
  category: string;
  unit: string;
  currentStock: number;
  isLive: boolean;
};

export type SyncRow = {
  id: number;
  action: string;
  key: string;
  status: string;
  message: string;
  createdAt: string;
};
