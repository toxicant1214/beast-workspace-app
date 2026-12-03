// 老師手機版：今天自己班要拿幾份點心＋各品項口味
import { supabase } from "../lib/supabase";
import { getStudentPickupDecision } from "../components/pickup/pickupStudentSchedule";

function memberActive(m, day) {
  if (!m?.joined_at || m.joined_at > day) return false;
  if (m.left_at && m.left_at < day) return false;
  return true;
}

function studentName(s) {
  return s?.chinese_name || s?.english_name || "未命名";
}

export async function loadTeacherSnackDay(day, teacherId) {
  const [y, mo, d] = day.split("-").map(Number);
  const weekday = new Date(y, mo - 1, d, 12).getDay();
  if (weekday === 0 || weekday === 6) return { offReason: "週末沒有點心", classes: [], items: [] };

  const { data: semesters, error: semErr } = await supabase
    .from("calendar_semesters")
    .select("id")
    .lte("start_date", day)
    .gte("end_date", day);
  if (semErr) throw semErr;
  const semester = (semesters || [])[0];
  if (!semester) return { offReason: "不在學期內", classes: [], items: [] };

  const [overrideRes, linkRes, classRes] = await Promise.all([
    supabase
      .from("calendar_day_overrides")
      .select("override_type, title")
      .eq("semester_id", semester.id)
      .eq("override_date", day),
    supabase.from("class_teachers").select("class_id").eq("teacher_id", teacherId),
    supabase
      .from("classes")
      .select("id, class_name, start_date, end_date")
      .eq("course_type", "AFTER_SCHOOL"),
  ]);
  for (const r of [overrideRes, linkRes, classRes]) if (r.error) throw r.error;

  const closed = (overrideRes.data || []).find(
    (o) => o.override_type === "HOLIDAY" || o.override_type === "CLASSROOM_CLOSED"
  );
  if (closed) return { offReason: closed.title || "放假", classes: [], items: [] };

  const myIds = new Set((linkRes.data || []).map((l) => l.class_id));
  const myClasses = (classRes.data || []).filter(
    (c) =>
      myIds.has(c.id) &&
      (!c.start_date || c.start_date <= day) &&
      (!c.end_date || c.end_date >= day)
  );
  const classIds = myClasses.map((c) => c.id);

  const [itemRes, memberRes, weeklyRes, excRes, settingRes, dailyExcRes, adjRes, teacherChoiceRes] =
    await Promise.all([
      supabase
        .from("snack_items")
        .select("id, name, requires_option, sort_order, snack_item_options ( id, name, is_active, sort_order )")
        .eq("semester_id", semester.id)
        .eq("is_active", true)
        .order("sort_order", { ascending: true }),
      classIds.length
        ? supabase
            .from("class_students")
            .select("class_id, student_id, joined_at, left_at, students ( id, chinese_name, english_name )")
            .in("class_id", classIds)
            .lte("joined_at", day)
        : Promise.resolve({ data: [] }),
      supabase.from("pickup_student_weekly_rules").select("*").eq("is_active", true),
      supabase
        .from("pickup_student_date_exceptions")
        .select("*")
        .eq("is_active", true)
        .eq("pickup_date", day),
      supabase.from("snack_class_settings").select("class_id, teacher_eats_snack").eq("semester_id", semester.id),
      supabase
        .from("snack_daily_exceptions")
        .select("subject_id, exclude_from_snack")
        .eq("semester_id", semester.id)
        .eq("subject_type", "STUDENT")
        .eq("service_date", day),
      supabase
        .from("snack_daily_adjustments")
        .select("class_id, quantity_delta")
        .eq("semester_id", semester.id)
        .eq("service_date", day),
      classIds.length
        ? supabase
            .from("snack_teacher_choices")
            .select("class_id, snack_item_id, snack_item_option_id, quantity")
            .eq("semester_id", semester.id)
            .in("class_id", classIds)
        : Promise.resolve({ data: [] }),
    ]);
  for (const r of [itemRes, memberRes, weeklyRes, excRes, settingRes, dailyExcRes, adjRes, teacherChoiceRes]) {
    if (r.error) throw r.error;
  }

  const excluded = new Set(
    (dailyExcRes.data || []).filter((e) => e.exclude_from_snack === true).map((e) => e.subject_id)
  );

  const classes = myClasses.map((c) => {
    const active = [];
    const eaters = [];
    let absent = 0;
    (memberRes.data || []).forEach((m) => {
      if (m.class_id !== c.id || !memberActive(m, day)) return;
      active.push(m.student_id);
      const decision = getStudentPickupDecision({
        studentId: m.student_id,
        dateKey: day,
        weeklyRules: weeklyRes.data || [],
        dateExceptions: excRes.data || [],
      });
      if (decision.status === "ABSENT") {
        absent += 1;
        return;
      }
      if (excluded.has(m.student_id)) return;
      eaters.push({ id: m.student_id, name: studentName(m.students) });
    });
    eaters.sort((a, b) => a.name.localeCompare(b.name, "zh-Hant"));
    const excludedCount = active.filter((id) => excluded.has(id)).length;
    const presentCount = active.length - absent;
    const teacherEats = Boolean(
      (settingRes.data || []).find((s) => s.class_id === c.id)?.teacher_eats_snack
    );
    const adjustment = (adjRes.data || [])
      .filter((a) => a.class_id === c.id)
      .reduce((sum, a) => sum + Number(a.quantity_delta || 0), 0);
    return {
      id: c.id,
      name: c.class_name,
      eaters,
      absent,
      teacherEats,
      adjustment,
      total: presentCount + (teacherEats ? 1 : 0) - excludedCount + adjustment,
    };
  });

  return {
    offReason: "",
    semesterId: semester.id,
    classes,
    items: itemRes.data || [],
    teacherChoices: teacherChoiceRes.data || [],
  };
}

/** 某品項：這個班每種口味幾份、哪些孩子 */
export async function loadClassFlavorCounts({ semesterId, item, classInfo, teacherChoices }) {
  const ids = classInfo.eaters.map((e) => e.id);
  let choices = [];
  if (ids.length) {
    const { data, error } = await supabase
      .from("snack_student_choices")
      .select("student_id, snack_item_option_id, quantity")
      .eq("semester_id", semesterId)
      .eq("snack_item_id", item.id)
      .in("student_id", ids);
    if (error) throw error;
    choices = data || [];
  }
  const byStudent = new Map(choices.map((c) => [c.student_id, c]));
  const options = [...(item.snack_item_options || [])].sort(
    (a, b) => (a.sort_order || 0) - (b.sort_order || 0)
  );
  const groups = new Map(options.map((o) => [o.id, { option: o, names: [] }]));
  const unselected = [];

  const place = (choice, name) => {
    const key = choice?.snack_item_option_id;
    if (key && groups.has(key)) groups.get(key).names.push(name);
    else unselected.push(name);
  };

  classInfo.eaters.forEach((e) => place(byStudent.get(e.id), e.name));
  if (classInfo.teacherEats) {
    const tc = teacherChoices.find((t) => t.class_id === classInfo.id && t.snack_item_id === item.id);
    place(tc, "老師");
  }

  return {
    rows: [...groups.values()].filter((g) => g.names.length || g.option.is_active),
    unselected,
  };
}
