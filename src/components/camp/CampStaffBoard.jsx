import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toPng } from "html-to-image";
import { jsPDF } from "jspdf";
import CampHomeworkPanel from "./CampHomeworkPanel";

import { supabase } from "../../lib/supabase";
import { EmptyState, Skeleton, confirmDialog, toast } from "../ui/ui";
import "./camp-board.css";

const TASKS = ["跟團", "留守", "行政", "支援"];
const DEFAULT_DUTIES = ["一樓廁所", "二樓廁所", "中午收餐", "倒垃圾"];
const DAY_TYPE = { FIELD_TRIP: "戶外教學", OVERNIGHT: "兩天一夜" };
const W = "日一二三四五六";

const md = (d) => {
  const [, m, x] = d.split("-");
  return `${Number(m)}/${Number(x)}`;
};
const wd = (d) => {
  const [y, m, x] = d.split("-").map(Number);
  return W[new Date(y, m - 1, x).getDay()];
};
const hm = (t) => (t ? String(t).slice(0, 5) : "");
const key = (a, b) => `${a}|${b}`;
/** 按 Enter 才送出；中文選字中（注音／倉頡）按的 Enter 不算 */
const isEnter = (e) => e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229;

function weekdaysBetween(start, end) {
  const out = [];
  if (!start || !end) return out;
  const [y1, m1, d1] = start.split("-").map(Number);
  const [y2, m2, d2] = end.split("-").map(Number);
  const cur = new Date(y1, m1 - 1, d1);
  const last = new Date(y2, m2 - 1, d2);
  while (cur <= last) {
    const w = cur.getDay();
    if (w !== 0 && w !== 6) {
      out.push(`${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, "0")}-${String(cur.getDate()).padStart(2, "0")}`);
    }
    cur.setDate(cur.getDate() + 1);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 資料                                                                 */
/* ------------------------------------------------------------------ */

function useBoard(camp) {
  const [s, setS] = useState({ loading: true });

  async function load() {
    const id = camp.id;
    const r = await Promise.all([
      supabase.from("camp_staff").select("id, name, teacher_id, notes, sort_order").eq("camp_id", id).order("sort_order").order("created_at"),
      supabase.from("camp_classes").select("id, name, sort_order").eq("camp_id", id).eq("track", "CARE").order("sort_order"),
      supabase.from("camp_duties").select("*").eq("camp_id", id).order("sort_order").order("created_at"),
      supabase.from("camp_staff_days").select("*").eq("camp_id", id),
      supabase.from("camp_duty_days").select("*").eq("camp_id", id),
      supabase.from("camp_periods").select("id, name, start_date, end_date, sort_order").eq("camp_id", id).order("sort_order").order("start_date"),
      supabase.from("camp_period_dates").select("id, period_id, camp_date, day_type, note").eq("camp_id", id).order("camp_date"),
      supabase.from("teachers").select("id, chinese_name").eq("status", "active").order("chinese_name"),
      supabase.from("camps").select("staff_tasks, staff_min_rules, staff_time_rules").eq("id", id).maybeSingle(),
    ]);
    const bad = r.slice(0, 7).find((x) => x.error);
    if (bad) {
      toast(`讀取失敗：${bad.error.message}`, "error");
      setS((p) => ({ ...p, loading: false }));
      return;
    }
    const [staff, classes, duties, days, dutyDays, periods, pdates, teachers] = r.slice(0, 8).map((x) => x.data || []);
    const tasks = r[8]?.data?.staff_tasks?.length ? r[8].data.staff_tasks : TASKS;
    const minRules = Array.isArray(r[8]?.data?.staff_min_rules) ? r[8].data.staff_min_rules : [];
    const timeRules = r[8]?.data?.staff_time_rules && typeof r[8].data.staff_time_rules === "object" ? r[8].data.staff_time_rules : {};
    const dayType = {};
    const dayNote = {};
    const dayRows = {};
    const periodDates = {};
    for (const d of pdates) {
      if (d.day_type === "CLOSED") continue;
      dayType[d.camp_date] = d.day_type;
      if (d.note) dayNote[d.camp_date] = d.note;
      (dayRows[d.camp_date] ||= []).push(d.id);
      (periodDates[d.period_id] ||= []).push(d.camp_date);
    }
    const tabs = periods
      .map((p) => ({ id: p.id, name: p.name, dates: [...new Set(periodDates[p.id] || weekdaysBetween(p.start_date, p.end_date))].sort() }))
      .filter((p) => p.dates.length);
    if (tabs.length === 0) tabs.push({ id: "all", name: "全期", dates: weekdaysBetween(camp.start_date, camp.end_date) });
    setS({
      loading: false,
      staff,
      classes,
      duties,
      days: Object.fromEntries(days.map((d) => [key(d.staff_id, d.camp_date), d])),
      dutyDays: dutyDays.reduce((acc, d) => {
        (acc[key(d.duty_id, d.camp_date)] ||= []).push(d.staff_id);
        return acc;
      }, {}),
      tabs,
      dayType,
      dayNote,
      dayRows,
      teachers,
      tasks,
      minRules,
      timeRules,
    });
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camp.id]);

  const set = (fn) => setS((p) => ({ ...p, ...fn(p) }));
  /** 這個營隊「做什麼」的自訂工作項目 */
  async function saveTasks(list) {
    const clean = [...new Set(list.map((t) => t.trim()).filter(Boolean))];
    const { error } = await supabase.from("camps").update({ staff_tasks: clean }).eq("id", camp.id);
    if (error) return toast(error.message, "error"), false;
    setS((p) => ({ ...p, tasks: clean }));
    return true;
  }
  async function saveMinRules(list) {
    const { error } = await supabase.from("camps").update({ staff_min_rules: list }).eq("id", camp.id);
    if (error) return toast(error.message, "error"), false;
    setS((p) => ({ ...p, minRules: list }));
    return true;
  }
  async function saveTimeRules(rules) {
    const { error } = await supabase.from("camps").update({ staff_time_rules: rules }).eq("id", camp.id);
    if (error) return toast(error.message, "error"), false;
    setS((p) => ({ ...p, timeRules: rules }));
    return true;
  }
  return { ...s, reload: load, set, saveTasks, saveMinRules, saveTimeRules };
}

/** 寫入老師某天的格子；value 為 null 代表清空 */
/** 早班／晚班：每天每班都要有人 */
const isShift = (t) => /^(早班|晚班)/.test(t || "");
const shiftKind = (t) => (/^早班/.test(t || "") ? "early" : /^晚班/.test(t || "") ? "late" : "");

/** 時間規則：工作的 key（任務名稱，或班級 c:id） */
const jobKey = (v) => (v?.class_id ? `c:${v.class_id}` : v?.task || "");
const extrasOf = (v) => (Array.isArray(v?.extra_tasks) ? v.extra_tasks.filter(Boolean) : []);
/** 這格有沒有某個任務（主要工作或兼任） */
const hasTask = (v, t) => Boolean(v) && (v.task === t || extrasOf(v).includes(t));
/** 這格所有工作的 key（主要＋兼任） */
const jobKeys = (v) => [jobKey(v), ...extrasOf(v)].filter(Boolean);
/** 依時間規則找某人做某工作的時間；兼任時取最早上班、最晚下班；回傳 ["07:30","15:30"] 或 null */
function ruleTime(rules, staffId, v) {
  let a = null;
  let z = null;
  for (const k of jobKeys(v)) {
    const r = rules?.[k];
    const t = r?.people?.[staffId] || r?.default;
    if (!t || !t.includes("–")) continue;
    const [x, y] = t.split("–");
    if (!a || x < a) a = x;
    if (!z || y > z) z = y;
  }
  return a && z ? [a, z] : null;
}

async function saveDays(camp, b, entries) {
  const upserts = [];
  const deletes = [];
  for (const { staffId, date, value: raw } of entries) {
    let value = raw;
    if (value && !value.off && !value.start_time && !value.end_time) {
      const rt = ruleTime(b.timeRules, staffId, value);
      if (rt) value = { ...value, start_time: rt[0], end_time: rt[1] };
    }
    if (!value) deletes.push({ staffId, date });
    else
      upserts.push({
        camp_id: camp.id,
        staff_id: staffId,
        camp_date: date,
        class_id: value.class_id || null,
        task: value.task || null,
        extra_tasks: value.off === "全天" ? [] : extrasOf(value).filter((t) => t !== value.task),
        start_time: value.off === "全天" ? null : value.start_time || null,
        end_time: value.off === "全天" ? null : value.end_time || null,
        off: value.off || null,
        note: value.off === "全天" ? null : (value.note || "").trim() || null,
        updated_at: new Date().toISOString(),
      });
  }
  if (upserts.length) {
    const { data, error } = await supabase.from("camp_staff_days").upsert(upserts, { onConflict: "staff_id,camp_date" }).select();
    if (error) return toast(error.message, "error");
    b.set((p) => {
      const days = { ...p.days };
      for (const d of data) days[key(d.staff_id, d.camp_date)] = d;
      return { days };
    });
  }
  for (const { staffId, date } of deletes) {
    const { error } = await supabase.from("camp_staff_days").delete().eq("staff_id", staffId).eq("camp_date", date);
    if (error) return toast(error.message, "error");
  }
  if (deletes.length) {
    b.set((p) => {
      const days = { ...p.days };
      for (const { staffId, date } of deletes) delete days[key(staffId, date)];
      return { days };
    });
  }
}

/** 清潔項目某天的人（可以多人）：entries = [{ dutyId, date, staffIds: [...] }]，空陣列＝清空 */
async function saveDuty(camp, b, entries) {
  for (const e of entries) {
    const del = await supabase.from("camp_duty_days").delete().eq("duty_id", e.dutyId).eq("camp_date", e.date);
    if (del.error) return toast(del.error.message, "error");
    const ids = [...new Set(e.staffIds || [])];
    if (ids.length) {
      const ins = await supabase.from("camp_duty_days").insert(ids.map((staffId) => ({ camp_id: camp.id, duty_id: e.dutyId, camp_date: e.date, staff_id: staffId })));
      if (ins.error) return toast(ins.error.message, "error");
    }
  }
  b.set((p) => {
    const dutyDays = { ...p.dutyDays };
    for (const e of entries) {
      const ids = [...new Set(e.staffIds || [])];
      if (ids.length) dutyDays[key(e.dutyId, e.date)] = ids;
      else delete dutyDays[key(e.dutyId, e.date)];
    }
    return { dutyDays };
  });
}

function helpers(b) {
  const className = Object.fromEntries((b.classes || []).map((c) => [c.id, c.name]));
  const staffName = Object.fromEntries((b.staff || []).map((x) => [x.id, x.name]));
  const shortName = (name) => {
    const n = String(name || "").trim();
    return n.length >= 3 && /^[\u4e00-\u9fff]+$/.test(n) ? n.slice(1) : n;
  };
  const dutyPeople = (dutyId, date) => b.dutyDays?.[key(dutyId, date)] || [];
  const day = (staffId, date) => b.days?.[key(staffId, date)] || null;
  const offAll = (staffId, date) => day(staffId, date)?.off === "全天";
  const label = (d) => [d?.class_id ? className[d.class_id] || "（已刪除的班）" : d?.task || "", ...extrasOf(d)].filter(Boolean).join("＋");
  const working = (date) => (b.staff || []).filter((x) => !offAll(x.id, date) && label(day(x.id, date)));
  /** 某人最常排的工作（取消請假時用來還原） */
  function usual(staffId, dates) {
    for (const d of dates) {
      const v = day(staffId, d);
      if (v && v.off !== "全天" && (v.class_id || v.task)) return { class_id: v.class_id, task: v.task, extra_tasks: extrasOf(v), start_time: hm(v.start_time), end_time: hm(v.end_time), note: v.note };
    }
    return null;
  }
  // 整個營隊都沒排過老師的班（例如白天班由別人帶）不提醒
  const staffedClassIds = new Set(Object.values(b.days || {}).map((d) => d.class_id).filter(Boolean));
  const checkedClasses = (b.classes || []).filter((c) => staffedClassIds.has(c.id));
  function problems(date) {
    const out = [];
    for (const c of checkedClasses) {
      if (!(b.staff || []).some((x) => !offAll(x.id, date) && day(x.id, date)?.class_id === c.id)) out.push(`${c.name}沒人`);
    }
    if (!DAY_TYPE[b.dayType?.[date]]) {
      for (const t of (b.tasks || []).filter(isShift)) {
        if (!(b.staff || []).some((x) => !offAll(x.id, date) && hasTask(day(x.id, date), t))) out.push(`${t}沒人`);
      }
    }
    if (DAY_TYPE[b.dayType?.[date]]) {
      // 沒跟團、有上班的人就算留守
      const working = (b.staff || []).filter((x) => !offAll(x.id, date) && label(day(x.id, date)));
      if (!working.some((x) => hasTask(day(x.id, date), "跟團"))) out.push("沒排跟團");
      if (!working.some((x) => !hasTask(day(x.id, date), "跟團"))) out.push("沒人留守");
    }
    for (const du of b.duties || []) {
      const ps = dutyPeople(du.id, date);
      if (!ps.length) out.push(`${du.name}沒人`);
      else if (ps.some((p) => offAll(p, date))) out.push(`${du.name}有人請假`);
    }
    return out;
  }
  return { className, staffName, shortName, dutyPeople, day, offAll, label, working, usual, problems, checkedClasses };
}

/* ------------------------------------------------------------------ */
/* 彈出視窗                                                              */
/* ------------------------------------------------------------------ */

function Sheet({ title, sub, children, onClose }) {
  return (
    <div className="cb-back" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="cb-sheet">
        <h3>{title}</h3>
        {sub && <div className="cb-sub">{sub}</div>}
        {children}
      </div>
    </div>
  );
}

function WorkSheet({ b, h, staff, date, dates, onSave, onClose }) {
  const cur = h.day(staff.id, date);
  // 可以兼任：sel 是選到的工作，最多一個班＋多個任務
  const [sel, setSel] = useState(() => [cur?.class_id ? `c:${cur.class_id}` : cur?.task ? `t:${cur.task}` : "", ...extrasOf(cur).map((t) => `t:${t}`)].filter(Boolean));
  const what = sel[0] || "";
  const setWhat = (k) => setSel(k ? [k] : []);
  function toggle(k) {
    setOffAll(false);
    setSel((prev) => {
      let next;
      if (prev.includes(k)) next = prev.filter((x) => x !== k);
      else if (k.startsWith("c:")) next = [k, ...prev.filter((x) => !x.startsWith("c:"))];
      else next = [...prev, k];
      applyRule(selToValue(next));
      return next;
    });
  }
  function selToValue(list) {
    const cls = list.find((x) => x.startsWith("c:"));
    const ts = list.filter((x) => x.startsWith("t:")).map((x) => x.slice(2));
    return cls ? { class_id: cls.slice(2), task: null, extra_tasks: ts } : { class_id: null, task: ts[0] || null, extra_tasks: ts.slice(1) };
  }
  const [offAll, setOffAll] = useState(cur?.off === "全天");
  const [half, setHalf] = useState(cur?.off && cur.off !== "全天" ? cur.off : "");
  const [start, setStart] = useState(hm(cur?.start_time));
  const [end, setEnd] = useState(hm(cur?.end_time));
  const [note, setNote] = useState(cur?.note || "");
  const [editTasks, setEditTasks] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newTask, setNewTask] = useState("");
  const tasks = b.tasks || TASKS;
  function applyRule(v) {
    const rt = ruleTime(b.timeRules, staff.id, v);
    if (rt) {
      setStart(rt[0]);
      setEnd(rt[1]);
    }
  }
  async function addTask() {
    const t = newTask.trim();
    if (!t) return setAdding(false);
    if (tasks.includes(t)) return toast("已經有這個項目了", "error");
    if (await b.saveTasks([...tasks, t])) {
      setSel((prev) => [...prev, `t:${t}`]);
      setOffAll(false);
      setNewTask("");
      setAdding(false);
    }
  }
  async function removeTask(t) {
    if (!(await confirmDialog(`刪掉「${t}」這個項目？\n已經排了「${t}」的格子不會被改掉。`, { okText: "刪掉" }))) return;
    await b.saveTasks(tasks.filter((x) => x !== t));
    setSel((prev) => prev.filter((x) => x !== `t:${t}`));
  }
  async function moveTask(t, dir) {
    const i = tasks.indexOf(t);
    const j = i + dir;
    if (j < 0 || j >= tasks.length) return;
    const next = [...tasks];
    [next[i], next[j]] = [next[j], next[i]];
    await b.saveTasks(next);
  }
  const presets = useMemo(() => {
    const count = {};
    for (const d of Object.values(b.days || {})) {
      if (!d.start_time || !d.end_time) continue;
      const k = `${hm(d.start_time)}–${hm(d.end_time)}`;
      count[k] = (count[k] || 0) + 1;
    }
    return Object.entries(count).sort((a, z) => z[1] - a[1]).slice(0, 8).map(([k]) => k);
  }, [b.days]);
  const [rest, setRest] = useState(false);

  function save() {
    let value;
    if (offAll) value = { off: "全天" };
    else {
      if (!sel.length) return toast("請選擇做什麼", "error");
      value = {
        ...selToValue(sel),
        start_time: start || null,
        end_time: end || null,
        off: half || null,
        note: note.trim() || null,
      };
    }
    const targets = dates.filter((d) => d === date || (rest && d > date));
    onSave(targets.map((d) => ({ staffId: staff.id, date: d, value })));
  }

  return (
    <Sheet title={`${staff.name}・${md(date)}（${wd(date)}）`} sub={DAY_TYPE[b.dayType[date]] || "一般營隊日"} onClose={onClose}>
      <div className="cb-lab cb-labRow">
        <span>做什麼 <small className="cb-hint">可以點好幾個＝兼任{sel.length > 1 ? `（已選 ${sel.length} 個）` : ""}</small></span>
        <button type="button" className="cb-link" onClick={() => setEditTasks(!editTasks)}>{editTasks ? "完成" : "編輯項目"}</button>
      </div>
      <div className="cb-opts">
        {b.classes.map((c) => (
          <button key={c.id} type="button" className={`cb-opt${!offAll && sel.includes(`c:${c.id}`) ? " is-on" : ""}`} onClick={() => toggle(`c:${c.id}`)}>{c.name}</button>
        ))}
        {tasks.map((t, i) =>
          editTasks ? (
            <span key={t} className="cb-opt is-task is-edit">
              <button type="button" className="cb-mv" disabled={i === 0} onClick={() => moveTask(t, -1)} title="往前">‹</button>
              {t}
              <button type="button" className="cb-mv" disabled={i === tasks.length - 1} onClick={() => moveTask(t, 1)} title="往後">›</button>
              <button type="button" className="cb-rm" onClick={() => removeTask(t)} title="刪掉">×</button>
            </span>
          ) : (
            <button key={t} type="button" className={`cb-opt is-task${!offAll && sel.includes(`t:${t}`) ? " is-on" : ""}`} onClick={() => toggle(`t:${t}`)}>{t}</button>
          )
        )}
        {!editTasks && <button type="button" className={`cb-opt is-off${offAll ? " is-on" : ""}`} onClick={() => setOffAll(!offAll)}>休假</button>}
        {adding ? (
          <span className="cb-newTask">
            <input autoFocus value={newTask} maxLength={8} placeholder="例如：採買" onChange={(e) => setNewTask(e.target.value)} onKeyDown={(e) => { if (isEnter(e)) addTask(); if (e.key === "Escape") setAdding(false); }} />
            <button type="button" className="cb-pri" onClick={addTask}>加入</button>
          </span>
        ) : (
          <button type="button" className="cb-opt is-new" onClick={() => setAdding(true)}>＋ 新增</button>
        )}
      </div>
      {!offAll && (
        <>
          <div className="cb-lab">工作細節（老師會看到，可以不填）</div>
          <textarea className="cb-note" value={note} maxLength={500} rows={3} placeholder="例如：9:00 前到全聯買點心，收據交給秋萍老師" onChange={(e) => setNote(e.target.value)} />
          <div className="cb-lab">時間（可以先不填）</div>
          {presets.length > 0 && (
            <div className="cb-opts">
              {presets.map((p) => {
                const [ps, pe] = p.split("–");
                return (
                  <button key={p} type="button" className={`cb-opt is-small${start === ps && end === pe ? " is-on" : ""}`} onClick={() => { setStart(ps); setEnd(pe); }}>{p}</button>
                );
              })}
            </div>
          )}
          <div className="cb-times">
            <input type="time" value={start} onChange={(e) => setStart(e.target.value)} /> 到
            <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
          </div>
          <div className="cb-lab">半天假</div>
          <div className="cb-opts">
            {["", "上午", "下午"].map((x) => (
              <button key={x || "none"} type="button" className={`cb-opt${half === x ? " is-on" : ""}`} onClick={() => setHalf(x)}>{x || "沒有"}</button>
            ))}
          </div>
        </>
      )}
      <label className="cb-chk"><input type="checkbox" checked={rest} onChange={(e) => setRest(e.target.checked)} /> 這個梯次之後每一天都照這樣排{note.trim() ? "（含工作細節）" : ""}</label>
      <div className="cb-acts">
        <button type="button" className="cb-dan" onClick={() => onSave([{ staffId: staff.id, date, value: null }])}>清空這格</button>
        <button type="button" className="cb-sec" onClick={onClose}>取消</button>
        <button type="button" className="cb-pri" onClick={save}>儲存</button>
      </div>
    </Sheet>
  );
}

function PickSheet({ title, list, onPick, onClose }) {
  return (
    <Sheet title={title} sub="只列出當天有上班的人" onClose={onClose}>
      <div className="cb-opts">
        {list.length === 0 && <span className="cb-lab">當天沒有人上班</span>}
        {list.map((x) => (
          <button key={x.id} type="button" className="cb-opt" onClick={() => onPick(x.id)}>{x.name}</button>
        ))}
      </div>
      <div className="cb-acts">
        <button type="button" className="cb-dan" onClick={() => onPick(null)}>清空</button>
        <button type="button" className="cb-sec" onClick={onClose}>取消</button>
      </div>
    </Sheet>
  );
}

function ShiftPickSheet({ b, h, task, date, onPick, onClose }) {
  const list = (b.staff || []).filter((x) => !h.offAll(x.id, date));
  return (
    <Sheet title={`${task}・${md(date)}（${wd(date)}）`} sub="選一位老師；他原本有工作的話就變成兼任（括號是原本的工作）" onClose={onClose}>
      <div className="cb-opts">
        {list.map((x) => {
          const v = h.day(x.id, date);
          const lab = h.label(v);
          const on = hasTask(v, task);
          return (
            <button key={x.id} type="button" className={`cb-opt${on ? " is-on" : ""}`} onClick={() => onPick(x.id)}>
              {h.shortName(x.name)}
              {lab && !on ? <small className="cb-optSub">（{lab}）</small> : null}
            </button>
          );
        })}
      </div>
      <div className="cb-acts">
        <button type="button" className="cb-dan" onClick={() => onPick(null)}>清空這班</button>
        <button type="button" className="cb-sec" onClick={onClose}>取消</button>
      </div>
    </Sheet>
  );
}

function MultiPickSheet({ title, list, initial, dates, date, onSave, onClose }) {
  const [sel, setSel] = useState(new Set(initial));
  const [rest, setRest] = useState(false);
  const later = dates.filter((d) => d > date);
  return (
    <Sheet title={title} sub="可以選多個人，再點一次取消" onClose={onClose}>
      <div className="cb-opts">
        {list.length === 0 && <span className="cb-lab">當天沒有人上班</span>}
        {list.map((x) => (
          <button
            key={x.id}
            type="button"
            className={`cb-opt${sel.has(x.id) ? " is-on" : ""}`}
            onClick={() =>
              setSel((s) => {
                const n = new Set(s);
                n.has(x.id) ? n.delete(x.id) : n.add(x.id);
                return n;
              })
            }
          >
            {x.name}
          </button>
        ))}
      </div>
      {later.length > 0 && (
        <label className="cb-chk"><input type="checkbox" checked={rest} onChange={(e) => setRest(e.target.checked)} /> 這個梯次之後每一天都照這樣排</label>
      )}
      <div className="cb-acts">
        <button type="button" className="cb-dan" onClick={() => onSave([], rest ? later : [])}>清空</button>
        <button type="button" className="cb-sec" onClick={onClose}>取消</button>
        <button type="button" className="cb-pri" onClick={() => onSave([...sel], rest ? later : [])}>儲存</button>
      </div>
    </Sheet>
  );
}

const DAY_OPTIONS = [
  { value: "GENERAL", label: "一般營隊日" },
  { value: "FIELD_TRIP", label: "戶外教學" },
  { value: "OVERNIGHT", label: "兩天一夜" },
];

function DaySheet({ b, date, onClose }) {
  const [type, setType] = useState(b.dayType[date] || "GENERAL");
  const [note, setNote] = useState(b.dayNote?.[date] || "");
  const [saving, setSaving] = useState(false);
  async function save() {
    const ids = b.dayRows?.[date] || [];
    if (!ids.length) return toast("這天不在活動梯次裡，請先到「學生作業 → 活動梯次」加日期", "error");
    setSaving(true);
    const { error } = await supabase.from("camp_period_dates").update({ day_type: type, note: note.trim() || null, updated_at: new Date().toISOString() }).in("id", ids);
    setSaving(false);
    if (error) return toast(error.message, "error");
    b.set((p) => {
      const dayNote = { ...p.dayNote };
      if (note.trim()) dayNote[date] = note.trim();
      else delete dayNote[date];
      return { dayType: { ...p.dayType, [date]: type }, dayNote };
    });
    onClose();
  }
  return (
    <Sheet title={`${md(date)}（${wd(date)}）這天是`} sub="戶外教學、兩天一夜的日子，系統會提醒你排跟團和留守" onClose={onClose}>
      <div className="cb-opts">
        {DAY_OPTIONS.map((o) => (
          <button key={o.value} type="button" className={`cb-opt${type === o.value ? " is-on" : ""}`} onClick={() => setType(o.value)}>{o.label}</button>
        ))}
      </div>
      <div className="cb-lab">標示文字（可不填，例如：烘焙課、科博館）</div>
      <div className="cb-row" style={{ marginTop: 0 }}>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="會顯示在日期下面" maxLength={12} />
      </div>
      <div className="cb-acts">
        <button type="button" className="cb-sec" onClick={onClose}>取消</button>
        <button type="button" className="cb-pri" onClick={save} disabled={saving}>{saving ? "儲存中…" : "儲存"}</button>
      </div>
    </Sheet>
  );
}

function HalfSheet({ staff, date, onPick, onClose }) {
  return (
    <Sheet title={`${staff.name}・${md(date)} 請假`} onClose={onClose}>
      <div className="cb-opts">
        {["全天", "上午", "下午"].map((x) => (
          <button key={x} type="button" className="cb-opt" onClick={() => onPick(x)}>{x}</button>
        ))}
      </div>
      <div className="cb-acts">
        <button type="button" className="cb-dan" onClick={() => onPick("")}>取消請假</button>
        <button type="button" className="cb-sec" onClick={onClose}>關閉</button>
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ */
/* 人員與設定                                                            */
/* ------------------------------------------------------------------ */

function SetupSection({ camp, b }) {
  const [name, setName] = useState("");
  const [className, setClassName] = useState("");
  const [dutyName, setDutyName] = useState("");
  const used = new Set(b.staff.map((x) => x.teacher_id).filter(Boolean));

  async function addStaff(fields) {
    const { data, error } = await supabase.from("camp_staff").insert({ camp_id: camp.id, sort_order: b.staff.length, ...fields }).select("id, name, teacher_id, notes, sort_order").single();
    if (error) return toast(error.message, "error");
    b.set((p) => ({ staff: [...p.staff, data] }));
  }
  async function removeStaff(x) {
    if (!(await confirmDialog(`把「${x.name}」從這個營隊移除？他的排班也會一起刪除。`, { danger: true, okText: "移除" }))) return;
    const { error } = await supabase.from("camp_staff").delete().eq("id", x.id);
    if (error) return toast(error.message, "error");
    b.reload();
  }
  async function addClass() {
    const n = className.trim();
    if (!n) return;
    const { data: periods } = await supabase.from("camp_periods").select("id").eq("camp_id", camp.id).order("sort_order").limit(1);
    const { data, error } = await supabase.from("camp_classes").insert({ camp_id: camp.id, period_id: periods?.[0]?.id || null, class_period_id: null, name: n, sort_order: b.classes.length }).select("id, name, sort_order").single();
    if (error) return toast(error.message, "error");
    b.set((p) => ({ classes: [...p.classes, data] }));
    setClassName("");
  }
  async function removeClass(c) {
    if (!(await confirmDialog(`刪除「${c.name}」？排在這班的老師會變成空白，學生編班也會移除這班。`, { danger: true, okText: "刪除" }))) return;
    const { error } = await supabase.from("camp_classes").delete().eq("id", c.id);
    if (error) return toast(error.message, "error");
    b.reload();
  }
  async function addDuties(names) {
    const rows = names.filter(Boolean).map((n, i) => ({ camp_id: camp.id, name: n, sort_order: b.duties.length + i }));
    if (!rows.length) return;
    const { data, error } = await supabase.from("camp_duties").insert(rows).select();
    if (error) return toast(error.message, "error");
    b.set((p) => ({ duties: [...p.duties, ...data] }));
    setDutyName("");
  }
  async function removeDuty(d) {
    if (!(await confirmDialog(`刪除清潔項目「${d.name}」？`, { danger: true, okText: "刪除" }))) return;
    const { error } = await supabase.from("camp_duties").delete().eq("id", d.id);
    if (error) return toast(error.message, "error");
    b.reload();
  }

  return (
    <div className="cb-stack">
      <section className="cb-card">
        <h3>這次的工作人員（{b.staff.length} 位）</h3>
        <div className="cb-tags">
          {b.staff.map((x) => (
            <span key={x.id} className="cb-tag">{x.name}<button type="button" onClick={() => removeStaff(x)} aria-label="移除">×</button></span>
          ))}
          {b.staff.length === 0 && <span className="cb-mute">還沒有人，從下面加入</span>}
        </div>
        <div className="cb-row">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="輸入姓名，例：工讀生小安" onKeyDown={(e) => isEnter(e) && name.trim() && (addStaff({ name: name.trim() }), setName(""))} />
          <button type="button" className="cb-pri" onClick={() => name.trim() && (addStaff({ name: name.trim() }), setName(""))}>加入</button>
        </div>
        {b.teachers.some((t) => !used.has(t.id)) && (
          <div className="cb-quick">
            <span>系統老師：</span>
            {b.teachers.filter((t) => !used.has(t.id)).map((t) => (
              <button key={t.id} type="button" className="cb-opt is-small" onClick={() => addStaff({ name: t.chinese_name, teacher_id: t.id })}>＋ {t.chinese_name}</button>
            ))}
          </div>
        )}
      </section>

      <section className="cb-card">
        <h3>營隊班級（{b.classes.length} 班）</h3>
        <p className="cb-mute">和學生作業的「營隊編班」共用。</p>
        <div className="cb-tags">
          {b.classes.map((c) => (
            <span key={c.id} className="cb-tag is-class">{c.name}<button type="button" onClick={() => removeClass(c)} aria-label="刪除">×</button></span>
          ))}
        </div>
        <div className="cb-row">
          <input value={className} onChange={(e) => setClassName(e.target.value)} placeholder="例：低年級A班" onKeyDown={(e) => isEnter(e) && addClass()} />
          <button type="button" className="cb-pri" onClick={addClass}>新增班級</button>
        </div>
      </section>

      <section className="cb-card">
        <h3>清潔項目（{b.duties.length} 項）</h3>
        <div className="cb-tags">
          {b.duties.map((d) => (
            <span key={d.id} className="cb-tag is-duty">{d.name}<button type="button" onClick={() => removeDuty(d)} aria-label="刪除">×</button></span>
          ))}
        </div>
        <div className="cb-row">
          <input value={dutyName} onChange={(e) => setDutyName(e.target.value)} placeholder="例：中午收餐" onKeyDown={(e) => isEnter(e) && addDuties([dutyName.trim()])} />
          <button type="button" className="cb-pri" onClick={() => addDuties([dutyName.trim()])}>新增項目</button>
        </div>
        {b.duties.length === 0 && (
          <button type="button" className="cb-sec cb-mt" onClick={() => addDuties(DEFAULT_DUTIES)}>一次加入常用項目：{DEFAULT_DUTIES.join("、")}</button>
        )}
      </section>

    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 排班大表                                                              */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* 整份班表 PDF ＋ LINE 發送班表                                          */
/* ------------------------------------------------------------------ */

const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function jobColor(v) {
  const all = [v?.task, ...extrasOf(v)];
  if (all.some((t) => /^早班/.test(t || ""))) return "#fff6c8";
  if (all.some((t) => /^晚班/.test(t || ""))) return "#e6e8ff";
  if (all.includes("美語部")) return "#e3f4ea";
  if (all.includes("跟團")) return "#ffe1ea";
  if (v?.class_id) return "#e6eeff";
  return "#ffeedd";
}

/** 一個人的班表卡片（直式，適合手機傳給老師）；只有他自己的資料 */
function personCardHtml(camp, b, h, x, dates) {
  const rows = dates.map((d) => {
    const v = h.day(x.id, d);
    const off = !v || v.off === "全天" || !h.label(v);
    return {
      d,
      job: off ? "" : h.label(v),
      time: !off && v.start_time && v.end_time ? `${hm(v.start_time)}–${hm(v.end_time)}` : "",
      half: !off && v.off ? `${v.off}休` : "",
      note: !off && v.note ? v.note : "",
      color: off ? "#f3efe9" : jobColor(v),
    };
  });
  const groups = new Map();
  for (const r of rows) if (r.job) groups.set(`${r.job}|${r.time}`, { ...r, n: (groups.get(`${r.job}|${r.time}`)?.n || 0) + 1 });
  const offN = rows.filter((r) => !r.job).length;
  const sum = [...groups.values()]
    .map((g) => `<div class="pc-g" style="background:${g.color}"><b>${esc(g.job)}</b><span>${esc(g.time || "時間未定")}</span><em>${g.n} 天</em></div>`)
    .join("") + (offN ? `<div class="pc-g" style="background:#f3efe9"><b>休假</b><span></span><em>${offN} 天</em></div>` : "");
  const list = rows
    .map(
      (r) => `<tr class="${r.job ? "" : "is-off"}">
        <td class="pc-d">${md(r.d)}<small>週${wd(r.d)}</small></td>
        <td><span class="pc-j" style="background:${r.color}">${esc(r.job || "休")}</span>${r.half ? `<i>${esc(r.half)}</i>` : ""}${r.note ? `<div class="pc-n">📝 ${esc(r.note)}</div>` : ""}</td>
        <td class="pc-t">${esc(r.time)}</td>
      </tr>`
    )
    .join("");
  return `
    <style>
      .pc{width:640px;padding:28px 30px 24px;box-sizing:border-box;background:linear-gradient(160deg,#fff8ef,#fdf1e6);color:#3b2f26;font-family:'Noto Sans TC','PingFang TC','Microsoft JhengHei',sans-serif}
      .pc h1{margin:0;font-size:30px}.pc .pc-sub{color:#8a7a6c;font-size:16px;margin:4px 0 16px}
      .pc-sum{display:grid;gap:8px;margin-bottom:16px}
      .pc-g{display:flex;align-items:center;gap:12px;border-radius:14px;padding:10px 14px;font-size:18px}
      .pc-g b{min-width:110px}.pc-g span{flex:1;color:#5a4a3c}.pc-g em{font-style:normal;color:#8a7a6c;font-size:15px}
      .pc table{width:100%;border-collapse:collapse;background:#fff;border-radius:16px;overflow:hidden}
      .pc td{padding:9px 12px;border-bottom:1px solid #f1e6d8;font-size:18px;vertical-align:middle}
      .pc tr:last-child td{border-bottom:0}
      .pc-d{width:92px;font-weight:700}.pc-d small{display:block;font-weight:400;color:#9a8b7d;font-size:13px}
      .pc-j{display:inline-block;border-radius:99px;padding:3px 12px;font-weight:700}
      .pc i{font-style:normal;color:#c2410c;font-size:14px;margin-left:6px}
      .pc-n{font-size:14px;color:#6e5440;margin-top:4px}
      .pc-t{width:130px;text-align:right;color:#5a4a3c;white-space:nowrap}
      .is-off td{color:#b5a796}.is-off .pc-j{color:#9a8b7d}
      .pc-f{margin-top:12px;color:#9a8b7d;font-size:13px;text-align:right}
    </style>
    <div class="pc">
      <h1>${esc(h.shortName(x.name))}老師的班表</h1>
      <div class="pc-sub">${esc(camp.name)}・${md(dates[0])}–${md(dates[dates.length - 1])}</div>
      <div class="pc-sum">${sum}</div>
      <table>${list}</table>
      <div class="pc-f">倍思學院</div>
    </div>`;
}

/** 把一段 HTML 畫成圖片（放在畫面外，不會閃） */
async function renderHtml(html) {
  const wrap = document.createElement("div");
  wrap.style.cssText = "position:fixed;left:-30000px;top:0;pointer-events:none";
  const node = document.createElement("div");
  node.style.cssText = "display:inline-block";
  node.innerHTML = html;
  wrap.appendChild(node);
  document.body.appendChild(wrap);
  try {
    await (document.fonts?.ready || Promise.resolve());
    const target = node.firstElementChild?.tagName === "STYLE" ? node.querySelector(".pc") : node;
    // 不嵌入網頁字型（Safari 常在這步失敗），失敗再試一次
    const opts = { pixelRatio: 2, backgroundColor: "#fff8ef", cacheBust: true, skipFonts: true };
    let url;
    try {
      url = await toPng(target, opts);
    } catch {
      await new Promise((r) => setTimeout(r, 300));
      url = await toPng(target, opts);
    }
    const img = new Image();
    await new Promise((ok, bad) => {
      img.onload = ok;
      img.onerror = bad;
      img.src = url;
    });
    return { url, w: img.width, h: img.height };
  } finally {
    wrap.remove();
  }
}

async function downloadPersonCard(camp, b, h, x) {
  const dates = [...new Set((b.tabs || []).flatMap((t) => t.dates))].sort();
  if (!dates.length) return toast("還沒有營隊日期", "error");
  try {
    const { url } = await renderHtml(personCardHtml(camp, b, h, x, dates));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${camp.name}-${h.shortName(x.name)}班表.png`;
    a.click();
  } catch (err) {
    toast(`班表產生失敗：${err?.message || err?.type || "請換 Chrome 再試一次"}`, "error");
  }
}

async function downloadAllCardsPdf(camp, b, h) {
  const dates = [...new Set((b.tabs || []).flatMap((t) => t.dates))].sort();
  if (!dates.length) return toast("還沒有營隊日期", "error");
  try {
    const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    const pw = pdf.internal.pageSize.getWidth();
    const ph = pdf.internal.pageSize.getHeight();
    let first = true;
    for (const x of b.staff || []) {
      const { url, w, h: ih } = await renderHtml(personCardHtml(camp, b, h, x, dates));
      if (!first) pdf.addPage("a4", "portrait");
      first = false;
      const r = Math.min((pw - 16) / w, (ph - 16) / ih);
      pdf.addImage(url, "PNG", (pw - w * r) / 2, 8, w * r, ih * r);
    }
    pdf.save(`${camp.name}-個人班表（一人一頁）.pdf`);
  } catch (err) {
    toast(`班表產生失敗：${err?.message || err?.type || "請換 Chrome 再試一次"}`, "error");
  }
}

async function callSendSchedule(campId, preview, test = false, staffId = null) {
  const base = import.meta.env.VITE_API_BASE_URL;
  if (!base) throw new Error("沒有設定後端網址，無法傳送 LINE。");
  const { data: { session } = {} } = await supabase.auth.getSession();
  const res = await fetch(`${base}/api/camp/send-schedule`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` },
    body: JSON.stringify({ camp_id: campId, preview, test, staff_id: staffId }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) throw new Error(data.message || "傳送失敗");
  return data;
}

function BoardSection({ camp, b, h, tab, setTab }) {
  const [leaveMode, setLeaveMode] = useState(false);
  const [sheet, setSheet] = useState(null);
  const [busy, setBusy] = useState("");
  const [testPick, setTestPick] = useState(null); // 會收到 LINE 的老師清單
  const [cardPick, setCardPick] = useState(false);
  async function sendTest() {
    try {
      setBusy("test");
      const { people = [] } = await callSendSchedule(camp.id, true);
      if (!people.length) return toast("沒有會收到 LINE 的老師可以當範例", "error");
      setTestPick(people);
    } catch (err) {
      toast(err.message, "error");
    } finally {
      setBusy("");
    }
  }
  async function sendTestAs(p) {
    try {
      setTestPick(null);
      setBusy("test");
      await callSendSchedule(camp.id, false, true, p.id);
      toast(`已把 ${p.name} 會收到的內容傳到你的 LINE`, "success");
    } catch (err) {
      toast(err.message, "error");
    } finally {
      setBusy("");
    }
  }
  async function sendSchedule() {
    try {
      setBusy("line");
      const { names = [] } = await callSendSchedule(camp.id, true);
      if (!names.length) return toast("沒有可以收 LINE 的老師（要先在「人員與設定」對應到系統老師，而且老師有綁 LINE）", "error");
      if (!(await confirmDialog(`會用 LINE 發各自的整份班表給這 ${names.length} 位：\n${names.join("、")}\n\n之後改了班表，可以再按一次重發。`, { okText: "發送" }))) return;
      const r = await callSendSchedule(camp.id, false);
      toast(r.failed?.length ? `已發 ${r.sent.length} 位；${r.failed.join("、")} 發送失敗` : `已發送給 ${r.sent.length} 位老師`, r.failed?.length ? "error" : "success");
    } catch (err) {
      toast(err.message, "error");
    } finally {
      setBusy("");
    }
  }
  const press = useRef(null);
  const dates = tab.dates;

  async function toggleLeave(staff, date) {
    const cur = h.day(staff.id, date);
    if (cur?.off === "全天") {
      const back = h.usual(staff.id, dates);
      await saveDays(camp, b, [{ staffId: staff.id, date, value: back }]);
    } else {
      await saveDays(camp, b, [{ staffId: staff.id, date, value: { off: "全天" } }]);
    }
  }
  async function setHalf(staff, date, kind) {
    const cur = h.day(staff.id, date);
    const base = cur && cur.off !== "全天" && (cur.class_id || cur.task) ? { class_id: cur.class_id, task: cur.task, extra_tasks: extrasOf(cur), start_time: hm(cur.start_time), end_time: hm(cur.end_time), note: cur.note } : h.usual(staff.id, dates);
    let value;
    if (!kind) value = base;
    else if (kind === "全天") value = { off: "全天" };
    else value = { ...(base || {}), start_time: kind === "上午" ? "13:00" : base?.start_time || null, end_time: kind === "下午" ? "12:00" : base?.end_time || null, off: kind };
    if (kind && kind !== "全天" && !base) return toast("這格還沒排工作，先點開安排再設半天假", "error");
    await saveDays(camp, b, [{ staffId: staff.id, date, value }]);
    setSheet(null);
  }
  async function allOff(staff) {
    const all = dates.every((d) => h.offAll(staff.id, d));
    if (all) {
      await saveDays(camp, b, dates.map((d) => ({ staffId: staff.id, date: d, value: null })));
    } else {
      if (!(await confirmDialog(`${staff.name} 這個梯次（${md(dates[0])}–${md(dates[dates.length - 1])}）全部請假？`, { okText: "全部請假" }))) return;
      await saveDays(camp, b, dates.map((d) => ({ staffId: staff.id, date: d, value: { off: "全天" } })));
    }
  }

  // 一眼看完：依視窗高度算每一列的高度
  const wrapRef = useRef(null);
  const [rowH, setRowH] = useState(null);
  const rowCount = b.staff.length + b.duties.length + (b.duties.length ? 1 : 0) + 1;
  useLayoutEffect(() => {
    function measure() {
      const el = wrapRef.current;
      if (!el || window.innerWidth < 760) return setRowH(null);
      const top = el.getBoundingClientRect().top + window.scrollY;
      const head = el.querySelector("thead");
      const headH = head ? head.offsetHeight : 44;
      const avail = window.innerHeight - top - headH - 18;
      setRowH(Math.max(16, Math.min(38, Math.floor(avail / rowCount) - 2)));
    }
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [rowCount, dates.length]);
  const colType = (d) => (b.dayType[d] === "FIELD_TRIP" ? " is-trip" : b.dayType[d] === "OVERNIGHT" ? " is-night" : "");

  if (b.staff.length === 0) return <EmptyState>先到「人員與設定」加入這次的工作人員</EmptyState>;

  return (
    <div className="cb-stack">
      <div className="cb-bar">
        {b.tabs.length > 1 && (
          <div className="cb-seg">
            {b.tabs.map((t) => (
              <button key={t.id} type="button" className={t.id === tab.id ? "is-on" : ""} onClick={() => setTab(t.id)}>{t.name}</button>
            ))}
          </div>
        )}
        <button type="button" className={`cb-toggle${leaveMode ? " is-on" : ""}`} onClick={() => setLeaveMode(!leaveMode)}><i />請假模式</button>
        <span className="cb-mute">{leaveMode ? "點格子＝整天休假，再點一次取消；按右鍵或長按可選上午／下午" : "點老師的格子安排工作；點下面清潔的格子選人"}</span>
        <span className="cb-barRight">
          <button type="button" className="cb-sec" disabled={busy === "pdf"} onClick={() => setCardPick(true)}>
            {busy === "pdf" ? "產生中…" : "⬇ 個人班表"}
          </button>
          <button type="button" className="cb-sec" disabled={busy === "test"} onClick={sendTest}>
            {busy === "test" ? "傳送中…" : "傳給我測試"}
          </button>
          <button type="button" className="cb-pri" disabled={busy === "line"} onClick={sendSchedule}>
            {busy === "line" ? "傳送中…" : "LINE 發送班表"}
          </button>
        </span>
      </div>

      <div className="cb-sheetWrap is-fit" ref={wrapRef} style={rowH ? { "--cb-row": `${rowH}px` } : undefined}>
        <table className="cb-grid">
          <thead>
            <tr>
              <th className="cb-name">工作人員</th>
              {dates.map((d) => {
                const tag = b.dayNote?.[d] || DAY_TYPE[b.dayType[d]];
                return (
                  <th key={d} className={`cb-dayHead${colType(d)}`} onClick={() => setSheet({ type: "day", date: d })} title="點一下標示這天（戶外教學、兩天一夜…）">
                    {md(d)}<small>週{wd(d)}</small>{tag ? <em>{tag}</em> : <em className="cb-addTag">＋標示</em>}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {b.staff.map((x) => {
              const offs = dates.filter((d) => h.offAll(x.id, d)).length;
              return (
                <tr key={x.id}>
                  <th className="cb-name" title={x.name}>
                    <span className="cb-nm">{h.shortName(x.name)}</span>
                    {offs > 0 && <small className="cb-cnt" title={`上班 ${dates.length - offs} 天、休 ${offs} 天`}>休{offs}</small>}
                    {leaveMode && (
                      <button type="button" className="cb-mini" onClick={() => allOff(x)}>{dates.every((d) => h.offAll(x.id, d)) ? "取消整梯" : "整梯請假"}</button>
                    )}
                  </th>
                  {dates.map((d) => {
                    const v = h.day(x.id, d);
                    const myDuty = b.duties.filter((du) => h.dutyPeople(du.id, d).includes(x.id)).map((du) => du.name);
                    const handlers = {
                      onClick: () => (leaveMode ? toggleLeave(x, d) : setSheet({ type: "work", staff: x, date: d })),
                      onContextMenu: (e) => { if (leaveMode) { e.preventDefault(); setSheet({ type: "half", staff: x, date: d }); } },
                      onTouchStart: () => { if (leaveMode) press.current = setTimeout(() => { press.current = "fired"; setSheet({ type: "half", staff: x, date: d }); }, 500); },
                      onTouchEnd: (e) => { if (press.current === "fired") { e.preventDefault(); } else clearTimeout(press.current); press.current = null; },
                    };
                    if (v?.off === "全天") return <td key={d} className={colType(d)}><button type="button" className="cb-cell is-off" {...handlers}>休</button></td>;
                    const text = h.label(v);
                    if (!text) return <td key={d} className={colType(d)}><button type="button" className="cb-cell is-empty" {...handlers}><span>＋</span></button></td>;
                    const timeText = v.start_time && v.end_time ? `${hm(v.start_time)}–${hm(v.end_time)}` : "時間未填";
                    return (
                      <td key={d} className={colType(d)}>
                        <button
                          type="button"
                          className={`cb-cell${v.task || extrasOf(v).length ? " is-task" : ""}${(() => { const k = [v.task, ...extrasOf(v)].map(shiftKind).find(Boolean); return k ? ` is-${k}` : ""; })()}${v.off ? " is-half" : ""}`}
                          title={[text, timeText, v.off ? `${v.off}休` : "", myDuty.length ? `清潔：${myDuty.join("、")}` : "", v.note ? `📝 ${v.note}` : ""].filter(Boolean).join("\n")}
                          {...handlers}
                        >
                          <span className="cb-chip">
                            {v.off && <i className="cb-half">{v.off.slice(0, 1)}休</i>}
                            {text}
                            {!(v.start_time && v.end_time) && <i className="cb-dotAmber" />}
                            {myDuty.length > 0 && <i className="cb-dotDuty" />}
                            {v.note && <i className="cb-noteIc">📝</i>}
                          </span>
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
            {(b.tasks || []).some(isShift) && (
              <tr className="cb-sep"><th className="cb-name" colSpan={dates.length + 1}>早晚班</th></tr>
            )}
            {(b.tasks || []).filter(isShift).map((t) => (
              <tr key={`sh-${t}`} className="cb-dutyRow cb-shiftRow">
                <th className="cb-name"><span className={`cb-shTag is-${shiftKind(t)}`}>{t}</span></th>
                {dates.map((d) => {
                  const ps = b.staff.filter((x) => !h.offAll(x.id, d) && hasTask(h.day(x.id, d), t));
                  const trip = Boolean(DAY_TYPE[b.dayType[d]]);
                  const names = ps.map((x) => h.shortName(x.name));
                  return (
                    <td key={d} className={colType(d)}>
                      <button
                        type="button"
                        title={names.join("、")}
                        className={`cb-cell${ps.length ? ` is-${shiftKind(t)}Who` : trip ? " is-trip" : " is-miss"}`}
                        onClick={() => setSheet({ type: "shift", task: t, date: d })}
                      >
                        {ps.length ? (names.length > 2 ? `${names[0]}＋${names.length - 1}` : names.join("、")) : trip ? "—" : "缺"}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
            {b.duties.length > 0 && (
              <tr className="cb-sep"><th className="cb-name" colSpan={dates.length + 1}>清潔項目</th></tr>
            )}
            {b.duties.map((du) => (
              <tr key={du.id} className="cb-dutyRow">
                <th className="cb-name"><span className="cb-nm">{du.name}</span></th>
                {dates.map((d) => {
                  const ps = h.dutyPeople(du.id, d);
                  const bad = ps.some((p) => h.offAll(p, d));
                  const names = ps.map((p) => `${h.shortName(h.staffName[p] || "?")}${h.offAll(p, d) ? "(假)" : ""}`);
                  const text = names.length > 2 ? `${names[0]}＋${names.length - 1}` : names.join("、");
                  return (
                    <td key={d} className={colType(d)}>
                      <button type="button" title={names.join("、")} className={`cb-cell${!ps.length ? " is-miss" : bad ? " is-bad" : ""}`} onClick={() => setSheet({ type: "duty", duty: du, date: d })}>
                        {ps.length ? text : "沒人"}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr className="cb-sum">
              <th className="cb-name">待處理</th>
              {dates.map((d) => {
                const p = h.problems(d);
                return (
                  <td key={d} className={`${p.length ? "" : "is-ok"}${colType(d)}`} title={p.join("\n")}>
                    {p.length ? <span className="cb-probs">⚠️ {p.length}</span> : "✓"}
                  </td>
                );
              })}
            </tr>
          </tbody>
        </table>
      </div>

      {cardPick && (
        <Sheet title="個人班表" sub="點名字下載他自己的班表圖片，私訊傳給他；圖片裡只有他一個人的班" onClose={() => setCardPick(false)}>
          <div className="cb-opts">
            {b.staff.map((x) => (
              <button
                key={x.id}
                type="button"
                className="cb-opt"
                disabled={busy === "pdf"}
                onClick={async () => { setBusy("pdf"); await downloadPersonCard(camp, b, h, x); setBusy(""); }}
              >
                {h.shortName(x.name)}
              </button>
            ))}
          </div>
          <div className="cb-acts">
            <button type="button" className="cb-sec" disabled={busy === "pdf"} onClick={async () => { setBusy("pdf"); await downloadAllCardsPdf(camp, b, h); setBusy(""); }}>
              {busy === "pdf" ? "產生中…" : "全部下載（PDF，一人一頁，列印用）"}
            </button>
            <button type="button" className="cb-sec" onClick={() => setCardPick(false)}>關閉</button>
          </div>
        </Sheet>
      )}
      {testPick && (
        <Sheet title="傳給我測試" sub="選一位老師，把他會收到的班表和前一晚提醒傳到你的 LINE（不會發給他）" onClose={() => setTestPick(null)}>
          <div className="cb-opts">
            {testPick.map((p) => (
              <button key={p.id} type="button" className="cb-opt" onClick={() => sendTestAs(p)}>{h.shortName(p.name)}</button>
            ))}
          </div>
          <div className="cb-acts">
            <button type="button" className="cb-sec" onClick={() => setTestPick(null)}>取消</button>
          </div>
        </Sheet>
      )}
      {sheet?.type === "work" && (
        <WorkSheet b={b} h={h} staff={sheet.staff} date={sheet.date} dates={dates} onClose={() => setSheet(null)}
          onSave={async (entries) => { await saveDays(camp, b, entries); setSheet(null); }} />
      )}
      {sheet?.type === "duty" && (
        <MultiPickSheet
          title={`${sheet.duty.name}・${md(sheet.date)}（${wd(sheet.date)}）`}
          list={h.working(sheet.date)}
          initial={h.dutyPeople(sheet.duty.id, sheet.date)}
          dates={dates}
          date={sheet.date}
          onClose={() => setSheet(null)}
          onSave={async (ids, laterDates) => {
            await saveDuty(camp, b, [sheet.date, ...laterDates].map((d) => ({ dutyId: sheet.duty.id, date: d, staffIds: ids })));
            setSheet(null);
          }}
        />
      )}
      {sheet?.type === "shift" && (
        <ShiftPickSheet
          b={b}
          h={h}
          task={sheet.task}
          date={sheet.date}
          onClose={() => setSheet(null)}
          onPick={async (staffId) => {
            const t = sheet.task;
            const d = sheet.date;
            const holders = b.staff.filter((x) => hasTask(h.day(x.id, d), t) && x.id !== staffId);
            const target = staffId ? b.staff.find((x) => x.id === staffId) : null;
            const cur = target ? h.day(target.id, d) : null;
            if (target && hasTask(cur, t) && !holders.length) return setSheet(null);
            const lines = [];
            const curJob = cur && cur.off !== "全天" ? h.label(cur) : "";
            if (target && curJob) lines.push(`${target.name} 會兼任：${curJob}＋${t}`);
            if (holders.length) lines.push(`${holders.map((x) => x.name).join("、")} 會拿掉「${t}」`);
            if (lines.length && !(await confirmDialog(lines.join("\n"), { okText: "確定" }))) return;
            // 從原本的人身上拿掉這個班（主要工作是它就換成兼任的第一個）
            const entries = holders.map((x) => {
              const v = h.day(x.id, d);
              const rest = extrasOf(v).filter((e) => e !== t);
              if (v.task === t && !v.class_id) {
                if (!rest.length) return { staffId: x.id, date: d, value: null };
                return { staffId: x.id, date: d, value: { ...v, task: rest[0], extra_tasks: rest.slice(1), start_time: null, end_time: null } };
              }
              return { staffId: x.id, date: d, value: { ...v, extra_tasks: rest, start_time: hm(v.start_time), end_time: hm(v.end_time) } };
            });
            if (target) {
              if (curJob) {
                const v = { ...cur, extra_tasks: [...extrasOf(cur), t], start_time: null, end_time: null };
                const rt = ruleTime(b.timeRules, target.id, v);
                entries.push({ staffId: target.id, date: d, value: rt ? v : { ...v, start_time: hm(cur.start_time), end_time: hm(cur.end_time) } });
              } else entries.push({ staffId: target.id, date: d, value: { task: t, off: cur?.off && cur.off !== "全天" ? cur.off : null } });
            }
            await saveDays(camp, b, entries);
            setSheet(null);
          }}
        />
      )}
      {sheet?.type === "day" && <DaySheet b={b} date={sheet.date} onClose={() => setSheet(null)} />}
      {sheet?.type === "half" && (
        <HalfSheet staff={sheet.staff} date={sheet.date} onClose={() => setSheet(null)} onPick={(k) => setHalf(sheet.staff, sheet.date, k)} />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 每日檢查                                                              */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* 上班時間：一天一張，看每半小時有幾位老師在                              */
/* ------------------------------------------------------------------ */

const H_START = 7.5;
const H_END = 19;
const toNum = (t) => {
  if (!t) return null;
  const [a, b2] = String(t).split(":").map(Number);
  return a + (b2 || 0) / 60;
};
const toTime = (n) => `${String(Math.floor(n)).padStart(2, "0")}:${String(Math.round((n % 1) * 60)).padStart(2, "0")}`;
const pct = (n) => ((Math.min(Math.max(n, H_START), H_END) - H_START) / (H_END - H_START)) * 100;

function HoursSection({ camp, b, h, tab, setTab }) {
  const [date, setDate] = useState(() => (tab.dates.includes(todayKey()) ? todayKey() : tab.dates[0]));
  const [drag, setDrag] = useState(null); // { staffId, mode, s, e, x0, w }
  const [hover, setHover] = useState(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [timeOpen, setTimeOpen] = useState(false);
  const laneRef = useRef(null);
  useEffect(() => {
    if (!tab.dates.includes(date)) setDate(tab.dates[0]);
  }, [tab, date]);

  const presets = useMemo(() => {
    const count = {};
    for (const d of Object.values(b.days || {})) {
      const a = toNum(d.start_time);
      const z = toNum(d.end_time);
      if (a === null || z === null || z <= a) continue;
      const k = `${hm(d.start_time)}–${hm(d.end_time)}`;
      count[k] = (count[k] || 0) + 1;
    }
    const list = Object.entries(count).sort((x, y) => y[1] - x[1]).map(([k]) => k);
    for (const k of ["07:30–15:30", "09:00–17:00", "11:00–19:00"]) if (!list.includes(k)) list.push(k);
    return list.slice(0, 4);
  }, [b.days]);

  if (!date) return null;
  const slots = [];
  for (let t = H_START; t < H_END; t += 0.5) slots.push(t);

  const rows = (b.staff || [])
    .map((x) => {
      const v = h.day(x.id, date);
      if (!v || v.off === "全天" || !h.label(v)) return null;
      let s0 = toNum(v.start_time);
      let e0 = toNum(v.end_time);
      if (drag?.staffId === x.id) {
        s0 = drag.s;
        e0 = drag.e;
      }
      return { x, v, s: s0, e: e0, bad: s0 !== null && e0 !== null && e0 <= s0 };
    })
    .filter(Boolean)
    .sort((a, z) => (toNum(a.v.start_time) ?? 99) - (toNum(z.v.start_time) ?? 99) || (a.v.task ? 1 : 0) - (z.v.task ? 1 : 0));
  const offList = (b.staff || []).filter((x) => h.offAll(x.id, date));

  const rules = b.minRules || [];
  const needAt = (t) => {
    let n = null;
    for (const r of rules) {
      const a = toNum(r.from);
      const z = toNum(r.to);
      if (a !== null && z !== null && t >= a && t < z) n = Math.max(n ?? 0, Number(r.min) || 0);
    }
    return n;
  };
  const cover = slots.map((t) => {
    const who = rows.filter((r) => r.s !== null && r.e !== null && !r.bad && r.s <= t && t < r.e).map((r) => r.x.name);
    const need = needAt(t);
    const lvl = need === null ? (who.length === 0 ? "bad" : "plain") : who.length < need ? "bad" : who.length === need ? "ok" : "good";
    return { t, who, need, lvl };
  });
  const short = cover.filter((c) => c.lvl === "bad");
  const missing = rows.filter((r) => r.s === null || r.e === null);
  const wrong = rows.filter((r) => r.bad);

  async function saveTime(r, s0, e0) {
    const v = r.v;
    await saveDays(camp, b, [
      { staffId: r.x.id, date, value: { class_id: v.class_id, task: v.task, extra_tasks: extrasOf(v), off: v.off, note: v.note, start_time: toTime(s0), end_time: toTime(e0) } },
    ]);
  }

  function startDrag(e, r, mode) {
    if (r.s === null || r.e === null) return;
    e.preventDefault();
    e.stopPropagation();
    const w = laneRef.current?.getBoundingClientRect().width || 1;
    const st = { staffId: r.x.id, mode, s: r.s, e: r.e, s1: r.s, e1: r.e, x0: e.clientX, w };
    setDrag(st);
    const perPx = (H_END - H_START) / w;
    const snap = (n) => Math.round(n * 4) / 4;
    let ended = false;
    function move(ev) {
      // 放開滑鼠後沒收到 pointerup（例如在視窗外放開、觸控板被系統攔走）就立刻結束，避免長條一直跟著游標跑
      if (ev.pointerType === "mouse" && ev.buttons === 0) return up();
      const d = (ev.clientX - st.x0) * perPx;
      let s0 = st.s1;
      let e0 = st.e1;
      if (mode === "s") s0 = Math.min(snap(st.s1 + d), e0 - 0.5);
      else if (mode === "e") e0 = Math.max(snap(st.e1 + d), s0 + 0.5);
      else {
        const len = st.e1 - st.s1;
        s0 = snap(st.s1 + d);
        e0 = s0 + len;
      }
      // 不能拖出 7:30–19:00 的範圍，至少保留半小時
      if (mode === "m") {
        const len = e0 - s0;
        if (s0 < H_START) { s0 = H_START; e0 = s0 + len; }
        if (e0 > H_END) { e0 = H_END; s0 = e0 - len; }
      } else {
        s0 = Math.max(H_START, Math.min(s0, H_END - 0.5));
        e0 = Math.min(H_END, Math.max(e0, H_START + 0.5));
      }
      st.s = s0;
      st.e = e0;
      setDrag({ ...st });
    }
    function cleanup() {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", onKey);
    }
    async function up() {
      if (ended) return;
      ended = true;
      cleanup();
      const changed = st.s !== st.s1 || st.e !== st.e1;
      if (changed) await saveTime(r, st.s, st.e);
      setDrag(null);
    }
    // 被系統中斷或按 Esc：不存，回到原本的時間
    function cancel() {
      if (ended) return;
      ended = true;
      cleanup();
      setDrag(null);
    }
    function onKey(ev) {
      if (ev.key === "Escape") cancel();
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", onKey);
  }

  const hours = [];
  for (let t = 8; t <= H_END; t++) hours.push(t);

  return (
    <div className="cb-stack">
      <div className="cb-bar">
        {b.tabs.length > 1 && (
          <div className="cb-seg">
            {b.tabs.map((t) => (
              <button key={t.id} type="button" className={t.id === tab.id ? "is-on" : ""} onClick={() => setTab(t.id)}>{t.name}</button>
            ))}
          </div>
        )}
        <button type="button" className="cb-pri" onClick={() => setTimeOpen(true)}>⏱ 時間規則</button>
        <button type="button" className="cb-sec" onClick={() => setRulesOpen(true)}>⚙️ 每個時段至少幾人{rules.length ? `（${rules.length}）` : ""}</button>
      </div>
      <div className="cb-days">
        {tab.dates.map((d) => (
          <button key={d} type="button" className={`cb-day${d === date ? " is-on" : ""}`} onClick={() => setDate(d)}>
            <strong>{md(d)}</strong>
            <small>週{wd(d)}{b.dayNote?.[d] || DAY_TYPE[b.dayType[d]] ? `・${b.dayNote?.[d] || DAY_TYPE[b.dayType[d]]}` : ""}</small>
          </button>
        ))}
      </div>

      <div className="hs">
        <div className="hs-head">
          <h3>{md(date)}（{wd(date)}）上班時間</h3>
          <div className="hs-lg">
            <span><i className="is-bad" />{rules.length ? "人不夠" : "沒人"}</span>
            {rules.length > 0 && <span><i className="is-ok" />剛好</span>}
            <span><i className={rules.length ? "is-good" : "is-plain"} />{rules.length ? "充足" : "有人"}</span>
            <span className="hs-tip">拖長條兩端改上下班，拖中間整段移動</span>
          </div>
        </div>
        <div className="hs-scroll">
          <div className="hs-grid">
            <div />
            <div className="hs-axis">
              {hours.map((t) => <span key={t} style={{ left: `${pct(t)}%` }}>{t}</span>)}
            </div>
            <div className="hs-covL">每半小時<br />在場人數</div>
            <div className="hs-cov" onMouseLeave={() => setHover(null)}>
              {cover.map((c, i) => (
                <div key={c.t} className={`hs-c is-${c.lvl}`} onMouseEnter={() => setHover(i)} onClick={() => setHover(hover === i ? null : i)}>
                  <b>{c.who.length}</b>
                </div>
              ))}
              {hover !== null && cover[hover] && (
                <div className="hs-pop" style={{ left: `${Math.min(pct(cover[hover].t), 72)}%` }}>
                  <b>{toTime(cover[hover].t)}–{toTime(cover[hover].t + 0.5)}　{cover[hover].who.length} 人</b>
                  <div>{cover[hover].who.length ? cover[hover].who.map(h.shortName).join("、") : "沒有人"}</div>
                  {cover[hover].need !== null && <div>至少要 {cover[hover].need} 人 {cover[hover].who.length >= cover[hover].need ? "✓" : "✗"}</div>}
                </div>
              )}
            </div>
            {rows.map((r) => (
              <div key={r.x.id} className="hs-row">
                <div className="hs-nm">
                  <b>{h.shortName(r.x.name)}</b>
                  <span className={r.v.task || extrasOf(r.v).length ? "is-task" : "is-class"}>{h.label(r.v)}</span>
                  {r.v.off && <span className="is-half">{r.v.off}休</span>}
                </div>
                <div className="hs-lane" ref={laneRef}>
                  {hours.map((t) => <i key={t} style={{ left: `${pct(t)}%` }} />)}
                  {r.s === null || r.e === null || r.bad ? (
                    <div className="hs-miss">
                      <em>{r.bad ? `時間有誤（${hm(r.v.start_time)}–${hm(r.v.end_time)}）` : "時間未填"}</em>
                      {presets.map((p) => {
                        const [ps, pe] = p.split("–");
                        return <button key={p} type="button" onClick={() => saveTime(r, toNum(ps), toNum(pe))}>{p}</button>;
                      })}
                    </div>
                  ) : (
                    <div
                      className={`hs-bar${r.v.task || extrasOf(r.v).length ? " is-task" : ""}${drag?.staffId === r.x.id ? " is-drag" : ""}${r.e - r.s < 2 ? " is-short" : ""}`}
                      title={`${toTime(r.s)}–${toTime(r.e)}`}
                      style={{ left: `${pct(r.s)}%`, width: `${pct(r.e) - pct(r.s)}%` }}
                      onPointerDown={(e) => startDrag(e, r, "m")}
                    >
                      <span className="hs-h" onPointerDown={(e) => startDrag(e, r, "s")} />
                      {r.e - r.s < 2 ? <em className="hs-out">{toTime(r.s)}–{toTime(r.e)}</em> : `${toTime(r.s)}–${toTime(r.e)}`}
                      <span className="hs-h is-r" onPointerDown={(e) => startDrag(e, r, "e")} />
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
        {rows.length === 0 && <p className="cb-mute">這天還沒有排工作，先到「排班大表」安排。</p>}
        <div className="hs-notes">
          {short.length > 0 && (
            <div className="is-bad">
              🔴 {rules.length ? "人不夠" : "沒人"}的時段：
              {short.map((c) => `${toTime(c.t)}（${c.who.length}${c.need !== null ? `/${c.need}` : ""}）`).join("、")}
            </div>
          )}
          {missing.length > 0 && <div>⚠️ 還沒填時間：{missing.map((r) => h.shortName(r.x.name)).join("、")}（點時段就填好）</div>}
          {wrong.length > 0 && <div className="is-bad">⚠️ 時間有誤（下班比上班早）：{wrong.map((r) => h.shortName(r.x.name)).join("、")}</div>}
          {offList.length > 0 && <div>休假：{offList.map((x) => h.shortName(x.name)).join("、")}</div>}
        </div>
      </div>
      {rulesOpen && <MinRulesSheet b={b} onClose={() => setRulesOpen(false)} />}
      {timeOpen && <TimeRulesSheet camp={camp} b={b} h={h} onClose={() => setTimeOpen(false)} />}
    </div>
  );
}

const TIME_CHOICES = ["07:30–15:30", "08:00–16:00", "09:00–17:00", "10:30–19:00", "11:00–19:00"];

function TimePick({ value, onChange, allowInherit, inheritLabel, choices = TIME_CHOICES }) {
  const known = choices.includes(value);
  const [custom, setCustom] = useState(Boolean(value) && !known);
  const [a, z] = value && value.includes("–") ? value.split("–") : ["", ""];
  const sel = custom ? "__c" : value || "";
  return (
    <span className="tr-pick">
      <select
        value={sel}
        onChange={(e) => {
          const v = e.target.value;
          if (v === "__c") {
            setCustom(true);
            return;
          }
          setCustom(false);
          onChange(v);
        }}
      >
        <option value="">{allowInherit ? inheritLabel : "不設"}</option>
        {choices.map((t) => <option key={t} value={t}>{t}</option>)}
        <option value="__c">自訂…</option>
      </select>
      {custom && (
        <>
          <input type="time" value={a} onChange={(e) => onChange(e.target.value && z ? `${e.target.value}–${z}` : `${e.target.value}–${z}`)} />
          到
          <input type="time" value={z} onChange={(e) => onChange(`${a}–${e.target.value}`)} />
        </>
      )}
    </span>
  );
}

function TimeRulesSheet({ camp, b, h, onClose }) {
  // 列出這個營隊所有排過的工作，以及每個工作排過哪些人
  const jobs = useMemo(() => {
    const map = new Map();
    const order = [...(b.classes || []).map((c) => `c:${c.id}`), ...(b.tasks || [])];
    for (const k of order) map.set(k, new Set());
    for (const d of Object.values(b.days || {})) {
      if (d.off === "全天") continue;
      for (const k of jobKeys(d)) {
        if (!map.has(k)) map.set(k, new Set());
        map.get(k).add(d.staff_id);
      }
    }
    return [...map.entries()]
      .filter(([, ppl]) => ppl.size > 0)
      .map(([k, ppl]) => ({
        key: k,
        name: k.startsWith("c:") ? `${h.className[k.slice(2)] || "（已刪除的班）"} 班` : k,
        people: (b.staff || []).filter((x) => ppl.has(x.id)),
        cells: Object.values(b.days || {}).filter((d) => d.off !== "全天" && jobKeys(d).includes(k)).length,
      }));
  }, [b.days, b.classes, b.tasks, b.staff, h.className]);
  const [draft, setDraft] = useState(() => JSON.parse(JSON.stringify(b.timeRules || {})));
  // 下拉選單：常用時段＋規則裡用過的＋排班常見的
  const choices = useMemo(() => {
    const set = new Set(TIME_CHOICES);
    for (const r of Object.values(b.timeRules || {})) {
      if (r?.default) set.add(r.default);
      for (const t of Object.values(r?.people || {})) set.add(t);
    }
    for (const d of Object.values(b.days || {})) {
      if (d.start_time && d.end_time && toNum(d.end_time) > toNum(d.start_time)) set.add(`${hm(d.start_time)}–${hm(d.end_time)}`);
    }
    return [...set].filter((t) => /^\d\d:\d\d–\d\d:\d\d$/.test(t)).sort();
  }, [b.timeRules, b.days]);
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const setDefault = (k, v) => setDraft((d) => ({ ...d, [k]: { ...(d[k] || {}), default: v || null } }));
  const setPerson = (k, id, v) =>
    setDraft((d) => {
      const people = { ...(d[k]?.people || {}) };
      if (v) people[id] = v;
      else delete people[id];
      return { ...d, [k]: { ...(d[k] || {}), people } };
    });

  const valid = (t) => t && /^\d\d:\d\d–\d\d:\d\d$/.test(t) && toNum(t.split("–")[1]) > toNum(t.split("–")[0]);
  function clean(rules) {
    const out = {};
    for (const [k, r] of Object.entries(rules)) {
      const people = Object.fromEntries(Object.entries(r.people || {}).filter(([, t]) => valid(t)));
      const def = valid(r.default) ? r.default : null;
      if (def || Object.keys(people).length) out[k] = { default: def, people };
    }
    return out;
  }
  const preview = useMemo(() => {
    const rules = clean(draft);
    let n = 0;
    for (const d of Object.values(b.days || {})) {
      if (d.off) continue;
      if (!overwrite && (d.start_time || d.end_time)) continue;
      const rt = ruleTime(rules, d.staff_id, d);
      if (rt && (hm(d.start_time) !== rt[0] || hm(d.end_time) !== rt[1])) n++;
    }
    return n;
  }, [draft, overwrite, b.days]);

  async function save() {
    const rules = clean(draft);
    setBusy(true);
    try {
      if (!(await b.saveTimeRules(rules))) return;
      const entries = [];
      for (const d of Object.values(b.days || {})) {
        if (d.off) continue;
        if (!overwrite && (d.start_time || d.end_time)) continue;
        const rt = ruleTime(rules, d.staff_id, d);
        if (!rt || (hm(d.start_time) === rt[0] && hm(d.end_time) === rt[1])) continue;
        entries.push({ staffId: d.staff_id, date: d.camp_date, value: { class_id: d.class_id, task: d.task, extra_tasks: extrasOf(d), off: d.off, note: d.note, start_time: rt[0], end_time: rt[1] } });
      }
      if (entries.length) await saveDays(camp, { ...b, timeRules: rules }, entries);
      toast(entries.length ? `已補好 ${entries.length} 格的時間` : "規則已儲存");
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title="時間規則" sub="時間跟著「工作」走；同一個工作有人時間不同，就在他旁邊另外選。以後排班選了工作，時間會自動帶好。" onClose={onClose}>
      <div className="tr-list">
        {jobs.length === 0 && <p className="cb-mute">還沒有排任何工作。</p>}
        {jobs.map((j) => (
          <div key={j.key} className="tr-job">
            <div className="tr-head">
              <b>{j.name}</b>
              <small>{j.people.length} 人・{j.cells} 格</small>
              <span className="tr-def">
                大家都是
                <TimePick value={draft[j.key]?.default || ""} onChange={(v) => setDefault(j.key, v)} choices={choices} />
              </span>
            </div>
            <div className="tr-people">
              {j.people.map((x) => (
                <span key={x.id} className={`tr-p${draft[j.key]?.people?.[x.id] ? " is-own" : ""}`}>
                  <b>{h.shortName(x.name)}</b>
                  <TimePick
                    value={draft[j.key]?.people?.[x.id] || ""}
                    onChange={(v) => setPerson(j.key, x.id, v)}
                    allowInherit
                    choices={choices}
                    inheritLabel={draft[j.key]?.default ? `跟大家（${draft[j.key].default}）` : "跟大家（未設）"}
                  />
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
      <label className="cb-chk"><input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} /> 已經填好時間的格子也照規則重算（不勾＝只補空白的）</label>
      <div className="cb-acts">
        <button type="button" className="cb-sec" onClick={onClose}>取消</button>
        <button type="button" className="cb-pri" disabled={busy} onClick={save}>{busy ? "處理中…" : `儲存並套用${preview ? `（${preview} 格）` : ""}`}</button>
      </div>
    </Sheet>
  );
}

function MinRulesSheet({ b, onClose }) {
  const [list, setList] = useState(() => (b.minRules?.length ? b.minRules.map((r) => ({ ...r })) : [{ from: "07:30", to: "09:00", min: 3 }]));
  const set = (i, k, v) => setList((l) => l.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  async function save() {
    const clean = list
      .filter((r) => r.from && r.to && toNum(r.to) > toNum(r.from) && Number(r.min) > 0)
      .map((r) => ({ from: r.from, to: r.to, min: Number(r.min) }));
    if (await b.saveMinRules(clean)) onClose();
  }
  return (
    <Sheet title="每個時段至少幾人" sub="人數少於這個數字的時段會標紅色；不設就只看有沒有人" onClose={onClose}>
      <div className="hs-rules">
        {list.map((r, i) => (
          <div key={i} className="hs-rule">
            <input type="time" value={r.from} onChange={(e) => set(i, "from", e.target.value)} />
            到
            <input type="time" value={r.to} onChange={(e) => set(i, "to", e.target.value)} />
            至少
            <input type="number" min="1" value={r.min} onChange={(e) => set(i, "min", e.target.value)} />
            人
            <button type="button" className="cb-rmRule" onClick={() => setList((l) => l.filter((_, j) => j !== i))}>×</button>
          </div>
        ))}
        <button type="button" className="cb-opt is-new" onClick={() => setList((l) => [...l, { from: "", to: "", min: 2 }])}>＋ 加一個時段</button>
      </div>
      <div className="cb-acts">
        <button type="button" className="cb-sec" onClick={onClose}>取消</button>
        <button type="button" className="cb-pri" onClick={save}>儲存</button>
      </div>
    </Sheet>
  );
}

function CheckSection({ camp, b, h, tab, setTab }) {
  const [date, setDate] = useState(tab.dates[0]);
  const [pick, setPick] = useState(null);
  const boardRef = useRef(null);
  useEffect(() => {
    if (!tab.dates.includes(date)) setDate(tab.dates[0]);
  }, [tab, date]);
  if (!date) return null;

  const offList = b.staff.filter((x) => h.day(x.id, date)?.off);
  const tasks = b.staff.filter((x) => !h.offAll(x.id, date) && (h.day(x.id, date)?.task || extrasOf(h.day(x.id, date)).length));
  const needT = DAY_TYPE[b.dayType[date]]
    ? [
        ...(tasks.some((x) => hasTask(h.day(x.id, date), "跟團")) ? [] : ["跟團"]),
        ...(h.working(date).some((x) => !hasTask(h.day(x.id, date), "跟團")) ? [] : ["留守"]),
      ]
    : [];

  async function download() {
    try {
      const url = await toPng(boardRef.current, { pixelRatio: 2, backgroundColor: "#ffffff", cacheBust: true, filter: (node) => !(node.dataset && node.dataset.noexport) });
      const a = document.createElement("a");
      a.href = url;
      a.download = `${camp.name}-${date}-工作分配.png`;
      a.click();
    } catch (err) {
      toast(`圖片產生失敗：${err.message}`, "error");
    }
  }

  return (
    <div className="cb-stack">
      <div className="cb-bar">
        {b.tabs.length > 1 && (
          <div className="cb-seg">
            {b.tabs.map((t) => (
              <button key={t.id} type="button" className={t.id === tab.id ? "is-on" : ""} onClick={() => setTab(t.id)}>{t.name}</button>
            ))}
          </div>
        )}
        <button type="button" className="cb-pri" onClick={download}>下載當天公佈欄圖片</button>
      </div>
      <div className="cb-days">
        {tab.dates.map((d) => (
          <button key={d} type="button" className={`cb-day${d === date ? " is-on" : ""}`} onClick={() => setDate(d)}>
            <strong>{md(d)}</strong>
            <small>週{wd(d)}{b.dayNote?.[d] || DAY_TYPE[b.dayType[d]] ? `・${b.dayNote?.[d] || DAY_TYPE[b.dayType[d]]}` : ""}</small>
            {h.problems(d).length > 0 && <i />}
          </button>
        ))}
      </div>

      <div ref={boardRef} className="cb-notice">
        <header>
          <img src="/beast-logo.png" alt="" />
          <div>
            <h2>{md(date)}（{wd(date)}）工作分配</h2>
            <p>{camp.name}・{[DAY_TYPE[b.dayType[date]] || "一般營隊日", b.dayNote?.[date]].filter(Boolean).join("・")}</p>
          </div>
        </header>
        <div className="cb-cards">
          {h.checkedClasses.map((c) => {
            const who = b.staff.filter((x) => !h.offAll(x.id, date) && h.day(x.id, date)?.class_id === c.id);
            return (
              <div key={c.id} className={`cb-ccard${who.length ? "" : " is-miss"}`}>
                <h4>{c.name}</h4>
                {who.length === 0 && <p className="cb-red">還沒人帶</p>}
                {who.map((x) => {
                  const v = h.day(x.id, date);
                  return (
                    <p key={x.id}>
                      <b>{x.name}</b>
                      <span>{v.off ? `${v.off}休・` : ""}{v.start_time && v.end_time ? `${hm(v.start_time)}–${hm(v.end_time)}` : ""}</span>
                      {v.note && <em className="cb-noteTxt">{v.note}</em>}
                    </p>
                  );
                })}
                <button type="button" className="cb-add" data-noexport="1" onClick={() => setPick(c)}>＋ 安排老師</button>
              </div>
            );
          })}
          {(tasks.length > 0 || needT.length > 0) && (
            <div className={`cb-ccard${needT.length ? " is-miss" : ""}`}>
              <h4>任務</h4>
              {tasks.map((x) => {
                const v = h.day(x.id, date);
                return (
                  <p key={x.id}>
                    <b>{[v.task, ...extrasOf(v)].filter(Boolean).join("＋")}</b>
                    <span>{x.name}</span>
                    {v.note && <em className="cb-noteTxt">{v.note}</em>}
                  </p>
                );
              })}
              {needT.map((t) => <p key={t} className="cb-red">還沒排{t}</p>)}
            </div>
          )}
          {b.duties.length > 0 && (
            <div className={`cb-ccard${b.duties.some((du) => { const ps = h.dutyPeople(du.id, date); return !ps.length || ps.some((p) => h.offAll(p, date)); }) ? " is-miss" : ""}`}>
              <h4>清潔</h4>
              {b.duties.map((du) => {
                const ps = h.dutyPeople(du.id, date);
                const bad = !ps.length || ps.some((p) => h.offAll(p, date));
                return <p key={du.id} className={bad ? "cb-red" : ""}><b>{du.name}</b><span>{ps.length ? ps.map((p) => `${h.staffName[p]}${h.offAll(p, date) ? "（請假）" : ""}`).join("、") : "沒人"}</span></p>;
              })}
            </div>
          )}
        </div>
        {offList.length > 0 && (
          <footer>今天請假：{offList.map((x) => `${x.name}${h.day(x.id, date).off === "全天" ? "" : `（${h.day(x.id, date).off}）`}`).join("、")}</footer>
        )}
      </div>

      {pick && (
        <PickSheet
          title={`${pick.name}・${md(date)} 加一位老師`}
          list={b.staff.filter((x) => !h.offAll(x.id, date) && h.day(x.id, date)?.class_id !== pick.id)}
          onClose={() => setPick(null)}
          onPick={async (id) => {
            if (id) {
              const cur = h.day(id, date);
              await saveDays(camp, b, [{ staffId: id, date, value: { class_id: pick.id, task: null, extra_tasks: extrasOf(cur), start_time: hm(cur?.start_time) || null, end_time: hm(cur?.end_time) || null, off: cur?.off || null } }]);
            }
            setPick(null);
          }}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */

export default function CampStaffBoard({ camp, section }) {
  const b = useBoard(camp);
  const h = useMemo(() => helpers(b), [b]);
  const [tabId, setTabId] = useState(null);

  if (b.loading) return <Skeleton lines={6} />;
  const tab = b.tabs.find((t) => t.id === tabId) || b.tabs[0];

  if (section === "setup") return <SetupSection camp={camp} b={b} />;
  if (!tab?.dates?.length) return <EmptyState>這個營隊還沒有日期，先到「學生作業 → 活動梯次」設定</EmptyState>;
  if (section === "board") return <BoardSection camp={camp} b={b} h={h} tab={tab} setTab={setTabId} />;
  if (section === "check") return <CheckSection camp={camp} b={b} h={h} tab={tab} setTab={setTabId} />;
  if (section === "hours") return <HoursSection camp={camp} b={b} h={h} tab={tab} setTab={setTabId} />;
  return null;
}

/* ------------------------------------------------------------------ */
/* 手機：只看某一天的到班學生、老師工作與上班時間                          */
/* ------------------------------------------------------------------ */

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function useCampStudents(camp, date, periodId) {
  const [s, setS] = useState({ loading: true });
  useEffect(() => {
    if (!date) return;
    let alive = true;
    setS((p) => ({ ...p, loading: true }));
    (async () => {
      const [stu, dateRow, cls, assign] = await Promise.all([
        supabase.from("camp_students").select("id, chinese_name, english_name").eq("camp_id", camp.id),
        supabase.from("camp_dates").select("id").eq("camp_id", camp.id).eq("camp_date", date).maybeSingle(),
        periodId && periodId !== "all"
          ? supabase.from("camp_classes").select("id, name, sort_order").eq("camp_id", camp.id).eq("period_id", periodId).eq("track", "CARE").order("sort_order").order("name")
          : supabase.from("camp_classes").select("id, name, sort_order").eq("camp_id", camp.id).eq("track", "CARE").order("sort_order").order("name"),
        periodId && periodId !== "all"
          ? supabase.from("camp_class_students").select("class_id, student_id").eq("camp_id", camp.id).eq("period_id", periodId).eq("track", "CARE")
          : supabase.from("camp_class_students").select("class_id, student_id").eq("camp_id", camp.id).eq("track", "CARE"),
      ]);
      let records = [];
      if (dateRow.data?.id) {
        const r = await supabase
          .from("camp_student_daily_records")
          .select("student_id, attendance_status, leave_type")
          .eq("camp_id", camp.id)
          .eq("camp_date_id", dateRow.data.id);
        records = r.data || [];
      }
      if (!alive) return;
      const name = Object.fromEntries((stu.data || []).map((x) => [x.id, x.chinese_name || x.english_name || "—"]));
      const status = {};
      for (const r of records) {
        const st = String(r.attendance_status || "").toUpperCase();
        if (st === "ABSENT") continue;
        status[r.student_id] = st === "LEAVE" ? "leave" : "in";
      }
      const classOf = {};
      for (const a of assign.data || []) classOf[a.student_id] = a.class_id;
      const groups = (cls.data || []).map((c) => ({ id: c.id, name: c.name, in: [], leave: [] }));
      const byId = Object.fromEntries(groups.map((g) => [g.id, g]));
      const none = { id: "none", name: "未編班", in: [], leave: [] };
      for (const [sid, st] of Object.entries(status)) {
        const g = byId[classOf[sid]] || none;
        g[st].push(name[sid] || "—");
      }
      if (none.in.length || none.leave.length) groups.push(none);
      for (const g of groups) {
        g.in.sort((a, b) => a.localeCompare(b, "zh-Hant"));
        g.leave.sort((a, b) => a.localeCompare(b, "zh-Hant"));
      }
      const total = Object.values(status).filter((v) => v === "in").length;
      const leave = Object.values(status).filter((v) => v === "leave").length;
      setS({ loading: false, groups: groups.filter((g) => g.in.length || g.leave.length), total, leave });
    })();
    return () => {
      alive = false;
    };
  }, [camp.id, date, periodId]);
  return s;
}

export function CampTodayMobile({ camp, onBack }) {
  const [hwOpen, setHwOpen] = useState(false);
  const b = useBoard(camp);
  const h = useMemo(() => helpers(b), [b]);
  const allDates = useMemo(() => [...new Set((b.tabs || []).flatMap((t) => t.dates))].sort(), [b.tabs]);
  const [date, setDate] = useState(null);
  const [open, setOpen] = useState({});
  const stripRef = useRef(null);

  useEffect(() => {
    if (!allDates.length || date) return;
    const t = todayKey();
    setDate(allDates.includes(t) ? t : allDates.find((d) => d >= t) || allDates[allDates.length - 1]);
  }, [allDates, date]);

  useEffect(() => {
    stripRef.current?.querySelector(".is-on")?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [date]);

  const periodId = (b.tabs || []).find((t) => t.dates.includes(date))?.id;
  const stu = useCampStudents(camp, date, periodId);

  if (b.loading) return <Skeleton lines={6} />;
  if (!allDates.length) return <EmptyState>這個營隊還沒有日期</EmptyState>;

  const working = (b.staff || [])
    .filter((x) => !h.offAll(x.id, date) && h.label(h.day(x.id, date)))
    .map((x) => {
      const v = h.day(x.id, date);
      return {
        id: x.id,
        name: h.shortName(x.name),
        job: h.label(v),
        task: !!v.task,
        time: v.start_time && v.end_time ? `${hm(v.start_time)}–${hm(v.end_time)}` : "時間未填",
        half: v.off || "",
        start: hm(v.start_time) || "99",
        duties: (b.duties || []).filter((du) => h.dutyPeople(du.id, date).includes(x.id)).map((du) => du.name),
        note: v.note || "",
      };
    })
    .sort((a, b2) => a.start.localeCompare(b2.start));
  const offList = (b.staff || []).filter((x) => h.offAll(x.id, date)).map((x) => h.shortName(x.name));
  const tag = b.dayNote?.[date] || DAY_TYPE[b.dayType?.[date]];
  const isToday = date === todayKey();

  if (hwOpen) {
    return (
      <div className="ct">
        <header className="ct-head">
          <button type="button" className="ct-back" onClick={() => setHwOpen(false)}>‹</button>
          <div>
            <h1>{camp.name}</h1>
            <small>寒假作業</small>
          </div>
        </header>
        <CampHomeworkPanel camp={camp} />
      </div>
    );
  }

  return (
    <div className="ct">
      <header className="ct-head">
        {onBack && <button type="button" className="ct-back" onClick={onBack}>‹</button>}
        <div>
          <h1>{camp.name}</h1>
          <small>{isToday ? "今天 " : ""}{date && `${md(date)}（${wd(date)}）`}{tag ? `・${tag}` : ""}</small>
        </div>
        <button type="button" className="ct-hw" onClick={() => setHwOpen(true)}>📚 寒假作業</button>
      </header>

      <div className="ct-days" ref={stripRef}>
        {allDates.map((d) => (
          <button key={d} type="button" className={`ct-day${d === date ? " is-on" : ""}${d === todayKey() ? " is-today" : ""}`} onClick={() => setDate(d)}>
            {md(d)}<small>{wd(d)}</small>
          </button>
        ))}
      </div>

      <section className="ct-card">
        <h2>當日到班學生<span>點班級看名單</span></h2>
        {stu.loading ? (
          <Skeleton lines={3} />
        ) : (
          <>
            <div className="ct-big">
              <div><small>到班</small><b>{stu.total}</b> 人</div>
              <div className="is-leave"><small>請假</small><b>{stu.leave}</b> 人</div>
            </div>
            {stu.groups.length === 0 && <p className="ct-mute">這天還沒有報名資料</p>}
            {stu.groups.map((g) => (
              <div key={g.id} className="ct-class">
                <button type="button" className="ct-classRow" onClick={() => setOpen((o) => ({ ...o, [g.id]: !o[g.id] }))}>
                  <b>{g.name}</b>
                  <span className="ct-num">{g.in.length}<small> 人</small></span>
                  {g.leave.length > 0 && <span className="ct-lv">請假 {g.leave.length}</span>}
                  <i>{open[g.id] ? "⌃" : "⌄"}</i>
                </button>
                {open[g.id] && (
                  <div className="ct-names">
                    {g.in.map((n) => <span key={n}>{n}</span>)}
                    {g.leave.map((n) => <span key={`l-${n}`} className="is-leave">{n}（假）</span>)}
                  </div>
                )}
              </div>
            ))}
          </>
        )}
      </section>

      <section className="ct-card">
        <h2>老師工作與上班時間<span>{working.length} 人上班</span></h2>
        {working.length === 0 && <p className="ct-mute">這天還沒有排班</p>}
        {working.map((x) => (
          <div key={x.id} className="ct-t">
            <b>{x.name}</b>
            <span className={`ct-chip${x.task ? " is-task" : ""}`}>{x.job}</span>
            {x.half && <span className="ct-half">{x.half}休</span>}
            <span className={`ct-time${x.time === "時間未填" ? " is-miss" : ""}`}>{x.time}</span>
            {x.duties.length > 0 && <span className="ct-duty">{x.duties.join("、")}</span>}
            {x.note && <span className="ct-note">📝 {x.note}</span>}
          </div>
        ))}
        {offList.length > 0 && <p className="ct-off">休假：{offList.join("、")}</p>}
      </section>
    </div>
  );
}
