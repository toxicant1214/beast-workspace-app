import { useEffect, useState } from "react";

import CampStudentsPanel from "../components/camp/CampStudentsPanel";
import CampPeriodsPanel from "../components/camp/CampPeriodsPanel";
import CampDailyRegistrationPanel from "../components/camp/CampDailyRegistrationPanel";
import CampClassesPanel from "../components/camp/CampClassesPanel";
import CampRollCallPanel from "../components/camp/CampRollCallPanel";
import CampFormModal from "../components/camp/CampFormModal";
import CampStaffBoard, { CampTodayMobile } from "../components/camp/CampStaffBoard";
import { supabase } from "../lib/supabase";
import { confirmDialog, toast } from "../components/ui/ui";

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
];

const TEACHER_ITEMS = [
  ["board", "排班大表", true],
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

function CampDetailPage({ camp, onBack, onUpdateCamp, onDeleted }) {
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
    }

    if (workspace === "teacher") {
      return <CampStaffBoard camp={camp} section={activeSection} />;
    }

    const current = items.find(([key]) => key === activeSection);

    return (
      <div
        style={{
          minHeight: 420,
          border: "1px dashed #c8cfd8",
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

  // 手機只看當日：到班學生＋老師工作與上班時間
  if (isPhone) return <CampTodayMobile camp={camp} onBack={onBack} />;

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "#f3f7fb",
        display: "grid",
        gridTemplateColumns: "250px minmax(0, 1fr)",
      }}
    >
      <aside
        style={{
          background: "#fbfcfe",
          borderRight: "1px solid #d7dde4",
          padding: "24px 18px",
          position: "sticky",
          top: 0,
          height: "100vh",
          overflowY: "auto",
        }}
      >
        <button
          type="button"
          className="campBackButton"
          onClick={onBack}
          style={{ width: "100%", marginBottom: 22 }}
        >
          ← 返回營隊列表
        </button>

        <div style={{ padding: "0 8px 20px", borderBottom: "1px solid #e1e5ea" }}>
          <p className="campEyebrow" style={{ marginBottom: 6 }}>
            CAMP FOLDER
          </p>

          <strong style={{ display: "block", fontSize: 22 }}>
            {camp.name}
          </strong>

          <small style={{ opacity: 0.6 }}>
            {formatDate(camp.start_date)} — {formatDate(camp.end_date)}
          </small>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 8,
            margin: "18px 0",
          }}
        >
          {[
            ["student", "學生作業"],
            ["teacher", "教師作業"],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => switchWorkspace(key)}
              style={{
                border: "1px solid #cdd4dc",
                borderRadius: 12,
                padding: "10px 8px",
                cursor: "pointer",
                fontWeight: 700,
                background: workspace === key ? "#3a4f68" : "#fbfcfe",
                color: workspace === key ? "#fff" : "#3a4f68",
              }}
            >
              {label}
            </button>
          ))}
        </div>

        <nav style={{ display: "grid", gap: 5 }}>
          {items.map(([key, label, ready], index) => {
            const active = activeSection === key;

            return (
              <button
                key={key}
                type="button"
                disabled={!ready}
                onClick={() => ready && setActiveSection(key)}
                style={{
                  border: 0,
                  borderRadius: 12,
                  padding: "13px 14px",
                  textAlign: "left",
                  background: active ? "#e3eaf1" : "transparent",
                  color: ready ? "#33465b" : "#98a0aa",
                  cursor: ready ? "pointer" : "default",
                  opacity: ready ? 1 : 0.72,
                }}
              >
                <strong>
                  {index + 1}. {label}
                </strong>
                {!ready && (
                  <small style={{ display: "block", marginTop: 4 }}>
                    即將建立
                  </small>
                )}
              </button>
            );
          })}
        </nav>
      </aside>

      <main style={{ minWidth: 0, padding: "28px 34px 48px" }}>
        <header
          style={{
            display: "flex",
            justifyContent: "space-between",
            gap: 20,
            alignItems: "flex-start",
            paddingBottom: 18,
            borderBottom: "1px solid #d7dde4",
            marginBottom: 22,
          }}
        >
          <div>
            <p className="campEyebrow" style={{ marginBottom: 6 }}>
              {workspace === "student" ? "STUDENT WORKSPACE" : "TEACHER WORKSPACE"}
            </p>

            <h1 style={{ margin: 0 }}>
              {workspace === "student" ? "學生作業" : "教師作業"}
            </h1>
          </div>

          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <span className="campDetailHeader__status">
              {STATUS_LABELS[camp.status] || camp.status}
            </span>

            <button
              type="button"
              className="campSecondaryButton"
              onClick={() => setIsEditCampOpen(true)}
            >
              編輯營隊資料
            </button>

            <button
              type="button"
              className="campDangerButton"
              disabled={deleting}
              onClick={handleDeleteCamp}
            >
              {deleting ? "刪除中…" : "刪除營隊"}
            </button>
          </div>
        </header>

        {renderContent()}
      </main>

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