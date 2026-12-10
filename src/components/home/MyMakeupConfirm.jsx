import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { toast } from "../ui/ui";
import "./my-makeup.css";

const WD = "日一二三四五六";
const dayLabel = (key) => {
  const d = new Date(`${key}T12:00:00`);
  return `${d.getMonth() + 1}/${d.getDate()}（${WD[d.getDay()]}）`;
};

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// 安親老師首頁：美語部課表匯入的補課，請老師確認「皆可補課」或「需要商討」
export default function MyMakeupConfirm({ teacherId }) {
  const [rows, setRows] = useState(null);
  const [mode, setMode] = useState("view"); // view | discuss
  const [picked, setPicked] = useState(new Set());
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  async function load() {
    const { data, error } = await supabase
      .from("makeup_classes")
      .select("id, makeup_date, start_time, end_time, confirm_status, confirm_note, status, students ( chinese_name, english_name ), english_classes ( class_name )")
      .eq("notify_teacher_id", teacherId)
      .not("import_batch_id", "is", null)
      .gte("makeup_date", todayKey())
      .neq("status", "CANCELLED")
      .order("makeup_date")
      .order("start_time");
    if (error) {
      console.error("讀取補課失敗：", error);
      setRows([]);
      return;
    }
    setRows(data || []);
  }

  useEffect(() => {
    if (teacherId) load();
  }, [teacherId]);

  if (!rows?.length) return null;

  const pending = rows.filter((r) => !r.confirm_status);

  async function confirmAll() {
    setSaving(true);
    try {
      const { error } = await supabase.rpc("confirm_my_makeups", { p_ids: pending.map((r) => r.id), p_status: "OK", p_note: null });
      if (error) throw error;
      toast("已回覆：皆可補課");
      await load();
    } catch (e) {
      toast(`送出失敗：${e.message}`, "error");
    } finally {
      setSaving(false);
    }
  }

  async function sendDiscuss() {
    if (!picked.size) {
      setErr("請點選需要商討的學生");
      return;
    }
    if (!note.trim()) {
      setErr("請寫一下原因，主任才知道要怎麼喬");
      return;
    }
    setSaving(true);
    try {
      const discussIds = [...picked];
      const okIds = pending.map((r) => r.id).filter((id) => !picked.has(id));
      const a = await supabase.rpc("confirm_my_makeups", { p_ids: discussIds, p_status: "DISCUSS", p_note: note.trim() });
      if (a.error) throw a.error;
      if (okIds.length) {
        const b = await supabase.rpc("confirm_my_makeups", { p_ids: okIds, p_status: "OK", p_note: null });
        if (b.error) throw b.error;
      }
      toast("已送出，主任會收到通知");
      setMode("view");
      setPicked(new Set());
      setNote("");
      setErr("");
      await load();
    } catch (e) {
      toast(`送出失敗：${e.message}`, "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="myMakeup">
      <div className="myMakeup__head">
        <h2>📚 美語補課</h2>
        {pending.length ? <span className="myMakeup__badge">待確認 {pending.length}</span> : <span className="myMakeup__badge is-ok">已回覆</span>}
      </div>

      <div className="myMakeup__list">
        {rows.map((r) => {
          const canPick = mode === "discuss" && !r.confirm_status;
          const on = picked.has(r.id);
          const Tag = canPick ? "button" : "div";
          return (
            <Tag
              key={r.id}
              type={canPick ? "button" : undefined}
              className={`myMakeup__row${canPick ? " is-pickable" : ""}${on ? " is-on" : ""}`}
              onClick={
                canPick
                  ? () =>
                      setPicked((s) => {
                        const n = new Set(s);
                        n.has(r.id) ? n.delete(r.id) : n.add(r.id);
                        setErr("");
                        return n;
                      })
                  : undefined
              }
            >
              <span className="myMakeup__when">
                {dayLabel(r.makeup_date)} {String(r.start_time || "").slice(0, 5)}–{String(r.end_time || "").slice(0, 5)}
              </span>
              <span className="myMakeup__who">
                {r.students?.chinese_name} <small>{r.students?.english_name}・{r.english_classes?.class_name}</small>
              </span>
              <span className="myMakeup__state">
                {r.confirm_status === "OK" ? "✅" : r.confirm_status === "DISCUSS" ? "🗣️ 商討中" : canPick ? (on ? "☑️" : "⬜") : "⏳"}
              </span>
            </Tag>
          );
        })}
      </div>

      {pending.length && mode === "view" ? <p className="myMakeup__hint">週一下午 3 點前沒回覆，視同可以補課。</p> : null}
      {pending.length && mode === "view" ? (
        <div className="myMakeup__actions">
          <button type="button" className="myMakeup__ok" onClick={confirmAll} disabled={saving}>
            ✅ 無誤，皆可補課
          </button>
          <button type="button" className="myMakeup__talk" onClick={() => setMode("discuss")} disabled={saving}>
            🗣️ 需要商討
          </button>
        </div>
      ) : null}

      {mode === "discuss" ? (
        <div className="myMakeup__discuss">
          <p>點選有問題的學生，其他的會當作可以補課。</p>
          <textarea rows={2} value={note} onChange={(e) => { setNote(e.target.value); setErr(""); }} placeholder="原因，例如：那天要考試／家長說要請假" />
          {err ? <p className="myMakeup__err">{err}</p> : null}
          <div className="myMakeup__actions">
            <button type="button" className="myMakeup__talk" onClick={sendDiscuss} disabled={saving}>
              送出給主任
            </button>
            <button type="button" className="myMakeup__cancel" onClick={() => { setMode("view"); setPicked(new Set()); setErr(""); }} disabled={saving}>
              取消
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
