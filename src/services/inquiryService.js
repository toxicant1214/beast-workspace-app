// 問班紀錄：來之前（預約）→ 來的時候（介紹網頁）→ 離開後（追蹤），共用同一筆
import { supabase } from "../lib/supabase";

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

// key 和介紹網頁（public/intro/index.html 的 CARES、C）一致，改名時兩邊要一起改
export const CARES = {
  hw: "功課能不能寫完",
  en: "英文敢不敢開口",
  read: "願不願意閱讀、表達",
  think: "遇到要想的題目就卡住",
  explore: "想多嘗試不同才藝",
  care: "下班晚，需要安心照顧",
};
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
      merged[index] = { ...merged[index], ...next };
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

export async function deleteInquiry(id) {
  const { error } = await supabase.from("inquiries").delete().eq("id", id);
  if (error) throw error;
}
