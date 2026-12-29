import { useEffect, useMemo, useState } from "react";
import { supabase } from "../../lib/supabase";
import { getStudentPickupDecision } from "./pickupStudentSchedule";
import { breakName, loadSemesterRanges, inPickupWindow, PICKUP_STUDENT_OR } from "./pickupBreaks";

const WEEKDAYS = [
  { value: 1, label: "星期一", column: "monday_time" },
  { value: 2, label: "星期二", column: "tuesday_time" },
  { value: 3, label: "星期三", column: "wednesday_time" },
  { value: 4, label: "星期四", column: "thursday_time" },
  { value: 5, label: "星期五", column: "friday_time" },
];

const GRADE_GROUP_MAP = {
  一年級: "LOW",
  二年級: "LOW",
  三年級: "MIDDLE",
  四年級: "MIDDLE",
  五年級: "HIGH",
  六年級: "HIGH",
};

const SCHOOL_ORDER = ["麗園", "麗林", "頭湖", "新林", "南勢", "東湖"];

function normalizeTime(value) {
  if (!value) return "";
  return String(value).slice(0, 5);
}

function getTimePeriod(value) {
  const time = normalizeTime(value);

  if (!time) return "";

  return time < "14:00"
    ? "NOON"
    : "AFTERNOON";
}

function getFallbackTimeByPeriod(period) {
  if (period === "NOON") {
    return "12:20";
  }

  if (period === "AFTERNOON") {
    return "15:30";
  }

  return "";
}

function getStudentName(student) {
  return (
    student.chinese_name ||
    student.name ||
    student.student_name ||
    student.full_name ||
    student.english_name ||
    "未命名學生"
  );
}

function getSchoolOrder(school) {
  const index = SCHOOL_ORDER.indexOf(school);
  return index === -1 ? 999 : index;
}

function parseDateKey(dateKey) {
  if (!dateKey) {
    return null;
  }

  const [year, month, day] = String(dateKey)
    .split("-")
    .map(Number);

  if (!year || !month || !day) {
    return null;
  }

  return new Date(
    year,
    month - 1,
    day,
    12,
    0,
    0
  );
}

function formatSelectedDate(dateKey) {
  const date = parseDateKey(dateKey);

  if (!date) {
    return "";
  }

  return new Intl.DateTimeFormat("zh-TW", {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  }).format(date);
}

function getTodayDateKey() {
  const now = new Date();
  const offset = now.getTimezoneOffset();

  return new Date(
    now.getTime() -
      offset * 60 * 1000
  )
    .toISOString()
    .slice(0, 10);
}

// 接車名單裡的老師名字是全名後兩個字（例：陳芝尹 → 芝尹）
function getShortName(name) {
  const trimmed = String(name || "").trim();
  return trimmed.length > 2 ? trimmed.slice(-2) : trimmed;
}

function staffIncludes(teacherNames, shortName) {
  return (teacherNames || []).some((name) =>
    String(name)
      .split(/[\/、,，\s]+/)
      .map((part) => part.trim())
      .includes(shortName)
  );
}

function getNowTime() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(
    now.getMinutes()
  ).padStart(2, "0")}`;
}

function TodayPickupPanel({
  selectedDate,
  mobile = false,
  currentTeacher = null,
}) {
  const [students, setStudents] = useState([]);
  const [rules, setRules] = useState([]);
  const [staffRules, setStaffRules] = useState([]);
  const [closures, setClosures] = useState([]);
  const [dayOverrides, setDayOverrides] = useState([]);
  const [semesterRanges, setSemesterRanges] = useState([]);
  const [studentWeeklyRules, setStudentWeeklyRules] = useState([]);
  const [studentDateExceptions, setStudentDateExceptions] = useState([]);
  const [isLoading, setIsLoading] = useState(true);

  // 手機版：依老師篩選
  const [myTeachers, setMyTeachers] = useState([]);
  const [staffFilter, setStaffFilter] = useState(() =>
    currentTeacher?.role === "teacher"
      ? getShortName(currentTeacher.chinese_name)
      : "ALL"
  );
  const [openGroupKey, setOpenGroupKey] = useState("");
  // 老師帳號：只能看自己的接車，不能切換看別人
  const isTeacherSelf = currentTeacher?.role === "teacher";
  // 主管手機版：週一到週五接車老師總表，目前看哪一天
  const [weekViewDay, setWeekViewDay] = useState(null);

  useEffect(() => {
    if (!mobile) return;
    supabase
      .from("teachers")
      .select("id, chinese_name")
      .eq("status", "active")
      .neq("role", "admin")
      .order("chinese_name", { ascending: true })
      .then(({ data }) => setMyTeachers(data || []));
  }, [mobile]);
  const [errorMessage, setErrorMessage] = useState("");

  const effectiveSelectedDate =
    selectedDate ||
    getTodayDateKey();

  const selectedDateObject =
    parseDateKey(
      effectiveSelectedDate
    );

  const selectedWeekday =
    selectedDateObject?.getDay();

  const selectedConfig =
    WEEKDAYS.find(
      (weekday) =>
        weekday.value ===
        selectedWeekday
    );

  useEffect(() => {
    loadData();
  }, []);

  async function loadData() {
    setIsLoading(true);
    setErrorMessage("");

    const [
      studentsResult,
      rulesResult,
      staffResult,
      closuresResult,
      overridesResult,
      studentWeeklyResult,
      studentExceptionsResult,
    ] = await Promise.all([
      supabase
        .from("students")
        .select("*")
        .or(PICKUP_STUDENT_OR),
      supabase
        .from("pickup_rules")
        .select("*")
        .eq("is_active", true),
      supabase
        .from("pickup_staff_rules")
        .select("*")
        .eq("is_active", true),
      supabase
        .from("pickup_closures")
        .select("*")
        .eq("is_active", true),
      supabase
        .from("calendar_day_overrides")
        .select(
          "id, semester_id, override_date, override_type, title, notes"
        ),
      supabase
        .from("pickup_student_weekly_rules")
        .select("*")
        .eq("is_active", true),
      supabase
        .from("pickup_student_date_exceptions")
        .select("*")
        .eq("is_active", true),
    ]);

    if (studentsResult.error) {
      setErrorMessage(
        `讀取學生資料失敗：${studentsResult.error.message}`
      );
      setIsLoading(false);
      return;
    }

    if (rulesResult.error) {
      setErrorMessage(
        `讀取接車規則失敗：${rulesResult.error.message}`
      );
      setIsLoading(false);
      return;
    }

    if (staffResult.error) {
      setErrorMessage(
        `讀取接車老師失敗：${staffResult.error.message}`
      );
      setIsLoading(false);
      return;
    }

    if (closuresResult.error) {
      setErrorMessage(
        `讀取臨時停接安排失敗：${closuresResult.error.message}`
      );
      setIsLoading(false);
      return;
    }

    if (overridesResult.error) {
      setErrorMessage(
        `讀取行事曆重要日期失敗：${overridesResult.error.message}`
      );
      setIsLoading(false);
      return;
    }

    if (studentWeeklyResult.error) {
      setErrorMessage(
        `讀取學生固定接送設定失敗：${studentWeeklyResult.error.message}`
      );
      setIsLoading(false);
      return;
    }

    if (studentExceptionsResult.error) {
      setErrorMessage(
        `讀取學生單日接送例外失敗：${studentExceptionsResult.error.message}`
      );
      setIsLoading(false);
      return;
    }

    setStudents(studentsResult.data ?? []);
    setRules(rulesResult.data ?? []);
    setStaffRules(staffResult.data ?? []);
    setClosures(closuresResult.data ?? []);
    setDayOverrides(overridesResult.data ?? []);
    loadSemesterRanges().then(setSemesterRanges).catch(() => setSemesterRanges([]));
    setStudentWeeklyRules(studentWeeklyResult.data ?? []);
    setStudentDateExceptions(studentExceptionsResult.data ?? []);
    setIsLoading(false);
  }


  const breakTitle = breakName(effectiveSelectedDate, semesterRanges);
  const sharedDayOff =
    dayOverrides.find(
      (item) =>
        item.override_date === effectiveSelectedDate &&
        (
          item.override_type === "HOLIDAY" ||
          item.override_type === "CLASSROOM_CLOSED"
        )
    ) || (breakTitle ? { title: breakTitle, override_type: "HOLIDAY" } : null);

  const allClosure = closures.find(
    (closure) =>
      closure.closure_date === effectiveSelectedDate &&
      closure.closure_scope === "ALL"
  );

  function getSchoolClosure(school) {
    return closures.find(
      (closure) =>
        closure.closure_date === effectiveSelectedDate &&
        closure.closure_scope === "SCHOOL" &&
        closure.school === school
    );
  }

  const pickupGroups = useMemo(() => {
    if (!selectedConfig) return [];
    if (sharedDayOff || allClosure) return [];

    const groupMap = new Map();

    students.filter((st) => inPickupWindow(st, effectiveSelectedDate)).forEach((student) => {
      const school = student.school?.trim();
      const gradeGroup =
        GRADE_GROUP_MAP[student.current_grade];

      if (!school || !gradeGroup) return;
      if (getSchoolClosure(school)) return;

      const pickupDecision = getStudentPickupDecision({
        studentId: student.id,
        dateKey: effectiveSelectedDate,
        weeklyRules: studentWeeklyRules,
        dateExceptions: studentDateExceptions,
      });

      if (!pickupDecision.shouldPickup) return;

      const matchingRule = rules.find(
        (rule) =>
          rule.school === school &&
          rule.grade_group === gradeGroup
      );

      const defaultPickupTime = normalizeTime(
        matchingRule?.[selectedConfig.column]
      );

      const pickupPeriod =
        pickupDecision.pickupPeriod ||
        "";

      let pickupTime =
        defaultPickupTime;

      if (pickupPeriod) {
        const schoolPeriodTimes = rules
          .filter(
            (rule) =>
              rule.school === school
          )
          .map((rule) =>
            normalizeTime(
              rule[selectedConfig.column]
            )
          )
          .filter(
            (time) =>
              time &&
              getTimePeriod(time) ===
                pickupPeriod
          )
          .sort();

        pickupTime =
          schoolPeriodTimes[0] ||
          getFallbackTimeByPeriod(
            pickupPeriod
          );
      }

      if (!pickupTime) return;

      const key = `${pickupTime}|${school}`;

      if (!groupMap.has(key)) {
        const matchingStaffRule = staffRules.find(
          (staffRule) =>
            staffRule.school === school &&
            Number(staffRule.weekday) === selectedWeekday &&
            normalizeTime(staffRule.pickup_time) === pickupTime
        );

        groupMap.set(key, {
          key,
          school,
          pickupTime,
          teacherNames: Array.isArray(
            matchingStaffRule?.staff_names
          )
            ? matchingStaffRule.staff_names
            : [],
          students: [],
        });
      }

      groupMap.get(key).students.push({
        ...student,
        pickupDecisionSource:
          pickupDecision.source,
        pickupPeriodOverride:
          pickupDecision.pickupPeriod ||
          null,
      });
    });

    return Array.from(groupMap.values())
      .map((group) => ({
        ...group,
        students: [...group.students].sort((a, b) =>
          getStudentName(a).localeCompare(
            getStudentName(b),
            "zh-Hant"
          )
        ),
      }))
      .sort((a, b) => {
        const timeCompare = a.pickupTime.localeCompare(
          b.pickupTime
        );

        if (timeCompare !== 0) return timeCompare;

        const schoolCompare =
          getSchoolOrder(a.school) -
          getSchoolOrder(b.school);

        if (schoolCompare !== 0) return schoolCompare;

        return a.school.localeCompare(b.school, "zh-Hant");
      });
  }, [
    students,
    effectiveSelectedDate,
    rules,
    staffRules,
    selectedConfig,
    selectedWeekday,
    closures,
    dayOverrides,
    sharedDayOff,
    allClosure,
    studentWeeklyRules,
    studentDateExceptions,
    effectiveSelectedDate,
  ]);

  const totalStudents = useMemo(
    () =>
      pickupGroups.reduce(
        (sum, group) => sum + group.students.length,
        0
      ),
    [pickupGroups]
  );

  if (mobile && !isLoading) {
    return renderMobile();
  }

  function renderMobile() {
    const isToday = effectiveSelectedDate === getTodayDateKey();
    const nowTime = getNowTime();

    const groups =
      staffFilter === "ALL"
        ? pickupGroups
        : pickupGroups.filter((group) =>
            staffIncludes(group.teacherNames, staffFilter)
          );

    const nextKey = isToday
      ? groups.find((group) => group.pickupTime >= nowTime)?.key || ""
      : "";

    const schoolClosures = closures.filter(
      (closure) =>
        closure.closure_date === effectiveSelectedDate &&
        closure.closure_scope === "SCHOOL"
    );

    const totalStudents = groups.reduce(
      (sum, group) => sum + group.students.length,
      0
    );

    function studentTag(student) {
      if (student.pickupPeriodOverride === "NOON") return "改中午";
      if (student.pickupPeriodOverride === "AFTERNOON") return "改下午";
      if (student.pickupDecisionSource === "DATE_EXCEPTION") return "今日特殊";
      return "";
    }

    return (
      <section style={{ display: "grid", gap: "12px" }}>
        {isTeacherSelf ? (
          <div style={{ fontSize: "14px", color: "#6c6055" }}>
            {currentTeacher?.chinese_name} 的接車
          </div>
        ) : (
        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: "10px",
            fontSize: "14px",
            color: "#6c6055",
          }}
        >
          接車老師
          <select
            value={staffFilter}
            onChange={(event) => {
              setStaffFilter(event.target.value);
              setOpenGroupKey("");
            }}
            style={{
              flex: 1,
              height: "42px",
              padding: "0 12px",
              border: "1px solid #e4dcd2",
              borderRadius: "12px",
              background: "rgba(255,255,255,0.66)",
              font: "inherit",
              fontSize: "16px", boxShadow: "0 8px 24px rgba(162, 101, 47,0.08)" }}
          >
            <option value="ALL">全部</option>
            {myTeachers.map((teacher) => (
              <option key={teacher.id} value={getShortName(teacher.chinese_name)}>
                {teacher.chinese_name}
              </option>
            ))}
          </select>
        </label>
        )}

        {errorMessage ? (
          <div className="pickupStaffError">{errorMessage}</div>
        ) : null}

        {sharedDayOff || allClosure ? (
          <div
            style={{
              padding: "14px 16px",
              borderRadius: "14px",
              background: "#fbeceb",
              color: "#b2453f",
              fontWeight: 700,
            }}
          >
            今天全體停接：
            {sharedDayOff?.title || allClosure?.reason || "沒有接車安排"}
          </div>
        ) : null}

        {schoolClosures.map((closure) => (
          <div
            key={closure.id || closure.school}
            style={{
              padding: "10px 14px",
              borderRadius: "12px",
              background: "#fbeceb",
              color: "#b2453f",
              fontSize: "14px",
              fontWeight: 700,
            }}
          >
            {closure.school}停接{closure.reason ? `：${closure.reason}` : ""}
          </div>
        ))}

        {!sharedDayOff && !allClosure && !selectedConfig ? (
          <div style={{ padding: "28px 0", textAlign: "center", color: "#998b7e" }}>
            週末沒有接車
          </div>
        ) : null}

        {!sharedDayOff && !allClosure && selectedConfig ? (
          groups.length === 0 ? (
            <div
              style={{
                padding: "28px 16px",
                textAlign: "center",
                color: "#998b7e",
                border: "1px dashed #e3dbd0",
                borderRadius: "14px",
              }}
            >
              {staffFilter === "ALL" ? "今天沒有接車資料" : "這位老師今天沒有接車"}
            </div>
          ) : (
            <>
              <div style={{ fontSize: "13px", color: "#807164" }}>
                共 {groups.length} 趟、{groups.reduce((sum, g) => sum + g.students.length, 0)} 位學生
              </div>

              {groups.map((group) => {
                const isOpen = openGroupKey === group.key;
                const isNext = group.key === nextKey;
                const isPast = isToday && group.pickupTime < nowTime && !isNext;

                return (
                  <article
                    key={group.key}
                    style={{
                      border: `1px solid ${isNext ? "#ad703a" : "#e9e3db"}`,
                      borderRadius: "14px",
                      background: "#fff",
                      opacity: isPast ? 0.55 : 1,
                      overflow: "hidden",
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setOpenGroupKey(isOpen ? "" : group.key)}
                      style={{
                        width: "100%",
                        display: "grid",
                        gridTemplateColumns: "64px 1fr auto",
                        alignItems: "center",
                        gap: "10px",
                        padding: "12px 14px",
                        border: "none",
                        background: isNext ? "#f9f4ed" : "transparent",
                        font: "inherit",
                        textAlign: "left",
                        cursor: "pointer",
                        color: "#4c3a2a",
                      }}
                    >
                      <span style={{ fontSize: "20px", fontWeight: 800 }}>
                        {group.pickupTime}
                      </span>
                      <span style={{ minWidth: 0 }}>
                        <span style={{ display: "block", fontSize: "16px", fontWeight: 700 }}>
                          {group.school}
                          {isNext ? (
                            <span
                              style={{
                                marginLeft: "6px",
                                padding: "1px 8px",
                                borderRadius: "999px",
                                background: "#ad703a",
                                color: "#fff",
                                fontSize: "11px",
                                verticalAlign: "middle",
                              }}
                            >
                              下一趟
                            </span>
                          ) : null}
                        </span>
                        <span style={{ display: "block", fontSize: "13px", color: "#807164" }}>
                          {group.teacherNames.length
                            ? group.teacherNames.join("、")
                            : "未指派老師"}
                        </span>
                      </span>
                      <span style={{ fontSize: "15px", fontWeight: 700, whiteSpace: "nowrap" }}>
                        {group.students.length} 人
                        <span style={{ marginLeft: "4px", fontSize: "11px", color: "#aa9d92" }}>
                          {isOpen ? "▲" : "▼"}
                        </span>
                      </span>
                    </button>

                    {isOpen ? (
                      <div
                        style={{
                          display: "flex",
                          flexWrap: "wrap",
                          gap: "6px",
                          padding: "10px 14px 14px",
                          borderTop: "1px solid #f6f0e6",
                        }}
                      >
                        {group.students.map((student) => {
                          const tag = studentTag(student);
                          return (
                            <span
                              key={student.id}
                              style={{
                                padding: "5px 10px",
                                border: `1px solid ${tag ? "#e7b36a" : "#e4dcd2"}`,
                                borderRadius: "999px",
                                background: tag ? "#f9f4ec" : "#f7f9fc",
                                fontSize: "14px",
                              }}
                            >
                              {getStudentName(student)}
                              {tag ? (
                                <span style={{ marginLeft: "4px", fontSize: "11px", color: "#b57a1f" }}>
                                  {tag}
                                </span>
                              ) : null}
                            </span>
                          );
                        })}
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </>
          )
        ) : null}

        {!isTeacherSelf ? (() => {
          const labels = ["一", "二", "三", "四", "五"];
          const [yy, mm, dd] = effectiveSelectedDate.split("-").map(Number);
          const dateWeekday = new Date(yy, mm - 1, dd, 12).getDay();
          const day = weekViewDay || (dateWeekday >= 1 && dateWeekday <= 5 ? dateWeekday : 1);
          const rows = staffRules
            .filter((rule) => Number(rule.weekday) === day)
            .map((rule) => ({
              id: rule.id,
              time: normalizeTime(rule.pickup_time),
              school: rule.school,
              names: Array.isArray(rule.staff_names) ? rule.staff_names : [],
            }))
            .sort((a, b) => a.time.localeCompare(b.time) || String(a.school).localeCompare(String(b.school), "zh-Hant"));
          return (
            <div
              style={{
                marginTop: "8px",
                border: "1px solid #e9e3db",
                borderRadius: "14px",
                background: "rgba(255,255,255,0.66)",
                padding: "12px 14px",
                display: "grid",
                gap: "8px", boxShadow: "0 8px 24px rgba(162, 101, 47,0.08)" }}
            >
              <strong style={{ fontSize: "15px", color: "#4c3a2a" }}>每週接車老師（固定排班）</strong>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: "6px" }}>
                {labels.map((label, index) => {
                  const value = index + 1;
                  const active = value === day;
                  return (
                    <button
                      key={label}
                      type="button"
                      onClick={() => setWeekViewDay(value)}
                      style={{
                        padding: "8px 0",
                        borderRadius: "10px",
                        border: `1px solid ${active ? "#915d30" : "#e9e3db"}`,
                        background: active ? "#915d30" : "#fff",
                        color: active ? "#fff" : "#6f553f",
                        font: "inherit",
                        fontSize: "15px",
                        cursor: "pointer",
                      }}
                    >
                      週{label}
                    </button>
                  );
                })}
              </div>
              {rows.length === 0 ? (
                <span style={{ fontSize: "14px", color: "#998b7e" }}>這天沒有設定接車老師</span>
              ) : (
                rows.map((row) => (
                  <div
                    key={row.id}
                    style={{
                      display: "grid",
                      gridTemplateColumns: "48px minmax(0, 1fr) auto",
                      gap: "8px",
                      alignItems: "baseline",
                      fontSize: "14px",
                      padding: "6px 0",
                      borderTop: "1px solid #f8f2e9",
                    }}
                  >
                    <span style={{ color: "#807164" }}>{row.time}</span>
                    <span style={{ color: "#4c3a2a" }}>{row.school}</span>
                    <span style={{ color: "#5b3f27", fontWeight: 600, textAlign: "right", whiteSpace: "nowrap" }}>
                      {row.names.length ? row.names.join("、") : "未安排"}
                    </span>
                  </div>
                ))
              )}
              <span style={{ fontSize: "12px", color: "#998b7e" }}>
                這是每週固定的安排；放假、停接等當天變動請看上面的當日接車。
              </span>
            </div>
          );
        })() : null}

        {isTeacherSelf && !sharedDayOff && !allClosure && selectedConfig && pickupGroups.length ? (
          <div
            style={{
              marginTop: "8px",
              border: "1px solid #e9e3db",
              borderRadius: "14px",
              background: "rgba(255,255,255,0.66)",
              padding: "12px 14px",
              display: "grid",
              gap: "6px", boxShadow: "0 8px 24px rgba(162, 101, 47,0.08)" }}
          >
            <strong style={{ fontSize: "15px", color: "#4c3a2a" }}>今天各校接車老師</strong>
            <span style={{ fontSize: "12px", color: "#998b7e" }}>
              學生請假要通知時，可以看這裡找對應的老師
            </span>
            {pickupGroups.map((group) => (
              <div
                key={`all-${group.key}`}
                style={{
                  display: "grid",
                  gridTemplateColumns: "48px minmax(0, 1fr) auto",
                  gap: "8px",
                  alignItems: "baseline",
                  fontSize: "14px",
                  padding: "6px 0",
                  borderTop: "1px solid #f8f2e9",
                }}
              >
                <span style={{ color: "#807164" }}>{group.pickupTime}</span>
                <span style={{ color: "#4c3a2a" }}>{group.school}</span>
                <span style={{ color: "#5b3f27", fontWeight: 600, textAlign: "right", whiteSpace: "nowrap" }}>
                  {group.teacherNames.length ? group.teacherNames.join("、") : "未安排"}
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </section>
    );
  }

  if (isLoading) {
    return (
      <section className="pickupPanel">
        <div className="pickupEmptyState">
          <span className="pickupEmptyState__icon">🚌</span>
          <h2>正在整理接車安排</h2>
          <p>請稍候一下。</p>
        </div>
      </section>
    );
  }

  return (
    <section
      className="pickupPanel"
      style={{
        width: "100%",
        boxSizing: "border-box",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: "16px",
          flexWrap: "wrap",
          marginBottom: "22px",
        }}
      >
        <div>
          <p className="eyebrow">PICKUP SCHEDULE</p>
          <h2 style={{ margin: "4px 0 8px" }}>
            接車安排
          </h2>
          <p
            style={{
              margin: 0,
              color: "#7f7164",
              lineHeight: 1.7,
            }}
          >
            {formatSelectedDate(effectiveSelectedDate)}
          </p>
        </div>

        <button
          type="button"
          className="pickupStaffRefreshButton"
          onClick={loadData}
        >
          重新整理
        </button>
      </div>

      {errorMessage && (
        <div className="pickupStaffError">
          {errorMessage}
        </div>
      )}

      {sharedDayOff || allClosure ? (
        <div className="pickupEmptyState">
          <span className="pickupEmptyState__icon">🌿</span>
          <h2>當日全體停接</h2>
          <p>
            {sharedDayOff?.title ||
              allClosure?.reason ||
              "當日沒有接車安排。"}
          </p>
        </div>
      ) : !selectedConfig ? (
        <div className="pickupEmptyState">
          <span className="pickupEmptyState__icon">🌿</span>
          <h2>當日沒有固定接車安排</h2>
          <p>週末不會顯示平日接車規則。</p>
        </div>
      ) : pickupGroups.length === 0 ? (
        <div className="pickupEmptyState">
          <span className="pickupEmptyState__icon">🚌</span>
          <h2>當日沒有接車資料</h2>
          <p>
            請確認學生學校、年級與接車規則是否已完整設定。
          </p>
        </div>
      ) : (
        <>
          <div
            style={{
              display: "grid",
              gridTemplateColumns:
                "repeat(auto-fit, minmax(180px, 1fr))",
              gap: "12px",
              marginBottom: "18px",
            }}
          >
            <div
              style={{
                padding: "16px 18px",
                border: "1px solid #e4dcd2",
                borderRadius: "14px",
                background: "#fcf9f5",
              }}
            >
              <small style={{ color: "#87786a" }}>
                當日接車人數
              </small>
              <strong
                style={{
                  display: "block",
                  marginTop: "6px",
                  fontSize: "26px",
                }}
              >
                {totalStudents} 人
              </strong>
            </div>

            <div
              style={{
                padding: "16px 18px",
                border: "1px solid #e4dcd2",
                borderRadius: "14px",
                background: "#fcf9f5",
              }}
            >
              <small style={{ color: "#87786a" }}>
                接車趟次
              </small>
              <strong
                style={{
                  display: "block",
                  marginTop: "6px",
                  fontSize: "26px",
                }}
              >
                {pickupGroups.length} 趟
              </strong>
            </div>
          </div>

          <div
            style={{
              display: "grid",
              gap: "14px",
            }}
          >
            {pickupGroups.map((group) => (
              <article
                key={group.key}
                style={{
                  border: "1px solid #e1d8cc",
                  borderRadius: "16px",
                  overflow: "hidden",
                  background: "rgba(255,255,255,0.66)", boxShadow: "0 8px 24px rgba(162, 101, 47,0.08)" }}
              >
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns:
                      "minmax(70px, 110px) minmax(80px, 1fr) minmax(90px, 1.4fr)",
                    alignItems: "center",
                    gap: "14px",
                    padding: "16px 18px",
                    background: "#f9f4ed",
                    borderBottom: "1px solid #e4dcd2",
                  }}
                >
                  <div>
                    <small style={{ color: "#837467" }}>
                      接車時間
                    </small>
                    <strong
                      style={{
                        display: "block",
                        marginTop: "4px",
                        fontSize: "22px",
                      }}
                    >
                      {group.pickupTime}
                    </strong>
                  </div>

                  <div>
                    <small style={{ color: "#837467" }}>
                      學校
                    </small>
                    <strong
                      style={{
                        display: "block",
                        marginTop: "4px",
                        fontSize: "18px",
                      }}
                    >
                      {group.school}
                    </strong>
                  </div>

                  <div>
                    <small style={{ color: "#837467" }}>
                      負責老師
                    </small>
                    <strong
                      style={{
                        display: "block",
                        marginTop: "4px",
                        fontSize: "16px",
                      }}
                    >
                      {group.teacherNames.length > 0
                        ? group.teacherNames.join("、")
                        : "尚未安排"}
                    </strong>
                  </div>
                </div>

                <div style={{ padding: "16px 18px 18px" }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "12px",
                      marginBottom: "12px",
                    }}
                  >
                    <strong>
                      接車學生（{group.students.length} 人）
                    </strong>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      gap: "8px",
                    }}
                  >
                    {group.students.map((student) => (
                      <span
                        key={student.id}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          minHeight: "32px",
                          padding: "5px 10px",
                          border: "1px solid #e4dcd2",
                          borderRadius: "999px",
                          background: "#f7f9fc",
                          fontSize: "14px",
                        }}
                      >
                        {getStudentName(student)}
                      </span>
                    ))}
                  </div>
                </div>
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

export default TodayPickupPanel;