import { useEffect, useState } from "react";
import { loadRecentBatches } from "../services/makeupImportService";
import "./MakeupImportDrawer.css";
import { ProgressRing } from "./ui/Delight";

const AUTO_NOTE = "逾時未回覆，自動視同可以補課";

const WD = "日一二三四五六";
const dayLabel = (key) => {
  const d = new Date(`${key}T12:00:00`);
  return `${d.getMonth() + 1}/${d.getDate()}（${WD[d.getDay()]}）`;
};

// 補課頁：最近匯入的課表，各安親老師回覆了沒
export default function MakeupImportStatus({ reloadKey, limit = 2, onOpen, upcomingOnly = false }) {
  const [batches, setBatches] = useState(null);

  useEffect(() => {
    loadRecentBatches()
      .then(setBatches)
      .catch((e) => {
        console.error("讀取匯入狀態失敗：", e);
        setBatches([]);
      });
  }, [reloadKey]);

  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const shown = (batches || []).filter((b) => !upcomingOnly || b.rows.some((r) => r.makeup_date >= today));
  if (!shown.length) return null;

  return (
    <section className="mkStatus">
      {shown.slice(0, limit).map((b) => {
        const byTeacher = new Map();
        b.rows.forEach((r) => {
          const name = r.teachers?.chinese_name || "（沒有老師）";
          if (!byTeacher.has(name)) byTeacher.set(name, []);
          byTeacher.get(name).push(r);
        });
        const created = new Date(b.createdAt);
        const teacherTotal = byTeacher.size;
        const teacherDone = [...byTeacher.values()].filter((rows) => rows.every((r) => r.confirm_status)).length;
        return (
          <div key={b.id} className="mkStatus__batch">
            <h3>
              <span className="mkStatus__title">
                📚 {created.getMonth() + 1}/{created.getDate()} 美語補課<span className="mkStatus__titleMore">・老師回覆</span>
              </span>
              <ProgressRing done={teacherDone} total={teacherTotal} size={36} label="已回覆的老師" />
              {onOpen ? (
                <button type="button" className="mkStatus__open" onClick={onOpen}>
                  補課系統 ›
                </button>
              ) : null}
            </h3>
            {[...byTeacher.entries()].map(([name, rows]) => {
              const discuss = rows.filter((r) => r.confirm_status === "DISCUSS");
              const ok = rows.every((r) => r.confirm_status === "OK");
              const auto = rows.filter((r) => r.confirm_note === AUTO_NOTE).length;
              const waiting = rows.some((r) => !r.confirm_status);
              return (
                <div key={name} className="mkStatus__teacher">
                  <b>{name}</b>
                  <span>{rows.length} 位</span>
                  {discuss.length ? (
                    <span className="mkStatus__tag is-discuss">🗣️ 需商討 {discuss.length}</span>
                  ) : ok ? (
                    <span className="mkStatus__tag is-ok">{auto ? `✅ 已確認（${auto} 位自動視同）` : "✅ 已確認"}</span>
                  ) : waiting ? (
                    <span className="mkStatus__tag is-wait">⏳ 未回覆</span>
                  ) : null}
                  {discuss.map((r) => (
                    <span key={r.id} className="mkStatus__discuss">
                      {r.students?.english_name || r.students?.chinese_name} {dayLabel(r.makeup_date)} {String(r.start_time || "").slice(0, 5)}：
                      {r.confirm_note || "（沒寫原因）"}
                    </span>
                  ))}
                </div>
              );
            })}
          </div>
        );
      })}
    </section>
  );
}
