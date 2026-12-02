// 首頁用：某一天的點心總份數（算法同「月點心表」的當日總計）
import { supabase } from "../lib/supabase";
import { getStudentPickupDecision } from "../components/pickup/pickupStudentSchedule";

function isMembershipActiveOnDate(membership, dateString) {
  if (!membership?.joined_at) return false;
  if (membership.joined_at > dateString) return false;
  if (membership.left_at && membership.left_at < dateString) return false;
  return true;
}

export async function loadSnackDayTotal(dateString) {
  const [y, m, d] = dateString.split("-").map(Number);
  const weekday = new Date(y, m - 1, d, 12).getDay();
  if (weekday === 0 || weekday === 6) return { total: null, offReason: "週末" };

  const { data: semesters, error: semesterError } = await supabase
    .from("calendar_semesters")
    .select("id, start_date, end_date")
    .lte("start_date", dateString)
    .gte("end_date", dateString);
  if (semesterError) throw semesterError;

  const semester = (semesters || [])[0];
  if (!semester) return { total: null, offReason: "不在學期內" };

  const [
    overrideResult,
    classResult,
    weeklyResult,
    exceptionResult,
    settingResult,
    dailyExceptionResult,
    adjustmentResult,
    externalResult,
  ] = await Promise.all([
    supabase
      .from("calendar_day_overrides")
      .select("override_type, title")
      .eq("semester_id", semester.id)
      .eq("override_date", dateString),
    supabase
      .from("classes")
      .select("id, start_date, end_date")
      .eq("course_type", "AFTER_SCHOOL"),
    supabase.from("pickup_student_weekly_rules").select("*").eq("is_active", true),
    supabase
      .from("pickup_student_date_exceptions")
      .select("*")
      .eq("is_active", true)
      .eq("pickup_date", dateString),
    supabase.from("snack_class_settings").select("class_id, teacher_eats_snack").eq("semester_id", semester.id),
    supabase
      .from("snack_daily_exceptions")
      .select("subject_id, exclude_from_snack")
      .eq("semester_id", semester.id)
      .eq("subject_type", "STUDENT")
      .eq("service_date", dateString),
    supabase
      .from("snack_daily_adjustments")
      .select("class_id, quantity_delta")
      .eq("semester_id", semester.id)
      .eq("service_date", dateString),
    supabase
      .from("snack_external_orders")
      .select("id")
      .eq("semester_id", semester.id)
      .eq("service_date", dateString),
  ]);

  for (const result of [
    overrideResult,
    classResult,
    weeklyResult,
    exceptionResult,
    settingResult,
    dailyExceptionResult,
    adjustmentResult,
    externalResult,
  ]) {
    if (result.error) throw result.error;
  }

  const closed = (overrideResult.data || []).find(
    (item) => item.override_type === "HOLIDAY" || item.override_type === "CLASSROOM_CLOSED"
  );
  if (closed) return { total: null, offReason: closed.title || "放假" };

  const classes = (classResult.data || []).filter(
    (item) =>
      (!item.start_date || item.start_date <= dateString) &&
      (!item.end_date || item.end_date >= dateString)
  );
  const classIds = classes.map((item) => item.id);
  if (classIds.length === 0) return { total: 0, offReason: "" };

  const { data: memberships, error: membershipError } = await supabase
    .from("class_students")
    .select("class_id, student_id, joined_at, left_at")
    .in("class_id", classIds)
    .lte("joined_at", dateString);
  if (membershipError) throw membershipError;

  const excluded = new Set(
    (dailyExceptionResult.data || [])
      .filter((item) => item.exclude_from_snack === true)
      .map((item) => item.subject_id)
  );

  let total = 0;

  classIds.forEach((classId) => {
    const present = new Set();
    const active = new Set();
    (memberships || []).forEach((membership) => {
      if (membership.class_id !== classId) return;
      if (!isMembershipActiveOnDate(membership, dateString)) return;
      active.add(membership.student_id);
      const decision = getStudentPickupDecision({
        studentId: membership.student_id,
        dateKey: dateString,
        weeklyRules: weeklyResult.data || [],
        dateExceptions: exceptionResult.data || [],
      });
      if (decision.status === "ABSENT") return;
      present.add(membership.student_id);
    });

    // 與月點心表一致：臨時不吃以「在班名單」計
    const excludedCount = [...active].filter((id) => excluded.has(id)).length;
    const teacher = (settingResult.data || []).find((item) => item.class_id === classId)
      ?.teacher_eats_snack
      ? 1
      : 0;
    const adjustment = Number(
      (adjustmentResult.data || []).find((item) => item.class_id === classId)?.quantity_delta || 0
    );

    total += present.size + teacher - excludedCount + adjustment;
  });

  total += (externalResult.data || []).length;

  return { total, offReason: "" };
}
