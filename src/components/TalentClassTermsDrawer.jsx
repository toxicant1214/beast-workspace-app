import { confirmDialog } from "./ui/ui";
import { useEffect, useMemo, useState } from "react";
import {
  loadClassTerms,
  loadCalendarContext,
  findClassDates,
  getDefaultNextStart,
  createNextTerm,
  cancelSession,
  canRestoreSession,
  restoreSession,
  rescheduleSession,
  deleteLastTerm,
  isActiveSession,
} from "../services/talentScheduleService";
import "./TalentClassTermsDrawer.css";

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

function formatDate(value) {
  if (!value) return "—";
  const [y, m, d] = value.split("-").map(Number);
  const weekday = new Date(y, m - 1, d).getDay();
  return `${m}/${d}（${WEEKDAYS[weekday]}）`;
}

function formatFullDate(value) {
  if (!value) return "—";
  return `${value.replaceAll("-", "/")}`;
}

function time(value) {
  return value ? String(value).slice(0, 5) : "";
}

function money(value) {
  if (value === null || value === undefined) return "未設定";
  return Number(value).toLocaleString("zh-TW");
}

function TalentClassTermsDrawer({ classItem, onClose, onChanged }) {
  const [terms, setTerms] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  // 正在操作的那一堂：{ id, type: "cancel" | "reschedule" }
  const [action, setAction] = useState(null);
  const [cancelReason, setCancelReason] = useState("");
  const [newDate, setNewDate] = useState("");

  const [nextStart, setNextStart] = useState("");
  const [preview, setPreview] = useState([]);

  const [expandedTermId, setExpandedTermId] = useState(null);

  useEffect(() => {
    reload(true);
  }, [classItem.id]);

  async function reload(isFirst = false) {
    try {
      setLoading(true);
      const data = await loadClassTerms(classItem.id);
      setTerms(data.terms);
      setSessions(data.sessions);
      setNextStart(getDefaultNextStart(classItem, data.sessions) || "");
      setPreview([]);
      if (isFirst) {
        setExpandedTermId(data.terms.at(-1)?.id || null);
      }
      if (!isFirst && onChanged) await onChanged();
    } catch (error) {
      console.error("讀取期別失敗：", error);
      setErrorMessage(
        error.message?.includes("course_class_terms")
          ? "找不到期別資料表，請先在 Supabase 執行 talent_course_phase1_建表.sql。"
          : `讀取期別失敗：${error.message}`
      );
    } finally {
      setLoading(false);
    }
  }

  const sessionsByTerm = useMemo(() => {
    const map = new Map();
    terms.forEach((term) => map.set(term.id, []));
    sessions.forEach((session) => {
      if (map.has(session.term_id)) map.get(session.term_id).push(session);
    });
    map.forEach((list) =>
      list.sort((a, b) => a.session_date.localeCompare(b.session_date))
    );
    return map;
  }, [terms, sessions]);

  const unassigned = sessions.filter((s) => !s.term_id);

  function termSummary(term) {
    const list = sessionsByTerm.get(term.id) || [];
    const active = list.filter(isActiveSession);
    return {
      list,
      activeCount: active.length,
      start: active[0]?.session_date,
      end: active.at(-1)?.session_date,
    };
  }

  async function run(task, message) {
    try {
      setBusy(true);
      setErrorMessage("");
      setSuccessMessage("");
      const result = await task();
      setAction(null);
      setCancelReason("");
      setNewDate("");
      setSuccessMessage(typeof message === "function" ? message(result) : message);
      await reload();
    } catch (error) {
      console.error(error);
      setErrorMessage(error.message || "操作失敗，請稍後再試。");
    } finally {
      setBusy(false);
    }
  }

  async function handlePreview() {
    try {
      setErrorMessage("");
      if (!nextStart) throw new Error("請選擇開始日期。");
      if (classItem.weekday === null || classItem.weekday === undefined) {
        throw new Error("請先在「編輯班級」設定每週上課日。");
      }
      const context = await loadCalendarContext();
      const dates = findClassDates({
        context,
        fromDate: nextStart,
        weekday: classItem.weekday,
        count: Number(classItem.total_sessions) || 12,
        takenDates: new Set(sessions.map((s) => s.session_date)),
      });
      setPreview(dates);
    } catch (error) {
      setPreview([]);
      setErrorMessage(error.message);
    }
  }

  function handleCreate() {
    const termNumber = (terms.at(-1)?.term_number || 0) + 1;
    return run(
      () => createNextTerm({ classItem, terms, sessions, startDate: nextStart }),
      (result) =>
        `已排好第 ${termNumber} 期：${formatFullDate(result.dates[0])}～${formatFullDate(
          result.dates.at(-1)
        )}，共 ${result.dates.length} 堂。`
    );
  }

  function handleCancel(session) {
    return run(
      () => cancelSession({ classItem, terms, sessions, session, reason: cancelReason.trim() }),
      (result) =>
        `${formatDate(session.session_date)} 已停課，這期補在 ${formatDate(result.newSessionDate)}${
          result.shiftedCount > 0 ? `，後面 ${result.shiftedCount} 堂都往後延一週` : ""
        }。`
    );
  }

  async function handleRestore(session) {
    const check = canRestoreSession(sessions, session);
    if (!check.ok) {
      setErrorMessage(check.reason);
      return;
    }
    if (
      !(await confirmDialog(
        `確定取消 ${formatDate(session.session_date)} 的停課？停課時補上的 ${formatDate(
          check.extension.session_date
        )} 會被刪掉。`
      ))
    )
      return;
    run(() => restoreSession({ sessions, session }), "已取消停課，補上的那堂已刪除。");
  }

  function handleReschedule(session) {
    if (!newDate) {
      setErrorMessage("請選擇新的上課日期。");
      return;
    }
    return run(
      () => rescheduleSession({ sessions, session, newDate }),
      `已改期：${formatDate(session.session_date)} → ${formatDate(newDate)}。`
    );
  }

  async function handleDeleteTerm(term) {
    if (
      !(await confirmDialog(
        `確定刪除第 ${term.term_number} 期和它的所有課堂日期嗎？刪除後無法復原。`
      , { danger: true }))
    )
      return;
    run(() => deleteLastTerm({ terms, term }), `已刪除第 ${term.term_number} 期。`);
  }

  function renderSessionRow(session, index) {
    const cancelled = session.status === "CANCELLED";
    const isActing = action?.id === session.id;

    return (
      <li
        key={session.id}
        className={`termSession ${cancelled ? "termSession--cancelled" : ""}`}
      >
        <div className="termSession__main">
          <span className="termSession__number">
            {cancelled ? "停課" : `第 ${index} 堂`}
          </span>
          <strong className="termSession__date">{formatDate(session.session_date)}</strong>
          <span className="termSession__time">
            {time(session.start_time)}–{time(session.end_time)}
          </span>
          <span className="termSession__tags">
            {session.status === "RESCHEDULED" && session.original_date && (
              <em className="termTag termTag--moved">
                改期（原 {formatDate(session.original_date)}）
              </em>
            )}
            {session.extended_from_session_id && (
              <em className="termTag termTag--extra">停課補堂</em>
            )}
            {cancelled && session.cancel_reason && (
              <em className="termTag">{session.cancel_reason}</em>
            )}
          </span>

          <span className="termSession__actions">
            {cancelled ? (
              <button type="button" onClick={() => handleRestore(session)} disabled={busy}>
                取消停課
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setAction({ id: session.id, type: "cancel" });
                    setCancelReason("");
                    setErrorMessage("");
                  }}
                  disabled={busy}
                >
                  停課
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAction({ id: session.id, type: "reschedule" });
                    setNewDate(session.session_date);
                    setErrorMessage("");
                  }}
                  disabled={busy}
                >
                  改期
                </button>
              </>
            )}
          </span>
        </div>

        {isActing && action.type === "cancel" && (
          <div className="termSession__editor">
            <input
              type="text"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="停課原因，例如：颱風假、老師請假"
              maxLength={60}
              autoFocus
            />
            <button
              type="button"
              className="termButton--danger"
              onClick={() => handleCancel(session)}
              disabled={busy}
            >
              {busy ? "處理中…" : "確定停課"}
            </button>
            <button type="button" onClick={() => setAction(null)} disabled={busy}>
              取消
            </button>
            <small>這堂不算，系統會在這期最後自動補一堂。</small>
          </div>
        )}

        {isActing && action.type === "reschedule" && (
          <div className="termSession__editor">
            <input
              type="date"
              value={newDate}
              onChange={(e) => setNewDate(e.target.value)}
              autoFocus
            />
            <button
              type="button"
              className="termButton--primary"
              onClick={() => handleReschedule(session)}
              disabled={busy}
            >
              {busy ? "處理中…" : "確定改期"}
            </button>
            <button type="button" onClick={() => setAction(null)} disabled={busy}>
              取消
            </button>
            <small>改到別天上，這期堂數不變。</small>
          </div>
        )}
      </li>
    );
  }

  return (
    <div className="courseDrawer" role="dialog" aria-modal="true" aria-labelledby="terms-drawer-title">
      <button
        type="button"
        className="courseDrawer__backdrop"
        onClick={() => !busy && onClose()}
        aria-label="關閉"
      />

      <aside className="courseDrawer__panel termsDrawer">
        <header className="courseDrawer__header">
          <div>
            <p>TERMS &amp; SESSIONS</p>
            <h2 id="terms-drawer-title">{classItem.class_name}｜期別與課堂</h2>
          </div>
          <button
            type="button"
            className="courseDrawer__closeButton"
            onClick={onClose}
            disabled={busy}
            aria-label="關閉"
          >
            ×
          </button>
        </header>

        <div className="termsDrawer__body">
          <p className="termsDrawer__meta">
            星期{WEEKDAYS[classItem.weekday] ?? "？"}｜{time(classItem.start_time)}–
            {time(classItem.end_time)}｜一期 {classItem.total_sessions || 12} 堂｜每堂{" "}
            {money(classItem.price_per_session)}，教材 {money(classItem.material_fee ?? 0)}
          </p>

          {errorMessage && <div className="courseDrawer__error">{errorMessage}</div>}
          {successMessage && <div className="termsDrawer__success">{successMessage}</div>}

          {loading ? (
            <p className="termsDrawer__muted">讀取中…</p>
          ) : (
            <>
              {unassigned.length > 0 && (
                <div className="courseDrawer__error">
                  有 {unassigned.length} 堂課還沒歸到任何一期，請先在 Supabase 執行
                  talent_course_phase1_建表.sql。
                </div>
              )}

              {terms.length === 0 && (
                <p className="termsDrawer__muted">這個班還沒排過課，從下面排第 1 期。</p>
              )}

              {[...terms].reverse().map((term) => {
                const summary = termSummary(term);
                const expanded = expandedTermId === term.id;
                let activeIndex = 0;
                return (
                  <section key={term.id} className="termCard">
                    <button
                      type="button"
                      className="termCard__header"
                      onClick={() => setExpandedTermId(expanded ? null : term.id)}
                    >
                      <strong>第 {term.term_number} 期</strong>
                      <span>
                        {formatFullDate(summary.start)}～{formatFullDate(summary.end)}
                      </span>
                      <span>
                        {summary.activeCount}／{term.total_sessions} 堂
                      </span>
                      <span>
                        每堂 {money(term.price_per_session)}｜教材 {money(term.material_fee)}
                      </span>
                      <span className="termCard__toggle">{expanded ? "收合" : "展開"}</span>
                    </button>

                    {expanded && (
                      <>
                        <ul className="termSessionList">
                          {summary.list.map((session) => {
                            if (isActiveSession(session)) activeIndex += 1;
                            return renderSessionRow(session, activeIndex);
                          })}
                        </ul>
                        {terms.at(-1)?.id === term.id && (
                          <button
                            type="button"
                            className="termCard__delete"
                            onClick={() => handleDeleteTerm(term)}
                            disabled={busy}
                          >
                            刪除這一期
                          </button>
                        )}
                      </>
                    )}
                  </section>
                );
              })}

              <section className="termNext">
                <h3>排第 {(terms.at(-1)?.term_number || 0) + 1} 期</h3>
                <p className="termsDrawer__muted">
                  會依照行事曆自動跳過寒暑假、國定假日與教室休假，排滿 {classItem.total_sessions || 12} 堂。
                  單價用班級目前的設定。
                </p>
                <div className="termNext__row">
                  <label>
                    <span>從這天開始找</span>
                    <input
                      type="date"
                      value={nextStart}
                      onChange={(e) => {
                        setNextStart(e.target.value);
                        setPreview([]);
                      }}
                    />
                  </label>
                  <button type="button" onClick={handlePreview} disabled={busy}>
                    預覽日期
                  </button>
                </div>

                {preview.length > 0 && (
                  <>
                    <ol className="termNext__preview">
                      {preview.map((date) => (
                        <li key={date}>{formatDate(date)}</li>
                      ))}
                    </ol>
                    <button
                      type="button"
                      className="coursePage__primaryButton"
                      onClick={handleCreate}
                      disabled={busy}
                    >
                      {busy ? "建立中…" : `確定建立第 ${(terms.at(-1)?.term_number || 0) + 1} 期`}
                    </button>
                  </>
                )}
              </section>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}

export default TalentClassTermsDrawer;
