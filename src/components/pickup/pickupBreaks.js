// 寒暑假：不在任何學期（行事曆「學期設定」）裡的上課日，接送就不排
import { supabase } from "../../lib/supabase";

export async function loadSemesterRanges() {
  const { data, error } = await supabase.from("calendar_semesters").select("start_date, end_date");
  if (error) throw error;
  return data || [];
}

/** 這天不在任何學期裡 → 回傳「寒假」或「暑假」；在學期中或還沒讀到學期 → null */
export function breakName(dateKey, semesters) {
  if (!dateKey || !semesters?.length) return null;
  if (semesters.some((s) => s.start_date <= dateKey && dateKey <= s.end_date)) return null;
  const m = Number(String(dateKey).slice(5, 7));
  return m >= 6 && m <= 9 ? "暑假" : "寒假";
}

/* ---------- 接送照日期算（新增／退班有生效日） ---------- */
// 讀學生時用：在學的，或已退班但有「接到哪天」的（回顧以前的月份）
export const PICKUP_STUDENT_OR = "student_status.eq.ACTIVE,pickup_until.not.is.null";
export const PICKUP_STUDENT_COLS = "student_status, pickup_from, pickup_until";

/** 這天要不要把這個孩子算進接送 */
export function inPickupWindow(student, dateKey) {
  if (!student) return false;
  if (student.pickup_from && dateKey < student.pickup_from) return false;
  if (student.pickup_until && dateKey > student.pickup_until) return false;
  if (student.student_status && student.student_status !== "ACTIVE" && !student.pickup_until) return false;
  return true;
}

/** 這個月有沒有任何一天在接送名單裡 */
export function inPickupMonth(student, firstKey, lastKey) {
  if (!student) return false;
  if (student.pickup_from && student.pickup_from > lastKey) return false;
  if (student.pickup_until && student.pickup_until < firstKey) return false;
  if (student.student_status && student.student_status !== "ACTIVE" && !student.pickup_until) return false;
  return true;
}
