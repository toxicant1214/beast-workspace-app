import { useEffect, useState } from "react";
import { loadRecentBatches } from "../services/makeupImportService";

const WD = "日一二三四五六";
const dayLabel = (key) => {
  const d = new Date(`${key}T12:00:00`);
  return `${d.getMonth() + 1}/${d.getDate()}（${WD[d.getDay()]}）`;
};

// 補課頁：最近匯入的課表，各安親老師回覆了沒
export default function MakeupImportStatus({ reloadKey }) {
  const [batches, setBatches] = useState(null);

  useEffect(() => {
    loadRecentBatches()
      .then(setBatches)
      .catch((e) => {
        console.error("讀取匯入狀態失敗：", e);
        setBatches([]);
      });
  }, [reloadKey]);

  if (!batches?.length) return null;

  return (
    <section className="mkStatus">
      {batches.slice(0, 2).map((b) => {
        const byTeacher = new Map();
        b.rows.forEach((r) => {
          const name = r.teachers?.chinese_name || "（沒有老師）";
          if (!byTeacher.has(name)) byTeacher.set(name, []);
          byTeacher.get(name).push(r);
        });
        const created = new Date(b.createdAt);
        return (
          <div key={b.id} className="mkStatus__batch">
            <h3>
              {created.getMonth() + 1}/{created.getDate()} 匯入的補課・安親老師回覆
            </h3>
            {[...byTeacher.entries()].map(([name, rows]) => {
              const discuss = rows.filter((r) => r.confirm_status === "DISCUSS");
              const ok = rows.every((r) => r.confirm_status === "OK");
              const waiting = rows.some((r) => !r.confirm_status);
              return (
                <div key={name} className="mkStatus__teacher">
                  <b>{name}</b>
                  <span>{rows.length} 位</span>
                  {discuss.length ? (
                    <span className="mkStatus__tag is-discuss">🗣️ 需商討 {discuss.length}</span>
                  ) : ok ? (
                    <span className="mkStatus__tag is-ok">✅ 已確認</span>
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
