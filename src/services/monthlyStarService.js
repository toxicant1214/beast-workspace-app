import { supabase } from "../lib/supabase";
import { getTeacherDirectory } from "./leaveWorkflowService";

const BUCKET = "monthly-star";

export function monthKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function monthRange(month) {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  return { start: `${month}-01`, end: `${month}-${String(last).padStart(2, "0")}` };
}

export async function loadMonthContext(month) {
  const { start, end } = monthRange(month);

  const [classResult, linkResult, entryResult, templateResult, deadlineResult, directory, lockResult] =
    await Promise.all([
      supabase
        .from("classes")
        .select("id, class_name, start_date, end_date, is_active, course_type")
        .eq("course_type", "AFTER_SCHOOL")
        .order("class_name", { ascending: true }),
      supabase.from("class_teachers").select("class_id, teacher_id, is_primary"),
      supabase.from("monthly_star_entries").select("*").eq("month", month),
      supabase
        .from("monthly_star_templates")
        .select("*")
        .eq("is_active", true)
        .order("updated_at", { ascending: false })
        .limit(1),
      supabase
        .from("calendar_school_events")
        .select("start_date, end_date, title")
        .ilike("title", "%每月一星%")
        .gte("start_date", start)
        .lte("start_date", end)
        .order("start_date", { ascending: true }),
      getTeacherDirectory().catch(() => []),
      supabase.from("monthly_star_locks").select("month, locked_at").eq("month", month).maybeSingle(),
    ]);

  for (const result of [classResult, linkResult, entryResult, templateResult, deadlineResult]) {
    if (result.error) throw result.error;
  }

  const classes = (classResult.data || []).filter(
    (item) =>
      item.is_active !== false &&
      (!item.start_date || item.start_date <= end) &&
      (!item.end_date || item.end_date >= start)
  );

  const nameById = new Map((directory || []).map((t) => [String(t.id), t.chinese_name || t.english_name]));
  const teachersByClass = {};
  (linkResult.data || []).forEach((link) => {
    if (!teachersByClass[link.class_id]) teachersByClass[link.class_id] = [];
    teachersByClass[link.class_id].push({
      id: link.teacher_id,
      name: nameById.get(String(link.teacher_id)) || "",
      isPrimary: link.is_primary,
    });
  });

  return {
    classes,
    teachersByClass,
    entries: entryResult.data || [],
    template: (templateResult.data || [])[0] || null,
    deadline: (() => {
      // 以「每月一星填寫」為截止日，不要抓到「頒獎」
      const rows = (deadlineResult.data || []).filter((r) => !String(r.title || "").includes("頒獎"));
      const pick = rows.find((r) => String(r.title || "").includes("填寫")) || rows[0];
      return pick ? pick.end_date || pick.start_date || "" : "";
    })(),
    locked: Boolean(lockResult?.data),
    lockedAt: lockResult?.data?.locked_at || "",
  };
}

export async function loadClassStudents(classId) {
  const today = new Date();
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(
    today.getDate()
  ).padStart(2, "0")}`;

  const { data, error } = await supabase
    .from("class_students")
    .select("student_id, joined_at, left_at, students ( id, chinese_name, english_name )")
    .eq("class_id", classId);
  if (error) throw error;

  const seen = new Set();
  return (data || [])
    .filter((row) => (!row.left_at || row.left_at >= todayKey) && row.students)
    .filter((row) => {
      if (seen.has(row.student_id)) return false;
      seen.add(row.student_id);
      return true;
    })
    .map((row) => ({
      id: row.student_id,
      name: row.students.chinese_name || row.students.english_name || "未命名學生",
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "zh-Hant"));
}

const urlCache = new Map();

export async function signedUrl(path) {
  if (!path) return "";
  const cached = urlCache.get(path);
  if (cached && cached.expires > Date.now()) return cached.url;
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600);
  if (error) throw error;
  urlCache.set(path, { url: data.signedUrl, expires: Date.now() + 50 * 60 * 1000 });
  return data.signedUrl;
}

export async function uploadToStar(folder, blob, ext = "jpg") {
  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, {
    contentType: blob.type || "image/jpeg",
    upsert: false,
  });
  if (error) throw error;
  return path;
}

export async function saveEntry(entry) {
  const payload = {
    month: entry.month,
    class_id: entry.class_id,
    teacher_id: entry.teacher_id || null,
    student_id: entry.student_id || null,
    student_name: entry.student_name,
    comment: entry.comment || "",
    photo_path: entry.photo_path || null,
    photo_transform: entry.photo_transform || { x: 0, y: 0, scale: 1 },
    updated_at: new Date().toISOString(),
  };
  // 主管要求修改後，老師重新送出 → 標成「已修改」
  if (entry.markRevised) {
    payload.review_status = "revised";
    payload.revised_at = new Date().toISOString();
  }

  // 已經有資料就用 update（月份鎖定後，被退回的那一筆只能用 update 修改）
  const query = entry.id
    ? supabase.from("monthly_star_entries").update(payload).eq("id", entry.id)
    : supabase.from("monthly_star_entries").upsert(payload, { onConflict: "month,class_id" });
  const { data, error } = await query.select().single();
  if (error) throw error;
  return data;
}

/** 刪除一筆（連照片檔一起刪），只有主管可以 */
export async function deleteEntry(entry) {
  const { error } = await supabase.from("monthly_star_entries").delete().eq("id", entry.id);
  if (error) throw error;
  if (entry.photo_path) {
    await supabase.storage.from(BUCKET).remove([entry.photo_path]).catch(() => {});
  }
}

export async function saveTemplate(template) {
  const payload = {
    name: template.name || "每月一星",
    background_path: template.background_path || null,
    layout: template.layout || {},
    is_active: true,
    updated_at: new Date().toISOString(),
  };

  if (template.id) {
    const { data, error } = await supabase
      .from("monthly_star_templates")
      .update(payload)
      .eq("id", template.id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  const { data, error } = await supabase.from("monthly_star_templates").insert(payload).select().single();
  if (error) throw error;
  return data;
}


/** 鎖定／解除鎖定這個月（只有主管）：鎖定後老師只能看不能改 */
export async function setMonthLocked(month, locked) {
  if (locked) {
    const { data: { user } = {} } = await supabase.auth.getUser();
    const { error } = await supabase
      .from("monthly_star_locks")
      .upsert({ month, locked_at: new Date().toISOString(), locked_by: user?.id || null });
    if (error) throw error;
  } else {
    const { error } = await supabase.from("monthly_star_locks").delete().eq("month", month);
    if (error) throw error;
  }
}

/** 主管：請老師修改（後端會改狀態並用 LINE 通知那班老師） */
export async function requestRevision(entryId, note) {
  const base = import.meta.env.VITE_API_BASE_URL;
  if (!base) throw new Error("沒有設定後端網址，無法傳送 LINE。");
  const { data: { session } = {} } = await supabase.auth.getSession();
  const response = await fetch(`${base}/api/monthly-star/request-revision`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session?.access_token || ""}`,
    },
    body: JSON.stringify({ entry_id: entryId, note }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) throw new Error(data.message || "傳送失敗");
  return data;
}
