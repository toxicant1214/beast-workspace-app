import { useState } from "react";
import {
  createImportedMakeups,
  loadMatchData,
  matchEntries,
  parseMakeupWorkbook,
  resolveReview,
  saveAlias,
} from "../services/makeupImportService";
import { toast } from "./ui/ui";
import "./MakeupImportDrawer.css";

const WD = "日一二三四五六";
function dayLabel(key) {
  const d = new Date(`${key}T12:00:00`);
  return `${d.getMonth() + 1}/${d.getDate()}（${WD[d.getDay()]}）`;
}

// 匯入美語部週課表 Excel：讀 → 確認清單 → 建立（之後由排程 LINE 給安親老師確認）
export default function MakeupImportDrawer({ onClose, onDone }) {
  const [step, setStep] = useState("pick"); // pick | loading | review | saving
  const [result, setResult] = useState(null); // { ready, review, skipped }
  const [data, setData] = useState(null);
  const [off, setOff] = useState(new Set()); // ready 裡被取消勾選的
  const [showSkipped, setShowSkipped] = useState(false);
  const [error, setError] = useState("");

  async function onFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError("");
    setStep("loading");
    try {
      const entries = await parseMakeupWorkbook(file);
      if (!entries.length) {
        setError("這個檔案裡找不到「Make up」的格子。請確認是美語部的週課表 Excel。");
        setStep("pick");
        return;
      }
      const d = await loadMatchData([...new Set(entries.map((x) => x.date))]);
      setData(d);
      const m = matchEntries(entries, d);
      setResult({ ready: m.ready, review: m.review, skipped: m.skipped });
      setOff(new Set());
      setStep("review");
    } catch (err) {
      console.error("讀取課表失敗：", err);
      setError(`讀取失敗：${err.message}`);
      setStep("pick");
    }
  }

  function pickStudent(item, studentId) {
    const student = item.pool.find((s) => s.id === studentId);
    if (!student) return;
    saveAlias(item, student.id);
    let out;
    try {
      out = resolveReview(item, student, data);
    } catch (err) {
      console.error("配對失敗：", err);
      toast(`選了但加不進去：${err.message}`, "error");
      return;
    }
    if (!out) return toast("選了但加不進去，請再選一次", "error");
    const who = `${student.english_name || ""} ${student.chinese_name}`.trim();
    if (out.reason) toast(`${who}：${out.reason}，不會建立`, "error");
    else toast(`已加入要建立：${who}`, "success");
    setResult((r) => {
      const review = r.review.filter((x) => x.key !== item.key);
      if (out.reason) return { ...r, review, skipped: [...r.skipped, out] };
      return { ...r, review, ready: [...r.ready, out] };
    });
  }

  function dropReview(item) {
    setResult((r) => ({ ...r, review: r.review.filter((x) => x.key !== item.key), skipped: [...r.skipped, { ...item, reason: "你選擇略過" }] }));
  }

  // 課表上讀不到時間的，讓你自己補
  function setTime(key, field, value) {
    setResult((r) => ({ ...r, ready: r.ready.map((x) => (x.key === key ? { ...x, [field]: value || null, manualTime: true } : x)) }));
  }

  async function create() {
    const items = result.ready.filter((x) => !off.has(x.key));
    if (!items.length) return;
    const noTime = items.filter((x) => !x.start);
    if (noTime.length) {
      setError(`有 ${noTime.length} 筆課表上沒寫時間（標紅色的），請補上開始時間，或取消勾選。`);
      return;
    }
    setStep("saving");
    try {
      await createImportedMakeups(items);
      toast(`已建立 ${items.length} 筆補課，系統會 LINE 給安親老師確認`);
      onDone?.();
      onClose();
    } catch (err) {
      console.error("建立補課失敗：", err);
      setError(`建立失敗：${err.message}`);
      setStep("review");
    }
  }

  const readyCount = result ? result.ready.filter((x) => !off.has(x.key)).length : 0;

  return (
    <div className="mkImport__backdrop" onMouseDown={(e) => e.target === e.currentTarget && step !== "saving" && onClose()}>
      <div className="mkImport">
        <header className="mkImport__head">
          <h2>匯入美語部課表</h2>
          <button type="button" className="mkImport__x" onClick={onClose} aria-label="關閉" disabled={step === "saving"}>
            ×
          </button>
        </header>

        {step === "pick" || step === "loading" ? (
          <div className="mkImport__pick">
            <p>選美語部傳來的週課表 Excel 檔，系統會讀出所有「Make up」，自動對到本分校有上安親的學生。</p>
            <label className={`mkImport__file${step === "loading" ? " is-busy" : ""}`}>
              <input type="file" accept=".xlsx,.xls" onChange={onFile} disabled={step === "loading"} />
              {step === "loading" ? "讀取中…" : "📄 選擇 Excel 檔"}
            </label>
            {error ? <p className="mkImport__error">{error}</p> : null}
          </div>
        ) : null}

        {result && (step === "review" || step === "saving") ? (
          <div className="mkImport__body">
            <section>
              <h3>✅ 要建立（{readyCount}）</h3>
              {result.ready.length ? (
                result.ready.map((it) => (
                  <label key={it.key} className={`mkImport__row${off.has(it.key) ? " is-off" : ""}`}>
                    <input
                      type="checkbox"
                      checked={!off.has(it.key)}
                      onChange={() =>
                        setOff((s) => {
                          const n = new Set(s);
                          n.has(it.key) ? n.delete(it.key) : n.add(it.key);
                          return n;
                        })
                      }
                    />
                    <span className="mkImport__when">
                      {it.start && !it.manualTime ? (
                        <>
                          {dayLabel(it.date)} {it.start}–{it.end || "？"}
                        </>
                      ) : (
                        <span className={`mkImport__fix${it.start ? "" : " is-missing"}`}>
                          {dayLabel(it.date)}
                          <input type="time" value={it.start || ""} onChange={(e) => setTime(it.key, "start", e.target.value)} aria-label="開始時間" />
                          –
                          <input type="time" value={it.end || ""} onChange={(e) => setTime(it.key, "end", e.target.value)} aria-label="結束時間" />
                          {!it.start ? <small title={it.rawText}>課表沒寫時間</small> : null}
                        </span>
                      )}
                      {it.regular ? <em>每週固定</em> : null}
                    </span>
                    <span className="mkImport__who">
                      <b>{it.student.english_name}</b> {it.student.chinese_name}
                      <small>
                        {it.englishClassName}・安親 {it.afterSchoolClass}
                      </small>
                    </span>
                    <span className="mkImport__teacher">通知 {it.teacherName}</span>
                  </label>
                ))
              ) : (
                <p className="mkImport__muted">沒有可以直接建立的。</p>
              )}
            </section>

            {result.review.length ? (
              <section className="mkImport__reviewBox">
                <h3>⚠️ 請確認是誰（{result.review.length}）</h3>
                {result.review.map((it) => (
                  <div key={it.key} className="mkImport__row is-review">
                    <span className="mkImport__when">
                      {dayLabel(it.date)} {it.start}–{it.end}
                    </span>
                    <span className="mkImport__who">
                      課表寫：<b>{it.rawName}</b>
                      <small>
                        {it.englishClassName}・{it.reason}
                      </small>
                    </span>
                    <span className="mkImport__pickWho">
                      <select defaultValue="" onChange={(e) => pickStudent(it, e.target.value)}>
                        <option value="" disabled>
                          選學生…
                        </option>
                        {(it.candidates.length ? it.candidates : it.pool).map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.english_name || "（沒有英文名）"} {s.chinese_name}
                          </option>
                        ))}
                      </select>
                      <button type="button" onClick={() => dropReview(it)}>
                        略過
                      </button>
                    </span>
                  </div>
                ))}
                <p className="mkImport__muted">選過一次，系統會記住，下次同樣的寫法就自動對上。</p>
              </section>
            ) : null}

            {result.skipped.length ? (
              <section>
                <button type="button" className="mkImport__toggle" onClick={() => setShowSkipped((v) => !v)}>
                  🔽 已略過 {result.skipped.length} 筆（放假、別的分校、只上美語、已建過）{showSkipped ? "收起" : "看一下"}
                </button>
                {showSkipped ? (
                  <div className="mkImport__skipped">
                    {result.skipped.map((it) => (
                      <div key={it.key}>
                        {dayLabel(it.date)} {it.student?.english_name || it.rawName}（{it.classLabel || it.englishClassName || "?"}）— {it.reason}
                      </div>
                    ))}
                  </div>
                ) : null}
              </section>
            ) : null}

            {error ? <p className="mkImport__error">{error}</p> : null}
          </div>
        ) : null}

        {result && (step === "review" || step === "saving") ? (
          <footer className="mkImport__foot">
            <span className="mkImport__muted">{result.review.length ? "還有要確認的，可以先處理，或直接建立其他的" : "建立後，安親老師會收到 LINE 請他們確認"}</span>
            <button type="button" className="mkImport__go" onClick={create} disabled={!readyCount || step === "saving"}>
              {step === "saving" ? "建立中…" : `建立 ${readyCount} 筆並通知老師`}
            </button>
          </footer>
        ) : null}
      </div>
    </div>
  );
}
