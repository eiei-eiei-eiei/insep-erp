/**
 * รันการ์ดตัวจริง (สคริปต์ที่ฝังใน billCard.generated.ts) ใน Node กับ Claude จำลอง — ใช้ในเทสเท่านั้น (D239)
 * ★ ไม่มี DOM จริง: วัดได้แค่ HTML ที่วาด + คำขอที่ส่งออก · หน้าตาจริงดูในเบราว์เซอร์
 */
import vm from "node:vm";

export type ToolCall = { name: string; arguments: Record<string, unknown> };
type Reply = { isError?: boolean; structuredContent?: unknown; content?: unknown[] } | "offline";
export type CardRun = {
  calls: ToolCall[];
  html: () => string;
  click: (act: string, val?: string) => Promise<void>;
  /** ไบต์ที่ server ส่งกลับมาให้การ์ดหลังเปิด */
  bytes: () => number;
};

export async function runCard(cardHtml: string, toolResult: unknown, reply: (c: ToolCall) => Reply, storage: Map<string, string> | "blocked"): Promise<CardRun> {
  const js = /<script type="module">([\s\S]*)<\/script><\/body>/.exec(cardHtml)![1];
  const calls: ToolCall[] = [];
  let bytes = 0;
  const onMsg: ((e: unknown) => void)[] = [];
  const rootOn: Record<string, ((e: unknown) => void)[]> = {};
  const node = () => ({ innerHTML: "", style: { setProperty() {} }, dataset: {}, classList: { toggle() {}, add() {}, remove() {} }, setAttribute() {}, getAttribute: () => null, appendChild() {}, focus() {}, getBoundingClientRect: () => ({ width: 300, height: 50 }), addEventListener() {} });
  const root = { ...node(), addEventListener: (t: string, f: (e: unknown) => void) => { (rootOn[t] ??= []).push(f); }, querySelector: () => null, querySelectorAll: () => [] };
  const parent = {
    postMessage(m: { id?: number; method?: string; params?: Record<string, unknown> }) {
      const send = (data: unknown) => queueMicrotask(() => onMsg.forEach((f) => f({ data, source: parent, origin: "null" })));
      if (m.id === undefined) return;
      if (m.method === "ui/initialize") {
        send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params!.protocolVersion, hostInfo: { name: "fake", version: "1" }, hostCapabilities: { serverTools: {}, updateModelContext: {}, message: {} }, hostContext: {} } });
      } else if (m.method === "tools/call") {
        const c = m.params as unknown as ToolCall;
        calls.push(c);
        const r = reply(c);
        if (r === "offline") return send({ jsonrpc: "2.0", id: m.id, error: { code: -32000, message: "offline" } });
        const out = { content: [], ...r };
        bytes += Buffer.byteLength(JSON.stringify(out));
        send({ jsonrpc: "2.0", id: m.id, result: out });
      } else send({ jsonrpc: "2.0", id: m.id, result: {} });
    },
  };
  const doc = { ...node(), getElementById: (id: string) => (id === "root" ? root : null), querySelectorAll: () => [], querySelector: () => null, documentElement: node(), body: node(), head: node(), createElement: node, activeElement: null };
  const g: Record<string, unknown> = {
    console, setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask, URL, TextEncoder, TextDecoder, AbortController, AbortSignal, structuredClone, performance, crypto,
    document: doc, parent, addEventListener: (t: string, f: (e: unknown) => void) => { if (t === "message") onMsg.push(f); }, removeEventListener() {},
    requestAnimationFrame: (f: () => void) => setTimeout(f, 0), cancelAnimationFrame: clearTimeout, innerWidth: 300, innerHeight: 300,
    ResizeObserver: class { observe() {} disconnect() {} }, HTMLSelectElement: class {}, HTMLInputElement: class {}, HTMLElement: class {},
    getComputedStyle: () => ({}),
  };
  Object.defineProperty(g, "localStorage", { get() {
    if (storage === "blocked") throw new Error("SecurityError");
    return { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => { storage.set(k, v); } };
  } });
  g.window = g; g.self = g; g.globalThis = g;
  const settle = () => new Promise<void>((r) => setTimeout(r, 40));
  await new vm.Script(`(async()=>{${js}\n})()`).runInNewContext(g);
  onMsg.forEach((f) => f({ data: { jsonrpc: "2.0", method: "ui/notifications/tool-result", params: { content: [], structuredContent: toolResult } }, source: parent, origin: "null" }));
  await settle();
  return {
    calls, bytes: () => bytes, html: () => root.innerHTML,
    async click(act, val = "") {
      const el: Record<string, unknown> = { dataset: { act, val } };
      el.closest = () => el;
      (rootOn.click ?? []).forEach((f) => f({ target: el }));
      await settle();
    },
  };
}
