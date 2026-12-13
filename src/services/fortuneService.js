import { supabase } from "../lib/supabase";
import { fortuneStorageKey } from "../data/fortunes";

/* 今日運勢：抽過的紀錄存在資料庫，手機、電腦共用（只存「哪天抽過」，籤的內容由 id＋日期算出） */

function rememberLocal(personId, dateKey) {
  try {
    window.localStorage.setItem(fortuneStorageKey(personId, dateKey), "1");
  } catch {
    /* 記不住也沒關係 */
  }
}

export async function hasDrawnRemote(personId, dateKey) {
  if (!personId) return false;
  const { data, error } = await supabase
    .from("fortune_draws")
    .select("draw_date")
    .eq("teacher_id", personId)
    .eq("draw_date", dateKey)
    .maybeSingle();
  if (error) return false;
  if (data) rememberLocal(personId, dateKey);
  return Boolean(data);
}

export async function markDrawnRemote(personId, dateKey) {
  rememberLocal(personId, dateKey);
  if (!personId) return;
  await supabase.from("fortune_draws").upsert({ teacher_id: personId, draw_date: dateKey }, { onConflict: "teacher_id,draw_date", ignoreDuplicates: true });
}
