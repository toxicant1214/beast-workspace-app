// 教師工作自評：資料存取與計算（不計分，只算填寫進度）
import { supabase } from "../lib/supabase";
import { SELF_REVIEW_CATEGORIES, SELF_REVIEW_VERSION, allSelfReviewQuestions } from "../data/selfReviewQuestions";

const TABLE = "teacher_self_reviews";

/** 目前的學期：8 月～隔年 1 月是上學期，2～7 月是下學期 */
export function currentSelfReviewPeriod(date = new Date()) {
  const m = date.getMonth() + 1;
  const y = date.getFullYear();
  if (m >= 8 || m === 1) {
    const startYear = m === 1 ? y - 1 : y;
    return { key: `${startYear}-fall`, label: `${startYear - 1911} 學年度上學期` };
  }
  return { key: `${y}-spring`, label: `${y - 1912} 學年度下學期` };
}

export async function loadMyReview(teacherId, periodKey) {
  const { data, error } = await supabase.from(TABLE).select("*").eq("teacher_id", teacherId).eq("period_key", periodKey).maybeSingle();
  if (error) throw error;
  return data;
}

export async function saveDraft({ id, teacherId, period, roleLabel, answers }) {
  const payload = {
    answers: sanitizeAnswers(answers),
    form_version: SELF_REVIEW_VERSION,
    role_label: roleLabel || null,
    period_label: period.label,
    updated_at: new Date().toISOString(),
  };
  if (id) {
    const { data, error } = await supabase.from(TABLE).update(payload).eq("id", id).select().single();
    if (error) throw error;
    return data;
  }
  const { data, error } = await supabase
    .from(TABLE)
    .insert({ ...payload, teacher_id: teacherId, period_key: period.key, status: "draft" })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function submitReview(id, answers) {
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from(TABLE)
    .update({ answers: sanitizeAnswers(answers), status: "submitted", submitted_at: now, updated_at: now })
    .eq("id", id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

/** 主管：某學期全部老師的自評 */
export async function loadAllReviews(periodKey) {
  const [reviews, teachers, classes] = await Promise.all([
    supabase.from(TABLE).select("*").eq("period_key", periodKey),
    supabase.from("teachers").select("id, chinese_name, english_name, role, status").eq("status", "active").order("chinese_name"),
    supabase.from("class_teachers").select("teacher_id, classes ( class_name )"),
  ]);
  if (reviews.error) throw reviews.error;
  if (teachers.error) throw teachers.error;
  const classMap = {};
  for (const r of classes.data || []) {
    if (!r.classes?.class_name) continue;
    (classMap[r.teacher_id] ||= []).push(r.classes.class_name);
  }
  return {
    reviews: reviews.data || [],
    teachers: (teachers.data || []).filter((t) => t.role !== "admin"),
    classMap,
  };
}

export async function unlockReview(id) {
  const { error } = await supabase.from(TABLE).update({ status: "draft", submitted_at: null, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
}

export async function loadTeacherClasses(teacherId) {
  const { data, error } = await supabase.from("class_teachers").select("classes ( class_name )").eq("teacher_id", teacherId);
  if (error) return [];
  return (data || []).map((r) => r.classes?.class_name).filter(Boolean);
}

// ---------------------------------------------------------
// 答案：{ [qid]: { v?, vs?, n?, t?, f?: { [optionValue]: text } } }
// ---------------------------------------------------------

const QUESTIONS = allSelfReviewQuestions();
const QMAP = Object.fromEntries(QUESTIONS.map((q) => [q.id, q]));

export const isRequired = (q) => q.required !== false;

/** 只留下目前還適用的答案：沒選到的選項的補充說明、不存在的選項都拿掉 */
export function sanitizeAnswers(answers) {
  const out = {};
  for (const [qid, a] of Object.entries(answers || {})) {
    const q = QMAP[qid];
    if (!q || !a) continue;
    const opts = new Map((q.options || []).map((op) => [op.v, op]));
    if (q.type === "single") {
      if (!opts.has(a.v)) continue;
      const entry = { v: a.v };
      const op = opts.get(a.v);
      if (op.follow && a.f?.[a.v]) entry.f = { [a.v]: a.f[a.v] };
      out[qid] = entry;
    } else if (q.type === "multi") {
      const vs = (a.vs || []).filter((v) => opts.has(v));
      if (!vs.length) continue;
      const entry = { vs };
      const f = {};
      for (const v of vs) if (opts.get(v).follow && a.f?.[v]) f[v] = a.f[v];
      if (Object.keys(f).length) entry.f = f;
      out[qid] = entry;
    } else if (q.type === "number") {
      if (a.n === "" || a.n === null || a.n === undefined || Number.isNaN(Number(a.n))) continue;
      out[qid] = { n: Number(a.n) };
    } else if (q.type === "text") {
      if (!String(a.t || "").trim()) continue;
      out[qid] = { t: String(a.t) };
    }
  }
  return out;
}

/** 這題是否填完（必填題才算進度） */
export function isAnswered(q, a) {
  if (!a) return false;
  const opts = new Map((q.options || []).map((op) => [op.v, op]));
  const followOk = (v) => !opts.get(v)?.follow || String(a.f?.[v] || "").trim().length > 0;
  if (q.type === "single") return opts.has(a.v) && followOk(a.v);
  if (q.type === "multi") {
    const vs = (a.vs || []).filter((v) => opts.has(v));
    return vs.length > 0 && vs.every(followOk);
  }
  if (q.type === "number") return a.n !== "" && a.n !== null && a.n !== undefined && !Number.isNaN(Number(a.n));
  if (q.type === "text") return String(a.t || "").trim().length > 0;
  return false;
}

/** 填寫進度（只代表表單完成度） */
export function progressOf(answers, questions) {
  const req = questions.filter(isRequired);
  const done = req.filter((q) => isAnswered(q, answers?.[q.id])).length;
  return { done, total: req.length, pct: req.length ? Math.round((done / req.length) * 100) : 100 };
}

export function categoryQuestions(cat) {
  return cat.subs.flatMap((s) => s.questions);
}

export function overallProgress(answers) {
  return progressOf(answers, QUESTIONS);
}

export { SELF_REVIEW_CATEGORIES, QUESTIONS as SELF_REVIEW_QUESTIONS };

/** 主管刪除自己的測試自評（資料庫只允許主管刪） */
export async function deleteMyTestReview(teacherId, periodKey) {
  const { error } = await supabase
    .from(TABLE)
    .delete()
    .eq("teacher_id", teacherId)
    .eq("period_key", periodKey);
  if (error) throw error;
}
