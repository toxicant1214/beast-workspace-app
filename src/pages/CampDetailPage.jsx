import { useEffect, useState } from "react";

import CampStudentsPanel from "../components/camp/CampStudentsPanel";
import CampPeriodsPanel from "../components/camp/CampPeriodsPanel";
import CampDailyRegistrationPanel from "../components/camp/CampDailyRegistrationPanel";
import CampClassesPanel from "../components/camp/CampClassesPanel";
import CampRollCallPanel from "../components/camp/CampRollCallPanel";
import CampFormModal from "../components/camp/CampFormModal";
import CampStaffBoard, { CampTodayMobile } from "../components/camp/CampStaffBoard";
import CampHomeworkPanel from "../components/camp/CampHomeworkPanel";
import CampLunchPanel from "../components/camp/CampLunchPanel";
import CampSplitMobile from "../components/camp/CampSplitMobile";
import { supabase } from "../lib/supabase";
import { confirmDialog, toast } from "../components/ui/ui";
import "./CampDetailPage.css";

const STATUS_LABELS = {
  PLANNING: "規劃中",
  ACTIVE: "進行中",
  ARCHIVED: "已封存",
};

const STUDENT_ITEMS = [
  ["students", "學生總名單", true],
  ["periods", "活動梯次", true],
  ["daily", "每日報名", true],
  ["classes", "營隊編班", true],
  ["rollcall", "點名表", true],
  ["lunch", "午餐", true],
  ["homework", "寒假作業", true],
];

const TEACHER_ITEMS = [
  ["board", "排班大表", true],
  ["hours", "上班時間", true],
  ["check", "每日檢查", true],
  ["setup", "人員與設定", true],
];

function formatDate(dateString) {
  if (!dateString) return "—";
  const [year, month, day] = String(dateString).split("-");
  return `${year}/${month}/${day}`;
}

function useIsPhone() {
  const q = "(max-width: 760px)";
  const [v, setV] = useState(() => typeof window !== "undefined" && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const f = () => setV(m.matches);
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, []);
  return v;
}

function CampDetailPage({ camp, onBack, onUpdateCamp, onDeleted, englishOnly = false }) {
  const [deleting, setDeleting] = useState(false);
  const isPhone = useIsPhone();

  async function handleDeleteCamp() {
    const [students, staff] = await Promise.all([
      supabase.from("camp_students").select("id", { count: "exact", head: true }).eq("camp_id", camp.id),
      supabase.from("camp_staff").select("id", { count: "exact", head: true }).eq("camp_id", camp.id),
    ]);
    const parts = [];
    if (students.count) parts.push(`${students.count} 位學生`);
    if (staff.count) parts.push(`${staff.count} 位工作人員`);
    const detail = parts.length ? `裡面的 ${parts.join("、")}，以及梯次、編班、排班、請假紀錄都會一起刪除。` : "裡面的梯次、編班、排班資料都會一起刪除。";
    const ok = await confirmDialog(`刪除營隊「${camp.name}」？${detail}刪除後無法復原。`, { danger: true, okText: "永久刪除", title: "刪除營隊" });
    if (!ok) return;
    if (parts.length) {
      const again = await confirmDialog(`再確認一次：「${camp.name}」有資料，真的要刪除嗎？`, { danger: true, okText: "確定刪除" });
      if (!again) return;
    }
    setDeleting(true);
    const { error } = await supabase.from("camps").delete().eq("id", camp.id);
    setDeleting(false);
    if (error) {
      toast(`刪除失敗：${error.message}`, "error");
      return;
    }
    toast(`已刪除「${camp.name}」`, "success");
    onDeleted?.(camp.id);
  }

  const [workspace, setWorkspace] = useState("student");
  const [activeSection, setActiveSection] = useState("students");
  const [isEditCampOpen, setIsEditCampOpen] = useState(false);

  const items = workspace === "student" ? STUDENT_ITEMS : TEACHER_ITEMS;

  function switchWorkspace(next) {
    setWorkspace(next);
    setActiveSection(next === "student" ? "students" : "board");
  }

  function renderContent() {
    if (workspace === "student") {
      if (activeSection === "students") {
        return <CampStudentsPanel camp={camp} onBack={() => {}} />;
      }

      if (activeSection === "periods") {
        return <CampPeriodsPanel camp={camp} onBack={() => {}} />;
      }

      if (activeSection === "daily") {
        return <CampDailyRegistrationPanel camp={camp} onBack={() => {}} />;
      }

      if (activeSection === "classes") {
        return <CampClassesPanel camp={camp} onBack={() => {}} />;
      }

      if (activeSection === "rollcall") {
        return <CampRollCallPanel camp={camp} onBack={() => {}} />;
      }

      if (activeSection === "lunch") {
        return <CampLunchPanel camp={camp} />;
      }

      if (activeSection === "homework") {
        return <CampHomeworkPanel camp={camp} />;
      }
    }

    if (workspace === "teacher") {
      return <CampStaffBoard camp={camp} section={activeSection} />;
    }

    const current = items.find(([key]) => key === activeSection);

    return (
      <div
        style={{
          minHeight: 420,
          border: "1px dashed #dcd2c4",
          borderRadius: 18,
          background: "#fbfcfe",
          display: "grid",
          placeItems: "center",
          textAlign: "center",
          padding: 32,
        }}
      >
        <div>
          <strong style={{ fontSize: 24 }}>
            {current?.[1] || "功能"}
          </strong>
          <p style={{ opacity: 0.62, marginTop: 10 }}>
            這個功能下一步建立。
          </p>
        </div>
      </div>
    );
  }

  // 美語分班帳號：只看營隊編班（電腦可改美語分班，手機只能看）
  if (englishOnly) {
    if (isPhone) return <CampSplitMobile camp={camp} onBack={onBack} />;
    return (
      <div className="cdp">
        <header className="cdp-top">
          <button type="button" className="cdp-back" onClick={onBack} title="返回營隊列表">‹</button>
          <div className="cdp-title">
            <strong>{camp.name}</strong>
            <small>
              {formatDate(camp.start_date)} — {formatDate(camp.end_date)}
            </small>
          </div>
        </header>
        <main className="cdp-main">
          <CampClassesPanel camp={camp} englishOnly />
        </main>
      </div>
    );
  }

  // 手機只看當日：到班學生＋老師工作與上班時間
  if (isPhone) return <CampTodayMobile camp={camp} onBack={onBack} />;

  return (
    <div className="cdp">
      <header className="cdp-top">
        <button type="button" className="cdp-back" onClick={onBack} title="返回營隊列表">‹</button>
        <div className="cdp-title">
          <strong>{camp.name}</strong>
          <small>
            {formatDate(camp.start_date)} — {formatDate(camp.end_date)}
            <span className="cdp-status">{STATUS_LABELS[camp.status] || camp.status}</span>
          </small>
        </div>

        <div className="cdp-seg">
          {[
            ["student", "學生作業"],
            ["teacher", "教師作業"],
          ].map(([key, label]) => (
            <button key={key} type="button" className={workspace === key ? "is-on" : ""} onClick={() => switchWorkspace(key)}>
              {label}
            </button>
          ))}
        </div>

        <div className="cdp-acts">
          <button type="button" className="cdp-btn" onClick={() => setIsEditCampOpen(true)}>編輯營隊</button>
          <button type="button" className="cdp-btn is-danger" disabled={deleting} onClick={handleDeleteCamp}>
            {deleting ? "刪除中…" : "刪除"}
          </button>
        </div>
      </header>

      <nav className="cdp-tabs">
        {items.map(([key, label, ready]) => (
          <button
            key={key}
            type="button"
            disabled={!ready}
            className={activeSection === key ? "is-on" : ""}
            onClick={() => ready && setActiveSection(key)}
          >
            {label}
          </button>
        ))}
      </nav>

      <main className="cdp-main">{renderContent()}</main>

      <CampFormModal
        isOpen={isEditCampOpen}
        onClose={() => setIsEditCampOpen(false)}
        onSubmit={onUpdateCamp}
        camp={camp}
        mode="edit"
      />
    </div>
  );
}

export default CampDetailPage;