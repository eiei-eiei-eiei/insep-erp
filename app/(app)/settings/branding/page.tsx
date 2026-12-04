import { redirect } from "next/navigation";

/** D205 — แท็บ "แบรนด์" เปลี่ยนเป็น "แอป" · ลิงก์เดิม (บุ๊กมาร์ก/ประวัติเบราว์เซอร์) พาไปหน้าใหม่ */
export default function OldBrandingSettingsPage() {
  redirect("/settings/app");
}
