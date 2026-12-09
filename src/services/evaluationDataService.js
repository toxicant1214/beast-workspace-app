import { supabase } from "../lib/supabase";
import { computeAdminCooperation } from "./evaluationService";

// =========================================================
// BEAST Workspace｜教師考核 v3
// 考核年度 = 下學期 + 上學期（例：2026 = 114 下 + 115 上）
// 每個年度一份設定（evaluation_settings key = "year:2026"），可結算封存
// =========================================================

const SETTINGS = "evaluation_settings";

// ---------------------------------------------------------
// 年度與學期
// ---------------------------------------------------------

export function currentEvaluationYear(now = new Date()) {
  return now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
}

export function evaluationYearInfo(year) {
  const roc = year - 1911;
  return {
    year,
    label: `${year} 考核年度`,
    semesters: `${roc - 1} 下＋${roc} 上`,
    range: { from: `${year}-02-01`, to: `${year + 1}-01-31` },
    spring: { key: "spring", label: `${roc - 1} 下`, from: `${year}-02-01`, to: `${year}-07-31`, academicYear: String(roc - 1), term: "下" },
    fall: { key: "fall", label: `${roc} 上`, from: `${year}-08-01`, to: `${year + 1}-01-31`, academicYear: String(roc), term: "上" },
  };
}

/** 系統從 2026 年度（115 上）開始；之後每年 2/1 自動多一個年度 */
export const FIRST_EVALUATION_YEAR = 2026;

export function availableEvaluationYears(now = new Date()) {
  const last = Math.max(FIRST_EVALUATION_YEAR, currentEvaluationYear(now));
  const years = [];
  for (let y = last; y >= FIRST_EVALUATION_YEAR; y -= 1) years.push(y);
  return years;
}

// ---------------------------------------------------------
// 年度設定
// ---------------------------------------------------------

// ---------------------------------------------------------
// 請假（手動登記）：settings.leaveLog = [{ id, teacherId, from, to, type, hours, lastMinute, note }]
// 出勤 = 100 －（請假天數 × 假別比重）－ 臨時請假／遲到次數 × attendancePenalty
// ---------------------------------------------------------
export const LEAVE_TYPES = ["事假", "病假", "特休", "其他"];
/** 只記錄、一律不扣分：婚喪公假，以及跟性別、懷孕、育兒有關的假 */
export const PROTECTED_LEAVE_TYPES = ["婚假", "喪假", "公假", "生理假", "產假", "安胎假", "陪產檢及陪產假", "育嬰留停", "家庭照顧假"];
export const DEFAULT_LEAVE_WEIGHTS = { 事假: 3, 病假: 1, 特休: 1, 其他: 1 };

export function leaveWeight(settings, type) {
  if (PROTECTED_LEAVE_TYPES.includes(type)) return 0;
  return Number(settings.leaveWeights?.[type] ?? DEFAULT_LEAVE_WEIGHTS[type] ?? 0);
}

// ---------------------------------------------------------
// 遲到：上傳打卡檔 → 每天第一次上班打卡 vs 該老師星期幾的上班時間
// settings.workSchedule = { [tid]: { 1:"12:00", …, 5:"11:00" } }
// settings.punches = { [tid]: { "2026-09-01": "11:48" } }、lateExempt = { [tid]: { date: true } }
// ---------------------------------------------------------
/** 遲到分級：晚到幾分鐘以內扣幾分（最後一級 upTo 留空＝以上） */
export const DEFAULT_LATE_TIERS = [
  { upTo: 15, points: 1 },
  { upTo: 30, points: 2 },
  { upTo: 60, points: 3 },
  { upTo: "", points: 5 },
];

export function latePoints(minutes, settings) {
  const tiers = settings.lateTiers?.length ? settings.lateTiers : DEFAULT_LATE_TIERS;
  for (const t of tiers) {
    if (t.upTo === "" || t.upTo === null || t.upTo === undefined || minutes <= Number(t.upTo)) return Number(t.points) || 0;
  }
  return Number(tiers[tiers.length - 1]?.points) || 0;
}

const toMin = (t) => {
  const [h, m] = String(t || "").split(":").map(Number);
  return Number.isNaN(h) ? null : h * 60 + (m || 0);
};

/** 寒暑假：營隊期間＋自訂期間，不算遲到 */
export function noLateRanges(settings, sources) {
  const list = (settings.noLateRanges || []).filter((x) => x.from && x.to);
  for (const c of sources?.camps || []) {
    if (c.start_date && c.end_date) list.push({ name: c.name, from: c.start_date, to: c.end_date, camp: true });
  }
  return list;
}

export function lateList(teacherId, range, settings, sources) {
  const skip = noLateRanges(settings, sources);
  const out = [];
  // ---- 未打卡：那天有人打卡（代表有上班）、這位老師沒打卡、也沒請假 ----
  const own = settings.punches?.[teacherId] || {};
  const ownDates = Object.keys(own).sort();
  const sched0 = settings.workSchedule?.[teacherId] || {};
  if (ownDates.length) {
    const firstDay = ownDates[0];
    const workDays = new Set();
    for (const [tid, days] of Object.entries(settings.punches || {})) {
      if (tid === teacherId) continue;
      for (const d of Object.keys(days)) workDays.add(d);
    }
    const leaves = (settings.leaveLog || []).filter((l) => l.teacherId === teacherId);
    const exempt0 = settings.lateExempt?.[teacherId] || {};
    for (const date of workDays) {
      if (!inRange(date, range) || date < firstDay || own[date]) continue;
      const wd = new Date(`${date}T00:00:00`).getDay() || 7;
      if (wd > 5 || !sched0[wd]) continue;
      if (skip.some((x) => date >= x.from && date <= x.to)) continue;
      if (leaves.some((l) => date >= l.from && date <= (l.to || l.from))) continue;
      out.push({ date, time: null, start: sched0[wd], minutes: null, missing: true, points: Number(settings.missingPunchPoints ?? 2), exempt: Boolean(exempt0[date]) });
    }
  }
  const sched = settings.workSchedule?.[teacherId] || {};
  const punches = settings.punches?.[teacherId] || {};
  const exempt = settings.lateExempt?.[teacherId] || {};
  const grace = Number(settings.lateGrace ?? 0);
  for (const [date, time] of Object.entries(punches)) {
    if (!inRange(date, range)) continue;
    const wd = new Date(`${date}T00:00:00`).getDay() || 7;
    if (wd > 5) continue; // 週六、週日不算遲到
    if (skip.some((x) => date >= x.from && date <= x.to)) continue; // 寒暑假不算
    const start = toMin(sched[wd]);
    const arrive = toMin(time);
    if (start === null || arrive === null) continue;
    const minutes = arrive - start;
    if (minutes > grace) out.push({ date, time, start: sched[wd], minutes, points: latePoints(minutes, settings), exempt: Boolean(exempt[date]) });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** 解析打卡檔的一列：上班打卡可能有好幾個時間，取最早的 */
export function firstPunch(cell) {
  const times = String(cell || "")
    .split(/[,，\s]+/)
    .map((x) => x.trim())
    .filter((x) => /^\d{1,2}:\d{2}/.test(x))
    .map((x) => x.slice(0, 5).padStart(5, "0"));
  return times.length ? times.sort()[0] : null;
}

export const DEFAULT_INSPECTION_ITEMS = {
  hw: [
    { id: "hw1", name: "進度未達標", points: 10 },
    { id: "hw2", name: "過多未批閱", points: 15 },
    { id: "hw3", name: "批改有錯誤", points: 10 },
    { id: "hw4", name: "批改不仔細（沒標出錯處）", points: 5 },
    { id: "hw5", name: "訂正未完成／未追訂正", points: 10 },
    { id: "hw6", name: "評量未訂正", points: 10 },
    { id: "hw7", name: "缺交未追蹤、未登記", points: 10 },
    { id: "hw8", name: "聯絡簿未簽閱、未填寫", points: 5 },
  ],
  env: [
    { id: "env1", name: "地面髒亂、有垃圾", points: 10 },
    { id: "env2", name: "垃圾桶滿了沒倒", points: 5 },
    { id: "env3", name: "桌椅未歸位", points: 5 },
    { id: "env4", name: "書櫃、物品凌亂", points: 5 },
    { id: "env5", name: "白板沒擦", points: 5 },
    { id: "env6", name: "布置或公告過期", points: 5 },
    { id: "env7", name: "電器未關", points: 10 },
    { id: "env8", name: "安全隱患（延長線、尖銳物、地面濕滑）", points: 15 },
  ],
};

// ---------------------------------------------------------
// 年資基數（照往年）：年終 = 月薪 × 年資基數 × 考評基數；未滿 1 年的年資基數依比例＝年資（滿 1 年＝1）
// ---------------------------------------------------------
// ---------------------------------------------------------
// 每個指標在類別內的比重（沒資料的項目自動略過，比重分給同類別其他項目）
// ---------------------------------------------------------
export const DEFAULT_ITEM_WEIGHTS = {
  exam: 70, inspect_hw: 30,
  retention: 50, complaint: 50,
  tasks: 30, attendance: 20, late: 20, mistakes: 15, inspect_env: 15,
  camp: 60, course: 40,
  rating: 100,
};

// ---------------------------------------------------------
// E 主管評分：4 項，每項 1～5 分（可打 0.5），只有主管評
// 存在學期資料：settings.semData[spring|fall][teacherId].rating = { boss:{item:score}, notes:{item:text} }
// ---------------------------------------------------------
export const RATING_ITEMS = [
  {
    key: "class_control",
    name: "班控",
    sub: "學生互動、班級氣氛、秩序",
    anchors: { 5: "孩子信服他，班上穩定又有笑聲，很少需要我出面", 3: "秩序大致可以，偶爾要我幫忙壓", 1: "常吵鬧失控或氣氛緊繃，常要我處理" },
  },
  {
    key: "parent_trust",
    name: "家長信任度",
    sub: "家長互動、家長回饋",
    anchors: { 5: "家長常主動稱讚或指名要他，有事願意找他談", 3: "互動正常，沒有特別好或不好", 1: "家長常繞過他直接找我，或對他有疑慮" },
  },
  {
    key: "programs",
    name: "多元課程",
    sub: "設計、討論、參與、執行",
    anchors: { 5: "會主動提想法、設計活動，執行到位", 3: "分配到的有做好", 1: "消極參與，常要催或做得草率" },
  },
  {
    key: "teamwork",
    name: "團隊配合",
    sub: "補位、回報、同事相處",
    anchors: { 5: "缺人主動補位，有狀況先回報，同事喜歡搭班", 3: "被安排就會做，沒有問題", 1: "推託、狀況不回報，或常有摩擦" },
  },
];
/** 1～5 分換百分：5=100、4=85、3=70、2=55、1=40 */
export const ratingToScore = (v) => 100 - (5 - v) * 15;

export function ratingResult(settings, key, teacherId) {
  const r = settings.semData?.[key]?.[teacherId]?.rating || {};
  const raterAvg = (who) => {
    const vals = RATING_ITEMS.map((it) => r[who]?.[it.key]).filter((v) => v !== "" && v !== null && v !== undefined).map(Number).filter((v) => v >= 1 && v <= 5);
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  };
  // 只有主管評分（組長評分已取消）
  const boss = raterAvg("boss");
  const avgRaw = boss;
  return { boss, leader: null, avgRaw, score: avgRaw === null ? null : ratingToScore(avgRaw) };
}

export const DEFAULT_SENIORITY_TABLE = [
  { min: 0, base: 0.5 },
  { min: 1, base: 1 },
  { min: 2, base: 1.2 },
  { min: 3, base: 1.5 },
  { min: 4, base: 1.7 },
  { min: 5, base: 2 },
  { min: 6, base: 2.2 },
  { min: 7, base: 2.4 },
  { min: 8, base: 2.6 },
  { min: 9, base: 3 },
];

/** 年資（年）：手動填的優先，否則用到職日算到考核年度最後一天 */
export function seniorityYears(teacher, settings, yearEnd) {
  const manual = settings.seniorityYears?.[teacher.id];
  if (manual !== undefined && manual !== null && manual !== "") return Number(manual);
  if (!teacher.hire_date) return null;
  const days = (new Date(`${yearEnd}T00:00:00`) - new Date(`${teacher.hire_date}T00:00:00`)) / 86400000;
  return Math.max(0, Math.round((days / 365.25) * 100) / 100);
}

export function seniorityBase(years, settings) {
  if (years === null || years === undefined) return null;
  // 未滿 1 年：依比例，年資基數＝年資（例如 0.9 年＝0.9、0.5 年＝0.5），滿 1 年才照年資表
  if (years < 1) return Math.max(0, Math.round(years * 100) / 100);
  const table = [...(settings.seniorityTable?.length ? settings.seniorityTable : DEFAULT_SENIORITY_TABLE)].sort((a, b) => Number(a.min) - Number(b.min));
  let base = Number(table[0]?.base ?? 0);
  for (const row of table) if (years >= Number(row.min)) base = Number(row.base);
  return base;
}

/**
 * 年終月數 = 年資基數 × 考評基數 × 工作量係數
 * - 未滿 1 年的年資基數已依比例算好
 * - 沒有做滿兩學期（只教一學期）：年資基數 × 考評基數 最高 0.5
 * - 工作量係數：班級平均人數 ÷ 滿班人數（預設 15），最低 0.7
 */
export function bonusMonths(years, factor, settings, { singleSemester = false, workload = 1 } = {}) {
  const base = seniorityBase(years, settings);
  if (base === null || factor === null || factor === undefined) return null;
  let m = base * factor;
  if (singleSemester) m = Math.min(m, Number(settings.singleSemesterCap ?? 0.5));
  const cap = Number(settings.maxMonths);
  if (cap > 0) m = Math.min(m, cap);
  const w = workload === null || workload === undefined ? 1 : Number(workload);
  return Math.round(m * w * 1000) / 1000;
}

/** 一個學期的工作量係數：(開學人數＋學期末人數) ÷ 2 ÷ 滿班人數，最低 workloadFloor，最高 1 */
export function semesterWorkload(sem, settings) {
  const b = sem?.basics;
  if (!sem?.taught || !b || b.start === null || b.start === undefined || b.size === null || b.size === undefined) return null;
  const full = Number(settings.fullClassSize ?? 15) || 15;
  const floor = Number(settings.workloadFloor ?? 0.7);
  const avg = (Number(b.start) + Number(b.size)) / 2;
  return { avg: Math.round(avg * 10) / 10, value: Math.round(Math.min(1, Math.max(floor, avg / full)) * 1000) / 1000 };
}

/** 年度工作量係數：兩學期都有就照學期比重合併，只有一學期就用那一學期，都沒有資料＝1 */
export function yearWorkload(spring, fall, settings) {
  const s = semesterWorkload(spring, settings);
  const f = semesterWorkload(fall, settings);
  const sw = Number(settings.springWeight ?? 50);
  let value = 1;
  if (s && f) value = (s.value * sw + f.value * (100 - sw)) / 100;
  else if (s || f) value = (s || f).value;
  return { value: Math.round(value * 1000) / 1000, spring: s, fall: f };
}

export function defaultYearSettings(year) {
  return {
    w: { A: 22.5, B: 27, C: 27, D: 8.5, E: 15 },
    itemWeights: { ...DEFAULT_ITEM_WEIGHTS },
    courseMinScore: 40,
    // 2026 年度 114 下只有每月考核＋營隊，資料少 → 佔 30%
    springWeight: year <= FIRST_EVALUATION_YEAR ? 30 : 50,
    // 2026 年度的 114 下系統還沒上線 → 手動輸入每月考核與暑假營隊
    springMode: year <= FIRST_EVALUATION_YEAR ? "manual" : "system",
    perDay: 1,
    attendancePenalty: 10,
    // 年終：只教一學期的人，年資基數 × 考評基數最高 0.5；工作量係數＝班級平均人數 ÷ 15，最低 0.7
    singleSemesterCap: 0.5,
    missingSemesterScore: 80,
    fullClassSize: 15,
    workloadFloor: 0.7,
    baseline: { 1: 90, 2: 90, 3: 90, 4: 88, 5: 85, 6: 85 },
    subjectPenalty: 3,
    campTarget: 70,
    // 營隊（寒假算上學期、暑假算下學期）依年級設報名率目標，達標 100 分
    campTargets: { 1: 70, 2: 70, 3: 70, 4: 70, 5: 65, 6: 65 },
    courseTarget: 50,
    courseIds: [],
    disabledIndicators: [],
    disabledBySem: { spring: [], fall: [] },
    inspectionItems: JSON.parse(JSON.stringify(DEFAULT_INSPECTION_ITEMS)),
    inspections: [],
    leaveLog: [],
    workSchedule: {},
    punchNames: {},
    punches: {},
    lateExempt: {},
    lateGrace: 0,
    missingPunchPoints: 2,
    // 不算遲到的期間（營隊管理裡的冬令營／夏令營會自動加進來）
    noLateRanges: [{ name: "暑假", from: `${year}-07-01`, to: `${year}-08-31` }],
    lateTiers: DEFAULT_LATE_TIERS.map((t) => ({ ...t })),
    leaveWeights: { ...DEFAULT_LEAVE_WEIGHTS },
    // 成績記在教室系統：預設由主管每學期手動填「達標人數／應考人數」
    examMode: "manual",
    manualExam: {},
    countScore: [100, 70, 40],
    bonusCap: 5,
    base_months: 1,
    leader_bonus: 0,
    // 考評基數：90 以上 1.3、85 以上 1.2、80 以上 1.0、80 以下 0.8；年終月數上限 maxMonths
    bands: [
      { min: 90, factor: 1.3 },
      { min: 85, factor: 1.2 },
      { min: 80, factor: 1.0 },
      { min: 75, factor: 0.7 },
      { min: 70, factor: 0.5 },
      { min: -9999, factor: 0.3 },
    ],
    seniorityTable: DEFAULT_SENIORITY_TABLE.map((x) => ({ ...x })),
    maxMonths: 3,
    seniorityYears: {},
    salaries: {},
    leaders: [],
    manual: {},
    locked: false,
    lockedAt: null,
    snapshot: null,
  };
}

export async function getYearSettings(year) {
  const { data, error } = await supabase
    .from(SETTINGS)
    .select("key, value")
    .in("key", [`year:${year}`, "year_end"]);
  if (error) throw error;
  const own = data?.find((r) => r.key === `year:${year}`)?.value;
  const base = defaultYearSettings(year);
  if (own)
    return {
      ...base,
      ...own,
      w: { ...base.w, ...(own.w || {}) },
      baseline: { ...base.baseline, ...(own.baseline || {}) },
      campTargets: { ...base.campTargets, ...(own.campTargets || {}) },
    };
  // 第一次打開：沿用舊版設定裡的月薪、組長、月數
  const legacy = data?.find((r) => r.key === "year_end")?.value || {};
  return {
    ...base,
    salaries: legacy.salaries || {},
    leaders: legacy.leaders || [],
    base_months: legacy.base_months ?? base.base_months,
    leader_bonus: legacy.leader_bonus ?? base.leader_bonus,
  };
}

export async function saveYearSettings(year, value) {
  const { error } = await supabase
    .from(SETTINGS)
    .upsert({ key: `year:${year}`, value, updated_at: new Date().toISOString() });
  if (error) throw error;
}

// ---------------------------------------------------------
// 抓資料（Supabase 一次最多 1000 筆，分頁抓完）
// ---------------------------------------------------------

async function fetchAll(table, select) {
  const rows = [];
  const size = 1000;
  for (let from = 0; from < 50000; from += size) {
    const { data, error } = await supabase.from(table).select(select).range(from, from + size - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < size) break;
  }
  return rows;
}

const SOURCES = {
  classTeachers: ["class_teachers", "class_id, teacher_id"],
  classes: ["classes", "id, class_name, course_type, start_date, end_date"],
  classStudents: ["class_students", "id, class_id, student_id, joined_at, left_at, status"],
  students: ["students", "id, chinese_name, current_grade, is_test"],
  exams: ["score_exams", "id, title, exam_date, exam_type, exam_period, academic_year, term, is_active"],
  examClasses: ["score_exam_classes", "id, exam_id, class_id"],
  examStudents: ["score_exam_students", "id, exam_class_id, student_id, grade_snapshot, is_active"],
  examSubjects: ["score_exam_subjects", "exam_student_id, score, status"],
  camps: ["camps", "id, name, camp_type, start_date, end_date"],
  campRegs: ["camp_period_students", "camp_id, student_id"],
  campStudents: ["camp_students", "id, chinese_name"],
  courses: ["courses", "id, course_name"],
  courseClasses: ["course_classes", "id, course_id"],
  courseStudents: ["course_class_students", "course_class_id, student_id, joined_at, left_at, is_active"],
  leaves: ["teacher_leave_records", "id, teacher_id, start_date, is_last_minute"],
  withdrawals: ["evaluation_withdrawals", "class_student_id, reason, deduct"],
  singleDay: ["single_day_courses", "id, course_name, course_date, status"],
  singleDayStudents: ["single_day_course_students", "single_day_course_id, student_id"],
};

export async function loadEvaluationSources() {
  const entries = Object.entries(SOURCES);
  const errors = [];
  const results = await Promise.all(
    entries.map(([key, [table, select]]) =>
      fetchAll(table, select).catch((error) => {
        console.error(`讀取 ${table} 失敗：`, error);
        errors.push(table);
        return [];
      })
    )
  );
  const out = Object.fromEntries(entries.map(([key], i) => [key, results[i]]));
  out.errors = errors;
  return out;
}

export async function saveWithdrawal(classStudentId, { reason, deduct }) {
  const { error } = await supabase.from("evaluation_withdrawals").upsert({
    class_student_id: classStudentId,
    reason: reason?.trim() || null,
    deduct: Boolean(deduct),
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
}

// ---------------------------------------------------------
// 計算
// ---------------------------------------------------------

const GRADE_WORDS = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };

export function parseGrade(text) {
  if (text === null || text === undefined) return null;
  const s = String(text);
  const digit = s.match(/[1-6]/);
  if (digit) return Number(digit[0]);
  const word = s.match(/[一二三四五六]/);
  return word ? GRADE_WORDS[word[0]] : null;
}

const avg = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const clamp = (x) => Math.max(0, Math.min(100, x));
const pct = (n, d) => (d ? Math.round((n / d) * 100) : 0);
const inRange = (day, r) => Boolean(day) && day >= r.from && day <= r.to;
const todayText = () => {
  const d = new Date();
  return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

function countScore(n, s) {
  const [zero, one, more] = s.countScore || [100, 70, 40];
  return n <= 0 ? zero : n === 1 ? one : more;
}

function factorFor(total, bands) {
  const sorted = [...(bands || [])].sort((a, b) => Number(b.min) - Number(a.min));
  const hit = sorted.find((b) => total >= Number(b.min));
  return hit ? Number(hit.factor) : 1;
}

// ---------------------------------------------------------
// 學期資料（主管在「學期資料」分頁一位一位填）
// settings.semData[spring|fall][teacherId] =
//   { taught, grade, start, moves:[{date,name,type,reason,deduct}], midP, midT, finP, finT, camp, monthly:[] }
// ---------------------------------------------------------

/** 開學基準日：上學期 9/1、下學期 2/15（之後的進出班才算學期中異動） */
export function semesterStartDay(range) {
  const y = range.from.slice(0, 4);
  return range.key === "fall" ? `${y}-09-01` : `${y}-02-15`;
}

/** 讀學期資料，沿用舊版欄位（manual / manualCamp / manualExam）當預設 */
export function semEntry(settings, key, teacherId) {
  const own = settings.semData?.[key]?.[teacherId];
  if (own) return own;
  const legacy = {};
  if (key === "spring") {
    const m = settings.manual?.[teacherId] || {};
    if (m.monthly) legacy.monthly = m.monthly;
    if (m.campSigned !== undefined && m.campSigned !== "") legacy.camp = m.campSigned;
    if (m.campTotal !== undefined && m.campTotal !== "") legacy.start = m.campTotal;
    if (m.grade) legacy.grade = m.grade;
  }
  const c = settings.manualCamp?.[key]?.[teacherId] || {};
  if (c.signed !== undefined && c.signed !== "") legacy.camp = c.signed;
  if (c.total !== undefined && c.total !== "") legacy.start = c.total;
  if (c.grade) legacy.grade = c.grade;
  const e = settings.manualExam?.[key]?.[teacherId] || {};
  if (e.total) {
    legacy.midP = e.pass;
    legacy.midT = e.total;
  }
  return legacy;
}

const has = (v) => v !== undefined && v !== null && v !== "";

export const SUBJECTS = ["國語", "數學", "社會", "自然"];

// ---------------------------------------------------------
// 抽查：全校一次做完，每位老師勾問題扣分，可手動調整
// settings.inspections = [{ id, type:"hw"|"env", date, results:{ [tid]: { issues:[itemId], custom:[{name,points}], override, note, skip } } }]
// ---------------------------------------------------------
export const INSPECTION_TYPES = { hw: "作業／評量／訂正抽查", env: "教室環境抽查" };

/** 一位老師在一次抽查的分數（不計或沒資料回傳 null） */
export function inspectionScore(insp, teacherId, settings) {
  const res = insp.results?.[teacherId];
  if (!res || res.skip) return null;
  if (has(res.override)) return clamp(Number(res.override));
  const items = settings.inspectionItems?.[insp.type] || [];
  const lost =
    (res.issues || []).reduce((sum, id) => sum + (Number(items.find((i) => i.id === id)?.points) || 0), 0) +
    (res.custom || []).reduce((sum, c) => sum + (Number(c.points) || 0), 0);
  return clamp(100 - lost);
}

function inspectionIndicator(type, teacherId, range, settings) {
  const list = (settings.inspections || []).filter((i) => i.type === type && inRange(i.date, range) && i.results?.[teacherId]);
  const scores = list.map((i) => ({ date: i.date, score: inspectionScore(i, teacherId, settings) })).filter((x) => x.score !== null);
  if (!scores.length) return { score: null, detail: "這學期還沒有抽查" };
  return {
    score: avg(scores.map((x) => x.score)),
    detail: `${scores.length} 次：${scores.map((x) => `${x.date.slice(5).replace("-", "/")} ${Math.round(x.score)}`).join("・")}`,
  };
}

/** 畢業班（下學期帶六年級）預設不計暑假營隊；可手動改 */
export function campExcluded(entry, key, grade) {
  if (entry.noCamp !== undefined) return Boolean(entry.noCamp);
  return key === "spring" && Number(grade) === 6;
}

/** 營隊報名率（%）：直接填的報名率優先；舊資料用報名人數 ÷ 人數換算 */
export function campRateOf(entry, size) {
  if (has(entry.campRate)) return Number(entry.campRate);
  if (has(entry.camp) && size) return (Number(entry.camp) / size) * 100;
  return null;
}

/** 系統名單：開學人數與學期中的進出班（只有系統上線後的學期才有） */
export function systemRoster(teacherId, range, sources) {
  const classIds = new Set(sources.classTeachers.filter((r) => r.teacher_id === teacherId).map((r) => r.class_id));
  const studentMap = new Map(sources.students.map((s) => [s.id, s]));
  const startDay = semesterStartDay(range);
  const roster = sources.classStudents.filter(
    (r) =>
      classIds.has(r.class_id) &&
      (!r.joined_at || r.joined_at <= range.to) &&
      (!r.left_at || r.left_at >= range.from) &&
      !studentMap.get(r.student_id)?.is_test
  );
  const startCount = new Set(
    roster.filter((r) => (!r.joined_at || r.joined_at <= startDay) && (!r.left_at || r.left_at >= startDay)).map((r) => r.student_id)
  ).size;
  const withdrawalMap = new Map(sources.withdrawals.map((w) => [w.class_student_id, w]));
  const moves = [];
  for (const r of roster) {
    const name = studentMap.get(r.student_id)?.chinese_name || "學生";
    if (r.joined_at && r.joined_at > startDay && r.joined_at <= range.to) {
      moves.push({ id: `in-${r.id}`, classStudentId: r.id, date: r.joined_at, name, type: "進班", auto: true });
    }
    if (r.left_at && r.left_at >= startDay && r.left_at <= range.to) {
      const w = withdrawalMap.get(r.id);
      moves.push({ id: `out-${r.id}`, classStudentId: r.id, date: r.left_at, name, type: "退班", reason: w?.reason || "", deduct: w ? w.deduct : true, auto: true });
    }
  }
  moves.sort((a, b) => a.date.localeCompare(b.date));
  return { startCount, moves, studentIds: new Set(roster.map((r) => r.student_id)) };
}

/** 整理一位老師一學期的基本資料（任教、年級、人數、進退班） */
export function semesterBasics({ teacherId, range, sources, settings, systemData = true }) {
  const entry = semEntry(settings, range.key, teacherId);
  const sys = systemData ? systemRoster(teacherId, range, sources) : { startCount: 0, moves: [], studentIds: new Set() };
  const taught = entry.taught !== false;
  const grade = Number(entry.grade) || (range.key === "fall" ? teacherClassGrade(teacherId, sources) : null) || null;
  const start = has(entry.start) ? Number(entry.start) : sys.startCount || null;
  const manualMoves = (entry.moves || []).map((m, i) => ({ ...m, id: `m-${i}`, manualIndex: i }));
  const moves = [...sys.moves, ...manualMoves];
  const joins = moves.filter((m) => m.type === "進班").length;
  const leaves = moves.filter((m) => m.type === "退班");
  const size = start === null ? null : Math.max(0, start + joins - leaves.length);
  const deducted = leaves.filter((m) => m.deduct).length;
  // 某一天的班上人數：開學人數＋那天以前的進班－那天以前的退班
  const sizeAt = (day) => {
    if (start === null) return null;
    const before = moves.filter((m) => m.date && m.date <= day);
    return Math.max(0, start + before.filter((m) => m.type === "進班").length - before.filter((m) => m.type === "退班").length);
  };
  return { entry, taught, grade, start, startFromSystem: !has(entry.start) && Boolean(sys.startCount), moves, joins, leaves, size, deducted, studentIds: sys.studentIds, sizeAt };
}

/** 單日課程：老師班上學生這學期報名的人次（同一人報兩堂算 2） */
/**
 * 單日課程手填總表：settings.singleDay[spring|fall] =
 *   { courses:[{ id, name, date, schoolTotal, enrolled }], counts:{ [classId]: { [courseId]: n } } }
 * date＝上課日（抓當天班上人數）、schoolTotal＝當時全校安親人數、enrolled＝全校報名人數（不含美語，貼上時自動加總）
 */
export function singleDayBlock(settings, key) {
  return settings.singleDay?.[key] || { courses: [], counts: {} };
}

/** 一堂課的全校報名人數：有填用填的，沒填就加總總表上各班 */
export function courseEnrolled(block, course) {
  if (has(course.enrolled)) return Number(course.enrolled);
  return Object.values(block.counts || {}).reduce((sum, row) => sum + (Number(row?.[course.id]) || 0), 0);
}

/** 單日課程：老師的人次、每堂課當天班上人數的加總、全校平均 */
function courseStats(teacherId, b, range, sources, settings, teacherIds) {
  const block = singleDayBlock(settings, range.key);
  if (block.courses?.length) {
    const classIds = sources.classTeachers.filter((r) => r.teacher_id === teacherId).map((r) => r.class_id);
    let count = 0;
    let sizeSum = 0;
    let enrolledSum = 0;
    let totalSum = 0;
    for (const c of block.courses) {
      if (has(c.schoolTotal) && Number(c.schoolTotal) > 0) {
        enrolledSum += courseEnrolled(block, c);
        totalSum += Number(c.schoolTotal);
      }
      const size = b.sizeAt(c.date || range.to);
      if (!size) continue;
      count += classIds.reduce((sum, cid) => sum + (Number(block.counts?.[cid]?.[c.id]) || 0), 0);
      sizeSum += size;
    }
    return { count, sizeSum, avg: totalSum ? enrolledSum / totalSum : 0, manual: true };
  }
  return {
    count: singleDayCount(b.studentIds, range, sources),
    sizeSum: b.size || 0,
    avg: singleDayAverage({ teacherIds: teacherIds || [teacherId], range, sources, settings }),
    manual: false,
  };
}

function singleDayCount(studentIds, range, sources) {
  const courseIds = new Set(
    sources.singleDay
      .filter((c) => inRange(c.course_date, range) && !["cancelled", "CANCELLED", "canceled"].includes(c.status))
      .map((c) => c.id)
  );
  return sources.singleDayStudents.filter((s) => courseIds.has(s.single_day_course_id) && studentIds.has(s.student_id)).length;
}

/** 全校平均：所有有帶班老師的人次加總 ÷ 所有班上人數 */
export function singleDayAverage({ teacherIds, range, sources, settings }) {
  let count = 0;
  let size = 0;
  for (const tid of teacherIds) {
    const b = semesterBasics({ teacherId: tid, range, sources, settings });
    if (!b.taught || !b.size) continue;
    count += singleDayCount(b.studentIds, range, sources);
    size += b.size;
  }
  return size ? count / size : 0;
}

/** 系統計算的學期（115 上起） */
export function computeSystemSemester({ teacherId, range, sources, events, assignments, exclusions, settings, typeMap, teacherIds }) {
  const b = semesterBasics({ teacherId, range, sources, settings });
  if (!b.taught) return { mode: "system", taught: false, score: null, categories: {}, catScores: {}, basics: b, admin: { items: [] } };
  const e = b.entry;

  // ---- A 成績：期中、期末各四科班平均；每次從 100 起扣，每科低於年級基準線 1 分扣 subjectPenalty，高分科不補 ----
  const gradeBaseline = Number(settings.baseline?.[b.grade] ?? 80);
  const adjusted = has(e.baselineOverride);
  const baseline = adjusted ? Number(e.baselineOverride) : gradeBaseline;
  const penalty = Number(settings.subjectPenalty ?? 3);
  const examPart = (key, avgKey, pKey, tKey, label) => {
    const subj = e[key] || {};
    const filled = SUBJECTS.filter((n) => has(subj[n]));
    if (filled.length) {
      const lows = filled.filter((n) => Number(subj[n]) < baseline);
      const lost = lows.reduce((sum, n) => sum + (baseline - Number(subj[n])) * penalty, 0);
      const lowText = lows.length ? lows.map((n) => `${n} ${subj[n]}`).join("、") : "四科都達標";
      return { score: clamp(100 - lost), text: `${label}：${lowText}${filled.length < SUBJECTS.length ? `（只填 ${filled.length} 科）` : ""}` };
    }
    if (has(e[avgKey])) {
      const v = Number(e[avgKey]);
      return { score: clamp(100 - Math.max(0, baseline - v) * penalty), text: `${label} 平均 ${v}` };
    }
    if (has(e[tKey]) && Number(e[tKey]) > 0) {
      return { score: clamp((Math.min(Number(e[pKey]) || 0, Number(e[tKey])) / Number(e[tKey])) * 100), text: `${label} ${e[pKey] || 0}/${e[tKey]}` };
    }
    return { score: null, text: `${label}未填` };
  };
  const mid = examPart("mid", "midAvg", "midP", "midT", "期中");
  const fin = examPart("fin", "finAvg", "finP", "finT", "期末");
  const examScores = [mid.score, fin.score].filter((x) => x !== null);
  const examRate = examScores.length ? avg(examScores) : null;
  const examDetail = `${mid.text}・${fin.text}・${
    adjusted ? `本學期調整基準 ${baseline}（年級 ${gradeBaseline}；${e.baselineReason || "未填原因"}）` : `${b.grade || "?"} 年級基準 ${baseline}`
  }`;

  // ---- B 留班率：開學人數＋進班 為分母，列入扣分的退班為分子 ----
  const base = (b.start || 0) + b.joins;
  const retention = base ? clamp((1 - b.deducted / base) * 100) : null;

  // ---- D 營隊：報名人數 ÷ 目前人數，目標看帶班年級 ----
  const campTarget = Number(settings.campTargets?.[b.grade] ?? settings.campTarget ?? 70);
  const noCamp = campExcluded(e, range.key, b.grade);
  const campRate = noCamp ? null : campRateOf(e, b.size);
  const campScore = campRate === null ? null : clamp((campRate / campTarget) * 100);

  // ---- D 單日課程：班上人次 ÷ 每堂課當天班上人數，跟全校平均（全校報名 ÷ 全校人數）比 ----
  const cs = courseStats(teacherId, b, range, sources, settings, teacherIds);
  const courseCount = cs.count;
  const courseSize = cs.sizeSum;
  const courseAvg = cs.avg;
  let courseScore = null;
  if (courseSize && courseAvg) {
    const ratio = courseCount / courseSize / courseAvg;
    courseScore = ratio >= 1.25 ? 100 : ratio >= 1 ? 80 + ((ratio - 1) / 0.25) * 20 : ratio * 80;
    courseScore = Math.max(Number(settings.courseMinScore ?? 0), courseScore);
  }

  // ---- 抽查 ----
  const hwInsp = inspectionIndicator("hw", teacherId, range, settings);
  const envInsp = inspectionIndicator("env", teacherId, range, settings);

  // ---- 事件 ----
  const own = events.filter(
    (ev) => ev.teacher_id === teacherId && inRange(ev.event_date, range) && !["void", "disputed", "disputing"].includes(ev.status)
  );
  const countOf = (...names) => own.filter((ev) => names.includes(ev.type_name)).length;
  const safety = countOf("安全問題");
  const complaint = countOf("家長客訴");
  const mistakes = countOf("工作疏失", "沒交接");
  const lateEvents = countOf("臨時請假");
  const punchLate = lateList(teacherId, range, settings, sources).filter((x) => !x.exempt);
  const hasPunch = Object.keys(settings.punches?.[teacherId] || {}).some((d) => inRange(d, range));
  const lateCount = punchLate.length + countOf("遲到");
  const missingCount = punchLate.filter((x) => x.missing).length;
  const latePts = punchLate.reduce((a, x) => a + x.points, 0) + countOf("遲到") * latePoints(15, settings);
  const myLeaves = (settings.leaveLog || []).filter((l) => l.teacherId === teacherId && inRange(l.from, range));
  const lastMinuteLeaves = myLeaves.filter((l) => l.lastMinute).length;
  const leaveLost = myLeaves.reduce((sum, l) => sum + ((Number(l.hours) || 0) / 8) * leaveWeight(settings, l.type), 0);
  const leaveDays = myLeaves.reduce((sum, l) => sum + (Number(l.hours) || 0) / 8, 0);

  // ---- C 任務 ----
  const admin = computeAdminCooperation(assignments, teacherId, { from: range.from, to: range.to, perDay: settings.perDay, exclusions });

  const ind = (key, name, detail, score, source) => ({ key, name, detail, score: score === null ? null : Math.round(score * 10) / 10, source });
  const campName = range.key === "fall" ? "寒假營隊報名率" : "暑假營隊報名率";

  const categories = {
    A: [
      ind("exam", "班級平均成績", examDetail, examRate, "手動"),
      ind("inspect_hw", "作業／訂正／評量抽查", hwInsp.detail, hwInsp.score, "抽查"),
    ],
    B: [
      ind("retention", "留班率", `開學 ${b.start ?? "?"} 人＋進班 ${b.joins}・退班 ${b.leaves.length} 人（列入扣分 ${b.deducted}）`, retention, "系統"),
      ind("complaint", "家長客訴", `${complaint} 次`, countScore(complaint, settings), "事件"),
    ],
    C: [
      ind("tasks", "任務準時率", `準時 ${admin.onTime}/${admin.total}・逾期 ${admin.overdueDays} 天`, admin.total ? clamp(100 - admin.overdueDays * Number(settings.perDay || 0)) : null, "系統"),
      ind(
        "attendance",
        "出勤",
        `請假 ${Math.round(leaveDays * 10) / 10} 天（扣 ${Math.round(leaveLost * 10) / 10}）・臨時請假 ${lastMinuteLeaves + countOf("臨時請假")}`,
        clamp(100 - leaveLost - (lastMinuteLeaves + lateEvents) * Number(settings.attendancePenalty || 0)),
        "手動"
      ),
      ind(
        "late",
        "遲到",
        (settings.lateFullTeachers || []).includes(teacherId)
          ? "打卡系統沒有紀錄，以不扣分計"
          : hasPunch || lateCount
          ? `${lateCount - missingCount} 次遲到${missingCount ? `＋${missingCount} 次未打卡` : ""}、扣 ${latePts}${punchLate.length ? `：${punchLate.map((x) => `${x.date.slice(5).replace("-", "/")} ${x.missing ? "未打卡" : `晚 ${x.minutes} 分`}`).join("、")}` : ""}`
          : "還沒有打卡資料",
        (settings.lateFullTeachers || []).includes(teacherId) ? 100 : hasPunch || lateCount ? clamp(100 - latePts) : null,
        "打卡"
      ),
      ind("mistakes", "工作疏失／沒交接", `${mistakes} 次`, countScore(mistakes, settings), "事件"),
      ind("inspect_env", "教室環境抽查", envInsp.detail, envInsp.score, "抽查"),
    ],
    D: [
      ind("camp", campName, noCamp ? "畢業班，不計暑假營隊" : campRate !== null ? `報名率 ${Math.round(campRate * 10) / 10}%・${b.grade || "?"} 年級目標 ${campTarget}%` : "尚未填寫（學期資料）", campScore, "手動"),
      ind("course", "單日課程報名率", courseSize ? `${courseCount} 人次／${courseSize} 人（${pct(courseCount, courseSize)}%）・全校平均 ${Math.round(courseAvg * 1000) / 10}%` : "需要班上人數", courseAvg ? courseScore : null, cs.manual ? "手動" : "系統"),
    ],
  };

  // ---- E 主管評分 ----
  const rating = ratingResult(settings, range.key, teacherId);
  categories.E = [
    ind(
      "rating",
      "主管評分",
      rating.avgRaw === null
        ? "還沒評分（學期資料）"
        : `平均 ${Math.round(rating.avgRaw * 10) / 10}／5${rating.boss !== null ? `・主管 ${Math.round(rating.boss * 10) / 10}` : ""}${rating.leader !== null ? `・組長 ${Math.round(rating.leader * 10) / 10}` : ""}`,
      rating.score,
      "評分"
    ),
  ];

  const disabled = new Set(settings.disabledIndicators || []);
  const semOff = new Set(settings.disabledBySem?.[range.key] || []);
  for (const list of Object.values(categories)) {
    for (const item of list) {
      if ((disabled.has(item.key) || semOff.has(item.key)) && item.score !== null) {
        item.score = null;
        item.detail = `${item.detail}・${semOff.has(item.key) ? "本學期" : "本年度"}不列入計分`;
      }
      if (semOff.has(item.key)) item.off = true;
    }
  }

  // 類別分數＝類別內有資料的項目依比重加權平均
  const iw = { ...DEFAULT_ITEM_WEIGHTS, ...(settings.itemWeights || {}) };
  const catScores = Object.fromEntries(
    Object.entries(categories).map(([k, list]) => {
      const valid = list.filter((i) => i.score !== null);
      const wsum = valid.reduce((a, i) => a + Number(iw[i.key] ?? 1), 0);
      if (!valid.length) return [k, null];
      if (!wsum) return [k, avg(valid.map((i) => i.score))];
      return [k, valid.reduce((a, i) => a + i.score * Number(iw[i.key] ?? 1), 0) / wsum];
    })
  );

  return { mode: "system", taught: true, categories, catScores, score: weighted(catScores, settings.w), basics: b, admin, campScore, courseScore, courseCount, courseSize, courseAvg, examRate, baseline, adjusted };
}

function weighted(catScores, w) {
  let sum = 0;
  let weight = 0;
  for (const k of ["A", "B", "C", "D", "E"]) {
    if (catScores[k] === null || catScores[k] === undefined) continue;
    sum += catScores[k] * Number(w[k] || 0);
    weight += Number(w[k] || 0);
  }
  return weight ? sum / weight : null;
}

/** 手動學期（2026 年度的 114 下）：每月考核平均代替 A＋B＋C，暑假營隊報名率當 D */
export function computeManualSemester({ teacherId, range, sources, settings }) {
  const b = semesterBasics({ teacherId, range, sources, settings, systemData: false });
  if (!b.taught) return { mode: "manual", taught: false, score: null, basics: b };
  const e = b.entry;
  const monthly = (e.monthly || []).map(Number).filter((x) => !Number.isNaN(x) && x > 0);
  // 每月考核是 1～5 分，換算成百分制：滿分 100，每少 1 分扣 10（5=100、4=90、3=80）
  const monthlyMax = Number(settings.monthlyMax ?? 5) || 5;
  const monthlyRaw = avg(monthly);
  const monthlyAvg = monthlyRaw === null ? null : clamp(100 - (monthlyMax - monthlyRaw) * 10);
  const target = Number(settings.campTargets?.[b.grade] ?? settings.campTarget ?? 70);
  const noCamp = campExcluded(e, range.key, b.grade);
  const campRate = noCamp ? null : campRateOf(e, b.size);
  const campScore = campRate === null ? null : clamp((campRate / target) * 100);
  const wD = Number(settings.w.D || 0);
  const wABC = Number(settings.w.A || 0) + Number(settings.w.B || 0) + Number(settings.w.C || 0);
  let score = null;
  if (monthlyAvg !== null && campScore !== null) score = (monthlyAvg * wABC + campScore * wD) / (wABC + wD);
  else if (monthlyAvg !== null) score = monthlyAvg;
  return { mode: "manual", taught: true, noCamp, monthly: e.monthly || [], monthlyAvg, monthlyRaw, monthlyMax, campSigned: e.camp, campTotal: b.size, campRate, campScore, campTarget: target, campGrade: b.grade, score, basics: b };
}

/** 一位老師的年度結果 */
/** 直接從年度總分扣的事件：安全問題、自訂事件（沒有對應類型） */
export const DIRECT_DEDUCT_TYPES = ["安全問題"];
export function isDirectDeduct(ev, typeMap = {}) {
  if (ev.direction !== "minus") return false;
  if (DIRECT_DEDUCT_TYPES.includes(ev.type_name)) return true;
  // 自訂事件：沒有對應的事件類型
  return !ev.type_id && ev.source !== "overdue" && !typeMap[ev.type_name];
}

export function computeTeacherYear({ teacher, info, sources, events, assignments, exclusions, settings, typeMap, teacherIds }) {
  const common = { sources, events, assignments, exclusions, settings, typeMap, teacherId: teacher.id, teacherIds };
  const spring =
    settings.springMode === "manual"
      ? computeManualSemester({ teacherId: teacher.id, range: info.spring, sources, settings })
      : computeSystemSemester({ ...common, range: info.spring });
  const fall = computeSystemSemester({ ...common, range: info.fall });

  const sw = Number(settings.springWeight ?? 50);
  // 只教一學期：缺的那學期補 missingSemesterScore（預設 80 分），照學期比重合併
  const fill = Number(settings.missingSemesterScore ?? 80);
  const springScore = spring.score ?? (fall.score !== null ? fill : null);
  const fallScore = fall.score ?? (spring.score !== null ? fill : null);
  const filledSemester = spring.score === null && fall.score !== null ? "spring" : fall.score === null && spring.score !== null ? "fall" : null;
  let base = null;
  if (springScore !== null && fallScore !== null) base = (springScore * sw + fallScore * (100 - sw)) / 100;

  // 額外加分：整個考核年度內的加分事件（含 114 下補登）
  const bonusList = events.filter(
    (e) =>
      e.teacher_id === teacher.id &&
      inRange(e.event_date, info.range) &&
      Number(e.points) > 0 &&
      !["void", "disputed", "disputing"].includes(e.status)
  );
  const bonusRaw = bonusList.reduce((a, e) => a + Number(e.points || 0), 0);
  const bonus = Math.min(Number(settings.bonusCap ?? 10), bonusRaw);

  // 直接扣總分：安全問題、自訂扣分事件（不設上限）
  const deductList = events.filter(
    (e) =>
      e.teacher_id === teacher.id &&
      inRange(e.event_date, info.range) &&
      Number(e.points) < 0 &&
      isDirectDeduct(e, typeMap) &&
      !["void", "disputed", "disputing"].includes(e.status)
  );
  const deduct = deductList.reduce((a, e) => a + Math.abs(Number(e.points || 0)), 0);
  const total = base === null ? null : Math.round((base + bonus - deduct) * 10) / 10;
  const factor = total === null ? null : factorFor(total, settings.bands);
  const salary = Number(settings.salaries?.[teacher.id]) || 0;
  const isLeader = (settings.leaders || []).includes(teacher.id);
  const years = seniorityYears(teacher, settings, info.range.to);
  // 只教一學期（另一學期沒帶班或沒分數）
  const singleSemester = [spring, fall].filter((x) => x.taught && x.score !== null).length === 1;
  const workload = yearWorkload(spring, fall, settings);
  const months = bonusMonths(years, factor, settings, { singleSemester, workload: workload.value });
  const pay = months === null ? 0 : salary * months + (isLeader ? Number(settings.leader_bonus || 0) : 0);

  return { teacher, spring, fall, bonus, bonusRaw, bonusList, deduct, deductList, base, total, factor, salary, isLeader, pay, years, seniorityBase: seniorityBase(years, settings), months, singleSemester, workload, filledSemester, filledScore: filledSemester ? fill : null };
}

/** 可以在年度設定關掉的系統指標 */
export const TOGGLEABLE_INDICATORS = [
  { key: "exam", name: "A 班級平均成績" },
  { key: "inspect_hw", name: "A 作業／評量／訂正抽查" },
  { key: "retention", name: "B 留班率" },
  { key: "complaint", name: "B 家長客訴" },
  { key: "tasks", name: "C 任務準時率" },
  { key: "attendance", name: "C 出勤（請假）" },
  { key: "late", name: "C 遲到" },
  { key: "mistakes", name: "C 工作疏失／沒交接" },
  { key: "inspect_env", name: "C 教室環境抽查" },
  { key: "camp", name: "D 營隊報名率" },
  { key: "course", name: "D 單日課程報名率" },
  { key: "rating", name: "E 主管評分" },
];

/** 老師帶的班級年級：看班級名稱（G5A → 5）；帶多班取人數最多的班 */
export function teacherClassGrade(teacherId, sources) {
  const classIds = sources.classTeachers.filter((r) => r.teacher_id === teacherId).map((r) => r.class_id);
  const size = (id) => sources.classStudents.filter((r) => r.class_id === id && !r.left_at).length;
  const ordered = [...classIds].sort((a, b) => size(b) - size(a));
  for (const id of ordered) {
    const cls = sources.classes.find((c) => c.id === id);
    const g = parseGrade(cls?.class_name);
    if (g) return g;
  }
  return null;
}

