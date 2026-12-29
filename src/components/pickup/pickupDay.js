// 首頁用：算出某一天的接車趟次（邏輯同 TodayPickupPanel）
import { supabase } from "../../lib/supabase";
import { getStudentPickupDecision } from "./pickupStudentSchedule";
import { breakName, loadSemesterRanges, inPickupWindow, PICKUP_STUDENT_OR, PICKUP_STUDENT_COLS } from "./pickupBreaks";

const WEEKDAY_COLUMNS = {
  1: "monday_time",
  2: "tuesday_time",
  3: "wednesday_time",
  4: "thursday_time",
  5: "friday_time",
};

const GRADE_GROUP_MAP = {
  一年級: "LOW",
  二年級: "LOW",
  三年級: "MIDDLE",
  四年級: "MIDDLE",
  五年級: "HIGH",
  六年級: "HIGH",
};

function normalizeTime(value) {
  return value ? String(value).slice(0, 5) : "";
}

function getTimePeriod(value) {
  const time = normalizeTime(value);
  if (!time) return "";
  return time < "14:00" ? "NOON" : "AFTERNOON";
}

function fallbackTime(period) {
  if (period === "NOON") return "12:20";
  if (period === "AFTERNOON") return "15:30";
  return "";
}

export function getShortName(name) {
  const trimmed = String(name || "").trim();
  return trimmed.length > 2 ? trimmed.slice(-2) : trimmed;
}

export function staffIncludes(teacherNames, shortName) {
  return (teacherNames || []).some((name) =>
    String(name)
      .split(/[\/、,，\s]+/)
      .map((part) => part.trim())
      .includes(shortName)
  );
}

export async function loadPickupDay(dateKey) {
  const [y, m, d] = dateKey.split("-").map(Number);
  const weekday = new Date(y, m - 1, d, 12).getDay();
  const column = WEEKDAY_COLUMNS[weekday];

  const [
    studentsResult,
    rulesResult,
    staffResult,
    closuresResult,
    overridesResult,
    weeklyResult,
    exceptionsResult,
  ] = await Promise.all([
    supabase.from("students").select(`id, school, current_grade, ${PICKUP_STUDENT_COLS}`).or(PICKUP_STUDENT_OR),
    supabase.from("pickup_rules").select("*").eq("is_active", true),
    supabase.from("pickup_staff_rules").select("*").eq("is_active", true),
    supabase.from("pickup_closures").select("*").eq("is_active", true).eq("closure_date", dateKey),
    supabase
      .from("calendar_day_overrides")
      .select("override_date, override_type, title")
      .eq("override_date", dateKey),
    supabase.from("pickup_student_weekly_rules").select("*").eq("is_active", true),
    supabase
      .from("pickup_student_date_exceptions")
      .select("*")
      .eq("is_active", true)
      .eq("pickup_date", dateKey),
  ]);

  for (const result of [
    studentsResult,
    rulesResult,
    staffResult,
    closuresResult,
    overridesResult,
    weeklyResult,
    exceptionsResult,
  ]) {
    if (result.error) throw result.error;
  }

  const brk = breakName(dateKey, await loadSemesterRanges().catch(() => []));
  const dayOff =
    (overridesResult.data || []).find(
      (item) => item.override_type === "HOLIDAY" || item.override_type === "CLASSROOM_CLOSED"
    ) || (brk ? { title: brk, override_type: "HOLIDAY" } : null);
  const closures = closuresResult.data || [];
  const allClosure = closures.find((closure) => closure.closure_scope === "ALL");

  if (!column) return { groups: [], offReason: "週末" };
  if (dayOff || allClosure) {
    return { groups: [], offReason: dayOff?.title || allClosure?.reason || "停接" };
  }

  const rules = rulesResult.data || [];
  const staffRules = staffResult.data || [];
  const groupMap = new Map();

  (studentsResult.data || []).filter((student) => inPickupWindow(student, dateKey)).forEach((student) => {
    const school = student.school?.trim();
    const gradeGroup = GRADE_GROUP_MAP[student.current_grade];
    if (!school || !gradeGroup) return;
    if (closures.some((c) => c.closure_scope === "SCHOOL" && c.school === school)) return;

    const decision = getStudentPickupDecision({
      studentId: student.id,
      dateKey,
      weeklyRules: weeklyResult.data || [],
      dateExceptions: exceptionsResult.data || [],
    });
    if (!decision.shouldPickup) return;

    const rule = rules.find((r) => r.school === school && r.grade_group === gradeGroup);
    let time = normalizeTime(rule?.[column]);

    if (decision.pickupPeriod) {
      const periodTimes = rules
        .filter((r) => r.school === school)
        .map((r) => normalizeTime(r[column]))
        .filter((t) => t && getTimePeriod(t) === decision.pickupPeriod)
        .sort();
      time = periodTimes[0] || fallbackTime(decision.pickupPeriod);
    }
    if (!time) return;

    const key = `${time}|${school}`;
    if (!groupMap.has(key)) {
      const staff = staffRules.find(
        (s) =>
          s.school === school &&
          Number(s.weekday) === weekday &&
          normalizeTime(s.pickup_time) === time
      );
      groupMap.set(key, {
        key,
        school,
        pickupTime: time,
        teacherNames: Array.isArray(staff?.staff_names) ? staff.staff_names : [],
        count: 0,
      });
    }
    groupMap.get(key).count += 1;
  });

  const groups = Array.from(groupMap.values()).sort(
    (a, b) => a.pickupTime.localeCompare(b.pickupTime) || a.school.localeCompare(b.school, "zh-Hant")
  );

  return { groups, offReason: "" };
}
