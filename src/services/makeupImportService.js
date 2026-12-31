// 美語部週課表 Excel → 補課
// 1) 讀 Excel：找出「Mon 12/7」這種日期表頭，再找含 "Make up" 的格子
// 2) 每個格子拆出：日期（看所在欄）、時間、英文班級、學生英文名
// 3) 對到本分校學生：英文班（L3A-4 ↔ 3A4）＋英文名（含以前手動配對過的別名）
// 4) 有上安親的才建立，並帶出要通知的安親老師
import * as XLSX from "xlsx";
import { supabase } from "../lib/supabase";

const DATE_RE = /(\d{1,2})\s*\/\s*(\d{1,2})/;
const WEEKDAY_RE = /\b(mon|tue|wed|thu|fri|sat|sun)/i;
const TIME_RANGE_RE = /(\d{1,2})[:：.](\d{2})\s*(?:[ap]\.?m\.?)?\s*(?:[-–—~～]|to|至)\s*(\d{1,2})[:：.](\d{2})/gi;
// 只有開始時間（例如 "Make up 6:40"）
const TIME_ONE_RE = /(\d{1,2})[:：](\d{2})/;

export function normClassCode(text) {
  return String(text || "")
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/^L(?=\d)/, "")
    .replace(/-/g, "");
}

function to24(h, m) {
  let hour = Number(h);
  if (hour >= 1 && hour <= 8) hour += 12; // 美語課都在下午／晚上：3:10 → 15:10
  return `${String(hour).padStart(2, "0")}:${m}`;
}

function guessYear(month) {
  const now = new Date();
  const diff = month - (now.getMonth() + 1);
  if (diff > 6) return now.getFullYear() - 1;
  if (diff < -6) return now.getFullYear() + 1;
  return now.getFullYear();
}

function namesFrom(text) {
  const names = [];
  String(text)
    .split(/\r?\n/)
    .forEach((rawLine) => {
      let line = rawLine
        .replace(/<[^>]*>/g, " ")
        .replace(/\*[^*]*\*/g, " ")
        .replace(/\([^)]*\)/g, " ")
        .replace(TIME_RANGE_RE, " ")
        .replace(/\d{1,2}\s*\/\s*\d{1,2}/g, " ")
        .replace(/[　-鿿＀-￯！？。，、：]+/g, " ")
        .replace(/\b(mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)(?:day)?\.?(?![a-z])/gi, " ")
        .replace(/\b(make\s*-?\s*up|regular|placing|placement|meeting|x)\b/gi, " ");
      line.split(/[,，;/&]+/).forEach((part) => {
        const t = part.trim().replace(/\s+/g, " ");
        if (!t) return;
        // 去掉最後的老師縮寫（XC、SW 這種兩個大寫字母）
        const cleaned = t.replace(/\s+[A-Z]{2}$/, "").trim();
        if (/^[A-Z]{2}$/.test(cleaned)) return;
        if (/^[A-Z][a-zA-Z'.-]+(\s[A-Z][a-zA-Z'.]*)?$/.test(cleaned)) names.push(cleaned);
      });
    });
  return [...new Set(names)];
}

/** 讀 Excel，回傳每一位學生一筆：{ date, start, end, classCode, rawName, regular, rawText } */
export async function parseMakeupWorkbook(file) {
  const data = await file.arrayBuffer();
  const wb = XLSX.read(data, { type: "array" });
  const entries = [];

  wb.SheetNames.forEach((sheetName) => {
    const ws = wb.Sheets[sheetName];
    if (!ws || !ws["!ref"]) return;
    const range = XLSX.utils.decode_range(ws["!ref"]);
    const merges = ws["!merges"] || [];
    const text = (r, c) => {
      const cell = ws[XLSX.utils.encode_cell({ r, c })];
      return cell ? String(cell.w ?? cell.v ?? "") : "";
    };
    const mergeAt = (r, c) => merges.find((m) => m.s.r === r && m.s.c === c);

    // 日期表頭：同一格有星期＋月/日
    const colDate = {};
    let headerRow = -1;
    for (let r = range.s.r; r <= Math.min(range.e.r, range.s.r + 15); r += 1) {
      for (let c = range.s.c; c <= range.e.c; c += 1) {
        const t = text(r, c);
        const d = t.match(DATE_RE);
        if (!d || !WEEKDAY_RE.test(t)) continue;
        const month = Number(d[1]);
        const day = Number(d[2]);
        const y = guessYear(month);
        const key = `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
        const m = mergeAt(r, c);
        const end = m ? m.e.c : c;
        for (let cc = c; cc <= end; cc += 1) colDate[cc] = key;
        headerRow = Math.max(headerRow, r);
      }
    }
    if (headerRow < 0) return;
    // 沒有被表頭蓋到的欄：沿用左邊最近的日期
    let last = null;
    for (let c = range.s.c; c <= range.e.c; c += 1) {
      if (colDate[c]) last = colDate[c];
      else if (last) colDate[c] = last;
    }

    for (let r = headerRow + 1; r <= range.e.r; r += 1) {
      for (let c = range.s.c; c <= range.e.c; c += 1) {
        const t = text(r, c);
        if (!/make\s*-?\s*up/i.test(t)) continue;
        const date = colDate[c];
        if (!date) continue;
        const times = [...t.matchAll(TIME_RANGE_RE)];
        let tm = times[times.length - 1];
        if (!tm) {
          const one = t.match(TIME_ONE_RE);
          if (one) tm = [one[0], one[1], one[2], null, null];
        }
        const cls = t.match(/\(([A-Za-z0-9\- ]+)\)/);
        const regular = /regular/i.test(t);
        const names = namesFrom(t);
        names.forEach((rawName) => {
          entries.push({
            key: `${sheetName}:${r}:${c}:${rawName}`,
            date,
            start: tm ? to24(tm[1], tm[2]) : null,
            end: tm && tm[3] ? to24(tm[3], tm[4]) : null,
            classCode: cls ? normClassCode(cls[1]) : "",
            classLabel: cls ? cls[1].trim() : "",
            rawName,
            regular,
            rawText: t.trim(),
          });
        });
      }
    }
  });

  return entries;
}

/** 讀比對要用的資料 */
export async function loadMatchData(dates) {
  const [classes, ecs, aliases, asc, teachers] = await Promise.all([
    supabase.from("english_classes").select("id, class_name, is_active"),
    supabase.from("english_class_students").select("english_class_id, student_id, status, left_at, students ( id, chinese_name, english_name )"),
    supabase.from("makeup_name_aliases").select("english_class_id, raw_name, student_id"),
    supabase
      .from("class_students")
      .select("student_id, status, classes!inner ( id, class_name, course_type, is_active, class_teachers ( teacher_id, is_primary ) )")
      .eq("status", "ACTIVE")
      .eq("classes.course_type", "AFTER_SCHOOL"),
    supabase.from("teachers").select("id, chinese_name, status"),
  ]);
  for (const res of [classes, ecs, aliases, asc, teachers]) if (res.error) throw res.error;

  let existing = [];
  const closedDays = {};
  if (dates.length) {
    const sorted = [...dates].sort();
    // 公司行事曆上放假、教室不開的日子：課表上的補課不建立
    const off = await supabase
      .from("calendar_day_overrides")
      .select("override_date, override_type, title")
      .in("override_type", ["HOLIDAY", "CLASSROOM_CLOSED"])
      .gte("override_date", sorted[0])
      .lte("override_date", sorted[sorted.length - 1]);
    if (off.error) throw off.error;
    (off.data || []).forEach((o) => {
      closedDays[o.override_date] = o.title || "放假";
    });
    const ex = await supabase
      .from("makeup_classes")
      .select("student_id, makeup_date, start_time")
      .gte("makeup_date", sorted[0])
      .lte("makeup_date", sorted[sorted.length - 1]);
    if (ex.error) throw ex.error;
    existing = ex.data || [];
  }

  const classByCode = {};
  (classes.data || [])
    .filter((c) => c.is_active !== false)
    .forEach((c) => {
      classByCode[normClassCode(c.class_name)] = c;
    });

  const studentsByClass = {};
  (ecs.data || [])
    .filter((r) => r.students && (!r.status || r.status === "ACTIVE") && (!r.left_at || r.left_at >= new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)))
    .forEach((r) => {
      (studentsByClass[r.english_class_id] ||= []).push(r.students);
    });

  const afterSchool = {};
  (asc.data || []).forEach((r) => {
    const cls = r.classes;
    if (!cls || cls.is_active === false) return;
    const ts = cls.class_teachers || [];
    const primary = ts.find((t) => t.is_primary) || ts[0];
    afterSchool[r.student_id] = { classId: cls.id, className: cls.class_name, teacherId: primary?.teacher_id || null };
  });

  const teacherName = {};
  (teachers.data || []).forEach((t) => {
    teacherName[t.id] = t.chinese_name;
  });

  const aliasMap = {};
  (aliases.data || []).forEach((a) => {
    aliasMap[`${a.english_class_id}|${a.raw_name.toLowerCase()}`] = a.student_id;
  });

  const existingKeys = new Set(existing.map((m) => `${m.student_id}|${m.makeup_date}|${String(m.start_time || "").slice(0, 5)}`));

  return { classByCode, studentsByClass, afterSchool, teacherName, aliasMap, existingKeys, closedDays };
}

function lc(s) {
  return String(s || "").trim().toLowerCase();
}

/** 把讀出來的每一筆對到學生，分成 ready / review / skipped */
export function matchEntries(entries, data) {
  const ready = [];
  const review = [];
  const skipped = [];

  entries.forEach((e) => {
    const off = data.closedDays?.[e.date];
    if (off) {
      skipped.push({ ...e, reason: `${off}，不建立` });
      return;
    }
    const cls = data.classByCode[e.classCode];
    if (!cls) {
      skipped.push({ ...e, reason: e.classCode ? `不是本分校的班（${e.classLabel}）` : "看不出是哪一班" });
      return;
    }
    const pool = data.studentsByClass[cls.id] || [];
    let student = null;
    let candidates = [];

    const aliasId = data.aliasMap[`${cls.id}|${lc(e.rawName)}`];
    if (aliasId) student = pool.find((s) => s.id === aliasId) || null;
    if (!student) {
      const exact = pool.filter((s) => lc(s.english_name) === lc(e.rawName));
      if (exact.length === 1) student = exact[0];
      else if (exact.length > 1) candidates = exact;
    }
    if (!student && !candidates.length) {
      const first = lc(e.rawName).split(" ")[0];
      const loose = pool.filter((s) => {
        const en = lc(s.english_name);
        return en && (en === first || en.split(" ")[0] === first || en.startsWith(first) || first.startsWith(en));
      });
      candidates = loose;
    }

    const base = { ...e, englishClassId: cls.id, englishClassName: cls.class_name, pool };
    if (!student) {
      review.push({ ...base, candidates, reason: candidates.length ? "名字對不太到，請確認是誰" : "這班找不到這個名字" });
      return;
    }
    finish(base, student);
  });

  function finish(base, student) {
    const asc = data.afterSchool[student.id];
    if (!asc) {
      skipped.push({ ...base, student, reason: "只上美語，不用通知" });
      return;
    }
    if (data.existingKeys.has(`${student.id}|${base.date}|${base.start || ""}`)) {
      skipped.push({ ...base, student, reason: "已經建過了" });
      return;
    }
    ready.push({
      ...base,
      student,
      afterSchoolClass: asc.className,
      teacherId: asc.teacherId,
      teacherName: data.teacherName[asc.teacherId] || "（這班沒有設定老師）",
    });
  }

  return { ready, review, skipped, finish };
}

/** 確認清單裡手動選了學生 → 重新判斷這一筆 */
export function resolveReview(item, student, data) {
  const out = matchEntries([], data);
  // 「請確認是誰」的說明不能帶過去，不然選完會被當成略過
  const { reason: _r, candidates: _c, ...base } = item;
  out.finish(base, student);
  return out.ready[0] || out.skipped[0];
}

export async function saveAlias(item, studentId) {
  const { error } = await supabase
    .from("makeup_name_aliases")
    .upsert({ english_class_id: item.englishClassId, raw_name: lc(item.rawName), student_id: studentId }, { onConflict: "english_class_id,raw_name" });
  if (error) console.warn("記住名字配對失敗：", error.message);
}

/** 建立補課（同一批共用 import_batch_id，排程會依這批寄「本週補課」給老師） */
export async function createImportedMakeups(items) {
  const batchId = crypto.randomUUID();
  const rows = items.map((it) => ({
    student_id: it.student.id,
    makeup_type: "ENGLISH",
    english_class_id: it.englishClassId,
    course_class_id: null,
    makeup_date: it.date,
    original_makeup_date: it.date,
    start_time: it.start,
    original_start_time: it.start,
    end_time: it.end,
    notify_teacher_id: it.teacherId,
    status: "PENDING",
    note: it.regular ? "美語部課表匯入（Regular 每週固定）" : "美語部課表匯入",
    import_batch_id: batchId,
    updated_at: new Date().toISOString(),
  }));
  const { error } = await supabase.from("makeup_classes").insert(rows);
  if (error) throw error;
  return batchId;
}

/** 某一批匯入，各老師的回覆狀態 */
export async function loadBatchStatus(batchId) {
  const { data, error } = await supabase
    .from("makeup_classes")
    .select("id, makeup_date, start_time, end_time, confirm_status, confirm_note, notify_teacher_id, students ( chinese_name, english_name ), teachers!makeup_classes_notify_teacher_id_fkey ( chinese_name )")
    .eq("import_batch_id", batchId)
    .order("makeup_date");
  if (error) throw error;
  return data || [];
}

export async function loadRecentBatches() {
  const since = new Date(Date.now() - 21 * 86400000).toISOString();
  const { data, error } = await supabase
    .from("makeup_classes")
    .select("id, import_batch_id, created_at, makeup_date, start_time, end_time, status, confirm_status, confirm_note, discuss_resolved_at, discuss_resolution, students ( chinese_name, english_name ), teachers!makeup_classes_notify_teacher_id_fkey ( chinese_name )")
    .not("import_batch_id", "is", null)
    .gte("created_at", since)
    .order("makeup_date");
  if (error) throw error;
  const map = new Map();
  (data || []).forEach((r) => {
    if (!map.has(r.import_batch_id)) map.set(r.import_batch_id, { id: r.import_batch_id, createdAt: r.created_at, rows: [] });
    map.get(r.import_batch_id).rows.push(r);
  });
  return [...map.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** 主管處理「需要商討」：ok 照原時間／reschedule 改時間／cancel 取消（後端會 LINE 通知安親老師） */
export async function resolveDiscussion(id, action, extra = {}) {
  const base = import.meta.env.VITE_API_BASE_URL;
  if (!base) throw new Error("沒有設定後端網址");
  const { data: { session } = {} } = await supabase.auth.getSession();
  const res = await fetch(`${base}/api/makeup/discuss-resolve`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` },
    body: JSON.stringify({ id, action, ...extra }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) throw new Error(data.message || "處理失敗");
  return data;
}
