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
