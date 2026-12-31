// 晚餐訂餐：資料讀寫
import { supabase } from "../lib/supabase";

export const CUTOFF_HOUR = 17;

export function localDay(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function shiftDay(day, n) {
  const [y, m, d] = day.split("-").map(Number);
  return localDay(new Date(y, m - 1, d + n, 12));
}

export function dayLabel(day) {
  const [y, m, d] = day.split("-").map(Number);
  const w = "日一二三四五六"[new Date(y, m - 1, d, 12).getDay()];
  return `${m}/${d}（${w}）`;
}

export function isWeekend(day) {
  const [y, m, d] = day.split("-").map(Number);
  const w = new Date(y, m - 1, d, 12).getDay();
  return w === 0 || w === 6;
}

/** 這一天 5 點（台灣時間）是否已經過了 */
export function isPastCutoff(day, now = new Date()) {
  const cutoff = new Date(`${day}T${String(CUTOFF_HOUR).padStart(2, "0")}:00:00+08:00`);
  return now >= cutoff;
}

/**
 * 帳期：一週看「週五」落在哪個月，整週就算那個月。
 * 例：2026-12 → 11/30（一）～12/27（日）
 */
export function billingRange(month) {
  // 格式不對（例如打字打到一半）就用本月，避免下面的迴圈跑不停讓頁面當掉
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || "")) month = localDay(new Date()).slice(0, 7);
  const [y, m] = month.split("-").map(Number);
  const first = new Date(y, m - 1, 1, 12);
  while (first.getDay() !== 5) first.setDate(first.getDate() + 1);
  const start = new Date(first);
  start.setDate(start.getDate() - 4);
  const last = new Date(y, m, 0, 12);
  while (last.getDay() !== 5) last.setDate(last.getDate() - 1);
  const end = new Date(last);
  end.setDate(end.getDate() + 2);
  return { start: localDay(start), end: localDay(end), lastFriday: localDay(last) };
}

/** 某一天屬於哪個帳期（看那一週的週五） */
export function billingMonthOf(day) {
  const [y, m, d] = day.split("-").map(Number);
  const date = new Date(y, m - 1, d, 12);
  const w = date.getDay();
  const offset = w === 0 ? -2 : w === 6 ? -1 : 5 - w;
  date.setDate(date.getDate() + offset);
  return localDay(date).slice(0, 7);
}

export async function loadBillingLock(month) {
  const { data, error } = await supabase.from("dinner_billing_locks").select("*").eq("month", month).maybeSingle();
  if (error) throw error;
  return data || null;
}

export async function lockBilling(month, lockedBy) {
  const { start, end } = billingRange(month);
  const { error } = await supabase
    .from("dinner_billing_locks")
    .upsert({ month, start_date: start, end_date: end, locked_at: new Date().toISOString(), locked_by: lockedBy || null }, { onConflict: "month" });
  if (error) throw error;
}

export async function unlockBilling(month) {
  const { error } = await supabase.from("dinner_billing_locks").delete().eq("month", month);
  if (error) throw error;
}

/** 名單只寫名字：王小明 → 小明 */
export function givenName(name) {
  // 去掉所有空白（含全形空白），例如「洪　顥」→「洪顥」
  const n = String(name || "").replace(/[\s\u3000]+/g, "");
  return n.length >= 3 ? n.slice(1) : n;
}

function memberActive(m, day) {
  if (!m?.joined_at || m.joined_at > day) return false;
  if (m.left_at && m.left_at < day) return false;
  return true;
}

/** 某一天：班級、每班學生、老師、訂單、店家設定 */
export async function loadDinnerDay(day, { teacherId = null } = {}) {
  const [classRes, linkRes, orderRes, dayRes, vendorRes, dirRes, confRes, lockRes, extraRes] = await Promise.all([
    supabase
      .from("classes")
      .select("id, class_name, start_date, end_date, is_active, course_type")
      .eq("course_type", "AFTER_SCHOOL")
      .order("class_name", { ascending: true }),
    supabase.from("class_teachers").select("class_id, teacher_id, is_primary"),
    supabase.from("dinner_orders").select("*").eq("order_date", day),
    supabase.from("dinner_days").select("*").eq("order_date", day).maybeSingle(),
    supabase.from("dinner_vendors").select("*").order("sort_order", { ascending: true }).order("name", { ascending: true }),
    supabase.from("cleaning_teacher_directory").select("id, chinese_name, english_name"),
    supabase.from("dinner_confirmations").select("*").eq("order_date", day),
    supabase.from("dinner_billing_locks").select("month").lte("start_date", day).gte("end_date", day),
    supabase.from("dinner_extra_diners").select("id, name, teacher_id, note").eq("is_active", true).order("name"),
  ]);
  for (const r of [classRes, linkRes, orderRes, dayRes, vendorRes, dirRes, confRes, lockRes]) if (r.error) throw r.error;
  // 不是安親學生、但會訂晚餐的人（例如老師的孩子）
  const allExtras = extraRes.error ? [] : extraRes.data || [];
  const extras = teacherId ? allExtras.filter((x) => x.teacher_id === teacherId) : allExtras;

  let classes = (classRes.data || []).filter(
    (c) =>
      c.is_active !== false &&
      (!c.start_date || c.start_date <= day) &&
      (!c.end_date || c.end_date >= day)
  );
  const links = linkRes.data || [];
  if (teacherId) {
    const mine = new Set(links.filter((l) => l.teacher_id === teacherId).map((l) => l.class_id));
    classes = classes.filter((c) => mine.has(c.id));
  }

  const classIds = classes.map((c) => c.id);
  let members = [];
  if (classIds.length) {
    const { data, error } = await supabase
      .from("class_students")
      .select("class_id, student_id, joined_at, left_at, students ( id, chinese_name, english_name, student_status )")
      .in("class_id", classIds)
      .lte("joined_at", day);
    if (error) throw error;
    members = (data || []).filter((m) => memberActive(m, day) && m.students);
  }

  const directory = new Map((dirRes.data || []).map((t) => [t.id, t]));
  const teacherName = (id) => directory.get(id)?.chinese_name || directory.get(id)?.english_name || "老師";

  const byClass = classes.map((c) => ({
    ...c,
    students: members
      .filter((m) => m.class_id === c.id)
      .map((m) => ({ id: m.student_id, name: m.students.chinese_name || m.students.english_name || "未命名" }))
      .sort((a, b) => a.name.localeCompare(b.name, "zh-Hant")),
    teachers: links
      .filter((l) => l.class_id === c.id)
      .map((l) => ({ id: l.teacher_id, name: teacherName(l.teacher_id), isPrimary: l.is_primary })),
  }));

  return {
    day,
    classes: byClass,
    orders: orderRes.data || [],
    dayRow: dayRes.data || null,
    vendors: vendorRes.data || [],
    confirmations: confRes.data || [],
    locked: (lockRes.data || []).length > 0,
    teacherName,
    extras,
    extraName: (id) => allExtras.find((x) => x.id === id)?.name || "其他",
  };
}

export async function addOrder({ day, classId, studentId = null, teacherId = null, extraDinerId = null }) {
  const { data, error } = await supabase
    .from("dinner_orders")
    .insert({ order_date: day, class_id: classId || null, student_id: studentId, teacher_id: teacherId, extra_diner_id: extraDinerId })
    .select()
    .single();
  if (error) throw error;
  if (data?.is_late) notifyLate([data.id]).catch(() => {});
  return data;
}

export async function removeOrder(orderId) {
  const { error, count } = await supabase.from("dinner_orders").delete({ count: "exact" }).eq("id", orderId);
  if (error) throw error;
  if (count === 0) throw new Error("主管已鎖單，不能取消，請找主管處理。");
}

export async function setOrderPrice(orderId, price) {
  const { error } = await supabase
    .from("dinner_orders")
    .update({ price: price === "" || price === null ? null : Number(price) })
    .eq("id", orderId);
  if (error) throw error;
}

export async function saveDinnerDay(day, { vendorId, vendorName, price, note }) {
  const { error } = await supabase.from("dinner_days").upsert(
    {
      order_date: day,
      vendor_id: vendorId || null,
      vendor_name: vendorName || null,
      price: price === "" || price === null || price === undefined ? null : Number(price),
      note: note || null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "order_date" }
  );
  if (error) throw error;
}

export async function saveVendor(vendor) {
  const payload = {
    name: vendor.name.trim(),
    default_price: vendor.default_price === "" || vendor.default_price === null ? null : Number(vendor.default_price),
    is_active: vendor.is_active !== false,
    sort_order: Number(vendor.sort_order || 0),
    updated_at: new Date().toISOString(),
  };
  const query = vendor.id
    ? supabase.from("dinner_vendors").update(payload).eq("id", vendor.id)
    : supabase.from("dinner_vendors").insert(payload);
  const { error } = await query;
  if (error) throw error;
}

/** 一個月的訂單與店家設定（月結用） */
export async function loadDinnerMonth(month) {
  const { start, end } = billingRange(month);
  const [orderRes, dayRes, classRes, dirRes, vendorRes, acctRes] = await Promise.all([
    supabase
      .from("dinner_orders")
      .select("*, students ( chinese_name, english_name ), dinner_extra_diners ( name )")
      .gte("order_date", start)
      .lte("order_date", end),
    supabase.from("dinner_days").select("*").gte("order_date", start).lte("order_date", end),
    supabase.from("classes").select("id, class_name").eq("course_type", "AFTER_SCHOOL"),
    supabase.from("cleaning_teacher_directory").select("id, chinese_name, english_name"),
    supabase.from("dinner_vendors").select("*"),
    supabase.from("dinner_vendor_accounts").select("*"),
  ]);
  for (const r of [orderRes, dayRes, classRes, dirRes, vendorRes, acctRes]) if (r.error) throw r.error;
  return {
    start,
    end,
    orders: orderRes.data || [],
    days: dayRes.data || [],
    classes: classRes.data || [],
    directory: dirRes.data || [],
    vendors: vendorRes.data || [],
    accounts: acctRes.data || [],
  };
}

async function notifyLate(orderIds) {
  const base = import.meta.env.VITE_API_BASE_URL;
  if (!base) return;
  const { data: { session } = {} } = await supabase.auth.getSession();
  await fetch(`${base}/api/dinner/late-notify`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` },
    body: JSON.stringify({ order_ids: orderIds }),
  });
}

/** 群組格式的彙整文字（給主管複製） */
export function buildSummaryText(data) {
  const { day, classes, orders, dayRow, teacherName, extraName } = data;
  const lines = [`🍱 ${dayLabel(day)} 晚餐｜共 ${orders.length} 份`];
  if (dayRow?.vendor_name || dayRow?.price) {
    lines.push(`店家：${dayRow.vendor_name || "未填"}${dayRow.price !== null && dayRow.price !== undefined ? `｜${dayRow.price} 元` : ""}`);
  }
  lines.push("");
  for (const c of classes) {
    const names = orderNamesForClass(c, orders, teacherName, extraName);
    if (names.length) lines.push(`${c.class_name}：${names.length}（${names.map((n) => n.label).join("、")}）`);
  }
  const others = orders.filter((o) => !classes.some((c) => c.id === o.class_id));
  if (others.length) lines.push(`其他：${others.length}`);
  if (!orders.length) lines.push("今天沒有人訂晚餐。");
  return lines.join("\n");
}

export function orderNamesForClass(c, orders, teacherName, extraName = () => "其他") {
  return orders
    .filter((o) => o.class_id === c.id)
    .map((o) => {
      const base = o.teacher_id
        ? `${givenName(teacherName(o.teacher_id))}老師`
        : o.extra_diner_id
          ? givenName(extraName(o.extra_diner_id))
          : givenName(c.students.find((s) => s.id === o.student_id)?.name);
      let label = base;
      if (o.is_late) label += `（加訂${o.other_vendor ? `：${o.other_vendor}` : ""}）`;
      else if (o.is_other) label += `（另${o.other_vendor ? `：${o.other_vendor}` : ""}）`;
      return { id: o.id, label, late: o.is_late, other: o.is_other, teacher: Boolean(o.teacher_id) };
    });
}

/**
 * 老師按「確認送出」：一次套用新增／取消，並記錄每班已確認。
 * adds: [{classId, studentId?, teacherId?}]，removes: [orderId]，classIds: 要標記已確認的班
 */
export async function submitDinner({ day, adds, removes, classIds, teacherId, counts }) {
  const lateIds = [];
  for (const id of removes) {
    await removeOrder(id);
  }
  if (adds.length) {
    const { data, error } = await supabase
      .from("dinner_orders")
      .insert(
        adds.map((a) => ({
          order_date: day,
          class_id: a.classId || null,
          student_id: a.studentId || null,
          teacher_id: a.teacherId || null,
          extra_diner_id: a.extraDinerId || null,
          is_other: Boolean(a.isOther),
          other_vendor: a.isOther ? a.otherVendor || null : null,
        }))
      )
      .select();
    if (error) throw error;
    (data || []).forEach((o) => o.is_late && lateIds.push(o.id));
  }
  if (classIds.length) {
    const { error } = await supabase.from("dinner_confirmations").upsert(
      classIds.map((cid) => ({
        order_date: day,
        class_id: cid,
        teacher_id: teacherId || null,
        order_count: counts?.[cid] ?? 0,
        confirmed_at: new Date().toISOString(),
      })),
      { onConflict: "order_date,class_id" }
    );
    if (error) throw error;
  }
  if (lateIds.length) notifyLate(lateIds).catch(() => {});
  return { lateCount: lateIds.length };
}

export async function setOrderOther(orderId, { otherVendor, price }) {
  const { error } = await supabase
    .from("dinner_orders")
    .update({
      other_vendor: otherVendor || null,
      price: price === "" || price === null || price === undefined ? null : Number(price),
    })
    .eq("id", orderId);
  if (error) throw error;
}

export async function setOrderIsOther(orderId, isOther) {
  const { error } = await supabase
    .from("dinner_orders")
    .update(isOther ? { is_other: true } : { is_other: false, other_vendor: null })
    .eq("id", orderId);
  if (error) throw error;
}

/** 主管鎖單：已經跟店家訂好，之後老師新增的都算加訂 */
export async function lockDay(day, teacherId) {
  const { error } = await supabase
    .from("dinner_days")
    .upsert({ order_date: day, locked_at: new Date().toISOString(), locked_by: teacherId || null }, { onConflict: "order_date" });
  if (error) throw error;
}

export async function unlockDay(day) {
  const { error } = await supabase.from("dinner_days").update({ locked_at: null, locked_by: null }).eq("order_date", day);
  if (error) throw error;
}

export async function loadVendorAccounts() {
  const { data, error } = await supabase.from("dinner_vendor_accounts").select("*");
  if (error) throw error;
  return Object.fromEntries((data || []).map((a) => [a.vendor_id, a]));
}

export async function saveVendorAccount(vendorId, { bank_name, account_no, account_name }) {
  const { error } = await supabase.from("dinner_vendor_accounts").upsert(
    {
      vendor_id: vendorId,
      bank_name: bank_name || null,
      account_no: account_no || null,
      account_name: account_name || null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "vendor_id" }
  );
  if (error) throw error;
}

/** 付款明細：依店家加總；有填帳號的合作店家直接付，其他全部歸給秋萍老師 */
export function buildPayouts(monthData, selfName = "秋萍老師") {
  const dayMap = new Map(monthData.days.map((d) => [d.order_date, d]));
  const vendorById = new Map(monthData.vendors.map((v) => [v.id, v]));
  const vendorByName = new Map(monthData.vendors.map((v) => [v.name.trim(), v]));
  const acctById = new Map(monthData.accounts.map((a) => [a.vendor_id, a]));

  const byVendor = new Map();
  for (const o of monthData.orders) {
    const day = dayMap.get(o.order_date);
    const sameVendor = o.is_other && (o.other_vendor || "").trim() && (o.other_vendor || "").trim() === (day?.vendor_name || "").trim();
    const price = o.price ?? (!o.is_other || sameVendor ? day?.price ?? null : null);
    let name;
    let vendor = null;
    if (o.is_other) {
      name = (o.other_vendor || "").trim() || "（未填店家）";
      vendor = vendorByName.get(name) || null;
    } else {
      vendor = (day?.vendor_id && vendorById.get(day.vendor_id)) || vendorByName.get((day?.vendor_name || "").trim()) || null;
      name = vendor?.name || (day?.vendor_name || "").trim() || "（未填店家）";
    }
    const key = vendor ? `v:${vendor.id}` : `n:${name}`;
    if (!byVendor.has(key)) byVendor.set(key, { name, vendor, count: 0, amount: 0, missing: 0 });
    const g = byVendor.get(key);
    g.count += 1;
    if (price === null || price === undefined) g.missing += 1;
    else g.amount += Number(price);
  }

  const direct = [];
  const self = { name: selfName, count: 0, amount: 0, missing: 0, parts: [] };
  for (const g of byVendor.values()) {
    const acct = g.vendor ? acctById.get(g.vendor.id) : null;
    if (acct?.account_no) {
      direct.push({ ...g, account: acct });
    } else {
      self.count += g.count;
      self.amount += g.amount;
      self.missing += g.missing;
      self.parts.push(g);
    }
  }
  direct.sort((a, b) => b.amount - a.amount);
  self.parts.sort((a, b) => b.amount - a.amount);
  return { direct, self };
}

/** 匯款日期（每個付款對象分開記） */
export async function loadPayments(month) {
  const { data, error } = await supabase.from("dinner_billing_payments").select("*").eq("month", month);
  if (error) throw error;
  return new Map((data || []).map((r) => [r.payee, r]));
}

export async function savePayment(month, payee, amount, paidOn, who) {
  const { error } = await supabase
    .from("dinner_billing_payments")
    .upsert(
      { month, payee, amount, paid_on: paidOn || null, reported_by: who || "秋萍老師", updated_at: new Date().toISOString() },
      { onConflict: "month,payee" }
    );
  if (error) throw error;
}

/** 檢視帳號（總校主管）回報匯款日期：走後端，順便 LINE 通知主管 */
export async function reportPayment(month, payee, paidOn) {
  const base = import.meta.env.VITE_API_BASE_URL;
  if (!base) throw new Error("沒有設定後端網址。");
  const { data: { session } = {} } = await supabase.auth.getSession();
  const response = await fetch(`${base}/api/dinner/payment-report`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` },
    body: JSON.stringify({ month, payee, paid_on: paidOn || "" }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) throw new Error(data.message || "存檔失敗");
  return data;
}

/** 主管開關：總校主管能不能登入看月結 */
export async function bossAccess(enabled) {
  const base = import.meta.env.VITE_API_BASE_URL;
  if (!base) throw new Error("沒有設定後端網址。");
  const { data: { session } = {} } = await supabase.auth.getSession();
  const response = await fetch(`${base}/api/dinner/boss-access`, {
    method: enabled === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` },
    body: enabled === undefined ? undefined : JSON.stringify({ enabled }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) throw new Error(data.message || "讀取失敗");
  return data;
}

/** 店家查詢頁連結（主管管理） */
function newToken() {
  const a = new Uint8Array(18);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function vendorLinkUrl(token) {
  const base = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");
  return `${base}/dinner/vendor/${token}`;
}

export async function loadVendorLinks() {
  const { data, error } = await supabase.from("dinner_vendor_links").select("*");
  if (error) throw error;
  return Object.fromEntries((data || []).map((r) => [r.vendor_id, r]));
}

export async function ensureVendorLink(vendorId) {
  const { data } = await supabase.from("dinner_vendor_links").select("*").eq("vendor_id", vendorId).maybeSingle();
  if (data) return data;
  const row = { vendor_id: vendorId, token: newToken(), active: true };
  const { error } = await supabase.from("dinner_vendor_links").insert(row);
  if (error) throw error;
  return row;
}

export async function setVendorLinkActive(vendorId, active) {
  const { error } = await supabase.from("dinner_vendor_links").update({ active, updated_at: new Date().toISOString() }).eq("vendor_id", vendorId);
  if (error) throw error;
}

export async function regenerateVendorLink(vendorId) {
  const { error } = await supabase
    .from("dinner_vendor_links")
    .upsert({ vendor_id: vendorId, token: newToken(), active: true, updated_at: new Date().toISOString() }, { onConflict: "vendor_id" });
  if (error) throw error;
}

/** 老師自己訂的餐：老師私下付給主管，主管勾「已收」 */
export async function loadTeacherMealPayments(month) {
  const { data, error } = await supabase.from("dinner_teacher_meal_payments").select("*").eq("month", month);
  if (error) throw error;
  return new Map((data || []).map((r) => [r.teacher_id, r]));
}

export async function setTeacherMealPaid(month, teacherId, paid) {
  const { error } = await supabase
    .from("dinner_teacher_meal_payments")
    .upsert({ month, teacher_id: teacherId, paid_on: paid ? localDay() : null, updated_at: new Date().toISOString() }, { onConflict: "month,teacher_id" });
  if (error) throw error;
}

/** 老師分次付給主管的每一筆 */
export async function loadTeacherMealReceipts(month) {
  const { data, error } = await supabase.from("dinner_teacher_meal_receipts").select("*").eq("month", month).order("received_on").order("created_at");
  if (error) throw error;
  return data || [];
}

export async function addTeacherMealReceipt(month, teacherId, amount) {
  const { error } = await supabase.from("dinner_teacher_meal_receipts").insert({ month, teacher_id: teacherId, amount, received_on: localDay() });
  if (error) throw error;
}

export async function deleteTeacherMealReceipt(id) {
  const { error } = await supabase.from("dinner_teacher_meal_receipts").delete().eq("id", id);
  if (error) throw error;
}

/** 主管把合作店家的老師餐錢交給公司（可分次） */
export async function loadCompanyHandovers(month) {
  const { data, error } = await supabase.from("dinner_company_handovers").select("*").eq("month", month).order("handed_on").order("created_at");
  if (error) throw error;
  return data || [];
}

export async function addCompanyHandover(month, amount) {
  const { error } = await supabase.from("dinner_company_handovers").insert({ month, amount, handed_on: localDay() });
  if (error) throw error;
}

export async function deleteCompanyHandover(id) {
  const { error } = await supabase.from("dinner_company_handovers").delete().eq("id", id);
  if (error) throw error;
}

/** 月結一鍵推送給主管和總校主管 */
export async function uploadBillingExcel(month, buffer) {
  const path = `${month}/billing-${Date.now()}.xlsx`;
  const { error } = await supabase.storage.from("dinner-billing").upload(path, new Blob([buffer]), {
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    upsert: true,
  });
  if (error) throw new Error(`Excel 上傳失敗：${error.message}`);
  return path;
}

export async function pushBilling(month, filePath = null, fileName = null) {
  const base = import.meta.env.VITE_API_BASE_URL;
  if (!base) throw new Error("沒有設定後端網址，無法傳送 LINE。");
  const { data: { session } = {} } = await supabase.auth.getSession();
  const response = await fetch(`${base}/api/dinner/billing-push`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` },
    body: JSON.stringify({ month, file_path: filePath, file_name: fileName }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) throw new Error(data.message || "傳送失敗");
  return data;
}
