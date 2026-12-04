// auto-deploy connectivity test — 2026-07-28 (comment only, no behavior change)
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // เปิด typedRoutes ช่วยจับ path พิมพ์ผิดตอน build (สำคัญกับ workflow AI เขียนไฟล์เต็ม)
  // Next.js 15.5: ย้ายจาก experimental.typedRoutes → top-level typedRoutes
  typedRoutes: true,
  // D205 — ปุ่มอัปโหลดโลโก้ส่งไฟล์ผ่าน server action (ค่าปริยาย 1 MB) · ไฟล์จำกัด 1 MB + ส่วนหัว multipart
  experimental: { serverActions: { bodySizeLimit: "2mb" } },
};

export default nextConfig;
