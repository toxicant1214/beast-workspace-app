// 退班：選要退哪些（安親、美語、才藝、接送）和最後上課日。
// 最後上課日（含）以前的點心、晚餐、接送照算；隔天起不再排他。
// 最後上課日還沒過：先記下日期、狀態維持在學，隔天由排程改成退出。
import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { confirmDialog, toast } from "./ui/ui";
import "./withdraw-student.css";

const pad2 = (n) => String(n).padStart(2, "0");
const keyOf = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const md = (k) => `${Number(k.slice(5, 7))}/${Number(k.slice(8, 10))}`;

export default function WithdrawStudentModal({ student, onClose, onDone }) {
  const today = keyOf(new Date());
  const monthEnd = (() => {
    const d = new Date();
    return keyOf(new Date(d.getFullYear(), d.getMonth() + 1, 0));
  })();
  const [items, setItems] = useState(null);
  const [picked, setPicked] = useState({});
  const [lastDay, setLastDay] = useState(monthEnd);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const notEnded = `left_at.is.null,left_at.gte.${today}`;
      const [care, en, talent] = await Promise.all([
        supabase.from("class_students").select("id, joined_at, left_at, classes ( class_name )").eq("student_id", student.id).eq("status", "ACTIVE").or(notEnded),
        supabase.from("english_class_students").select("id, joined_at, left_at, english_classes ( class_name )").eq("student_id", student.id).eq("status", "ACTIVE").or(notEnded),
        supabase.from("course_class_students").select("id, joined_at, left_at, course_classes ( class_name, weekday )").eq("student_id", student.id).eq("is_active", true).or(notEnded),
      ]);
      if (!alive) return;
      const bad = [care, en, talent].find((r) => r.error);
      if (bad) {
        toast(`讀取班級失敗：${bad.error.message}`, "error");
        setItems([]);
        return;
      }
      const list = [
        ...(care.data || []).map((r) => ({ key: `care:${r.id}`, kind: "care", id: r.id, joined: r.joined_at, label: `安親班 ${r.classes?.class_name || ""}` })),
        ...(en.data || []).map((r) => ({ key: `en:${r.id}`, kind: "en", id: r.id, joined: r.joined_at, label: `美語班 ${r.english_classes?.class_name || ""}` })),
        ...(talent.data || []).map((r) => ({ key: `talent:${r.id}`, kind: "talent", id: r.id, joined: r.joined_at, label: `才藝 ${r.course_classes?.class_name || ""}` })),
      ];
      if (!student.pickup_until || student.pickup_until >= today) list.push({ key: "pickup", kind: "pickup", label: "接送" });
      setItems(list);
      setPicked(Object.fromEntries(list.map((x) => [x.key, true])));
    })();
    return () => {
      alive = false;
    };
  }, [student, today]);

  const chosen = (items || []).filter((x) => picked[x.key]);
  const all = items && items.length > 0 && chosen.length === items.length;

  function pickOnlyCare() {
    setPicked(Object.fromEntries((items || []).map((x) => [x.key, x.kind === "care" || x.kind === "pickup"])));
  }

  async function submit() {
    if (!chosen.length) return toast("至少勾一項", "error");
    if (!lastDay) return toast("請選最後上課日", "error");
    const tooEarly = chosen.find((x) => x.joined && lastDay < x.joined);
    if (tooEarly) return toast(`${tooEarly.label} 是 ${md(tooEarly.joined)} 才加入的，最後上課日不能更早`, "error");
    const past = lastDay < today; // 最後上課日已經過了：直接改成退出
    const ok = await confirmDialog(
      `${student.chinese_name}：${chosen.map((x) => x.label).join("、")}\n最後上課日 ${md(lastDay)}（含），之後不再排他。\n${all ? "全部都退，學生狀態會改成「退班」。" : "沒勾的項目照常。"}`,
      { okText: "確定退班", title: "退班", danger: true }
    );
    if (!ok) return;
    setBusy(true);
    try {
      const now = new Date().toISOString();
      const ids = (kind) => chosen.filter((x) => x.kind === kind).map((x) => x.id);
      const ops = [];
      if (ids("care").length)
        ops.push(supabase.from("class_students").update({ left_at: lastDay, ...(past ? { status: "LEFT" } : {}), updated_at: now }).in("id", ids("care")));
      if (ids("en").length)
        ops.push(supabase.from("english_class_students").update({ left_at: lastDay, ...(past ? { status: "LEFT" } : {}), updated_at: now }).in("id", ids("en")));
      if (ids("talent").length)
        ops.push(supabase.from("course_class_students").update({ left_at: lastDay, ...(past ? { is_active: false } : {}), updated_at: now }).in("id", ids("talent")));
      const studentPatch = {};
      if (chosen.some((x) => x.kind === "pickup")) studentPatch.pickup_until = lastDay;
      if (all) {
        studentPatch.withdrawn_on = lastDay;
        if (past) studentPatch.student_status = "WITHDRAWN";
      }
      if (Object.keys(studentPatch).length) ops.push(supabase.from("students").update(studentPatch).eq("id", student.id));
      const results = await Promise.all(ops);
      const failed = results.find((r) => r.error);
      if (failed) throw failed.error;
      toast(past ? "已退班" : `已設定 ${md(lastDay)} 為最後上課日`, "success");
      onDone?.();
    } catch (e) {
      toast(`退班失敗：${e.message}`, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="wsm" onClick={onClose}>
      <div className="wsm-card" onClick={(e) => e.stopPropagation()}>
        <div className="wsm-head">
          <b>退班：{student.chinese_name}</b>
          <button type="button" onClick={onClose}>×</button>
        </div>
        <div className="wsm-sec">
          <b>要退的項目</b>
          {items === null && <p className="wsm-hint">讀取中…</p>}
          {items && items.length === 0 && <p className="wsm-hint">目前沒有在任何班級</p>}
          {(items || []).map((x) => (
            <label key={x.key} className="wsm-ck">
              <input type="checkbox" checked={Boolean(picked[x.key])} onChange={(e) => setPicked((p) => ({ ...p, [x.key]: e.target.checked }))} />
              {x.label}
              {x.kind === "en" && !picked[x.key] && <small>（不勾＝繼續上美語）</small>}
            </label>
          ))}
          {items && items.length > 1 && (
            <div className="wsm-chips">
              <button type="button" onClick={() => setPicked(Object.fromEntries(items.map((x) => [x.key, true])))}>全部勾</button>
              <button type="button" onClick={pickOnlyCare}>只退安親</button>
            </div>
          )}
        </div>
        <div className="wsm-sec">
          <b>最後上課日</b>
          <div className="wsm-chips">
            <button type="button" className={lastDay === today ? "is-on" : ""} onClick={() => setLastDay(today)}>今天</button>
            <button type="button" className={lastDay === monthEnd ? "is-on" : ""} onClick={() => setLastDay(monthEnd)}>本月底 {md(monthEnd)}</button>
            <input type="date" value={lastDay} onChange={(e) => setLastDay(e.target.value)} />
          </div>
          <p className="wsm-hint">
            {lastDay ? `${md(lastDay)}（含）以前的點心、接送、晚餐照算，回顧當時的人數不會變；隔天起不再排他。` : ""}
            {all ? "全部項目都退，學生狀態會改成「退班」。" : ""}
          </p>
        </div>
        <button type="button" className="wsm-btn" disabled={busy || !items?.length} onClick={submit}>
          {busy ? "處理中…" : "確定退班"}
        </button>
      </div>
    </div>
  );
}
