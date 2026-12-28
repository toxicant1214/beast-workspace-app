// 遊覽車費用（車行請款）：每週固定車趟 × 車型價格，放假自動不算；某天有增減就另外記
import * as XLSX from "xlsx";
import { supabase } from "../lib/supabase";

export const VEHICLES_DEFAULT = ["九座", "中巴", "小可", "大巴"];
export const PERIODS = ["中午", "下午"];
const WD = "日一二三四五六";

const pad = (n) => String(n).padStart(2, "0");
export const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const mdOf = (key) => `${Number(key.slice(5, 7))}/${Number(key.slice(8, 10))}`;
export const wdOf = (key) => WD[new Date(`${key}T12:00:00`).getDay()];

export async function loadBusMonth(month) {
  const [y, m] = month.split("-").map(Number);
  const first = `${month}-01`;
  const last = keyOf(new Date(y, m, 0, 12));
  const [settings, days, moved, taxis, offs, sems, pay] = await Promise.all([
    supabase.from("bus_fee_settings").select("prices, weekly").eq("id", 1).maybeSingle(),
    supabase.from("bus_fee_days").select("*").gte("day", first).lte("day", last),
    supabase.from("bus_fee_days").select("*").eq("bill_month", month),
    supabase.from("bus_fee_taxis").select("*").gte("day", first).lte("day", last).order("day"),
    supabase
      .from("calendar_day_overrides")
      .select("override_date, override_type, title")
      .in("override_type", ["HOLIDAY", "CLASSROOM_CLOSED"])
      .gte("override_date", first)
      .lte("override_date", last),
    supabase.from("calendar_semesters").select("start_date, end_date"),
    supabase.from("bus_fee_payments").select("paid_on, reported_by").eq("month", month).maybeSingle(),
  ]);
  for (const r of [settings, days, moved, taxis, offs, sems, pay]) if (r.error) throw r.error;
  // 併到這個月請款、但日期在別的月的日子（例如 8/31 併到 9 月）
  const movedIn = (moved.data || []).filter((d) => d.day < first || d.day > last);
  let movedHolidays = [];
  if (movedIn.length) {
    const r = await supabase
      .from("calendar_day_overrides")
      .select("override_date, override_type, title")
      .in("override_type", ["HOLIDAY", "CLASSROOM_CLOSED"])
      .in("override_date", movedIn.map((d) => d.day));
    if (r.error) throw r.error;
    movedHolidays = r.data || [];
  }
  return {
    month,
    prices: settings.data?.prices || {},
    weekly: settings.data?.weekly || {},
    days: Object.fromEntries([...(days.data || []), ...movedIn].map((d) => [d.day, d])),
    movedIn: movedIn.map((d) => d.day),
    taxis: taxis.data || [],
    holidays: Object.fromEntries([...(offs.data || []), ...movedHolidays].map((o) => [o.override_date, o.title || "放假"])),
    semesters: sems.data || [],
    payment: pay.data || null,
  };
}

/** 這個月每一個上課日（週一到週五）＋另外加的日子，算好車趟和金額 */
export function buildMonth(data) {
  const [y, m] = data.month.split("-").map(Number);
  const out = [];
  const inSemester = (k) => !data.semesters.length || data.semesters.some((s) => s.start_date <= k && k <= s.end_date);
  const one = (k, force) => {
    const d = new Date(`${k}T12:00:00`);
    const wd = d.getDay();
    const saved = data.days[k];
    if (saved?.bill_month && saved.bill_month !== data.month) return; // 併到別的月
    const weekday = wd >= 1 && wd <= 5;
    if (!weekday && !saved?.extra && !force) return;
    const base = data.weekly[String(wd)] || [];
    let off = null;
    if (saved?.off) off = saved.off_reason || "停駛";
    else if (!saved?.extra && data.holidays[k]) off = data.holidays[k];
    else if (!saved?.extra && !inSemester(k)) off = "寒暑假";
    const trips = off ? [] : saved?.trips || base;
    const amount = trips.reduce((s, t) => s + (Number(data.prices[t.vehicle]) || 0), 0);
    out.push({
      key: k, wd, off, trips, amount,
      edited: Boolean(saved && (saved.trips || saved.off || saved.extra || saved.bill_month)),
      extra: Boolean(saved?.extra), note: saved?.note || "", holiday: data.holidays[k] || null, outside: !inSemester(k),
      moved: Boolean(saved?.bill_month && k.slice(0, 7) !== data.month),
      movedOut: false,
    });
  };
  for (let d = new Date(y, m - 1, 1, 12); d.getMonth() === m - 1; d.setDate(d.getDate() + 1)) one(keyOf(d));
  (data.movedIn || []).forEach((k) => one(k, true));
  out.sort((a, b) => (a.key < b.key ? -1 : 1));
  // 這個月裡被併到別的月的日子，另外列出來讓畫面看得到
  const movedOut = Object.values(data.days)
    .filter((d) => d.bill_month && d.bill_month !== data.month && d.day.slice(0, 7) === data.month)
    .map((d) => ({ key: d.day, to: d.bill_month }));
  const total = out.reduce((s, x) => s + x.amount, 0);
  const taxi = data.taxis.reduce((s, t) => s + (Number(t.amount) || 0), 0);
  return { days: out, total, taxi, bill: total - taxi, movedOut };
}

/** 跟手打的表一樣的寫法：「新林+南勢：中巴」，同一路線兩台寫「東湖：大巴＋中巴」，中午和下午中間放「－」 */
export function tripsText(trips) {
  const parts = [];
  PERIODS.forEach((p) => {
    const list = trips.filter((t) => (t.period || "下午") === p);
    if (!list.length) return;
    const byRoute = [];
    list.forEach((t) => {
      const r = byRoute.find((x) => x.route === t.route);
      if (r) r.v.push(t.vehicle);
      else byRoute.push({ route: t.route, v: [t.vehicle] });
    });
    parts.push(byRoute.map((r) => `${r.route}：${r.v.join("＋")}`).join("\n"));
  });
  return parts.join("\n－\n");
}

export async function saveSettings(prices, weekly) {
  const { error } = await supabase.from("bus_fee_settings").upsert({ id: 1, prices, weekly, updated_at: new Date().toISOString() });
  if (error) throw error;
}

export async function saveDay(day, patch) {
  const { error } = await supabase.from("bus_fee_days").upsert({ day, ...patch, updated_at: new Date().toISOString() });
  if (error) throw error;
}

export async function resetDay(day) {
  const { error } = await supabase.from("bus_fee_days").delete().eq("day", day);
  if (error) throw error;
}

export async function addTaxi(row) {
  const { error } = await supabase.from("bus_fee_taxis").insert(row);
  if (error) throw error;
}

export async function deleteTaxi(id) {
  const { error } = await supabase.from("bus_fee_taxis").delete().eq("id", id);
  if (error) throw error;
}

/** 下載 Excel：照原本手打的月表格式 */
export function downloadExcel(data, built) {
  const [y, m] = data.month.split("-").map(Number);
  const roc = (m >= 8 ? y : y - 1) - 1911;
  const priceNote = `安親-a校-b校-安親\n\n${Object.entries(data.prices)
    .map(([k, v]) => `${k}：${v}`)
    .join("\n")}`;
  const aoa = [[`倍思   ${roc}學年度 ${m}月請款`, "", "", "", "", "", "", priceNote], ["週一", "週二", "週三", "週四", "週五"]];
  // 依週排：每週三列（日期、車趟、金額）
  const weeks = [];
  built.days.forEach((d) => {
    const dt = new Date(`${d.key}T12:00:00`);
    const monday = new Date(dt);
    monday.setDate(dt.getDate() - ((dt.getDay() + 6) % 7));
    const wk = keyOf(monday);
    let w = weeks.find((x) => x.wk === wk);
    if (!w) weeks.push((w = { wk, cells: [null, null, null, null, null] }));
    const col = Math.min(4, Math.max(0, (dt.getDay() + 6) % 7));
    w.cells[col] = d;
  });
  const sumRows = [];
  weeks.forEach((w) => {
    aoa.push(w.cells.map((d) => (d ? mdOf(d.key) + (d.extra && d.note ? `（${d.note}）` : "") : "")));
    aoa.push(w.cells.map((d) => (d ? (d.off ? d.off : tripsText(d.trips)) : "")));
    const r = aoa.length + 1;
    aoa.push([...w.cells.map((d) => (d && !d.off && d.amount ? d.amount : "")), { f: `SUM(A${r}:E${r})` }]);
    sumRows.push(`F${r}`);
  });
  while (aoa.length < 22) aoa.push([]);
  const totalRow = aoa.length + 1;
  aoa.push(["", "", " ", "", `${y}/${pad(m)}總額`, { f: sumRows.join("+") || "0" }]);
  data.taxis.forEach((t, i) => {
    const prev = i === 0 ? `F${totalRow}` : `F${totalRow + i}`;
    aoa.push(["", "", "", "", `${mdOf(t.day)} ${t.reason || "計程車"}＄${t.amount}`, { f: `${prev}-${Number(t.amount) || 0}` }]);
  });
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [{ wch: 22 }, { wch: 22 }, { wch: 22 }, { wch: 22 }, { wch: 22 }, { wch: 12 }, { wch: 4 }, { wch: 22 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, `${roc}學年度`);
  XLSX.writeFile(wb, `${roc}學年度${m}月_遊覽車請款.xlsx`);
}

// ── 車行連結：每月確認後存一份定稿，車行只看得到定稿 ──
export async function loadConfirmed(month) {
  const { data, error } = await supabase.from("bus_fee_months").select("month, confirmed_at, snapshot, locked").eq("month", month).maybeSingle();
  if (error) throw error;
  return data;
}

export async function confirmMonth(data, built) {
  const { data: u } = await supabase.auth.getUser();
  const snapshot = {
    prices: data.prices,
    days: built.days.map((d) => ({ key: d.key, off: d.off, trips: d.trips, amount: d.amount, edited: d.edited, extra: d.extra, note: d.note })),
    taxis: data.taxis.map((t) => ({ day: t.day, reason: t.reason, amount: t.amount })),
    total: built.total,
    taxi: built.taxi,
    bill: built.bill,
  };
  const { error } = await supabase
    .from("bus_fee_months")
    .upsert({ month: data.month, snapshot, locked: true, confirmed_at: new Date().toISOString(), confirmed_by: u?.user?.id || null });
  if (error) throw error;
}

/** 解除鎖單：車行仍看到上次鎖單的版本，直到再鎖一次 */
export async function unlockMonth(month) {
  const { error } = await supabase.from("bus_fee_months").update({ locked: false }).eq("month", month);
  if (error) throw error;
}

/** 鎖單後推 LINE 給主管和總校主管 */
export function pushMonth(month) {
  return api("/api/bus-fee/push", "POST", { month });
}

/** 鎖單中的月份：畫面照定稿顯示 */
export function builtFromSnapshot(snap) {
  return {
    days: (snap.days || []).map((d) => ({ ...d, wd: new Date(`${d.key}T12:00:00`).getDay(), moved: false })),
    total: snap.total || 0,
    taxi: snap.taxi || 0,
    bill: snap.bill || 0,
    movedOut: [],
  };
}

export async function unconfirmMonth(month) {
  const { error } = await supabase.from("bus_fee_months").delete().eq("month", month);
  if (error) throw error;
}

export async function loadVendorLink() {
  const { data, error } = await supabase.from("bus_fee_links").select("id, token, created_at").eq("active", true).order("created_at", { ascending: false }).limit(1);
  if (error) throw error;
  return data?.[0] || null;
}

function randomToken() {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** 停用舊連結、產生新的 */
export async function newVendorLink() {
  await disableVendorLinks();
  const { data, error } = await supabase.from("bus_fee_links").insert({ token: randomToken() }).select("id, token, created_at").single();
  if (error) throw error;
  return data;
}

export async function disableVendorLinks() {
  const { error } = await supabase.from("bus_fee_links").update({ active: false, disabled_at: new Date().toISOString() }).eq("active", true);
  if (error) throw error;
}

export function vendorUrl(token) {
  const base = (import.meta.env.VITE_API_BASE_URL || "https://beast-workspace-api.onrender.com").replace(/\/$/, "");
  return `${base}/bus/${token}`;
}

// ── 匯款日期、總校主管權限 ──
async function api(path, method = "GET", body) {
  const base = import.meta.env.VITE_API_BASE_URL;
  if (!base) throw new Error("沒有設定後端網址。");
  const { data: { session } = {} } = await supabase.auth.getSession();
  const r = await fetch(`${base}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.success) throw new Error(data.message || "伺服器忙碌中，請等幾秒再試一次");
  return data;
}

/** 主管自己填 */
export async function savePayment(month, paidOn) {
  const { error } = await supabase
    .from("bus_fee_payments")
    .upsert({ month, paid_on: paidOn || null, reported_by: "秋萍老師", updated_at: new Date().toISOString() });
  if (error) throw error;
}

/** 總校主管填：走後端，順便 LINE 通知主管 */
export function reportPayment(month, paidOn) {
  return api("/api/bus-fee/payment", "POST", { month, paid_on: paidOn || "" });
}

export function bossAccess(enabled) {
  return enabled === undefined ? api("/api/bus-fee/boss-access") : api("/api/bus-fee/boss-access", "POST", { enabled });
}
