import { confirmDialog } from "../ui/ui";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";
import {
  syncCalendarEventAssignment,
  removeCalendarEventAssignment,
} from "../../services/teacherAssignmentService";


const WEEKDAYS = [
  "一",
  "二",
  "三",
  "四",
  "五",
  "六",
  "日",
];


const CATEGORY_OPTIONS = [
  {
    value: "SCHOOL",
    label: "學校重要事務",
  },
  {
    value: "ADMIN",
    label: "行政表單與固定事務",
  },
  {
    value: "ACADEMIC",
    label: "學科事務安排",
  },
  {
    value: "CLASSROOM",
    label: "教室活動安排",
  },
  {
    value: "SOCIAL",
    label: "臉書發文排程",
  },
];


const CATEGORY_LABEL = Object.fromEntries(
  CATEGORY_OPTIONS.map((o) => [o.value, o.label])
);

// 跨 14 天以上的事項放到「本月持續」，不在每週重複
const LONG_EVENT_DAYS = 14;

function eventSpanDays(eventItem) {
  const a = parseLocalDate(eventItem.start_date);
  const b = parseLocalDate(eventItem.end_date || eventItem.start_date);
  if (!a || !b) return 1;
  return Math.round((b - a) / 86400000) + 1;
}

function shortDate(dateString) {
  const d = parseLocalDate(dateString);
  return d ? `${d.getMonth() + 1}/${d.getDate()}` : "";
}

const MAX_DAY_ITEMS = 3;

function parseLocalDate(dateString) {
  if (!dateString) {
    return null;
  }

  const [year, month, day] =
    dateString
      .split("-")
      .map(Number);

  return new Date(
    year,
    month - 1,
    day,
    12,
    0,
    0
  );
}


function formatDateKey(date) {
  const year =
    date.getFullYear();

  const month =
    String(
      date.getMonth() + 1
    ).padStart(2, "0");

  const day =
    String(
      date.getDate()
    ).padStart(2, "0");

  return `${year}-${month}-${day}`;
}


function getMondayIndex(date) {
  const weekday =
    date.getDay();

  return weekday === 0
    ? 6
    : weekday - 1;
}


function addDays(date, amount) {
  const next =
    new Date(date);

  next.setDate(
    next.getDate() + amount
  );

  return next;
}


function clampDateToWeek(
  date,
  weekStart,
  weekEnd
) {
  if (date < weekStart) {
    return new Date(weekStart);
  }

  if (date > weekEnd) {
    return new Date(weekEnd);
  }

  return new Date(date);
}

function buildWeekEventSegments(
  weekDays,
  events
) {
  if (!weekDays?.length) {
    return [];
  }

  const weekStart =
    new Date(weekDays[0]);

  const weekEnd =
    new Date(
      weekDays[
        weekDays.length - 1
      ]
    );

  const segments = events
    .map((eventItem) => {
      const eventStart =
        parseLocalDate(
          eventItem.start_date
        );

      const eventEnd =
        parseLocalDate(
          eventItem.end_date ||
            eventItem.start_date
        );

      if (
        !eventStart ||
        !eventEnd ||
        eventEnd < weekStart ||
        eventStart > weekEnd
      ) {
        return null;
      }

      const visibleStart =
        clampDateToWeek(
          eventStart,
          weekStart,
          weekEnd
        );

      const visibleEnd =
        clampDateToWeek(
          eventEnd,
          weekStart,
          weekEnd
        );

      const startColumn =
        getMondayIndex(
          visibleStart
        ) + 1;

      const endColumn =
        getMondayIndex(
          visibleEnd
        ) + 1;

      const isSingleDay =
        formatDateKey(
          eventStart
        ) ===
        formatDateKey(
          eventEnd
        );

      return {
        eventItem,
        startColumn,
        endColumn,
        span:
          endColumn -
          startColumn +
          1,
        isSingleDay,
        segmentStartsHere:
          formatDateKey(
            visibleStart
          ) ===
          formatDateKey(
            eventStart
          ),
        segmentEndsHere:
          formatDateKey(
            visibleEnd
          ) ===
          formatDateKey(
            eventEnd
          ),
      };
    })
    .filter(Boolean)
    .sort((a, b) => {
      if (
        a.startColumn !==
        b.startColumn
      ) {
        return (
          a.startColumn -
          b.startColumn
        );
      }

      return (
        b.span -
        a.span
      );
    });

  const laneEnds = [];

  return segments.map(
    (segment) => {
      let laneIndex =
        laneEnds.findIndex(
          (endColumn) =>
            endColumn <
            segment.startColumn
        );

      if (laneIndex === -1) {
        laneIndex =
          laneEnds.length;

        laneEnds.push(
          segment.endColumn
        );
      } else {
        laneEnds[
          laneIndex
        ] = segment.endColumn;
      }

      return {
        ...segment,
        laneIndex,
      };
    }
  );
}


function MonthCalendarView({
  semesterId,
  semesterStartDate,
  semesterEndDate,
  canEdit = false,
  semesterLabel = "",
  initialMonth = null, // "YYYY-MM-DD"：從別的學期換過來時要停在哪個月
  onNextSemester = null,
  onPrevSemester = null,
}) {
  const semesterStart =
    parseLocalDate(
      semesterStartDate
    );

  const semesterEnd =
    parseLocalDate(
      semesterEndDate
    );


  const [
    currentMonth,
    setCurrentMonth,
  ] = useState(() => {
    if (initialMonth) {
      const d = parseLocalDate(initialMonth);
      if (d) return new Date(d.getFullYear(), d.getMonth(), 1, 12);
    }
    const now = new Date();

    const currentMonthStart =
      new Date(
        now.getFullYear(),
        now.getMonth(),
        1,
        12
      );

    if (
      semesterStart &&
      now < semesterStart
    ) {
      return new Date(
        semesterStart.getFullYear(),
        semesterStart.getMonth(),
        1,
        12
      );
    }

    if (
      semesterEnd &&
      now > semesterEnd
    ) {
      return new Date(
        semesterEnd.getFullYear(),
        semesterEnd.getMonth(),
        1,
        12
      );
    }

    return currentMonthStart;
  });


  const [events, setEvents] =
    useState([]);

  const [teachers, setTeachers] =
    useState([]);

  const [
    schoolNames,
    setSchoolNames,
  ] = useState({});

  const [
    semesterSchools,
    setSemesterSchools,
  ] = useState([]);

  const [loading, setLoading] =
    useState(false);

  const [
    errorMessage,
    setErrorMessage,
  ] = useState("");

  const [
    expandedDates,
    setExpandedDates,
  ] = useState({});

  const [
    editingEvent,
    setEditingEvent,
  ] = useState(null);

  const [
    form,
    setForm,
  ] = useState(null);

  const [
    saving,
    setSaving,
  ] = useState(false);


  useEffect(() => {
    if (!semesterId) {
      setEvents([]);
      setTeachers([]);
      setSchoolNames({});
      setSemesterSchools([]);
      return;
    }

    loadEvents();
  }, [semesterId]);


  async function loadEvents() {
    try {
      setLoading(true);
      setErrorMessage("");


      const [
        eventResult,
        schoolResult,
        teacherResult,
      ] =
        await Promise.all([
          supabase
            .from(
              "calendar_school_events"
            )
            .select(
              `
              id,
              semester_id,
              school_id,
              applies_to_all_schools,
              start_date,
              end_date,
              title,
              event_type,
              category,
              notes,
              affects_pickup,
              morning_brief_enabled,
              reminder_type,
              reminder_days_before,
              reminder_audience,
              reminder_teacher_ids
              `
            )
            .eq(
              "semester_id",
              semesterId
            )
            .order(
              "start_date",
              {
                ascending: true,
              }
            ),

          supabase
            .from(
              "calendar_semester_schools"
            )
            .select(
              `
              school_id,
              calendar_schools (
                id,
                name
              )
              `
            )
            .eq(
              "semester_id",
              semesterId
            ),

          supabase
            .from("teachers")
            .select(
              "id, chinese_name, english_name, status"
            )
            .eq("status", "active")
            // 主管（管理員）不列入行事曆任務／通知的老師名單
            .neq("role", "admin")
            .order(
              "chinese_name",
              { ascending: true }
            ),
        ]);


      if (eventResult.error) {
        throw eventResult.error;
      }


      if (schoolResult.error) {
        throw schoolResult.error;
      }

      if (teacherResult.error) {
        throw teacherResult.error;
      }


      setEvents(
        eventResult.data || []
      );

      setTeachers(
        teacherResult.data || []
      );


      const nextSemesterSchools =
        (
          schoolResult.data ||
          []
        )
          .map(
            (item) =>
              item.calendar_schools
          )
          .filter(Boolean)
          .sort(
            (a, b) =>
              a.name.localeCompare(
                b.name,
                "zh-Hant"
              )
          );


      const nextSchoolNames =
        Object.fromEntries(
          nextSemesterSchools.map(
            (school) => [
              school.id,
              school.name,
            ]
          )
        );


      setSemesterSchools(
        nextSemesterSchools
      );

      setSchoolNames(
        nextSchoolNames
      );
    } catch (error) {
      console.error(
        "讀取月曆資料失敗：",
        error
      );

      setErrorMessage(
        error?.message
          ? `讀取月曆資料失敗：${error.message}`
          : "讀取月曆資料失敗。"
      );
    } finally {
      setLoading(false);
    }
  }


  const longEvents = useMemo(() => {
    const monthStartKey = formatDateKey(
      new Date(currentMonth.getFullYear(), currentMonth.getMonth(), 1, 12)
    );
    const monthEndKey = formatDateKey(
      new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 0, 12)
    );
    return events.filter((e) => {
      const end = e.end_date || e.start_date;
      return (
        eventSpanDays(e) >= LONG_EVENT_DAYS &&
        e.start_date <= monthEndKey &&
        end >= monthStartKey
      );
    });
  }, [events, currentMonth]);

  const gridEvents = useMemo(
    () => events.filter((e) => eventSpanDays(e) < LONG_EVENT_DAYS),
    [events]
  );

  const todayKey = formatDateKey(new Date());

  const monthDays =
    useMemo(() => {
      const monthStart =
        new Date(
          currentMonth.getFullYear(),
          currentMonth.getMonth(),
          1,
          12
        );

      const monthEnd =
        new Date(
          currentMonth.getFullYear(),
          currentMonth.getMonth() + 1,
          0,
          12
        );

      const calendarStart =
        addDays(
          monthStart,
          -getMondayIndex(
            monthStart
          )
        );

      const calendarEnd =
        addDays(
          monthEnd,
          6 -
            getMondayIndex(
              monthEnd
            )
        );

      const days = [];

      let cursor =
        new Date(
          calendarStart
        );

      while (
        cursor <=
        calendarEnd
      ) {
        days.push(
          new Date(cursor)
        );

        cursor =
          addDays(
            cursor,
            1
          );
      }

      return days;
    }, [currentMonth]);


  const monthWeeks =
    useMemo(() => {
      const result = [];

      for (
        let index = 0;
        index < monthDays.length;
        index += 7
      ) {
        result.push(
          monthDays.slice(
            index,
            index + 7
          )
        );
      }

      return result;
    }, [monthDays]);


  function getEventsForDate(
    date
  ) {
    const dateKey =
      formatDateKey(date);

    return gridEvents.filter(
      (eventItem) => {
        const start =
          eventItem.start_date;

        const end =
          eventItem.end_date ||
          eventItem.start_date;

        return (
          start <= dateKey &&
          end >= dateKey
        );
      }
    );
  }


  function goPreviousMonth() {
    setCurrentMonth(
      (current) =>
        new Date(
          current.getFullYear(),
          current.getMonth() - 1,
          1,
          12
        )
    );
  }


  function goNextMonth() {
    setCurrentMonth(
      (current) =>
        new Date(
          current.getFullYear(),
          current.getMonth() + 1,
          1,
          12
        )
    );
  }


  function toggleExpanded(
    dateKey
  ) {
    setExpandedDates(
      (current) => ({
        ...current,
        [dateKey]:
          !current[
            dateKey
          ],
      })
    );
  }


  function openCreate(date) {
    if (!canEdit) {
      return;
    }

    const dateKey =
      formatDateKey(date);

    setEditingEvent(null);

    setForm({
      title: "",
      startDate:
        dateKey,
      endDate: "",
      category:
        "ADMIN",
      schoolId: "ALL",
      notes: "",
      morningBriefEnabled: false,
      reminderType: "NOTICE",
      reminderDaysBefore: 0,
      reminderAudience: "ALL",
      reminderTeacherIds: [],
    });

    setErrorMessage("");
  }


  function openEdit(eventItem) {
    if (!canEdit) {
      return;
    }

    setEditingEvent(
      eventItem
    );

    setForm({
      title:
        eventItem.title ||
        "",
      startDate:
        eventItem.start_date,
      endDate:
        eventItem.end_date ||
        "",
      category:
        eventItem.category ||
        "ADMIN",
      schoolId:
        eventItem.applies_to_all_schools
          ? "ALL"
          : eventItem.school_id ||
            "ALL",
      notes:
        eventItem.notes ||
        "",
      morningBriefEnabled:
        eventItem.morning_brief_enabled === true,
      reminderType:
        eventItem.reminder_type || "NOTICE",
      reminderDaysBefore:
        Number(
          eventItem.reminder_days_before || 0
        ),
      reminderAudience:
        eventItem.reminder_audience || "ALL",
      reminderTeacherIds:
        Array.isArray(
          eventItem.reminder_teacher_ids
        )
          ? eventItem.reminder_teacher_ids
          : [],
    });

    setErrorMessage("");
  }


  function closeForm() {
    if (saving) {
      return;
    }

    setEditingEvent(null);
    setForm(null);
  }


  function handleFormChange(
    event
  ) {
    const {
      name,
      value,
      type,
      checked,
    } = event.target;

    setForm(
      (current) => {
        const next = {
          ...current,
          [name]:
            type === "checkbox"
              ? checked
              : value,
        };

        if (
          name === "category" &&
          value !== "SCHOOL"
        ) {
          next.schoolId = "ALL";
        }

        if (
          name === "morningBriefEnabled" &&
          !checked
        ) {
          next.reminderType = "NOTICE";
          next.reminderDaysBefore = 0;
          next.reminderAudience = "ALL";
          next.reminderTeacherIds = [];
        }

        if (
          name === "reminderAudience" &&
          value === "ALL"
        ) {
          next.reminderTeacherIds = [];
        }

        return next;
      }
    );
  }

  function toggleReminderTeacher(
    teacherId
  ) {
    setForm((current) => {
      const selected = new Set(
        current.reminderTeacherIds || []
      );

      if (selected.has(teacherId)) {
        selected.delete(teacherId);
      } else {
        selected.add(teacherId);
      }

      return {
        ...current,
        reminderTeacherIds:
          Array.from(selected),
      };
    });
  }


  async function handleSave(
    event
  ) {
    event.preventDefault();

    if (!canEdit) {
      return;
    }


    const title =
      form?.title
        ?.trim();


    if (!title) {
      setErrorMessage(
        "請輸入事項名稱。"
      );
      return;
    }


    if (!form.startDate) {
      setErrorMessage(
        "請選擇開始日期。"
      );
      return;
    }


    if (
      form.endDate &&
      form.endDate <
        form.startDate
    ) {
      setErrorMessage(
        "結束日期不能早於開始日期。"
      );
      return;
    }

    if (
      form.morningBriefEnabled &&
      Number(
        form.reminderDaysBefore
      ) < 0
    ) {
      setErrorMessage(
        "提前提醒天數不可小於 0。"
      );
      return;
    }

    if (
      form.morningBriefEnabled &&
      form.reminderAudience ===
        "SELECTED" &&
      (
        form.reminderTeacherIds ||
        []
      ).length === 0
    ) {
      setErrorMessage(
        "請至少選擇一位提醒老師。"
      );
      return;
    }


    try {
      setSaving(true);
      setErrorMessage("");


      const isSchoolEvent =
        form.category ===
        "SCHOOL";

      const selectedSchoolId =
        isSchoolEvent
          ? form.schoolId ||
            "ALL"
          : "ALL";


      const payload = {
        semester_id:
          semesterId,

        school_id:
          selectedSchoolId ===
          "ALL"
            ? null
            : selectedSchoolId,

        applies_to_all_schools:
          selectedSchoolId ===
          "ALL",

        start_date:
          form.startDate,

        end_date:
          form.endDate ||
          null,

        title,

        event_type:
          "OTHER",

        category:
          form.category,

        notes:
          form.notes.trim() ||
          null,

        affects_pickup:
          false,

        morning_brief_enabled:
          form.morningBriefEnabled,

        reminder_type:
          form.morningBriefEnabled
            ? form.reminderType
            : "NOTICE",

        reminder_days_before:
          form.morningBriefEnabled
            ? Number(
                form.reminderDaysBefore ||
                  0
              )
            : 0,

        reminder_audience:
          form.morningBriefEnabled
            ? form.reminderAudience
            : "ALL",

        reminder_teacher_ids:
          form.morningBriefEnabled &&
          form.reminderAudience ===
            "SELECTED"
            ? form.reminderTeacherIds
            : [],

        updated_at:
          new Date()
            .toISOString(),
      };


      let savedEventId = editingEvent?.id || null;

      if (editingEvent) {
        const { error } =
          await supabase
            .from(
              "calendar_school_events"
            )
            .update(
              payload
            )
            .eq(
              "id",
              editingEvent.id
            );

        if (error) {
          throw error;
        }
      } else {
        const {
          data: createdEvent,
          error,
        } =
          await supabase
            .from(
              "calendar_school_events"
            )
            .insert(
              payload
            )
            .select("id")
            .single();

        if (error) {
          throw error;
        }

        savedEventId =
          createdEvent.id;
      }

      const isTask =
        payload.morning_brief_enabled === true &&
        payload.reminder_type === "TASK";

      if (isTask) {
        const teacherIds =
          payload.reminder_audience === "SELECTED"
            ? payload.reminder_teacher_ids
            : teachers.map(
                (teacher) => teacher.id
              );

        await syncCalendarEventAssignment(
  {
    id: savedEventId,
    title: payload.title,
    notes: payload.notes,
    start_date: payload.start_date,
    end_date: payload.end_date,
    reminder_days_before:
      payload.reminder_days_before,
  },
  teacherIds
);
      } else if (savedEventId) {
        await removeCalendarEventAssignment(
          savedEventId
        );
      }


      closeForm();

      await loadEvents();
    } catch (error) {
      console.error(
        "儲存月曆事項失敗：",
        error
      );

      setErrorMessage(
        error?.message
          ? `儲存失敗：${error.message}`
          : "儲存失敗，請稍後再試。"
      );
    } finally {
      setSaving(false);
    }
  }


  async function handleDelete() {
    if (
      !canEdit ||
      !editingEvent
    ) {
      return;
    }


    const confirmed =
      (await confirmDialog(
        `確定要刪除「${editingEvent.title}」嗎？\n\n刪除後無法復原。`
      , { danger: true }));


    if (!confirmed) {
      return;
    }


    try {
      setSaving(true);
      setErrorMessage("");


      await removeCalendarEventAssignment(
        editingEvent.id
      );

      const { error } =
        await supabase
          .from(
            "calendar_school_events"
          )
          .delete()
          .eq(
            "id",
            editingEvent.id
          );


      if (error) {
        throw error;
      }


      closeForm();

      await loadEvents();
    } catch (error) {
      console.error(
        "刪除月曆事項失敗：",
        error
      );

      setErrorMessage(
        error?.message
          ? `刪除失敗：${error.message}`
          : "刪除失敗，請稍後再試。"
      );
    } finally {
      setSaving(false);
    }
  }


  const canGoPrevious =
    !semesterStart ||
    currentMonth >
      new Date(
        semesterStart.getFullYear(),
        semesterStart.getMonth(),
        1,
        12
      );


  const canGoNext =
    !semesterEnd ||
    currentMonth <
      new Date(
        semesterEnd.getFullYear(),
        semesterEnd.getMonth(),
        1,
        12
      );


  const gridRef = useRef(null);
  const [fitRowH, setFitRowH] = useState(null);

  useLayoutEffect(() => {
    function measure() {
      const el = gridRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY;
      const head = el.querySelector(".month-calendar__weekday");
      const headH = head ? head.offsetHeight : 34;
      const avail = window.innerHeight - top - headH - 16 - monthWeeks.length * 2;
      setFitRowH(Math.max(78, Math.floor(avail / monthWeeks.length)));
    }
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [monthWeeks.length, longEvents.length, loading]);

  function dayLimit(laneCount) {
    if (!fitRowH) return MAX_DAY_ITEMS;
    return Math.max(1, Math.floor((fitRowH - 26 - laneCount * 24) / 24));
  }

  return (
    <section className="month-calendar">
      <header className="month-calendar__header">
        <div>
          <p className="semester-table-view__eyebrow">
            MONTHLY VIEW
          </p>

          <h2>
            {currentMonth.getFullYear()}
            年
            {currentMonth.getMonth() + 1}
            月
            {semesterLabel ? <small className="month-calendar__sem">{semesterLabel}</small> : null}
          </h2>
        </div>


        <div className="month-calendar__legend">
          {CATEGORY_OPTIONS.map((o) => (
            <span key={o.value} className={`mc-legend cat-${o.value}`}>
              <i />
              {o.label}
            </span>
          ))}
        </div>

        <div className="month-calendar__nav">
          <button
            type="button"
            onClick={() => (canGoPrevious ? goPreviousMonth() : onPrevSemester?.())}
            disabled={!canGoPrevious && !onPrevSemester}
            title={!canGoPrevious && onPrevSemester ? "換到上一個學期" : undefined}
          >
            ← 上個月
          </button>

          <button
            type="button"
            onClick={() => (canGoNext ? goNextMonth() : onNextSemester?.())}
            disabled={!canGoNext && !onNextSemester}
            title={!canGoNext && onNextSemester ? "換到下一個學期" : undefined}
          >
            下個月 →
          </button>
        </div>
      </header>


      {loading && (
        <div className="calendar-message">
          正在讀取月曆……
        </div>
      )}


      {errorMessage && (
        <div className="calendar-message calendar-message--error">
          {errorMessage}
        </div>
      )}



      {longEvents.length > 0 && (
        <div className="month-calendar__ongoing">
          <span className="month-calendar__ongoing-label">本月持續</span>
          <div className="month-calendar__ongoing-list">
            {longEvents.map((e) => (
              <button
                key={e.id}
                type="button"
                className={`mc-ongoing cat-${e.category || "ADMIN"}`}
                onClick={() => openEdit(e)}
                disabled={!canEdit}
                title={CATEGORY_LABEL[e.category] || ""}
              >
                <strong>{e.title || "行事項目"}</strong>
                <span>
                  {shortDate(e.start_date)}–{shortDate(e.end_date || e.start_date)}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="month-calendar__grid" ref={gridRef}>
        {WEEKDAYS.map(
          (weekday) => (
            <div
              key={
                weekday
              }
              className="month-calendar__weekday"
            >
              {weekday}
            </div>
          )
        )}


        {monthWeeks.map(
          (
            weekDays,
            weekIndex
          ) => {
            const weekSegments =
              buildWeekEventSegments(
                weekDays,
                gridEvents
              );

            const rangeSegments =
              weekSegments.filter(
                (segment) =>
                  !segment.isSingleDay
              );

            const maxLaneCount =
              rangeSegments.length
                ? Math.max(
                    ...rangeSegments.map(
                      (segment) =>
                        segment.laneIndex
                    )
                  ) + 1
                : 0;

            const maxSingleDayEventCount =
              Math.max(
                0,
                ...weekDays.map(
                  (date) =>
                    getEventsForDate(
                      date
                    ).filter(
                      (eventItem) => {
                        const endDate =
                          eventItem.end_date ||
                          eventItem.start_date;

                        return (
                          endDate ===
                          eventItem.start_date
                        );
                      }
                    ).length
                )
              );

            const limit = dayLimit(maxLaneCount);
            const weekExpanded = weekDays.some(
              (date) => expandedDates[formatDateKey(date)]
            );
            const shownSingle = Math.max(
              0,
              ...weekDays.map((date) => {
                const n = getEventsForDate(date).filter(
                  (e) => (e.end_date || e.start_date) === e.start_date
                ).length;
                if (expandedDates[formatDateKey(date)] || n <= limit) return n;
                return limit;
              })
            );
            const contentH = 26 + maxLaneCount * 24 + shownSingle * 24 + 4;
            const weekRowMinHeight =
              fitRowH && !weekExpanded
                ? Math.max(fitRowH, contentH)
                : Math.max(fitRowH || 96, contentH);

            return (
              <div
                key={`month-week-${weekIndex}`}
                className="month-calendar__week-row"
                style={{
                  gridColumn:
                    "1 / -1",
                  display: "grid",
                  gridTemplateColumns:
                    "repeat(7, minmax(0, 1fr))",
                  position: "relative",
                  minHeight: `${weekRowMinHeight}px`,
                }}
              >
                {weekDays.map(
                  (date) => {
                    const dateKey =
                      formatDateKey(
                        date
                      );

                    const dateEvents =
                      getEventsForDate(
                        date
                      ).filter(
                        (eventItem) => {
                          const endDate =
                            eventItem.end_date ||
                            eventItem.start_date;

                          return (
                            endDate ===
                            eventItem.start_date
                          );
                        }
                      );

                    const isCurrentMonth =
                      date.getMonth() ===
                      currentMonth.getMonth();

                    const isOutsideSemester =
                      (
                        semesterStart &&
                        date <
                          semesterStart
                      ) ||
                      (
                        semesterEnd &&
                        date >
                          semesterEnd
                      );

                    return (
                      <div
                        key={dateKey}
                        className={[
                          "month-calendar__day",

                          !isCurrentMonth
                            ? "is-other-month"
                            : "",

                          isOutsideSemester
                            ? "is-outside-semester"
                            : "",

                          dateKey === todayKey
                            ? "is-today"
                            : "",
                        ]
                          .filter(
                            Boolean
                          )
                          .join(" ")}
                        style={{
                          minHeight: `${weekRowMinHeight}px`,
                          height: "100%",
                        }}
                      >
                        <div className="month-calendar__date">
                          {date.getDate()}
                        </div>

                        <div
                          className="month-calendar__events"
                          style={{
                            paddingTop:
                              maxLaneCount > 0
                                ? `${maxLaneCount * 24}px`
                                : undefined,
                          }}
                        >
                          {(expandedDates[dateKey] ||
                          dateEvents.length <= limit
                            ? dateEvents
                            : dateEvents.slice(0, limit - 1)
                          ).map(
                            (eventItem) => {
                              const schoolLabel =
                                eventItem.category === "SCHOOL"
                                  ? (
                                      eventItem.applies_to_all_schools
                                        ? "全部學校"
                                        : schoolNames[
                                            eventItem.school_id
                                          ] || ""
                                    )
                                  : "";

                              return (
                                <button
                                  key={
                                    eventItem.id
                                  }
                                  type="button"
                                  className={`month-calendar-event cat-${eventItem.category || "ADMIN"}`}
                                  title={[eventItem.title, schoolLabel].filter(Boolean).join("・")}
                                  onClick={() =>
                                    openEdit(
                                      eventItem
                                    )
                                  }
                                  disabled={
                                    !canEdit
                                  }
                                >
                                  <strong>
                                    {eventItem.title ||
                                      "行事項目"}
                                  </strong>

                                  {schoolLabel && (
                                    <span>
                                      {
                                        schoolLabel
                                      }
                                    </span>
                                  )}
                                </button>
                              );
                            }
                          )}
                          {dateEvents.length > limit && (
                            <button
                              type="button"
                              className="month-calendar__more"
                              onClick={() => toggleExpanded(dateKey)}
                            >
                              {expandedDates[dateKey]
                                ? "收合"
                                : `+${dateEvents.length - limit + 1} 件`}
                            </button>
                          )}
                        </div>

                        {canEdit &&
                          !isOutsideSemester && (
                            <button
                              type="button"
                              className="month-calendar__add"
                              onClick={() =>
                                openCreate(
                                  date
                                )
                              }
                              title="新增行事"
                            >
                              ＋
                            </button>
                          )}
                      </div>
                    );
                  }
                )}

                {rangeSegments.length > 0 && (
                  <div
                    className="month-calendar__range-layer"
                    style={{
                      position: "absolute",
                      left: 0,
                      right: 0,
                      top: "28px",
                      display: "grid",
                      gridTemplateColumns:
                        "repeat(7, minmax(0, 1fr))",
                      gridAutoRows: "20px",
                      rowGap: "4px",
                      pointerEvents: "none",
                      zIndex: 4,
                    }}
                  >
                    {rangeSegments.map(
                      (segment) => {
                        const {
                          eventItem,
                          startColumn,
                          endColumn,
                          laneIndex,
                          segmentStartsHere,
                          segmentEndsHere,
                        } = segment;

                        const schoolLabel =
                          eventItem.category === "SCHOOL"
                            ? (
                                eventItem.applies_to_all_schools
                                  ? "全部學校"
                                  : schoolNames[
                                      eventItem.school_id
                                    ] || ""
                              )
                            : "";

                        return (
                          <button
                            key={`${eventItem.id}-${weekIndex}`}
                            type="button"
                            className={[
                              "month-calendar-range-event",
                              `cat-${eventItem.category || "ADMIN"}`,
                              segmentStartsHere
                                ? "is-start"
                                : "is-continued-start",
                              segmentEndsHere
                                ? "is-end"
                                : "is-continued-end",
                            ]
                              .filter(Boolean)
                              .join(" ")}
                            onClick={() =>
                              openEdit(
                                eventItem
                              )
                            }
                            disabled={
                              !canEdit
                            }
                            title={[eventItem.title, schoolLabel].filter(Boolean).join("・")}
                            style={{
                              gridColumn: `${startColumn} / ${endColumn + 1}`,
                              gridRow: `${laneIndex + 1}`,
                              minWidth: 0,
                              margin: "0 4px",
                              pointerEvents: "auto",
                            }}
                          >
                            <strong>
                              {eventItem.title ||
                                "行事項目"}
                            </strong>

                            {schoolLabel && (
                              <span>
                                {
                                  schoolLabel
                                }
                              </span>
                            )}
                          </button>
                        );
                      }
                    )}
                  </div>
                )}
              </div>
            );
          }
        )}
      </div>


      {form && (
        <div
          className="calendar-modal-backdrop"
          onMouseDown={(event) => {
            if (
              event.target ===
              event.currentTarget &&
              !saving
            ) {
              closeForm();
            }
          }}
        >
          <section
            className="calendar-modal calendar-modal--small"
            role="dialog"
            aria-modal="true"
          >
            <header className="calendar-modal__header">
              <div>
                <p className="semester-card-kicker">
                  {editingEvent
                    ? "EDIT EVENT"
                    : "NEW EVENT"}
                </p>

                <h2>
                  {editingEvent
                    ? "編輯行事項目"
                    : "新增行事項目"}
                </h2>
              </div>

              <button
                type="button"
                className="calendar-modal__close"
                onClick={
                  closeForm
                }
                disabled={
                  saving
                }
              >
                ×
              </button>
            </header>


            <form
              className="month-event-form"
              onSubmit={
                handleSave
              }
            >
              <label className="calendar-field">
                <span>
                  事項名稱
                </span>

                <input
                  type="text"
                  name="title"
                  value={
                    form.title
                  }
                  onChange={
                    handleFormChange
                  }
                  autoFocus
                />
              </label>


              <div className="school-event-date-grid">
                <label className="calendar-field">
                  <span>
                    開始日期
                  </span>

                  <input
                    type="date"
                    name="startDate"
                    value={
                      form.startDate
                    }
                    min={
                      semesterStartDate
                    }
                    max={
                      semesterEndDate
                    }
                    onChange={
                      handleFormChange
                    }
                  />
                </label>

                <label className="calendar-field">
                  <span>
                    結束日期
                  </span>

                  <input
                    type="date"
                    name="endDate"
                    value={
                      form.endDate
                    }
                    min={
                      form.startDate ||
                      semesterStartDate
                    }
                    max={
                      semesterEndDate
                    }
                    onChange={
                      handleFormChange
                    }
                  />
                </label>
              </div>


              <label className="calendar-field">
                <span>
                  類別
                </span>

                <select
                  name="category"
                  value={
                    form.category
                  }
                  onChange={
                    handleFormChange
                  }
                >
                  {CATEGORY_OPTIONS.map(
                    (option) => (
                      <option
                        key={
                          option.value
                        }
                        value={
                          option.value
                        }
                      >
                        {
                          option.label
                        }
                      </option>
                    )
                  )}
                </select>
              </label>


              {form.category === "SCHOOL" && (
                <label className="calendar-field">
                  <span>
                    適用學校
                  </span>

                  <select
                    name="schoolId"
                    value={
                      form.schoolId
                    }
                    onChange={
                      handleFormChange
                    }
                    disabled={
                      saving
                    }
                  >
                    <option value="ALL">
                      全部學校
                    </option>

                    {semesterSchools.map(
                      (school) => (
                        <option
                          key={
                            school.id
                          }
                          value={
                            school.id
                          }
                        >
                          {
                            school.name
                          }
                        </option>
                      )
                    )}
                  </select>
                </label>
              )}


              <label className="calendar-field">
                <span>
                  備註
                </span>

                <textarea
                  name="notes"
                  value={
                    form.notes
                  }
                  onChange={
                    handleFormChange
                  }
                  rows="4"
                />
              </label>


              <section
                style={{
                  padding: "16px",
                  border:
                    "1px solid #eae3db",
                  borderRadius: "12px",
                  background: "#f7f9fc",
                  display: "grid",
                  gap: "14px",
                }}
              >
                <div>
                  <strong>
                    晨報與任務
                  </strong>

                  <div
                    style={{
                      marginTop: "4px",
                      fontSize: "12px",
                      color: "#907f71",
                      lineHeight: 1.6,
                    }}
                  >
                    行事曆日期就是任務基準日；
                    區間事項以開始日期為基準。
                  </div>
                </div>

                <label
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "10px",
                  }}
                >
                  <input
                    type="checkbox"
                    name="morningBriefEnabled"
                    checked={
                      form.morningBriefEnabled
                    }
                    onChange={
                      handleFormChange
                    }
                    disabled={saving}
                  />
                  <span>
                    加入晨報提醒
                  </span>
                </label>

                {form.morningBriefEnabled && (
                  <>
                    <label className="calendar-field">
                      <span>
                        提醒類型
                      </span>
                      <select
                        name="reminderType"
                        value={
                          form.reminderType
                        }
                        onChange={
                          handleFormChange
                        }
                        disabled={saving}
                      >
                        <option value="NOTICE">
                          通知－只需知道
                        </option>
                        <option value="TASK">
                          任務－需要完成
                        </option>
                      </select>
                    </label>

                    <label className="calendar-field">
                      <span>
                        {form.reminderType ===
                        "NOTICE"
                          ? "提前幾天通知（僅提醒一次）"
                          : "提前幾天開始提醒（持續至完成）"}
                      </span>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        name="reminderDaysBefore"
                        value={
                          form.reminderDaysBefore
                        }
                        onChange={
                          handleFormChange
                        }
                        disabled={saving}
                      />
                    </label>

                    <label className="calendar-field">
                      <span>
                        提醒對象
                      </span>
                      <select
                        name="reminderAudience"
                        value={
                          form.reminderAudience
                        }
                        onChange={
                          handleFormChange
                        }
                        disabled={saving}
                      >
                        <option value="ALL">
                          全部在職老師
                        </option>
                        <option value="SELECTED">
                          指定老師
                        </option>
                      </select>
                    </label>

                    {form.reminderAudience ===
                      "SELECTED" && (
                      <div
                        style={{
                          display: "grid",
                          gap: "8px",
                        }}
                      >
                        <span
                          style={{
                            fontSize: "12px",
                            color: "#827467",
                          }}
                        >
                          指定老師
                        </span>

                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns:
                              "repeat(auto-fit, minmax(140px, 1fr))",
                            gap: "8px",
                          }}
                        >
                          {teachers.map(
                            (teacher) => {
                              const checked =
                                (
                                  form.reminderTeacherIds ||
                                  []
                                ).includes(
                                  teacher.id
                                );

                              const displayName =
                                teacher.chinese_name ||
                                teacher.english_name ||
                                "未命名老師";

                              return (
                                <label
                                  key={
                                    teacher.id
                                  }
                                  style={{
                                    display:
                                      "flex",
                                    alignItems:
                                      "center",
                                    gap: "8px",
                                    padding:
                                      "8px 10px",
                                    border:
                                      "1px solid #e8e1d8",
                                    borderRadius:
                                      "9px",
                                    background:
                                      checked
                                        ? "#f8f3eb"
                                        : "#fff",
                                  }}
                                >
                                  <input
                                    type="checkbox"
                                    checked={
                                      checked
                                    }
                                    onChange={() =>
                                      toggleReminderTeacher(
                                        teacher.id
                                      )
                                    }
                                    disabled={
                                      saving
                                    }
                                  />
                                  <span>
                                    {
                                      displayName
                                    }
                                  </span>
                                </label>
                              );
                            }
                          )}
                        </div>
                      </div>
                    )}

                    <div
                      style={{
                        padding:
                          "10px 12px",
                        borderRadius: "9px",
                        background: "#f9f5ee",
                        fontSize: "12px",
                        lineHeight: 1.7,
                        color: "#77695d",
                      }}
                    >
                      {form.reminderType ===
                      "NOTICE"
                        ? "通知會在指定的提前日於晨報出現一次，不需完成。"
                        : "任務會從指定日期開始持續出現在晨報，直到完成；逾期未完成仍會繼續提醒。"}
                    </div>
                  </>
                )}
              </section>


              <div className="month-event-form__actions">
                {editingEvent && (
                  <button
                    type="button"
                    className="month-event-form__delete"
                    onClick={
                      handleDelete
                    }
                    disabled={
                      saving
                    }
                  >
                    刪除
                  </button>
                )}


                <div>
                  <button
                    type="button"
                    className="calendar-secondary-button"
                    onClick={
                      closeForm
                    }
                    disabled={
                      saving
                    }
                  >
                    取消
                  </button>

                  <button
                    type="submit"
                    className="calendar-primary-button"
                    disabled={
                      saving
                    }
                  >
                    {saving
                      ? "儲存中…"
                      : "儲存"}
                  </button>
                </div>
              </div>
            </form>
          </section>
        </div>
      )}
    </section>
  );
}


export default MonthCalendarView;