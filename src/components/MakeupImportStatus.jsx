import { useEffect, useState } from "react";
import { loadRecentBatches, resolveDiscussion } from "../services/makeupImportService";
import { supabase } from "../lib/supabase";
import { confirmDialog, toast } from "./ui/ui";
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
  const [isAdmin, setIsAdmin] = useState(false);
  const [tick, setTick] = useState(0);
  const [resched, setResched] = useState(null); // { id, date, start, end }
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    supabase.rpc("is_workspace_admin").then(({ data }) => setIsAdmin(Boolean(data)));
  }, []);

  async function act(r, action, extra) {
    const who = r.students?.english_name || r.students?.chinese_name || "孩子";
    const when = `${dayLabel(r.makeup_date)} ${String(r.start_time || "").slice(0, 5)}`;
    const text =
      action === "ok" ? `${who} ${when} 照原時間補課？` : action === "cancel" ? `取消 ${who} ${when} 的補課？` : `${who} 的補課改到 ${dayLabel(extra.date)} ${extra.start}${extra.end ? `–${extra.end}` : ""}？`;
    if (!(await confirmDialog(`${text}\n處理完會 LINE 告訴安親老師。`, { okText: "確定" }))) return;
    setBusy(true);
    try {
      const res = await resolveDiscussion(r.id, action, extra);
      toast(res.notified ? "已處理，也通知安親老師了" : "已處理（這位老師沒有綁 LINE，沒有通知）", "success");
      setResched(null);
      setTick((t) => t + 1);
    } catch (e) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    loadRecentBatches()
      .then(setBatches)
      .catch((e) => {
        console.error("讀取匯入狀態失敗：", e);
        setBatches([]);
      });
  }, [reloadKey, tick]);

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
              const isOpen = (r) => r.confirm_status === "DISCUSS" && !r.discuss_resolved_at && r.status !== "CANCELLED";
              const discuss = rows.filter(isOpen);
              const handled = rows.filter((r) => r.discuss_resolved_at);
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
                    <div key={r.id} className="mkStatus__discussBox">
                      <span className="mkStatus__discuss">
                        {r.students?.english_name || r.students?.chinese_name} {dayLabel(r.makeup_date)} {String(r.start_time || "").slice(0, 5)}：
                        {r.confirm_note || "（沒寫原因）"}
                      </span>
                      {isAdmin && (
                        <div className="mkStatus__acts">
                          <button type="button" disabled={busy} onClick={() => act(r, "ok")}>✅ 談好了，照原時間</button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              setResched(
                                resched?.id === r.id
                                  ? null
                                  : { id: r.id, date: r.makeup_date, start: String(r.start_time || "").slice(0, 5), end: String(r.end_time || "").slice(0, 5) }
                              )
                            }
                          >
                            🔁 改時間
                          </button>
                          <button type="button" className="is-dan" disabled={busy} onClick={() => act(r, "cancel")}>✕ 取消這次補課</button>
                        </div>
                      )}
                      {isAdmin && resched?.id === r.id && (
                        <div className="mkStatus__resched">
                          <input type="date" value={resched.date} onChange={(e) => setResched({ ...resched, date: e.target.value })} />
                          <input type="time" value={resched.start} onChange={(e) => setResched({ ...resched, start: e.target.value })} />
                          <span>–</span>
                          <input type="time" value={resched.end} onChange={(e) => setResched({ ...resched, end: e.target.value })} />
                          <button
                            type="button"
                            className="is-pri"
                            disabled={busy || !resched.date || !resched.start}
                            onClick={() => act(r, "reschedule", { date: resched.date, start: resched.start, end: resched.end || null })}
                          >
                            確定改時間
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                  {handled.map((r) => (
                    <span key={r.id} className="mkStatus__handled">
                      ✔ {r.students?.english_name || r.students?.chinese_name}：已處理・{r.discuss_resolution}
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
