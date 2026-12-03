// 手機版／首頁：今天的清潔工作
import { supabase } from "../lib/supabase";
import { addDaysKey } from "./homeService";

function teacherName(t) {
  return t?.chinese_name || t?.english_name || "";
}

/** 從 startKey 起 days 天的清潔工作，依日期分組 */
export async function loadCleaningDays(startKey, days = 14) {
  const endKey = addDaysKey(startKey, days - 1);
  const [tasksResult, itemsResult, teachersResult] = await Promise.all([
    supabase
      .from("cleaning_tasks")
      .select("id, task_date, teacher_id, cleaning_item_id")
      .gte("task_date", startKey)
      .lte("task_date", endKey)
      .order("task_date", { ascending: true }),
    supabase.from("cleaning_items").select("id, name"),
    supabase.from("cleaning_teacher_directory").select("id, chinese_name, english_name"),
  ]);
  if (tasksResult.error) throw tasksResult.error;
  if (itemsResult.error) throw itemsResult.error;
  if (teachersResult.error) throw teachersResult.error;

  const itemMap = new Map((itemsResult.data || []).map((i) => [i.id, i.name]));
  const teacherMap = new Map((teachersResult.data || []).map((t) => [t.id, teacherName(t)]));

  const byDate = new Map();
  for (const task of tasksResult.data || []) {
    if (!byDate.has(task.task_date)) byDate.set(task.task_date, []);
    byDate.get(task.task_date).push({
      id: task.id,
      teacherId: task.teacher_id,
      teacherName: teacherMap.get(task.teacher_id) || "",
      itemName: itemMap.get(task.cleaning_item_id) || "清潔",
    });
  }
  return byDate;
}
