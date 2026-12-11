import { useEffect, useMemo, useRef, useState } from "react";

import { EVAL_KEY_LABELS, allSelfReviewQuestions } from "../data/selfReviewQuestions";
import {
  SELF_REVIEW_CATEGORIES,
  categoryQuestions,
  currentSelfReviewPeriod,
  isAnswered,
  isRequired,
  loadAllReviews,
  loadMyReview,
  loadTeacherClasses,
  overallProgress,
  progressOf,
  saveDraft,
  submitReview,
  unlockReview,
  deleteMyTestReview,
} from "../services/selfReviewService";
import { Skeleton, confirmDialog, toast } from "../components/ui/ui";
import { loadEvaluationFacts } from "../services/selfReviewCompare";
import "./SelfReviewPage.css";

const SUBS = SELF_REVIEW_CATEGORIES.flatMap((cat) => cat.subs.map((sub) => ({ ...sub, cat })));

const INTRO = [
  "請依照本學期實際工作情形填寫。",
  "本次教師工作自評不設置分數及能力等級，請依照自己的工作經驗、執行情形及實際做法，選擇最符合目前狀態的答案。",
  "不同題目會依照工作性質，採用不同的回答方式。部分題目需要補充具體成果或工作經驗，請依照實際情形簡要說明。",
  "每位老師在不同工作領域，都可能有不同的經驗與成長進度。請如實回顧本學期的工作，並整理下一學期希望持續提升的方向。",
];

const ICONS = {
  book: "M4 4h6a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4zM20 4h-6a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h7z",
  people: "M16 20v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 20v-1a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8",
  folder: "M3 6h6l2 2h10v11H3zM3 10h18",
  spark: "M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18",
  compass: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM15.5 8.5l-2 5-5 2 2-5z",
  check: "M5 12l5 5 9-10",
};

function Glyph({ name, size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name] || ICONS.book} />
    </svg>
  );
}

const previewKey = (tid, pk) => `selfreview-preview:${tid}:${pk}`;
function readPreviewDraft(tid, pk) {
  try {
    return JSON.parse(window.localStorage.getItem(previewKey(tid, pk)) || "null");
  } catch {
    return null;
  }
}
function writePreviewDraft(tid, pk, data) {
  try {
    window.localStorage.setItem(previewKey(tid, pk), JSON.stringify(data));
  } catch {
    /* 無法存就算了 */
  }
}

function fmtTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function Bar({ pct, color }) {
  return (
    <div className="sr-bar" aria-label={`填寫進度 ${pct}%`}>
      <span style={{ width: `${pct}%`, background: color || undefined }} />
    </div>
  );
}

// =========================================================
// 單一題目
// =========================================================

function Question({ q, cat, value, onChange, readOnly }) {
  const a = value || {};
  const setFollow = (v, text) => onChange({ ...a, f: { ...(a.f || {}), [v]: text } });

  function pickSingle(v) {
    if (readOnly) return;
    onChange({ ...a, v });
  }
  function toggleMulti(op) {
    if (readOnly) return;
    let vs = a.vs || [];
    if (vs.includes(op.v)) vs = vs.filter((x) => x !== op.v);
    else if (op.exclusive) vs = [op.v];
    else {
      const exclusives = new Set((q.options || []).filter((o) => o.exclusive).map((o) => o.v));
      vs = vs.filter((x) => !exclusives.has(x));
      if (q.max && vs.length >= q.max) {
        toast(`這題最多選 ${q.max} 項`);
        return;
      }
      vs = [...vs, op.v];
    }
    onChange({ ...a, vs });
  }

  const selected = (op) => (q.type === "single" ? a.v === op.v : (a.vs || []).includes(op.v));

  return (
    <article className="sr-q" style={{ "--cat": cat.color, "--cat-soft": cat.soft }}>
      <header className="sr-q__head">
        <span className="sr-q__id">{q.id}</span>
        <h3>{q.title}</h3>
        {q.perspective && <span className="sr-tag">換個角度</span>}
        {!isRequired(q) && <span className="sr-tag is-plain">選填</span>}
      </header>
      {q.desc && <p className="sr-q__desc">{q.desc}</p>}
      {q.type === "multi" && q.max && <p className="sr-q__hint">最多選 {q.max} 項</p>}

      {(q.type === "single" || q.type === "multi") && (
        <div className="sr-opts">
          {q.options.map((op) => {
            const on = selected(op);
            return (
              <div key={op.v} className="sr-optWrap">
                <button
                  type="button"
                  className={`sr-opt${on ? " is-on" : ""}${q.type === "multi" ? " is-multi" : ""}`}
                  onClick={() => (q.type === "single" ? pickSingle(op.v) : toggleMulti(op))}
                  disabled={readOnly && !on}
                  aria-pressed={on}
                >
                  <span className="sr-opt__mark" aria-hidden="true">{on ? <Glyph name="check" size={14} /> : null}</span>
                  <span>{op.label}</span>
                </button>
                {on && op.follow && (
                  <textarea
                    className="sr-follow"
                    rows={2}
                    placeholder={op.follow}
                    value={a.f?.[op.v] || ""}
                    readOnly={readOnly}
                    onChange={(e) => setFollow(op.v, e.target.value)}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}

      {q.type === "number" && (
        <div className="sr-num">
          <input
            type="number"
            min="0"
            inputMode="numeric"
            value={a.n ?? ""}
            readOnly={readOnly}
            onChange={(e) => onChange({ ...a, n: e.target.value })}
          />
          {q.unit && <span>{q.unit}</span>}
        </div>
      )}

      {q.type === "text" && (
        <textarea
          className="sr-text"
          rows={4}
          value={a.t || ""}
          readOnly={readOnly}
          placeholder="請依實際情形簡要說明"
          onChange={(e) => onChange({ ...a, t: e.target.value })}
        />
      )}
    </article>
  );
}

// =========================================================
// 答案預覽（老師的預覽、完成頁、主管查看共用）
// =========================================================

function answerText(q, a) {
  if (!a) return null;
  if (q.type === "single") return a.v ? [{ text: a.v, note: a.f?.[a.v] }] : null;
  if (q.type === "multi") return (a.vs || []).length ? a.vs.map((v) => ({ text: v, note: a.f?.[v] })) : null;
  if (q.type === "number") return a.n !== undefined && a.n !== "" ? [{ text: `${a.n}${q.unit ? ` ${q.unit}` : ""}` }] : null;
  if (q.type === "text") return String(a.t || "").trim() ? [{ text: a.t, long: true }] : null;
  return null;
}

function AnswerList({ answers, onEditSub, showEval }) {
  return (
    <div className="sr-review">
      {SELF_REVIEW_CATEGORIES.map((cat) => (
        <section key={cat.id} className="sr-review__cat" style={{ "--cat": cat.color, "--cat-soft": cat.soft }}>
          <h2>
            <span className="sr-catBadge"><Glyph name={cat.icon} size={18} /></span>
            {cat.id}｜{cat.name}
          </h2>
          {cat.subs.map((sub) => (
            <div key={sub.id} className="sr-review__sub">
              <div className="sr-review__subHead">
                <h3>{sub.id} {sub.name}</h3>
                {onEditSub && <button type="button" className="sr-link" onClick={() => onEditSub(sub.id)}>修改</button>}
              </div>
              {sub.questions.map((q) => {
                const items = answerText(q, answers?.[q.id]);
                const missing = isRequired(q) && !isAnswered(q, answers?.[q.id]);
                return (
                  <div key={q.id} className={`sr-review__row${missing ? " is-missing" : ""}`}>
                    <div className="sr-review__q">
                      <span className="sr-q__id">{q.id}</span> {q.title}
                      {q.perspective && <span className="sr-tag">換個角度</span>}
                      {showEval && q.evalKey && <span className="sr-tag is-eval">{EVAL_KEY_LABELS[q.evalKey]}</span>}
                    </div>
                    <div className="sr-review__a">
                      {items ? (
                        items.map((it, i) => (
                          <div key={i} className={it.long ? "is-long" : ""}>
                            {it.text}
                            {it.note && <p className="sr-review__note">{it.note}</p>}
                          </div>
                        ))
                      ) : (
                        <span className="sr-muted">{missing ? "尚未填寫" : "（未填）"}</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

// =========================================================
// 對照：老師的回答 × 考核紀錄（只有主管看得到）
// =========================================================

const ALL_QS = allSelfReviewQuestions();

function useFacts(periodKey, enabled) {
  const [facts, setFacts] = useState(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    loadEvaluationFacts(periodKey)
      .then((f) => alive && setFacts(f))
      .catch((e) => {
        console.error("自評對照：", e);
        if (alive) setFacts({ byTeacher: {}, error: e.message });
      });
    return () => {
      alive = false;
    };
  }, [periodKey, enabled]);
  return facts;
}

function ComparePanel({ answers, facts, teacherId }) {
  if (!facts) return <section className="sr-compare"><Skeleton lines={4} /></section>;
  const mine = facts.byTeacher?.[teacherId] || {};
  const keys = Object.keys(EVAL_KEY_LABELS).filter((k) => ALL_QS.some((q) => q.evalKey === k));
  return (
    <section className="sr-compare">
      <header>
        <h2>對照考核紀錄</h2>
        <span className="sr-tag is-eval">只有你看得到</span>
      </header>
      <p className="sr-muted">左邊是 {facts.semLabel || "本學期"} 的系統紀錄與你的評分，右邊是老師自己的回答。只並列事實，不計分。</p>
      {facts.error && <p className="sr-muted">考核資料讀取失敗：{facts.error}</p>}
      <div className="sr-compare__rows">
        {keys.map((k) => {
          const f = mine[k];
          const qs = ALL_QS.filter((q) => q.evalKey === k);
          return (
            <div key={k} className="sr-compare__row">
              <div className="sr-compare__fact">
                <b>{EVAL_KEY_LABELS[k]}</b>
                {f ? (
                  <>
                    <p>{f.detail || "—"}</p>
                    {f.score !== null && f.score !== undefined && <small className="sr-muted">考核分數 {Math.round(f.score * 10) / 10}</small>}
                    {f.note && <small className="sr-muted">你的備註：{f.note}</small>}
                  </>
                ) : (
                  <p className="sr-muted">還沒有紀錄</p>
                )}
              </div>
              <div className="sr-compare__self">
                {qs.map((q) => {
                  const items = answerText(q, answers?.[q.id]);
                  return (
                    <div key={q.id} className="sr-compare__ans">
                      <small>
                        {q.id} {q.title}
                        {q.perspective && <span className="sr-tag">換個角度</span>}
                      </small>
                      <p>{items ? items.map((it) => it.text).join("、") : <span className="sr-muted">未填</span>}</p>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

// =========================================================
// 老師填寫
// =========================================================

function SelfReviewForm({ teacher, period, preview = false, facts = null }) {
  const [loading, setLoading] = useState(true);
  const [row, setRow] = useState(null);
  const [answers, setAnswers] = useState({});
  const [view, setView] = useState("home");
  const [subId, setSubId] = useState(SUBS[0].id);
  const [savedAt, setSavedAt] = useState(null);
  const [saving, setSaving] = useState(false);
  const [classes, setClasses] = useState([]);
  const timer = useRef(null);
  const latest = useRef({ answers: {}, row: null });
  const topRef = useRef(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setView("home");
    if (preview) {
      // 主管用老師身分預覽：不碰資料庫，答案只記在這台電腦，下次可以接著看
      loadTeacherClasses(teacher.id).then((cls) => {
        if (!alive) return;
        const draft = readPreviewDraft(teacher.id, period.key);
        setRow(null);
        setAnswers(draft?.answers || {});
        setSavedAt(draft?.savedAt || null);
        setClasses(cls);
        setLoading(false);
      });
      return () => {
        alive = false;
      };
    }
    Promise.all([loadMyReview(teacher.id, period.key), loadTeacherClasses(teacher.id)])
      .then(([r, cls]) => {
        if (!alive) return;
        setRow(r);
        setAnswers(r?.answers || {});
        setSavedAt(r?.updated_at || null);
        setClasses(cls);
        if (r?.status === "submitted") setView("done");
        setLoading(false);
      })
      .catch((e) => {
        toast(`讀取失敗：${e.message}`, "error");
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [teacher.id, period.key, preview]);

  latest.current = { answers, row };
  const roleLabel = classes.length ? classes.join("、") : teacher.role === "admin" ? "主管" : "";
  const submitted = row?.status === "submitted";

  async function persist() {
    clearTimeout(timer.current);
    if (preview) {
      const at = new Date().toISOString();
      writePreviewDraft(teacher.id, period.key, { answers: latest.current.answers, savedAt: at });
      setSavedAt(at);
      return;
    }
    const { answers: a, row: r } = latest.current;
    setSaving(true);
    try {
      const saved = await saveDraft({ id: r?.id, teacherId: teacher.id, period, roleLabel, answers: a });
      setRow(saved);
      setSavedAt(saved.updated_at);
    } catch (e) {
      toast(`儲存失敗：${e.message}`, "error");
    } finally {
      setSaving(false);
    }
  }

  function update(qid, value) {
    if (submitted) return;
    setAnswers((cur) => ({ ...cur, [qid]: value }));
    clearTimeout(timer.current);
    timer.current = setTimeout(persist, 900);
  }

  useEffect(() => () => clearTimeout(timer.current), []);

  function goSub(id) {
    setSubId(id);
    setView("sub");
    requestAnimationFrame(() => topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  const overall = overallProgress(answers);

  async function submit() {
    if (overall.done < overall.total) {
      toast(`還有 ${overall.total - overall.done} 題必填題沒有完成`);
      return;
    }
    const ok = await confirmDialog("確定送出本學期的自評？送出後就不能再修改，需要修改時請找主管。", { okText: "送出", title: "正式送出" });
    if (!ok) return;
    clearTimeout(timer.current);
    if (preview) {
      setRow({ status: "submitted", submitted_at: new Date().toISOString() });
      setView("done");
      toast("（預覽）模擬送出，沒有存進資料庫");
      return;
    }
    try {
      let r = row;
      if (!r) r = await saveDraft({ id: null, teacherId: teacher.id, period, roleLabel, answers });
      const done = await submitReview(r.id, answers);
      setRow(done);
      setView("done");
      toast("已送出，謝謝你的回顧。", "success");
    } catch (e) {
      toast(`送出失敗：${e.message}`, "error");
    }
  }

  if (loading) return <Skeleton lines={6} />;

  const statusText = preview && !submitted ? "預覽中（只記在這台電腦）" : submitted ? `已送出・${fmtTime(row.submitted_at)}` : row ? "填寫中" : "尚未開始";
  const sub = SUBS.find((s) => s.id === subId) || SUBS[0];
  const subIndex = SUBS.findIndex((s) => s.id === sub.id);

  return (
    <div className="sr-root" ref={topRef}>
      {/* ---------- 首頁 ---------- */}
      {view === "home" && (
        <>
          <section className="sr-hero">
            <div className="sr-hero__brand">
              <img src="/beast-logo.png" alt="" />
              <div>
                <p className="sr-eyebrow">BEAST ACADEMY · TEACHER SELF-REFLECTION</p>
                <h1>倍思學院｜教師工作自評</h1>
              </div>
            </div>
            <dl className="sr-meta">
              <div><dt>學期</dt><dd>{period.label}</dd></div>
              <div><dt>教師</dt><dd>{teacher.chinese_name || teacher.english_name}</dd></div>
              <div><dt>任教班級／職務</dt><dd>{roleLabel || "—"}</dd></div>
              <div><dt>填寫狀態</dt><dd>{statusText}</dd></div>
            </dl>
            <div className="sr-progress">
              <div className="sr-progress__top">
                <span>表單填寫進度</span>
                <b>{overall.done} / {overall.total} 題</b>
              </div>
              <Bar pct={overall.pct} />
              <small>這個百分比只代表表單填了多少，不代表工作表現。</small>
              {!submitted && (
                <small className="sr-autosave">
                  每填一題就會自動儲存，沒填完可以先離開，下次回來按「繼續填寫」接著做。
                  {savedAt ? `（最後儲存 ${fmtTime(savedAt)}）` : ""}
                </small>
              )}
            </div>
            <div className="sr-hero__actions">
              {submitted ? (
                <button type="button" className="sr-btn is-primary" onClick={() => setView("done")}>查看已送出的內容</button>
              ) : (
                <button
                  type="button"
                  className="sr-btn is-primary"
                  onClick={() => {
                    const firstOpen = SUBS.find((s) => s.questions.some((q) => isRequired(q) && !isAnswered(q, answers[q.id])));
                    goSub((firstOpen || SUBS[0]).id);
                  }}
                >
                  {(() => {
                    const firstOpen = SUBS.find((s) => s.questions.some((q) => isRequired(q) && !isAnswered(q, answers[q.id])));
                    if (!overall.done) return "開始填寫";
                    return firstOpen ? `繼續填寫（從 ${firstOpen.id} ${firstOpen.name}）` : "繼續填寫";
                  })()}
                </button>
              )}
              {!submitted && <button type="button" className="sr-btn" onClick={() => setView("preview")}>預覽全部回答</button>}
            </div>
          </section>

          <section className="sr-intro">
            {INTRO.map((p) => <p key={p}>{p}</p>)}
          </section>

          <section className="sr-cats">
            {SELF_REVIEW_CATEGORIES.map((cat) => {
              const p = progressOf(answers, categoryQuestions(cat));
              return (
                <article key={cat.id} className="sr-cat" style={{ "--cat": cat.color, "--cat-soft": cat.soft }}>
                  <header>
                    <span className="sr-catBadge"><Glyph name={cat.icon} /></span>
                    <div>
                      <h2>{cat.id}｜{cat.short}</h2>
                      <small>{cat.name}</small>
                    </div>
                    <span className="sr-cat__count">{p.done}/{p.total}</span>
                  </header>
                  <Bar pct={p.pct} color={cat.color} />
                  <ul>
                    {cat.subs.map((s) => {
                      const sp = progressOf(answers, s.questions);
                      return (
                        <li key={s.id}>
                          <button type="button" onClick={() => goSub(s.id)}>
                            <span className={`sr-dot${sp.done === sp.total ? " is-done" : sp.done ? " is-part" : ""}`} />
                            <span className="sr-cat__sub">{s.id} {s.name}</span>
                            <span className="sr-muted">{sp.done}/{sp.total}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </article>
              );
            })}
          </section>
        </>
      )}

      {/* ---------- 子項目填寫 ---------- */}
      {view === "sub" && (
        <div style={{ "--cat": sub.cat.color, "--cat-soft": sub.cat.soft }}>
          <nav className="sr-crumbs">
            <button type="button" className="sr-link" onClick={() => setView("home")}>← 分類總覽</button>
            <div className="sr-subtabs">
              {sub.cat.subs.map((s) => {
                const sp = progressOf(answers, s.questions);
                return (
                  <button key={s.id} type="button" className={`sr-subtab${s.id === sub.id ? " is-on" : ""}`} onClick={() => goSub(s.id)}>
                    <span className={`sr-dot${sp.done === sp.total ? " is-done" : sp.done ? " is-part" : ""}`} />
                    {s.id} {s.name}
                  </button>
                );
              })}
            </div>
          </nav>

          <header className="sr-subHead">
            <span className="sr-catBadge"><Glyph name={sub.cat.icon} /></span>
            <div>
              <p className="sr-eyebrow">{sub.cat.id}｜{sub.cat.name}</p>
              <h1>{sub.id} {sub.name}</h1>
            </div>
          </header>
          {sub.intro && <p className="sr-subIntro">{sub.intro}</p>}

          <div className="sr-qs">
            {sub.questions.map((q) => (
              <Question key={q.id} q={q} cat={sub.cat} value={answers[q.id]} onChange={(v) => update(q.id, v)} readOnly={submitted} />
            ))}
          </div>

          <footer className="sr-pager">
            <button type="button" className="sr-btn" disabled={subIndex === 0} onClick={() => goSub(SUBS[subIndex - 1].id)}>上一項</button>
            <button type="button" className="sr-btn is-ghost" onClick={persist} disabled={saving || submitted}>
              {saving ? "儲存中…" : savedAt ? `已儲存 ${new Date(savedAt).toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", hour12: false })}` : "儲存進度"}
            </button>
            {subIndex < SUBS.length - 1 ? (
              <button type="button" className="sr-btn is-primary" onClick={() => goSub(SUBS[subIndex + 1].id)}>下一項</button>
            ) : (
              <button type="button" className="sr-btn is-primary" onClick={() => setView("preview")}>預覽並送出</button>
            )}
          </footer>
        </div>
      )}

      {/* ---------- 預覽 ---------- */}
      {view === "preview" && (
        <>
          <nav className="sr-crumbs">
            <button type="button" className="sr-link" onClick={() => setView("home")}>← 分類總覽</button>
          </nav>
          <header className="sr-subHead is-plain">
            <div>
              <p className="sr-eyebrow">PREVIEW</p>
              <h1>填寫預覽</h1>
            </div>
          </header>
          <div className="sr-progress is-inline">
            <div className="sr-progress__top">
              <span>{overall.done < overall.total ? `還有 ${overall.total - overall.done} 題必填題尚未完成，標示在下方。` : "必填題都完成了，可以送出。"}</span>
              <b>{overall.done} / {overall.total}</b>
            </div>
            <Bar pct={overall.pct} />
          </div>
          {facts && <ComparePanel answers={answers} facts={facts} teacherId={teacher.id} />}
          <AnswerList answers={answers} onEditSub={goSub} />
          <footer className="sr-pager">
            <button type="button" className="sr-btn" onClick={() => setView("home")}>返回總覽</button>
            <button type="button" className="sr-btn is-primary" onClick={submit} disabled={overall.done < overall.total}>正式送出</button>
          </footer>
        </>
      )}

      {/* ---------- 完成 ---------- */}
      {view === "done" && (
        <>
          <section className="sr-done">
            <span className="sr-done__icon"><Glyph name="check" size={28} /></span>
            <h1>{submitted ? "已完成本學期自評" : "尚未送出"}</h1>
            <p>{teacher.chinese_name}・{period.label}{submitted ? `・送出時間 ${fmtTime(row.submitted_at)}` : ""}</p>
            <button type="button" className="sr-link" onClick={() => setView("home")}>回到首頁</button>
          </section>
          <Highlights answers={answers} />
          {facts && <ComparePanel answers={answers} facts={facts} teacherId={teacher.id} />}
          <AnswerList answers={answers} />
        </>
      )}
    </div>
  );
}

/** 完成頁：忠實列出本學期成果與下學期方向（不做任何推論） */
function Highlights({ answers }) {
  const contrib = answers["D-1-01"];
  const growth = answers["E-2-01"];
  const proud = answers["E-1-01"]?.t;
  return (
    <section className="sr-high">
      <div className="sr-high__box">
        <h3>本學期工作成果</h3>
        {proud && <p className="sr-high__quote">{proud}</p>}
        {(contrib?.vs || []).filter((v) => contrib.f?.[v]).map((v) => (
          <p key={v}><b>{v.replace(/。$/, "")}</b>　{contrib.f[v]}</p>
        ))}
        {!proud && !(contrib?.vs || []).some((v) => contrib.f?.[v]) && <p className="sr-muted">—</p>}
      </div>
      <div className="sr-high__box">
        <h3>下學期優先成長方向與改善計畫</h3>
        {(growth?.vs || []).map((v) => (
          <p key={v}><b>{v.replace(/。$/, "")}</b>　{growth.f?.[v] || ""}</p>
        ))}
        {!(growth?.vs || []).length && <p className="sr-muted">—</p>}
      </div>
    </section>
  );
}

// =========================================================
// 主管：老師的自評
// =========================================================

function AdminOverview({ period }) {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(null);
  const facts = useFacts(period.key, Boolean(open));

  async function load() {
    try {
      setData(await loadAllReviews(period.key));
    } catch (e) {
      toast(`讀取失敗：${e.message}`, "error");
      setData({ reviews: [], teachers: [], classMap: {} });
    }
  }
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period.key]);

  if (!data) return <Skeleton lines={5} />;
  const byTeacher = Object.fromEntries(data.reviews.map((r) => [r.teacher_id, r]));
  const current = open ? byTeacher[open] : null;
  const currentTeacher = open ? data.teachers.find((t) => t.id === open) : null;

  async function unlock(r, name) {
    if (!(await confirmDialog(`讓 ${name} 重新修改自評？送出狀態會改回「填寫中」。`, { okText: "解鎖" }))) return;
    try {
      await unlockReview(r.id);
      toast("已解鎖");
      load();
    } catch (e) {
      toast(e.message, "error");
    }
  }

  if (current && currentTeacher) {
    return (
      <div className="sr-root">
        <nav className="sr-crumbs">
          <button type="button" className="sr-link" onClick={() => setOpen(null)}>← 老師列表</button>
        </nav>
        <header className="sr-subHead is-plain">
          <div>
            <p className="sr-eyebrow">{period.label}</p>
            <h1>{currentTeacher.chinese_name} 的自評</h1>
            <p className="sr-muted">
              {current.status === "submitted" ? `已送出・${fmtTime(current.submitted_at)}` : `填寫中・最後儲存 ${fmtTime(current.updated_at)}`}
              ・灰色標籤是對應的考核項目，只有你看得到
            </p>
          </div>
        </header>
        <Highlights answers={current.answers} />
        <ComparePanel answers={current.answers} facts={facts} teacherId={currentTeacher.id} />
        <AnswerList answers={current.answers} showEval />
      </div>
    );
  }

  return (
    <div className="sr-root">
      <div className="sr-adminList">
        {data.teachers.map((t) => {
          const r = byTeacher[t.id];
          const p = overallProgress(r?.answers || {});
          return (
            <div key={t.id} className="sr-adminRow">
              <div>
                <b>{t.chinese_name}</b>
                <small className="sr-muted">{(data.classMap[t.id] || []).join("、") || "—"}</small>
              </div>
              <div className="sr-adminRow__status">
                {!r ? <span className="sr-muted">尚未開始</span> : r.status === "submitted" ? <span className="sr-pill is-done">已送出 {fmtTime(r.submitted_at)}</span> : <span className="sr-pill">填寫中 {p.pct}%</span>}
              </div>
              <div className="sr-adminRow__ops">
                {r && <button type="button" className="sr-btn is-small" onClick={() => setOpen(t.id)}>查看</button>}
                {r?.status === "submitted" && <button type="button" className="sr-btn is-small is-ghost" onClick={() => unlock(r, t.chinese_name)}>解鎖</button>}
              </div>
            </div>
          );
        })}
      </div>
      <p className="sr-muted sr-note">目前「教師自評」權限預設不開放，老師看不到這一頁。要給老師填寫時，到「老師管理 → 權限」逐一開啟「教師自評」的編輯權限。</p>
    </div>
  );
}

// =========================================================

/** 主管：用某位老師的名字預覽填寫畫面（不會儲存） */
function sampleAnswers() {
  const out = {};
  ALL_QS.forEach((q, i) => {
    const opts = (q.options || []).filter((o) => !o.exclusive);
    const pick = opts.length ? opts[(i * 7 + q.id.length) % opts.length].v : null;
    if (q.type === "single" && pick) out[q.id] = { v: pick };
    else if (q.type === "multi" && pick) out[q.id] = { vs: [pick] };
    else if (q.type === "number") out[q.id] = { n: (i % 4) + 1 };
    else if (q.type === "text") out[q.id] = { t: "（範例文字）" };
  });
  return out;
}

function PreviewAs({ period }) {
  const [teachers, setTeachers] = useState(null);
  const [id, setId] = useState("");
  const [demo, setDemo] = useState(false);
  const demoAnswers = useMemo(() => sampleAnswers(), []);
  const facts = useFacts(period.key, true);
  useEffect(() => {
    loadAllReviews(period.key)
      .then((d) => {
        setTeachers(d.teachers);
        setId(d.teachers[0]?.id || "");
      })
      .catch(() => setTeachers([]));
  }, [period.key]);
  if (!teachers) return <Skeleton lines={4} />;
  const t = teachers.find((x) => x.id === id);
  return (
    <>
      <div className="sr-previewBar">
        <label>
          用誰的名字預覽
          <select value={id} onChange={(e) => setId(e.target.value)}>
            {teachers.map((x) => <option key={x.id} value={x.id}>{x.chinese_name}</option>)}
          </select>
        </label>
        <button type="button" className="sr-btn" onClick={() => setDemo((d) => !d)}>{demo ? "回到試填" : "直接看對照（範例回答）"}</button>
        <span className="sr-muted">預覽模式：可以實際點選、送出，答案只記在這台電腦（下次打開可以接著填），不會存進資料庫，也不會影響老師本人的自評。預覽頁和完成頁下方會出現「對照考核紀錄」，那一區老師看不到。</span>
      </div>
      {t && demo && (
        <>
          <p className="sr-muted">右邊的回答是系統隨機挑的範例，只為了看版面；左邊是 {t.chinese_name} 真實的考核紀錄。</p>
          <ComparePanel answers={demoAnswers} facts={facts} teacherId={t.id} />
        </>
      )}
      {t && !demo && <SelfReviewForm key={t.id} teacher={t} period={period} preview facts={facts} />}
    </>
  );
}

function useSelfReviewFonts() {
  useEffect(() => {
    const id = "sr-fonts";
    if (document.getElementById(id)) return;
    const link = document.createElement("link");
    link.id = id;
    link.rel = "stylesheet";
    link.href = "https://fonts.googleapis.com/css2?family=Noto+Serif+TC:wght@500;700&family=Noto+Sans+TC:wght@400;500;700&display=swap";
    document.head.appendChild(link);
  }, []);
}

/** 主管：用自己的帳號走一次正式流程（真的存進資料庫），測完可以清掉重來 */
function TestAsMe({ teacher, period }) {
  const [key, setKey] = useState(0);
  async function reset() {
    const ok = await confirmDialog("清除你自己的測試自評？清掉後會從頭開始，老師的資料不受影響。", { okText: "清除", title: "清除測試", danger: true });
    if (!ok) return;
    try {
      await deleteMyTestReview(teacher.id, period.key);
      setKey((k) => k + 1);
      toast("已清除，可以重新測試", "success");
    } catch (e) {
      toast(`清除失敗：${e.message}`, "error");
    }
  }
  return (
    <>
      <div className="sr-previewBar">
        <span className="sr-muted">
          正式填寫模式：跟老師實際使用的畫面一樣，答案會真的存起來，手機和電腦可以接著填。這份是你自己的測試，老師看不到。
        </span>
        <button type="button" className="sr-btn is-small is-ghost" onClick={reset}>清除我的測試，重新開始</button>
      </div>
      <SelfReviewForm key={key} teacher={teacher} period={period} />
    </>
  );
}

export default function SelfReviewPage({ currentTeacher }) {
  useSelfReviewFonts();
  const period = useMemo(() => currentSelfReviewPeriod(), []);
  const isAdmin = currentTeacher?.role === "admin";
  const [tab, setTab] = useState(isAdmin ? "all" : "mine");

  if (!currentTeacher) return null;

  return (
    <div className="sr-page">
      {isAdmin && (
        <div className="sr-tabs">
          <button type="button" className={tab === "all" ? "is-on" : ""} onClick={() => setTab("all")}>老師填寫狀況</button>
          <button type="button" className={tab === "test" ? "is-on" : ""} onClick={() => setTab("test")}>我試填（正式畫面）</button>
          <button type="button" className={tab === "mine" ? "is-on" : ""} onClick={() => setTab("mine")}>範例與對照</button>
        </div>
      )}
      {tab === "all" && isAdmin ? (
        <AdminOverview period={period} />
      ) : isAdmin && tab === "test" ? (
        <TestAsMe teacher={currentTeacher} period={period} />
      ) : isAdmin ? (
        <PreviewAs period={period} />
      ) : (
        <SelfReviewForm teacher={currentTeacher} period={period} />
      )}
    </div>
  );
}
