// 問班紀錄：來之前（預約）→ 來的時候（介紹網頁）→ 離開後（追蹤），共用同一筆
import { supabase } from "../lib/supabase";
import careList from "./inquiryCares.json";

export const GRADES = ["幼兒園", "一年級", "二年級", "三年級", "四年級", "五年級", "六年級"];

export const STATUSES = [
  { key: "booked", label: "已預約", tone: "blue" },
  { key: "visited", label: "已面談", tone: "amber" },
  { key: "considering", label: "考慮中", tone: "amber" },
  { key: "enrolled", label: "已報名", tone: "green" },
  { key: "declined", label: "未報名", tone: "gray" },
];
export const statusOf = (key) => STATUSES.find((s) => s.key === key) || STATUSES[0];
export const isClosed = (row) => row.status === "enrolled" || row.status === "declined";

// 「最在意什麼」的選項放在 inquiryCares.json，和介紹網頁（public/intro/index.html 的 CATS、OLD）一致。
// 紀錄只存代碼：文字可以改，代碼不要改名或刪除；停用的選項移到 legacy
export const CARE_CATEGORIES = careList.categories.map(({ label, items }) => ({
  label,
  items: [...items, ...careList.legacy.filter((x) => x.category === label).map((x) => ({ ...x, legacy: true }))],
}));
export const CARES = Object.fromEntries(CARE_CATEGORIES.flatMap((c) => c.items.map((x) => [x.key, x.label])));
// key 和介紹網頁的 C 一致，改名時兩邊要一起改
export const COURSES = {
  homework: "安親課業",
  english: "全外師美語",
  reading: "閱讀悅好",
  logic: "邏輯數學",
  go: "圍棋",
  coding: "程式與 AI 創作",
  character: "品格與專注力",
  prep: "小一先修",
  camp: "寒暑假營隊",
};

export const newChild = (grade, school = "") => ({
  id: crypto.randomUUID(), name: "", school, grade, cares: [], courses: [],
});

export const emptyInquiry = () => ({
  parent_phone: "", children: [], status: "booked", visit_at: null,
  next_contact_on: null, concerns: "", note: "",
});

const FIELDS = Object.keys(emptyInquiry());
const strings = (list) => (Array.isArray(list) ? list.filter((x) => typeof x === "string") : []);
const text = (value, fallback = "") => (typeof value === "string" ? value : fallback);

// 介紹網頁會略過它不認得的代碼，存回時要補回來，才不會弄丟
const unknownKeys = (list, options) => strings(list).filter((key) => !(key in options));

/** 把介紹網頁送回來的孩子併進紀錄。base 固定用打開網頁當下的孩子；網頁上新增的 id 是 null，
 *  用 key 認人，newIds 記住 key 對應的新 id，才不會每次都多一位。網頁上移除的孩子不自動刪，由老師在紀錄裡移除。 */
export function mergeIntroChildren(base, incoming, newIds) {
  const merged = base.map((child) => ({ ...child }));
  (Array.isArray(incoming) ? incoming : []).forEach((item) => {
    if (!item || !Number.isInteger(item.grade) || item.grade < 0 || item.grade > 6) return;
    const next = {
      name: text(item.name), school: text(item.school), grade: item.grade,
      cares: strings(item.cares), courses: strings(item.courses),
    };
    const index = item.id ? merged.findIndex((child) => child.id === item.id) : -1;
    if (index >= 0) {
      const old = base[index];
      merged[index] = {
        ...merged[index], ...next,
        cares: [...new Set([...next.cares, ...unknownKeys(old.cares, CARES)])],
        courses: [...new Set([...next.courses, ...unknownKeys(old.courses, COURSES)])],
      };
    } else if (!item.id && item.key) {
      newIds[item.key] ||= crypto.randomUUID();
      merged.push({ id: newIds[item.key], ...next });
    }
  });
  return merged.sort((a, b) => a.grade - b.grade);
}

export async function loadInquiries() {
  const { data, error } = await supabase
    .from("inquiries").select("*").order("created_at", { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function loadSchoolNames() {
  const { data } = await supabase
    .from("calendar_schools").select("name").eq("is_active", true).order("sort_order");
  return (data || []).map((s) => (/國小|小學|幼兒園$/.test(s.name) ? s.name : `${s.name}國小`));
}

/** 有 id 就更新；updated_at 對不上代表別人剛改過，不覆蓋。 */
export async function saveInquiry(form) {
  const values = Object.fromEntries(FIELDS.map((key) => [key, form[key]]));
  const table = supabase.from("inquiries");
  const { data, error } = form.id
    ? await table.update(values).eq("id", form.id).eq("updated_at", form.updated_at).select().maybeSingle()
    : await table.insert(values).select().single();
  if (error) throw error;
  if (!data) throw new Error("這筆剛被別人改過，請關掉重新打開再改");
  return data;
}

/** 學生名單裡同名或同電話的人（含接送專用、已退班），sameName 的排前面。 */
export async function findStudentMatches(name, phone) {
  const digits = (value) => String(value || "").replace(/\D/g, "");
  const [students, joins] = await Promise.all([
    supabase.from("students").select("id, student_no, chinese_name, school, current_grade, student_status, record_scope, primary_parent_phone, secondary_parent_phone"),
    supabase.from("class_students").select("student_id, classes ( class_name )").eq("status", "ACTIVE"),
  ]);
  if (students.error) throw students.error;
  if (joins.error) throw joins.error;
  const wanted = digits(phone);
  return (students.data || [])
    .map((s) => ({
      ...s,
      sameName: s.chinese_name.trim() === name.trim(),
      samePhone: wanted.length >= 8 && [s.primary_parent_phone, s.secondary_parent_phone].some((p) => digits(p) === wanted),
      className: joins.data.find((j) => j.student_id === s.id)?.classes?.class_name || "",
    }))
    .filter((s) => s.sameName || s.samePhone)
    .sort((a, b) => b.sameName - a.sameName);
}

/** 把問班紀錄裡的孩子連到學生名單的學生。先讀最新的一筆再改，不蓋掉別人的修改。 */
export async function linkInquiryStudent(inquiryId, childId, studentId) {
  const { data, error } = await supabase.from("inquiries").select("*").eq("id", inquiryId).single();
  if (error) throw error;
  return saveInquiry({
    ...data,
    children: data.children.map((c) => (c.id === childId ? { ...c, student_id: studentId } : c)),
  });
}

export async function deleteInquiry(id) {
  const { error } = await supabase.from("inquiries").delete().eq("id", id);
  if (error) throw error;
}
