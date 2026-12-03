import { useState } from "react";
import TeacherSnackToday from "./TeacherSnackToday";

/** 老師手機版點心：今天要拿／選口味 兩個分頁 */
function TeacherSnackMobile({ currentTeacher, renderPreferences }) {
  const [tab, setTab] = useState("today");
  return (
    <div>
      <div className="snackTabs">
        <button type="button" className={tab === "today" ? "is-active" : ""} onClick={() => setTab("today")}>
          今天要拿
        </button>
        <button type="button" className={tab === "pref" ? "is-active" : ""} onClick={() => setTab("pref")}>
          選口味
        </button>
      </div>
      {tab === "today" ? <TeacherSnackToday currentTeacher={currentTeacher} /> : renderPreferences()}
    </div>
  );
}

export default TeacherSnackMobile;
