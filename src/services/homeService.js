// 首頁「今天要做什麼」用的資料
import { supabase } from "../lib/supabase";
import { getTeacherDirectory } from "./leaveWorkflowService";

export function localDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDaysKey(key, days) {
  const [y, m, d] = key.split("-").map(Number);
  return localDateKey(new Date(y, m - 1, d + days, 12));
}

function personName(person) {
  return person?.chinese_name || person?.english_name || person?.name || "";
}

/** 主管：待處理數字 */
export async function loadAdminPending() {
  const nowIso = new Date().toISOString();

  const [assignResult, leaveResult, todoResult] = await Promise.all([
    supabase
      .from("teacher_assignments")
      .select("id, deadline, status, teacher_assignment_members ( teacher_completed, admin_confirmed )")
      .eq("status", "active"),
    supabase
      .from("leave_requests")
      .select("id, submitted_at, approved_at, status")
      .eq("status", "in_progress"),
    supabase.from("todo_items").select("id").eq("is_done", false),
  ]);

  if (assignResult.error) throw assignResult.error;
  if (leaveResult.error) throw leaveResult.error;
  if (todoResult.error) throw todoResult.error;

  let waitingConfirm = 0;
  let overdue = 0;

  (assignResult.data || []).forEach((assignment) => {
    const members = assignment.teacher_assignment_members || [];
    waitingConfirm += members.filter((m) => m.teacher_completed && !m.admin_confirmed).length;
    if (
      assignment.deadline &&
      assignment.deadline < nowIso &&
      members.some((m) => !m.teacher_completed)
    ) {
      overdue += 1;
    }
  });

  return {
    waitingConfirm,
    overdue,
    leaveToApprove: (leaveResult.data || []).filter((r) => r.submitted_at && !r.approved_at).length,
    todos: (todoResult.data || []).length,
  };
}

/** 今天的請假與代班（請假流程裡的請假單） */
export async function loadTodayLeaves(todayKey) {
  const [{ data, error }, directory] = await Promise.all([
    supabase
      .from("leave_requests")
      .select(
        "id, teacher_id, status, start_date, end_date, leave_types ( name ), leave_request_items ( item_date, substitute_teacher_id, substitute_external_id, substitute_name, substitute_external:substitute_external_id ( name ) )"
      )
      .neq("status", "cancelled")
      .lte("start_date", todayKey)
      .gte("end_date", todayKey),
    getTeacherDirectory().catch(() => []),
  ]);
  if (error) throw error;

  const byId = new Map((directory || []).map((t) => [String(t.id), t]));

  return (data || []).map((request) => {
    const items = (request.leave_request_items || []).filter((i) => i.item_date === todayKey);
    const subs = [];
    items.forEach((item) => {
      const name =
        personName(byId.get(String(item.substitute_teacher_id))) ||
        personName(item.substitute_external) ||
        (item.substitute_name || "").trim();
      if (name && !subs.includes(name)) subs.push(name);
    });
    return {
      id: request.id,
      teacherId: request.teacher_id,
      teacherName: personName(byId.get(String(request.teacher_id))) || "老師",
      leaveType: request.leave_types?.name || "請假",
      substitutes: subs,
      uncovered: items.filter(
        (i) => !i.substitute_teacher_id && !i.substitute_external_id && !(i.substitute_name || "").trim()
      ).length,
    };
  });
}

/** 接下來幾天的行事曆 */
export async function loadUpcoming(todayKey, days = 7) {
  const endKey = addDaysKey(todayKey, days - 1);

  const [eventResult, overrideResult] = await Promise.all([
    supabase
      .from("calendar_school_events")
      .select("id, start_date, end_date, title, category")
      .lte("start_date", endKey)
      .order("start_date", { ascending: true }),
    supabase
      .from("calendar_day_overrides")
      .select("id, override_date, override_type, title")
      .gte("override_date", todayKey)
      .lte("override_date", endKey),
  ]);
  if (eventResult.error) throw eventResult.error;
  if (overrideResult.error) throw overrideResult.error;

  const overrides = overrideResult.data || [];
  const offTitles = new Set(overrides.map((o) => `${o.override_date}|${o.title}`));

  const items = [];
  overrides.forEach((o) => {
    if (o.override_type === "HOLIDAY" || o.override_type === "CLASSROOM_CLOSED") {
      items.push({ id: o.id, date: o.override_date, title: o.title || "放假", isOff: true });
    }
  });

  (eventResult.data || []).forEach((event) => {
    const end = event.end_date || event.start_date;
    if (end < todayKey) return;
    // 一整個月的長期事項（例如繳交教案）不放首頁，避免洗版
    const spanDays =
      (new Date(`${end}T12:00:00`) - new Date(`${event.start_date}T12:00:00`)) / 86400000;
    if (spanDays >= 14) return;
    const date = event.start_date < todayKey ? todayKey : event.start_date;
    if (offTitles.has(`${date}|${event.title}`)) return;
    items.push({
      id: event.id,
      date,
      title: event.title || "行事項目",
      category: event.category,
      endDate: end !== event.start_date ? end : "",
      ongoing: event.start_date < todayKey,
    });
  });

  return items.sort((a, b) => a.date.localeCompare(b.date) || (b.isOff ? 1 : 0) - (a.isOff ? 1 : 0));
}

/** 老師：我還沒完成的任務 */
export async function loadMyTasks(teacherId) {
  const { data, error } = await supabase
    .from("teacher_assignment_members")
    .select("id, teacher_completed, teacher_assignments ( id, title, deadline, status, priority )")
    .eq("teacher_id", teacherId)
    .eq("teacher_completed", false);
  if (error) throw error;

  return (data || [])
    .map((row) => ({ id: row.id, ...(row.teacher_assignments || {}) }))
    .filter((task) => task.status === "active")
    .sort((a, b) => String(a.deadline || "9999").localeCompare(String(b.deadline || "9999")));
}

/** 老師：今天我要代誰的班 */
export async function loadMySubstitutes(teacherId, todayKey) {
  const [{ data, error }, directory] = await Promise.all([
    supabase
      .from("leave_request_items")
      .select("id, item_date, start_time, end_time, title, leave_requests ( teacher_id, status, approved_at )")
      .eq("substitute_teacher_id", teacherId)
      .eq("item_date", todayKey),
    getTeacherDirectory().catch(() => []),
  ]);
  if (error) throw error;
  const byId = new Map((directory || []).map((t) => [String(t.id), t]));

  return (data || [])
    .filter((item) => item.leave_requests && item.leave_requests.status !== "cancelled")
    .map((item) => ({
      id: item.id,
      time: [item.start_time, item.end_time]
        .filter(Boolean)
        .map((t) => String(t).slice(0, 5))
        .join("–"),
      title: item.title || "代班",
      forName: personName(byId.get(String(item.leave_requests.teacher_id))),
    }))
    .sort((a, b) => a.time.localeCompare(b.time));
}
