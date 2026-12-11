import { useEffect, useState } from "react";
import SemesterSetupPanel from "../components/calendar/SemesterSetupPanel";
import SemesterTableView from "../components/calendar/SemesterTableView";
import { usePagePermission } from "../hooks/usePagePermission";
import MonthCalendarView from "../components/calendar/MonthCalendarView";
import MobileMonthAgenda from "../components/calendar/MobileMonthAgenda";
import "../components/calendar/calendar.css";
import { supabase } from "../lib/supabase";


const VIEW_OPTIONS = [
  {
    id: "semester",
    label: "學期總表",
  },
  {
    id: "month",
    label: "月曆",
  },
  {
    id: "manage",
    label: "管理",
    editOnly: true,
  },
];


// 讀到學期設定之前先用這個（115 上）；讀到後改用「今天所在的學期」
const FALLBACK_SEMESTER = {
  id: "cd88fd29-fb4c-41b0-8e69-6007f9c76db7",
  name: "115(上)行事曆",
  startDate: "2026-08-31",
  endDate: "2027-01-20",
};

function todayText() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** 今天所在的學期；寒暑假中間就用剛結束的那個，都沒有才用下一個 */
function pickCurrentSemester(list) {
  const today = todayText();
  const inside = list.find((s) => s.start_date <= today && today <= s.end_date);
  if (inside) return inside;
  const past = list.filter((s) => s.end_date < today).sort((a, b) => b.end_date.localeCompare(a.end_date))[0];
  if (past) return past;
  return list.filter((s) => s.start_date > today).sort((a, b) => a.start_date.localeCompare(b.start_date))[0] || null;
}


function CalendarPage({ currentTeacher }) {
  const [activeView, setActiveView] = useState("semester");
  const [CURRENT_SEMESTER, setCurrentSemester] = useState(FALLBACK_SEMESTER);

  useEffect(() => {
    let alive = true;
    supabase
      .from("calendar_semesters")
      .select("id, name, start_date, end_date")
      .then(({ data, error }) => {
        if (!alive || error || !data?.length) return;
        const s = pickCurrentSemester(data);
        if (s) setCurrentSemester({ id: s.id, name: s.name, startDate: s.start_date, endDate: s.end_date });
      });
    return () => {
      alive = false;
    };
  }, [activeView]);
  const [isNarrow, setIsNarrow] = useState(
    () => typeof window !== "undefined" && window.innerWidth < 760
  );

  useEffect(() => {
    function handleResize() {
      setIsNarrow(window.innerWidth < 760);
    }
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const {
    canEdit,
    isViewOnly,
  } = usePagePermission(
    currentTeacher,
    "calendar"
  );


  const visibleViews = VIEW_OPTIONS.filter(
    (view) => !view.editOnly || canEdit
  );


  useEffect(() => {
    if (!canEdit && activeView === "manage") {
      setActiveView("semester");
    }
  }, [canEdit, activeView]);


  // 手機：只看月份清單，不能編輯
  if (isNarrow) {
    return (
      <section className="calendar-page">
        <header className="calendar-page__header calendar-page__header--workspace">
          <div>
            <p className="calendar-page__eyebrow">CALENDAR</p>
            <h1>行事曆</h1>
          </div>
        </header>

        <MobileMonthAgenda />
      </section>
    );
  }

  return (
    <section
      className={`calendar-page${
        activeView === "month" ? " calendar-page--month" : ""
      }`}
    >
      <header className="calendar-page__header calendar-page__header--workspace">
        <div>
          <p className="calendar-page__eyebrow">
            CALENDAR
          </p>

          <h1>學期行事曆</h1>

          <p className="calendar-page__description">
            查看整學期安排、月份行程
            {canEdit
              ? "，並管理學期與學校資料。"
              : "。"}
          </p>

          {isViewOnly && (
            <p className="calendar-page__description">
              目前為僅查看權限。
            </p>
          )}
        </div>
      </header>


      <section className="calendar-workspace">
        <div className="calendar-workspace__topbar">
          <div className="calendar-workspace__semester">
            <div>
              <span className="calendar-workspace__label">
                目前學期
              </span>

              <strong>
                {CURRENT_SEMESTER.name}
              </strong>

              <p>
                {CURRENT_SEMESTER.startDate.replaceAll("-", "/")}
                －
                {CURRENT_SEMESTER.endDate.replaceAll("-", "/")}
              </p>
            </div>

          </div>


          <nav
            className="calendar-view-tabs"
            aria-label="行事曆檢視方式"
          >
            {visibleViews.map((view) => (
              <button
                key={view.id}
                type="button"
                className={`calendar-view-tabs__button ${
                  activeView === view.id
                    ? "calendar-view-tabs__button--active"
                    : ""
                }`}
                onClick={() => setActiveView(view.id)}
              >
                {view.label}
              </button>
            ))}
          </nav>
        </div>


        <div className="calendar-workspace__content">
          {activeView === "semester" && (
            <SemesterTableView
              semesterId={CURRENT_SEMESTER.id}
              semesterName={CURRENT_SEMESTER.name}
              startDate={CURRENT_SEMESTER.startDate}
              endDate={CURRENT_SEMESTER.endDate}
              canEdit={canEdit}
            />
          )}


          {activeView === "month" && (
  <MonthCalendarView
    semesterId={
      CURRENT_SEMESTER.id
    }
    semesterStartDate={
      CURRENT_SEMESTER.startDate
    }
    semesterEndDate={
      CURRENT_SEMESTER.endDate
    }
    canEdit={canEdit}
  />
)}


          {activeView === "manage" && canEdit && (
            <section className="calendar-view-panel calendar-view-panel--manage">
              <SemesterSetupPanel />
            </section>
          )}
        </div>
      </section>
    </section>
  );
}


export default CalendarPage;