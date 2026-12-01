import { supabase } from "../lib/supabase";

// 才藝班排課：期別、停課自動補堂、改期。
// 規則：一期一定上滿設定的堂數；不上課的日子（寒暑假＝不在學期內、國定假日、教室休假、停課）不算，期末自動往後延。

const CLOSED_TYPES = new Set(["HOLIDAY", "CLASSROOM_CLOSED", "CLOSURE"]);
export const ACTIVE_STATUSES = new Set(["SCHEDULED", "RESCHEDULED", "COMPLETED"]);

export function isActiveSession(session) {
  return ACTIVE_STATUSES.has(session.status || "SCHEDULED");
}

function parseDate(value) {
  const [y, m, d] = String(value).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function toDateString(date) {
  return date.toISOString().slice(0, 10);
}

function addDays(dateString, days) {
  const date = parseDate(dateString);
  date.setUTCDate(date.getUTCDate() + days);
  return toDateString(date);
}

export async function loadCalendarContext() {
  const [
    { data: semesters, error: semesterError },
    { data: overrides, error: overrideError },
  ] = await Promise.all([
    supabase
      .from("calendar_semesters")
      .select("id, name, start_date, end_date, status")
      .neq("status", "ARCHIVED")
      .order("start_date", { ascending: true }),
    supabase
      .from("calendar_day_overrides")
      .select("id, semester_id, override_date, override_type, title"),
  ]);

  if (semesterError) throw semesterError;
  if (overrideError) throw overrideError;

  const closedDates = new Map();
  (overrides || []).forEach((item) => {
    if (CLOSED_TYPES.has(item.override_type)) {
      closedDates.set(item.override_date, item.title);
    }
  });

  return {
    semesters: (semesters || []).filter((s) => s.start_date && s.end_date),
    closedDates,
  };
}

function findSemester(context, dateString) {
  return context.semesters.find(
    (s) => dateString >= s.start_date && dateString <= s.end_date
  );
}

export function isClassDay(context, dateString) {
  return Boolean(findSemester(context, dateString)) && !context.closedDates.has(dateString);
}

function lastSemesterEnd(context) {
  return context.semesters.map((s) => s.end_date).sort().at(-1) || null;
}

/**
 * 從 fromDate（含）開始，找出 count 個符合星期、在學期內、不是休假、也不在 takenDates 裡的日期。
 */
export function findClassDates({ context, fromDate, weekday, count, takenDates = new Set() }) {
  if (context.semesters.length === 0) {
    throw new Error("行事曆還沒有學期資料，請先到「行事曆 → 管理」建立學期。");
  }

  let candidate = fromDate;
  // 對齊到班級的上課星期
  for (let i = 0; i < 7 && parseDate(candidate).getUTCDay() !== Number(weekday); i += 1) {
    candidate = addDays(candidate, 1);
  }

  const dates = [];
  let safety = 0;
  while (dates.length < count && safety < 520) {
    if (isClassDay(context, candidate) && !takenDates.has(candidate)) {
      dates.push(candidate);
    }
    candidate = addDays(candidate, 7);
    safety += 1;
  }

  if (dates.length < count) {
    const end = lastSemesterEnd(context);
    throw new Error(
      `行事曆只建立到 ${end || "（無）"}，還差 ${count - dates.length} 堂排不進去。請先到「行事曆 → 管理」建立下一個學期。`
    );
  }

  return dates;
}

export async function loadClassTerms(classId) {
  const [
    { data: terms, error: termError },
    { data: sessions, error: sessionError },
  ] = await Promise.all([
    supabase
      .from("course_class_terms")
      .select("*")
      .eq("course_class_id", classId)
      .order("term_number", { ascending: true }),
    supabase
      .from("course_class_sessions")
      .select(
        "id, course_class_id, term_id, session_number, session_date, start_time, end_time, status, original_date, cancel_reason, extended_from_session_id, note"
      )
      .eq("course_class_id", classId)
      .order("session_date", { ascending: true }),
  ]);

  if (termError) throw termError;
  if (sessionError) throw sessionError;

  return { terms: terms || [], sessions: sessions || [] };
}

/**
 * 排下一期（沒有任何期別時就是第 1 期）。
 */
export async function createNextTerm({ classItem, terms, sessions, startDate }) {
  const context = await loadCalendarContext();
  const totalSessions = Number(classItem.total_sessions) || 12;
  const takenDates = new Set(sessions.map((s) => s.session_date));

  const dates = findClassDates({
    context,
    fromDate: startDate,
    weekday: classItem.weekday,
    count: totalSessions,
    takenDates,
  });

  const termNumber = (terms.at(-1)?.term_number || 0) + 1;

  const { data: term, error: termError } = await supabase
    .from("course_class_terms")
    .insert([
      {
        course_class_id: classItem.id,
        term_number: termNumber,
        total_sessions: totalSessions,
        price_per_session: classItem.price_per_session ?? null,
        material_fee: classItem.material_fee ?? 0,
      },
    ])
    .select()
    .single();

  if (termError) throw termError;

  // 資料庫規定同一個班的堂次編號不能重複，所以編號整個班接續往下編（畫面上每期另外從第 1 堂算）
  const baseNumber = Math.max(0, ...sessions.map((s) => s.session_number || 0));
  const now = new Date().toISOString();
  const { error: sessionError } = await supabase
    .from("course_class_sessions")
    .insert(
      dates.map((date, index) => ({
        course_class_id: classItem.id,
        term_id: term.id,
        session_number: baseNumber + index + 1,
        session_date: date,
        start_time: classItem.start_time,
        end_time: classItem.end_time,
        status: "SCHEDULED",
        original_date: null,
        note: null,
        updated_at: now,
      }))
    );

  if (sessionError) {
    // 課堂沒寫進去，就把剛建的期別拿掉，避免留下空的期別
    await supabase.from("course_class_terms").delete().eq("id", term.id);
    throw sessionError;
  }

  return { term, dates };
}

/**
 * 預設的下一期開始日：最後一堂的隔天；完全沒排過就用班級的第一堂日期。
 */
export function getDefaultNextStart(classItem, sessions) {
  const lastDate = sessions.map((s) => s.session_date).sort().at(-1);
  if (lastDate) return addDays(lastDate, 1);
  return classItem.first_lesson_date || null;
}

/**
 * 停課：這堂不算，這一期在期末自動補一堂。
 * 如果後面已經排了下一期，下一期之後「照原排程」的課堂全部往後順延一個上課日。
 */
export async function cancelSession({ classItem, terms, sessions, session, reason }) {
  const context = await loadCalendarContext();
  const term = terms.find((t) => t.id === session.term_id);
  const now = new Date().toISOString();

  const laterTermIds = new Set(
    terms
      .filter((t) => term && t.term_number > term.term_number)
      .map((t) => t.id)
  );

  // 後面各期「照原排程」的課堂（改過期的不動）
  const shiftable = sessions
    .filter(
      (s) =>
        laterTermIds.has(s.term_id) &&
        s.status === "SCHEDULED" &&
        s.id !== session.id
    )
    .sort((a, b) => a.session_date.localeCompare(b.session_date));

  const fixedDates = new Set(
    sessions
      .filter((s) => s.id !== session.id && !shiftable.includes(s))
      .filter((s) => isActiveSession(s))
      .map((s) => s.session_date)
  );
  fixedDates.add(session.session_date); // 停課那天不能再排

  // 要填的位置：後面各期原本的日期，再加上最後面一個新日期
  const lastDate = sessions.map((s) => s.session_date).sort().at(-1);
  const [extraDate] = findClassDates({
    context,
    fromDate: addDays(lastDate, 1),
    weekday: classItem.weekday,
    count: 1,
    takenDates: fixedDates,
  });

  const slots = [...shiftable.map((s) => s.session_date), extraDate];
  const newSessionDate = slots[0];

  const { error: cancelError } = await supabase
    .from("course_class_sessions")
    .update({ status: "CANCELLED", cancel_reason: reason || null, updated_at: now })
    .eq("id", session.id);
  if (cancelError) throw cancelError;

  // 後面的課從最後一堂開始往後搬，避免同一天暫時重複
  for (let i = shiftable.length - 1; i >= 0; i -= 1) {
    const { error } = await supabase
      .from("course_class_sessions")
      .update({ session_date: slots[i + 1], updated_at: now })
      .eq("id", shiftable[i].id);
    if (error) throw error;
  }

  const nextNumber = Math.max(0, ...sessions.map((s) => s.session_number || 0)) + 1;
  const { error: insertError } = await supabase.from("course_class_sessions").insert([
    {
      course_class_id: classItem.id,
      term_id: session.term_id,
      session_number: nextNumber,
      session_date: newSessionDate,
      start_time: session.start_time || classItem.start_time,
      end_time: session.end_time || classItem.end_time,
      status: "SCHEDULED",
      original_date: null,
      extended_from_session_id: session.id,
      note: "停課補堂",
      updated_at: now,
    },
  ]);
  if (insertError) throw insertError;

  return { newSessionDate, shiftedCount: shiftable.length };
}

/**
 * 取消停課：只有在補上去的那堂還是全班最後一堂、而且沒改過時才能直接還原。
 */
export function canRestoreSession(sessions, session) {
  const extension = sessions.find((s) => s.extended_from_session_id === session.id);
  if (!extension) return { ok: false, reason: "找不到這堂停課時補上的課。" };
  const lastDate = sessions
    .filter((s) => isActiveSession(s))
    .map((s) => s.session_date)
    .sort()
    .at(-1);
  if (extension.status !== "SCHEDULED" || extension.session_date !== lastDate) {
    return {
      ok: false,
      reason: "停課後補上的那堂已經不是最後一堂（後面又排了課或改過期），無法自動還原，請改用「改期」調整。",
    };
  }
  return { ok: true, extension };
}

export async function restoreSession({ sessions, session }) {
  const check = canRestoreSession(sessions, session);
  if (!check.ok) throw new Error(check.reason);
  const now = new Date().toISOString();

  const { error: deleteError } = await supabase
    .from("course_class_sessions")
    .delete()
    .eq("id", check.extension.id);
  if (deleteError) throw deleteError;

  const { error } = await supabase
    .from("course_class_sessions")
    .update({ status: "SCHEDULED", cancel_reason: null, updated_at: now })
    .eq("id", session.id);
  if (error) throw error;
}

/**
 * 改期：這堂改到別天上，堂數不變。
 */
export async function rescheduleSession({ sessions, session, newDate, startTime, endTime }) {
  const clash = sessions.find(
    (s) => s.id !== session.id && s.session_date === newDate && isActiveSession(s)
  );
  if (clash) throw new Error(`${newDate} 這個班已經有課了。`);

  const { error } = await supabase
    .from("course_class_sessions")
    .update({
      session_date: newDate,
      start_time: startTime || session.start_time,
      end_time: endTime || session.end_time,
      original_date: session.original_date || session.session_date,
      status: "RESCHEDULED",
      updated_at: new Date().toISOString(),
    })
    .eq("id", session.id);
  if (error) throw error;
}

/**
 * 刪除一整期（只允許刪最後一期，避免中間斷掉）。
 */
export async function deleteLastTerm({ terms, term }) {
  if (terms.at(-1)?.id !== term.id) {
    throw new Error("只能刪除最後一期。");
  }
  const { error: sessionError } = await supabase
    .from("course_class_sessions")
    .delete()
    .eq("term_id", term.id);
  if (sessionError) throw sessionError;
  const { error } = await supabase.from("course_class_terms").delete().eq("id", term.id);
  if (error) throw error;
}
