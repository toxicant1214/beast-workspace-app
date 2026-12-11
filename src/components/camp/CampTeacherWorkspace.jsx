import { useEffect, useMemo, useRef, useState } from "react";
import { toPng } from "html-to-image";

import { supabase } from "../../lib/supabase";
import { Chip, EmptyState, Skeleton, confirmDialog, toast } from "../ui/ui";
import "./camp-staff.css";

const GRADES = ["幼兒園", "一年級", "二年級", "三年級", "四年級", "五年級", "六年級"];
const GRADE_SHORT = { 幼兒園: "幼", 一年級: "一", 二年級: "二", 三年級: "三", 四年級: "四", 五年級: "五", 六年級: "六" };
const LEAVE_TYPES = ["事假", "病假", "特休", "補休", "其他"];
const LEAVE_PERIODS = ["整天", "上午", "下午"];
const SPECIAL_ROLES = ["跟團", "留守", "行政任務", "臨時支援", "其他"];
const DAY_TYPE_LABEL = { GENERAL: "一般營隊日", FIELD_TRIP: "戶外教學日", OVERNIGHT: "兩天一夜", CLOSED: "不開課" };
const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

function weekday(d) {
  const [y, m, day] = d.split("-").map(Number);
  return WEEKDAYS[new Date(y, m - 1, day).getDay()];
}
function md(d) {
  const [, m, day] = d.split("-");
  return `${Number(m)}/${Number(day)}`;
}
function hm(t) {
  return t ? String(t).slice(0, 5) : "";
}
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
function gradeText(grades) {
  if (!grades?.length) return "不限年級";
  return grades.map((g) => GRADE_SHORT[g] || g).join("、");
}

/* ------------------------------------------------------------------ */
/* 資料                                                                 */
/* ------------------------------------------------------------------ */

function useCampStaffData(camp) {
  const [state, setState] = useState({ loading: true });

  async function load() {
    const id = camp.id;
    const [staff, shifts, leaves, tasks, assigns, classes, days, teachers] = await Promise.all([
      supabase.from("camp_staff").select("*").eq("camp_id", id).order("sort_order").order("created_at"),
      supabase.from("camp_shifts").select("*").eq("camp_id", id).order("sort_order").order("start_time"),
      supabase.from("camp_staff_leaves").select("*").eq("camp_id", id).order("start_date"),
      supabase.from("camp_cleaning_tasks").select("*").eq("camp_id", id).order("sort_order").order("created_at"),
      supabase.from("camp_staff_assignments").select("*").eq("camp_id", id),
      supabase.from("camp_classes").select("id, name, period_id, grades, staff_needed, sort_order").eq("camp_id", id).eq("track", "CARE").order("sort_order"),
      supabase.from("camp_period_dates").select("camp_date, day_type, note").eq("camp_id", id).order("camp_date"),
      supabase.from("teachers").select("id, chinese_name, status").eq("status", "active").order("chinese_name"),
    ]);
    const firstError = [staff, shifts, leaves, tasks, assigns, classes, days].find((r) => r.error);
    if (firstError) {
      toast(`讀取失敗：${firstError.error.message}`, "error");
      setState((s) => ({ ...s, loading: false }));
      return;
    }
    const dayMap = new Map();
    for (const d of days.data || []) {
      if (d.day_type === "CLOSED") continue;
      if (!dayMap.has(d.camp_date)) dayMap.set(d.camp_date, d);
    }
    let dates = [...dayMap.keys()].sort();
    if (dates.length === 0) dates = weekdaysBetween(camp.start_date, camp.end_date);
    setState({
      loading: false,
      staff: staff.data || [],
      shifts: shifts.data || [],
      leaves: leaves.data || [],
      tasks: tasks.data || [],
      assigns: assigns.data || [],
      classes: classes.data || [],
      dayInfo: Object.fromEntries(dayMap),
      dates,
      teachers: teachers.data || [],
    });
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camp.id]);

  function patch(key, fn) {
    setState((s) => ({ ...s, [key]: fn(s[key] || []) }));
  }

  return { ...state, reload: load, patch };
}

function leaveOn(leaves, staffId, date) {
  return leaves.find((l) => l.staff_id === staffId && date >= l.start_date && date <= l.end_date);
}

function buildHelpers(data) {
  const staffById = new Map((data.staff || []).map((s) => [s.id, s]));
  const shiftById = new Map((data.shifts || []).map((s) => [s.id, s]));
  const classById = new Map((data.classes || []).map((c) => [c.id, c]));
  const taskById = new Map((data.tasks || []).map((t) => [t.id, t]));

  function dayAssigns(date) {
    return (data.assigns || []).filter((a) => a.camp_date === date);
  }

  function warningsFor(staffId, date, classId) {
    const out = [];
    if (!staffId) return out;
    const person = staffById.get(staffId);
    const leave = leaveOn(data.leaves || [], staffId, date);
    if (leave) out.push({ tone: leave.period === "整天" ? "red" : "amber", text: leave.period === "整天" ? "請假中" : `${leave.period}請假` });
    const list = dayAssigns(date).filter((a) => a.staff_id === staffId);
    const classCount = new Set(list.filter((a) => a.kind === "class").map((a) => a.class_id)).size;
    if (classId && classCount > 1) out.push({ tone: "red", text: "同天重複帶班" });
    if (classId) {
      const cls = classById.get(classId);
      if (cls?.grades?.length && person?.grades?.length && !cls.grades.some((g) => person.grades.includes(g))) {
        out.push({ tone: "amber", text: "年級不符" });
      }
    }
    const roles = list.filter((a) => a.kind === "special").map((a) => a.role);
    if (roles.includes("跟團") && roles.includes("留守")) out.push({ tone: "red", text: "跟團／留守衝突" });
    return out;
  }

  function cleaningWarnings(staffId, date, taskId) {
    const out = [];
    if (!staffId) return out;
    const leave = leaveOn(data.leaves || [], staffId, date);
    if (leave?.period === "整天") return [{ tone: "red", text: "請假中" }];
    const mine = dayAssigns(date).filter((a) => a.staff_id === staffId && a.kind !== "cleaning");
    if (mine.length === 0) {
      out.push({ tone: "amber", text: "當天沒有排班" });
      return out;
    }
    const task = taskById.get(taskId);
    if (task?.allowed_shift_ids?.length) {
      const ok = mine.some((a) => a.shift_id && task.allowed_shift_ids.includes(a.shift_id));
      if (!ok) out.push({ tone: "amber", text: "班別不符" });
    }
    return out;
  }

  function dayWarnings(date) {
    const out = [];
    const type = data.dayInfo?.[date]?.day_type;
    if (type === "FIELD_TRIP" || type === "OVERNIGHT") {
      const roles = dayAssigns(date).filter((a) => a.kind === "special").map((a) => a.role);
      if (!roles.includes("跟團")) out.push("還沒排「跟團」");
      if (!roles.includes("留守")) out.push("還沒排「留守」");
    }
    for (const cls of data.classes || []) {
      const filled = dayAssigns(date).filter((a) => a.kind === "class" && a.class_id === cls.id && a.staff_id).length;
      if (filled < (cls.staff_needed || 1)) out.push(`${cls.name} 人力不足`);
    }
    return out;
  }

  /** 某人某天的狀態（給總表用） */
  function cellFor(staffId, date) {
    const leave = leaveOn(data.leaves || [], staffId, date);
    const list = dayAssigns(date).filter((a) => a.staff_id === staffId);
    const parts = [];
    for (const a of list) {
      if (a.kind === "class") {
        const cls = classById.get(a.class_id);
        parts.push({ kind: "class", text: `${cls?.name || "班"}${a.slot === 0 ? "主帶" : "助教"}`, shift: shiftById.get(a.shift_id)?.name });
      } else if (a.kind === "special") {
        parts.push({ kind: "special", text: a.role, shift: shiftById.get(a.shift_id)?.name });
      } else {
        parts.push({ kind: "cleaning", text: taskById.get(a.task_id)?.name || "清潔" });
      }
    }
    return { leave, parts };
  }

  return { staffById, shiftById, classById, taskById, dayAssigns, warningsFor, cleaningWarnings, dayWarnings, cellFor };
}

/* ------------------------------------------------------------------ */
/* 共用小元件                                                            */
/* ------------------------------------------------------------------ */

function Card({ title, extra, children, className = "" }) {
  return (
    <section className={`cs-card ${className}`}>
      {(title || extra) && (
        <header className="cs-card__head">
          {title && <h3>{title}</h3>}
          {extra}
        </header>
      )}
      {children}
    </section>
  );
}

function GradePicker({ value, onChange }) {
  return (
    <div className="cs-grades">
      {GRADES.map((g) => {
        const on = value.includes(g);
        return (
          <button
            key={g}
            type="button"
            className={`cs-pill${on ? " is-on" : ""}`}
            onClick={() => onChange(on ? value.filter((x) => x !== g) : [...value, g])}
          >
            {GRADE_SHORT[g]}
          </button>
        );
      })}
    </div>
  );
}

function Warnings({ list }) {
  if (!list?.length) return null;
  return (
    <div className="cs-warns">
      {list.map((w, i) => (
        <Chip key={i} tone={w.tone === "red" ? "red" : "amber"}>{w.text}</Chip>
      ))}
    </div>
  );
}

function DateStrip({ dates, value, onChange, dayInfo, badge }) {
  return (
    <div className="cs-dates">
      {dates.map((d) => {
        const type = dayInfo?.[d]?.day_type;
        const b = badge?.(d);
        return (
          <button key={d} type="button" className={`cs-date${d === value ? " is-on" : ""}`} onClick={() => onChange(d)}>
            <strong>{md(d)}</strong>
            <small>週{weekday(d)}</small>
            {type && type !== "GENERAL" && <em>{DAY_TYPE_LABEL[type]}</em>}
            {b ? <i className="cs-date__dot" title={b} /> : null}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 1. 工作人員＋班別                                                      */
/* ------------------------------------------------------------------ */

function StaffSection({ camp, data }) {
  const empty = { name: "", grades: [], notes: "" };
  const [form, setForm] = useState(empty);
  const [editingId, setEditingId] = useState(null);
  const [shiftForm, setShiftForm] = useState({ name: "", start_time: "08:00", end_time: "17:00" });

  const usedTeacherIds = new Set(data.staff.map((s) => s.teacher_id).filter(Boolean));

  async function saveStaff(e) {
    e?.preventDefault();
    const name = form.name.trim();
    if (!name) return toast("請輸入姓名", "error");
    if (editingId) {
      const { data: row, error } = await supabase.from("camp_staff").update({ name, grades: form.grades, notes: form.notes || null }).eq("id", editingId).select().single();
      if (error) return toast(error.message, "error");
      data.patch("staff", (list) => list.map((s) => (s.id === row.id ? row : s)));
      toast("已更新");
    } else {
      await addStaff({ name, grades: form.grades, notes: form.notes || null });
    }
    setForm(empty);
    setEditingId(null);
  }

  async function addStaff(fields) {
    const { data: row, error } = await supabase
      .from("camp_staff")
      .insert({ camp_id: camp.id, sort_order: data.staff.length, ...fields })
      .select()
      .single();
    if (error) return toast(error.message, "error");
    data.patch("staff", (list) => [...list, row]);
  }

  async function removeStaff(person) {
    const ok = await confirmDialog(`刪除「${person.name}」？他在這個營隊的排班和請假也會一起刪除。`, { danger: true, okText: "刪除" });
    if (!ok) return;
    const { error } = await supabase.from("camp_staff").delete().eq("id", person.id);
    if (error) return toast(error.message, "error");
    data.patch("staff", (list) => list.filter((s) => s.id !== person.id));
    data.patch("assigns", (list) => list.filter((a) => a.staff_id !== person.id));
    data.patch("leaves", (list) => list.filter((l) => l.staff_id !== person.id));
  }

  async function addShift() {
    if (!shiftForm.name.trim()) return toast("請輸入班別名稱", "error");
    const { data: row, error } = await supabase
      .from("camp_shifts")
      .insert({ camp_id: camp.id, name: shiftForm.name.trim(), start_time: shiftForm.start_time || null, end_time: shiftForm.end_time || null, sort_order: data.shifts.length })
      .select()
      .single();
    if (error) return toast(error.message, "error");
    data.patch("shifts", (list) => [...list, row]);
    setShiftForm({ name: "", start_time: "08:00", end_time: "17:00" });
  }

  async function removeShift(shift) {
    const ok = await confirmDialog(`刪除班別「${shift.name}」？已排的班會變成「未選班別」。`, { danger: true, okText: "刪除" });
    if (!ok) return;
    const { error } = await supabase.from("camp_shifts").delete().eq("id", shift.id);
    if (error) return toast(error.message, "error");
    data.patch("shifts", (list) => list.filter((s) => s.id !== shift.id));
    data.patch("assigns", (list) => list.map((a) => (a.shift_id === shift.id ? { ...a, shift_id: null } : a)));
  }

  return (
    <div className="cs-stack">
      <Card title={editingId ? "編輯工作人員" : "新增工作人員"}>
        <form className="cs-form" onSubmit={saveStaff}>
          <label className="cs-field">
            <span>姓名</span>
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="例：王小明" />
          </label>
          <label className="cs-field cs-field--grow">
            <span>備註</span>
            <input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="例：工讀生、只上午" />
          </label>
          <div className="cs-field cs-field--full">
            <span>可帶年級</span>
            <GradePicker value={form.grades} onChange={(grades) => setForm({ ...form, grades })} />
          </div>
          <div className="cs-actions">
            {editingId && (
              <button type="button" className="campSecondaryButton" onClick={() => { setEditingId(null); setForm(empty); }}>
                取消
              </button>
            )}
            <button type="submit" className="cs-primary">{editingId ? "儲存" : "加入"}</button>
          </div>
        </form>

        {data.teachers.some((t) => !usedTeacherIds.has(t.id)) && (
          <div className="cs-quick">
            <span>從系統老師快速加入：</span>
            {data.teachers
              .filter((t) => !usedTeacherIds.has(t.id))
              .map((t) => (
                <button key={t.id} type="button" className="cs-pill" onClick={() => addStaff({ name: t.chinese_name, teacher_id: t.id })}>
                  ＋ {t.chinese_name}
                </button>
              ))}
          </div>
        )}
      </Card>

      <Card title={`這次的工作人員（${data.staff.length} 位）`}>
        {data.staff.length === 0 ? (
          <EmptyState compact>還沒有人員，先從上面加入</EmptyState>
        ) : (
          <div className="cs-staffGrid">
            {data.staff.map((s) => (
              <div key={s.id} className="cs-staff">
                <div>
                  <strong>{s.name}</strong>
                  <small>{gradeText(s.grades)}{s.notes ? `・${s.notes}` : ""}</small>
                </div>
                <div className="cs-staff__ops">
                  <button type="button" onClick={() => { setEditingId(s.id); setForm({ name: s.name, grades: s.grades || [], notes: s.notes || "" }); }}>編輯</button>
                  <button type="button" className="is-danger" onClick={() => removeStaff(s)}>刪除</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title="班別時間">
        <div className="cs-form">
          <label className="cs-field">
            <span>名稱</span>
            <input value={shiftForm.name} onChange={(e) => setShiftForm({ ...shiftForm, name: e.target.value })} placeholder="例：早班" />
          </label>
          <label className="cs-field">
            <span>開始</span>
            <input type="time" value={shiftForm.start_time} onChange={(e) => setShiftForm({ ...shiftForm, start_time: e.target.value })} />
          </label>
          <label className="cs-field">
            <span>結束</span>
            <input type="time" value={shiftForm.end_time} onChange={(e) => setShiftForm({ ...shiftForm, end_time: e.target.value })} />
          </label>
          <div className="cs-actions">
            <button type="button" className="cs-primary" onClick={addShift}>新增班別</button>
          </div>
        </div>
        <div className="cs-chips">
          {data.shifts.map((s) => (
            <span key={s.id} className="cs-tag">
              <b>{s.name}</b> {hm(s.start_time)}–{hm(s.end_time)}
              <button type="button" onClick={() => removeShift(s)} aria-label="刪除">×</button>
            </span>
          ))}
          {data.shifts.length === 0 && <small className="cs-muted">還沒有班別（例：早班 07:30–16:30、晚班 09:30–18:30）</small>}
        </div>
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 2. 人員排班（每日黑板）                                                 */
/* ------------------------------------------------------------------ */

function ClassSetup({ camp, data }) {
  const [open, setOpen] = useState(data.classes.length === 0);
  const [form, setForm] = useState({ name: "", grades: [], staff_needed: 1 });

  async function addClass() {
    const name = form.name.trim();
    if (!name) return toast("請輸入班級名稱", "error");
    const periodId = data.classes[0]?.period_id || null;
    let pid = periodId;
    if (!pid) {
      const { data: p } = await supabase.from("camp_periods").select("id").eq("camp_id", camp.id).order("sort_order").limit(1);
      pid = p?.[0]?.id || null;
    }
    const { data: row, error } = await supabase
      .from("camp_classes")
      .insert({ camp_id: camp.id, period_id: pid, class_period_id: null, name, grades: form.grades, staff_needed: Math.max(1, Number(form.staff_needed) || 1), sort_order: data.classes.length })
      .select("id, name, period_id, grades, staff_needed, sort_order")
      .single();
    if (error) return toast(error.message, "error");
    data.patch("classes", (list) => [...list, row]);
    setForm({ name: "", grades: [], staff_needed: 1 });
  }

  async function updateClass(cls, fields) {
    const { error } = await supabase.from("camp_classes").update(fields).eq("id", cls.id);
    if (error) return toast(error.message, "error");
    data.patch("classes", (list) => list.map((c) => (c.id === cls.id ? { ...c, ...fields } : c)));
  }

  return (
    <Card
      title={`班級與人力需求（${data.classes.length} 班）`}
      extra={<button type="button" className="campSecondaryButton" onClick={() => setOpen(!open)}>{open ? "收起" : "設定"}</button>}
    >
      {open && (
        <>
          <div className="cs-form">
            <label className="cs-field">
              <span>班級名稱</span>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="例：低年級A班" />
            </label>
            <label className="cs-field cs-field--sm">
              <span>需要幾位老師</span>
              <input type="number" min="1" value={form.staff_needed} onChange={(e) => setForm({ ...form, staff_needed: e.target.value })} />
            </label>
            <div className="cs-field cs-field--full">
              <span>年級</span>
              <GradePicker value={form.grades} onChange={(grades) => setForm({ ...form, grades })} />
            </div>
            <div className="cs-actions">
              <button type="button" className="cs-primary" onClick={addClass}>新增班級</button>
            </div>
          </div>
          <p className="cs-muted">班級和「學生作業 → 營隊編班」共用同一份。第 1 位是主帶，其餘是助教。</p>
          <div className="cs-classList">
            {data.classes.map((c) => (
              <div key={c.id} className="cs-classRow">
                <strong>{c.name}</strong>
                <GradePicker value={c.grades || []} onChange={(grades) => updateClass(c, { grades })} />
                <label>
                  需
                  <input type="number" min="1" value={c.staff_needed || 1} onChange={(e) => updateClass(c, { staff_needed: Math.max(1, Number(e.target.value) || 1) })} />
                  人
                </label>
              </div>
            ))}
          </div>
        </>
      )}
    </Card>
  );
}

function StaffSelect({ data, value, onChange, date, placeholder = "— 選人 —" }) {
  return (
    <select value={value || ""} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{placeholder}</option>
      {data.staff.map((s) => {
        const leave = leaveOn(data.leaves, s.id, date);
        return (
          <option key={s.id} value={s.id}>
            {s.name}{leave ? `（${leave.period === "整天" ? "請假" : leave.period + "假"}）` : ""}
          </option>
        );
      })}
    </select>
  );
}

function ShiftSelect({ data, value, onChange }) {
  return (
    <select value={value || ""} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">— 班別 —</option>
      {data.shifts.map((s) => (
        <option key={s.id} value={s.id}>{s.name} {hm(s.start_time)}</option>
      ))}
    </select>
  );
}

async function saveClassSlot(camp, data, date, classId, slot, fields) {
  const existing = data.assigns.find((a) => a.kind === "class" && a.camp_date === date && a.class_id === classId && a.slot === slot);
  const next = { staff_id: existing?.staff_id || null, shift_id: existing?.shift_id || null, ...fields };
  if (!next.staff_id && !next.shift_id) {
    if (!existing) return;
    const { error } = await supabase.from("camp_staff_assignments").delete().eq("id", existing.id);
    if (error) return toast(error.message, "error");
    data.patch("assigns", (list) => list.filter((a) => a.id !== existing.id));
    return;
  }
  if (existing) {
    const { data: row, error } = await supabase.from("camp_staff_assignments").update({ ...next, updated_at: new Date().toISOString() }).eq("id", existing.id).select().single();
    if (error) return toast(error.message, "error");
    data.patch("assigns", (list) => list.map((a) => (a.id === row.id ? row : a)));
  } else {
    const { data: row, error } = await supabase
      .from("camp_staff_assignments")
      .insert({ camp_id: camp.id, camp_date: date, kind: "class", class_id: classId, slot, role: slot === 0 ? "主帶" : "助教", ...next })
      .select()
      .single();
    if (error) return toast(error.message, "error");
    data.patch("assigns", (list) => [...list, row]);
  }
}

async function saveCleaning(camp, data, date, taskId, staffId) {
  const existing = data.assigns.find((a) => a.kind === "cleaning" && a.camp_date === date && a.task_id === taskId);
  if (!staffId) {
    if (!existing) return;
    const { error } = await supabase.from("camp_staff_assignments").delete().eq("id", existing.id);
    if (error) return toast(error.message, "error");
    data.patch("assigns", (list) => list.filter((a) => a.id !== existing.id));
    return;
  }
  if (existing) {
    const { data: row, error } = await supabase.from("camp_staff_assignments").update({ staff_id: staffId, updated_at: new Date().toISOString() }).eq("id", existing.id).select().single();
    if (error) return toast(error.message, "error");
    data.patch("assigns", (list) => list.map((a) => (a.id === row.id ? row : a)));
  } else {
    const { data: row, error } = await supabase
      .from("camp_staff_assignments")
      .insert({ camp_id: camp.id, camp_date: date, kind: "cleaning", task_id: taskId, staff_id: staffId })
      .select()
      .single();
    if (error) return toast(error.message, "error");
    data.patch("assigns", (list) => [...list, row]);
  }
}

function SpecialList({ camp, data, h, date }) {
  const [form, setForm] = useState({ staff_id: "", role: "行政任務", content: "", shift_id: "" });
  const list = h.dayAssigns(date).filter((a) => a.kind === "special");

  async function add() {
    if (!form.staff_id) return toast("請選擇人員", "error");
    const { data: row, error } = await supabase
      .from("camp_staff_assignments")
      .insert({ camp_id: camp.id, camp_date: date, kind: "special", staff_id: form.staff_id, role: form.role, content: form.content || null, shift_id: form.shift_id || null })
      .select()
      .single();
    if (error) return toast(error.message, "error");
    data.patch("assigns", (all) => [...all, row]);
    setForm({ staff_id: "", role: form.role, content: "", shift_id: "" });
  }

  async function remove(a) {
    const { error } = await supabase.from("camp_staff_assignments").delete().eq("id", a.id);
    if (error) return toast(error.message, "error");
    data.patch("assigns", (all) => all.filter((x) => x.id !== a.id));
  }

  return (
    <>
      {list.length > 0 && (
        <div className="cs-specials">
          {list.map((a) => (
            <div key={a.id} className="cs-special">
              <Chip tone={a.role === "跟團" ? "green" : a.role === "留守" ? "pink" : "amber"}>{a.role}</Chip>
              <strong>{h.staffById.get(a.staff_id)?.name || "?"}</strong>
              <span className="cs-muted">{a.content || ""}</span>
              <span className="cs-muted">{h.shiftById.get(a.shift_id)?.name || ""}</span>
              <Warnings list={h.warningsFor(a.staff_id, date, null)} />
              <button type="button" className="cs-x" onClick={() => remove(a)} aria-label="刪除">×</button>
            </div>
          ))}
        </div>
      )}
      <div className="cs-slot cs-slot--add">
        <StaffSelect data={data} date={date} value={form.staff_id} onChange={(v) => setForm({ ...form, staff_id: v || "" })} />
        <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
          {SPECIAL_ROLES.map((r) => <option key={r}>{r}</option>)}
        </select>
        <input value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} placeholder="內容（例：電訪、備料）" />
        <ShiftSelect data={data} value={form.shift_id} onChange={(v) => setForm({ ...form, shift_id: v || "" })} />
        <button type="button" className="cs-primary" onClick={add}>加入</button>
      </div>
    </>
  );
}

function ScheduleSection({ camp, data, h, date, setDate }) {
  const [copying, setCopying] = useState(false);
  const info = data.dayInfo?.[date];
  const dayWarns = h.dayWarnings(date);
  const today = h.dayAssigns(date);
  const busyIds = new Set(today.map((a) => a.staff_id));
  const onLeave = data.staff.filter((s) => leaveOn(data.leaves, s.id, date));
  const free = data.staff.filter((s) => !busyIds.has(s.id) && leaveOn(data.leaves, s.id, date)?.period !== "整天");

  async function copyFromPrevious() {
    const idx = data.dates.indexOf(date);
    if (idx <= 0) return;
    const prev = data.dates[idx - 1];
    const source = h.dayAssigns(prev).filter((a) => a.kind === "class" || a.kind === "cleaning");
    if (source.length === 0) return toast(`${md(prev)} 沒有可以複製的班`);
    if (today.some((a) => a.kind === "class" || a.kind === "cleaning")) {
      const ok = await confirmDialog(`把 ${md(prev)} 的帶班和清潔複製到 ${md(date)}？今天已經排的帶班、清潔會被覆蓋（特殊任務不動）。`, { okText: "複製" });
      if (!ok) return;
    }
    setCopying(true);
    const removeIds = today.filter((a) => a.kind === "class" || a.kind === "cleaning").map((a) => a.id);
    if (removeIds.length) {
      const { error } = await supabase.from("camp_staff_assignments").delete().in("id", removeIds);
      if (error) { setCopying(false); return toast(error.message, "error"); }
    }
    const rows = source.map(({ kind, class_id, slot, role, staff_id, shift_id, task_id, content }) => ({
      camp_id: camp.id, camp_date: date, kind, class_id, slot, role, staff_id, shift_id, task_id, content,
    }));
    const { data: inserted, error } = await supabase.from("camp_staff_assignments").insert(rows).select();
    setCopying(false);
    if (error) return toast(error.message, "error");
    data.patch("assigns", (list) => [...list.filter((a) => !removeIds.includes(a.id)), ...(inserted || [])]);
    toast(`已複製 ${md(prev)} 的班`, "success");
  }

  return (
    <div className="cs-stack">
      <ClassSetup camp={camp} data={data} />

      <DateStrip dates={data.dates} value={date} onChange={setDate} dayInfo={data.dayInfo} badge={(d) => (h.dayWarnings(d).length ? "有待處理" : "")} />

      <div className="cs-dayHead">
        <div>
          <h2>{md(date)}（{weekday(date)}）</h2>
          <Chip tone={info?.day_type === "GENERAL" || !info ? "gray" : "blue"}>{DAY_TYPE_LABEL[info?.day_type] || "一般營隊日"}</Chip>
          {info?.note && <span className="cs-muted">{info.note}</span>}
        </div>
        <button type="button" className="campSecondaryButton" disabled={copying || data.dates.indexOf(date) <= 0} onClick={copyFromPrevious}>
          {copying ? "複製中…" : "複製前一天的班"}
        </button>
      </div>
      {dayWarns.length > 0 && (
        <div className="cs-warns cs-warns--day">
          {dayWarns.map((w) => <Chip key={w} tone="amber">{w}</Chip>)}
        </div>
      )}

      <div className="cs-board">
        <div className="cs-stack">
          {data.classes.length === 0 && <EmptyState compact>先在上面「班級與人力需求」新增班級</EmptyState>}
          {data.classes.map((cls) => {
            const need = cls.staff_needed || 1;
            const filled = today.filter((a) => a.kind === "class" && a.class_id === cls.id && a.staff_id).length;
            return (
              <Card
                key={cls.id}
                className={filled < need ? "is-short" : "is-ok"}
                title={cls.name}
                extra={<span className="cs-muted">{gradeText(cls.grades)}・{filled}/{need} 人</span>}
              >
                {Array.from({ length: need }).map((_, slot) => {
                  const a = today.find((x) => x.kind === "class" && x.class_id === cls.id && x.slot === slot);
                  const warns = h.warningsFor(a?.staff_id, date, cls.id);
                  return (
                    <div key={slot} className={`cs-slot${warns.some((w) => w.tone === "red") ? " is-bad" : ""}`}>
                      <span className="cs-slot__role">{slot === 0 ? "主帶" : "助教"}</span>
                      <StaffSelect data={data} date={date} value={a?.staff_id} onChange={(v) => saveClassSlot(camp, data, date, cls.id, slot, { staff_id: v })} />
                      <ShiftSelect data={data} value={a?.shift_id} onChange={(v) => saveClassSlot(camp, data, date, cls.id, slot, { shift_id: v })} />
                      <Warnings list={warns} />
                    </div>
                  );
                })}
              </Card>
            );
          })}

          <Card title="特殊任務">
            <SpecialList camp={camp} data={data} h={h} date={date} />
          </Card>
        </div>

        <aside className="cs-stack">
          <Card title="清潔">
            {data.tasks.length === 0 && <small className="cs-muted">到「清潔安排」新增清潔項目</small>}
            {data.tasks.map((t) => {
              const a = today.find((x) => x.kind === "cleaning" && x.task_id === t.id);
              const warns = h.cleaningWarnings(a?.staff_id, date, t.id);
              return (
                <div key={t.id} className="cs-clean">
                  <span>{t.name}{t.area ? <small>（{t.area}）</small> : null}</span>
                  <StaffSelect data={data} date={date} value={a?.staff_id} onChange={(v) => saveCleaning(camp, data, date, t.id, v)} />
                  <Warnings list={warns} />
                </div>
              );
            })}
          </Card>
          <Card title={`當天請假（${onLeave.length}）`}>
            {onLeave.length === 0 ? <small className="cs-muted">沒有人請假</small> : (
              <div className="cs-chips">
                {onLeave.map((s) => {
                  const l = leaveOn(data.leaves, s.id, date);
                  return <Chip key={s.id} tone="red">{s.name}・{l.period === "整天" ? l.leave_type : `${l.period}${l.leave_type}`}</Chip>;
                })}
              </div>
            )}
          </Card>
          <Card title={`還沒排到的人（${free.length}）`}>
            {free.length === 0 ? <small className="cs-muted">大家都有安排了</small> : (
              <div className="cs-chips">
                {free.map((s) => <Chip key={s.id}>{s.name}</Chip>)}
              </div>
            )}
          </Card>
        </aside>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 3. 請假登記                                                           */
/* ------------------------------------------------------------------ */

function LeaveSection({ camp, data, h }) {
  const first = data.dates[0] || camp.start_date;
  const [form, setForm] = useState({ staff_id: "", leave_type: "事假", period: "整天", start_date: first, end_date: first, notes: "" });

  async function add() {
    if (!form.staff_id) return toast("請選擇人員", "error");
    if (form.end_date < form.start_date) return toast("結束日期不能早於開始日期", "error");
    const { data: row, error } = await supabase.from("camp_staff_leaves").insert({ camp_id: camp.id, ...form, notes: form.notes || null }).select().single();
    if (error) return toast(error.message, "error");
    data.patch("leaves", (list) => [...list, row].sort((a, b) => (a.start_date < b.start_date ? -1 : 1)));
    const clash = data.dates
      .filter((d) => d >= row.start_date && d <= row.end_date)
      .filter((d) => h.dayAssigns(d).some((a) => a.staff_id === row.staff_id));
    toast(clash.length ? `已登記。注意：${clash.map(md).join("、")} 他已經有排班` : "已登記", clash.length ? "error" : "success");
    setForm({ ...form, notes: "" });
  }

  async function remove(l) {
    const { error } = await supabase.from("camp_staff_leaves").delete().eq("id", l.id);
    if (error) return toast(error.message, "error");
    data.patch("leaves", (list) => list.filter((x) => x.id !== l.id));
  }

  return (
    <div className="cs-stack">
      <Card title="登記請假">
        <div className="cs-form">
          <label className="cs-field">
            <span>人員</span>
            <StaffSelect data={data} date={form.start_date} value={form.staff_id} onChange={(v) => setForm({ ...form, staff_id: v || "" })} />
          </label>
          <label className="cs-field cs-field--sm">
            <span>假別</span>
            <select value={form.leave_type} onChange={(e) => setForm({ ...form, leave_type: e.target.value })}>
              {LEAVE_TYPES.map((t) => <option key={t}>{t}</option>)}
            </select>
          </label>
          <label className="cs-field cs-field--sm">
            <span>時段</span>
            <select value={form.period} onChange={(e) => setForm({ ...form, period: e.target.value })}>
              {LEAVE_PERIODS.map((t) => <option key={t}>{t}</option>)}
            </select>
          </label>
          <label className="cs-field">
            <span>開始</span>
            <input type="date" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value, end_date: e.target.value > form.end_date ? e.target.value : form.end_date })} />
          </label>
          <label className="cs-field">
            <span>結束</span>
            <input type="date" value={form.end_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} />
          </label>
          <label className="cs-field cs-field--grow">
            <span>備註</span>
            <input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </label>
          <div className="cs-actions">
            <button type="button" className="cs-primary" onClick={add}>登記</button>
          </div>
        </div>
      </Card>
      <Card title={`請假紀錄（${data.leaves.length}）`}>
        {data.leaves.length === 0 ? <EmptyState compact>目前沒有請假</EmptyState> : (
          <table className="cs-table">
            <thead><tr><th>人員</th><th>假別</th><th>日期</th><th>時段</th><th>備註</th><th /></tr></thead>
            <tbody>
              {data.leaves.map((l) => (
                <tr key={l.id}>
                  <td><strong>{h.staffById.get(l.staff_id)?.name || "?"}</strong></td>
                  <td><Chip tone={l.leave_type === "病假" ? "red" : "gray"}>{l.leave_type}</Chip></td>
                  <td>{md(l.start_date)}{l.end_date !== l.start_date ? ` – ${md(l.end_date)}` : ""}</td>
                  <td>{l.period}</td>
                  <td className="cs-muted">{l.notes}</td>
                  <td><button type="button" className="cs-x" onClick={() => remove(l)} aria-label="刪除">×</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 4. 特殊任務（整梯總覽）                                                */
/* ------------------------------------------------------------------ */

function SpecialSection({ camp, data, h, date, setDate }) {
  const byDate = data.dates.map((d) => [d, h.dayAssigns(d).filter((a) => a.kind === "special")]);
  return (
    <div className="cs-stack">
      <Card title="整梯特殊任務一覽">
        <table className="cs-table">
          <thead><tr><th>日期</th><th>類型</th><th>任務</th></tr></thead>
          <tbody>
            {byDate.map(([d, list]) => {
              const type = data.dayInfo?.[d]?.day_type;
              const warn = h.dayWarnings(d).filter((w) => w.startsWith("還沒排"));
              return (
                <tr key={d} className={d === date ? "is-current" : ""} onClick={() => setDate(d)}>
                  <td><strong>{md(d)}</strong> <small className="cs-muted">週{weekday(d)}</small></td>
                  <td>{type && type !== "GENERAL" ? <Chip tone="blue">{DAY_TYPE_LABEL[type]}</Chip> : <span className="cs-muted">一般</span>}</td>
                  <td>
                    <div className="cs-chips">
                      {list.map((a) => <Chip key={a.id} tone={a.role === "跟團" ? "green" : a.role === "留守" ? "pink" : "amber"}>{a.role}・{h.staffById.get(a.staff_id)?.name}{a.content ? `（${a.content}）` : ""}</Chip>)}
                      {warn.map((w) => <Chip key={w} tone="red">{w}</Chip>)}
                      {list.length === 0 && warn.length === 0 && <span className="cs-muted">—</span>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
      <Card title={`${md(date)}（${weekday(date)}）新增／刪除任務`} extra={<span className="cs-muted">點上面的日期切換</span>}>
        <SpecialList camp={camp} data={data} h={h} date={date} />
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 5. 清潔安排                                                           */
/* ------------------------------------------------------------------ */

function CleaningSection({ camp, data, h }) {
  const [form, setForm] = useState({ name: "", area: "", allowed_shift_ids: [] });

  async function addTask() {
    if (!form.name.trim()) return toast("請輸入項目名稱", "error");
    const { data: row, error } = await supabase
      .from("camp_cleaning_tasks")
      .insert({ camp_id: camp.id, name: form.name.trim(), area: form.area || null, allowed_shift_ids: form.allowed_shift_ids, sort_order: data.tasks.length })
      .select()
      .single();
    if (error) return toast(error.message, "error");
    data.patch("tasks", (list) => [...list, row]);
    setForm({ name: "", area: "", allowed_shift_ids: [] });
  }

  async function removeTask(t) {
    const ok = await confirmDialog(`刪除清潔項目「${t.name}」？已排的輪值也會刪除。`, { danger: true, okText: "刪除" });
    if (!ok) return;
    const { error } = await supabase.from("camp_cleaning_tasks").delete().eq("id", t.id);
    if (error) return toast(error.message, "error");
    data.patch("tasks", (list) => list.filter((x) => x.id !== t.id));
    data.patch("assigns", (list) => list.filter((a) => a.task_id !== t.id));
  }

  return (
    <div className="cs-stack">
      <Card title="清潔項目">
        <div className="cs-form">
          <label className="cs-field">
            <span>項目</span>
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="例：洗廁所" />
          </label>
          <label className="cs-field">
            <span>區域</span>
            <input value={form.area} onChange={(e) => setForm({ ...form, area: e.target.value })} placeholder="例：1樓男廁" />
          </label>
          {data.shifts.length > 0 && (
            <div className="cs-field cs-field--full">
              <span>限定班別（不選＝都可以）</span>
              <div className="cs-grades">
                {data.shifts.map((s) => {
                  const on = form.allowed_shift_ids.includes(s.id);
                  return (
                    <button key={s.id} type="button" className={`cs-pill${on ? " is-on" : ""}`}
                      onClick={() => setForm({ ...form, allowed_shift_ids: on ? form.allowed_shift_ids.filter((x) => x !== s.id) : [...form.allowed_shift_ids, s.id] })}>
                      {s.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <div className="cs-actions">
            <button type="button" className="cs-primary" onClick={addTask}>新增項目</button>
          </div>
        </div>
        <div className="cs-chips">
          {data.tasks.map((t) => (
            <span key={t.id} className="cs-tag">
              <b>{t.name}</b>{t.area ? ` ${t.area}` : ""}
              {t.allowed_shift_ids?.length ? <small>（限{t.allowed_shift_ids.map((id) => h.shiftById.get(id)?.name).filter(Boolean).join("、")}）</small> : null}
              <button type="button" onClick={() => removeTask(t)} aria-label="刪除">×</button>
            </span>
          ))}
        </div>
      </Card>

      {data.tasks.length > 0 && (
        <Card title="整梯輪值表" extra={<span className="cs-muted">直接在格子裡選人</span>}>
          <div className="cs-scroll">
            <table className="cs-table cs-table--grid">
              <thead>
                <tr>
                  <th>項目</th>
                  {data.dates.map((d) => <th key={d}>{md(d)}<br /><small>{weekday(d)}</small></th>)}
                </tr>
              </thead>
              <tbody>
                {data.tasks.map((t) => (
                  <tr key={t.id}>
                    <th>{t.name}</th>
                    {data.dates.map((d) => {
                      const a = data.assigns.find((x) => x.kind === "cleaning" && x.camp_date === d && x.task_id === t.id);
                      const warns = h.cleaningWarnings(a?.staff_id, d, t.id);
                      return (
                        <td key={d} className={warns.some((w) => w.tone === "red") ? "is-bad" : warns.length ? "is-warn" : ""} title={warns.map((w) => w.text).join("、")}>
                          <StaffSelect data={data} date={d} value={a?.staff_id} placeholder="—" onChange={(v) => saveCleaning(camp, data, d, t.id, v)} />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 6. 教師班表（總表＋公佈欄圖片）                                          */
/* ------------------------------------------------------------------ */

async function downloadNode(node, filename) {
  if (!node) return;
  try {
    const url = await toPng(node, { pixelRatio: 2, backgroundColor: "#ffffff", cacheBust: true });
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
  } catch (err) {
    toast(`圖片產生失敗：${err.message}`, "error");
  }
}

function ExportSection({ camp, data, h, date, setDate }) {
  const matrixRef = useRef(null);
  const boardRef = useRef(null);
  const info = data.dayInfo?.[date];
  const today = h.dayAssigns(date);

  const stats = useMemo(() => {
    return data.staff.map((s) => {
      let work = 0;
      let off = 0;
      for (const d of data.dates) {
        const { leave, parts } = h.cellFor(s.id, d);
        if (leave?.period === "整天") off += 1;
        else if (parts.length) work += 1;
      }
      return { id: s.id, work, off };
    });
  }, [data, h]);

  return (
    <div className="cs-stack">
      <Card
        title="整梯班表"
        extra={<button type="button" className="cs-primary" onClick={() => downloadNode(matrixRef.current, `${camp.name}-整梯班表.png`)}>下載圖片</button>}
      >
        <div className="cs-scroll">
          <div ref={matrixRef} className="cs-exportSheet">
            <h3 className="cs-exportSheet__title">{camp.name}　工作人員班表</h3>
            <table className="cs-table cs-table--matrix">
              <thead>
                <tr>
                  <th>人員</th>
                  {data.dates.map((d) => {
                    const type = data.dayInfo?.[d]?.day_type;
                    return (
                      <th key={d} className={d === date ? "is-current" : ""} onClick={() => setDate(d)}>
                        {md(d)}<br /><small>{weekday(d)}{type && type !== "GENERAL" ? `・${DAY_TYPE_LABEL[type].slice(0, 2)}` : ""}</small>
                      </th>
                    );
                  })}
                  <th>上班</th>
                  <th>休</th>
                </tr>
              </thead>
              <tbody>
                {data.staff.map((s) => {
                  const st = stats.find((x) => x.id === s.id);
                  return (
                    <tr key={s.id}>
                      <th>{s.name}</th>
                      {data.dates.map((d) => {
                        const { leave, parts } = h.cellFor(s.id, d);
                        if (leave?.period === "整天") return <td key={d} className="is-off">休<small>{leave.leave_type}</small></td>;
                        if (!parts.length && !leave) return <td key={d} className="is-empty">–</td>;
                        return (
                          <td key={d} className="is-work">
                            {leave && <small className="is-halfoff">{leave.period}假</small>}
                            {parts.map((p, i) => (
                              <span key={i} className={`cs-cell cs-cell--${p.kind}`}>{p.text}{p.shift ? <small>{p.shift}</small> : null}</span>
                            ))}
                          </td>
                        );
                      })}
                      <td className="cs-num">{st?.work || 0}</td>
                      <td className="cs-num">{st?.off || 0}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </Card>

      <Card
        title="當日公佈欄"
        extra={<button type="button" className="cs-primary" onClick={() => downloadNode(boardRef.current, `${camp.name}-${date}-公佈欄.png`)}>下載圖片</button>}
      >
        <DateStrip dates={data.dates} value={date} onChange={setDate} dayInfo={data.dayInfo} />
        <div className="cs-scroll">
          <div ref={boardRef} className="cs-notice">
            <header>
              <img src="/beast-logo.png" alt="" />
              <div>
                <h2>{md(date)}（{weekday(date)}）工作分配</h2>
                <p>{camp.name}・{DAY_TYPE_LABEL[info?.day_type] || "一般營隊日"}{info?.note ? `・${info.note}` : ""}</p>
              </div>
            </header>
            <div className="cs-notice__grid">
              {data.classes.map((cls) => {
                const list = today.filter((a) => a.kind === "class" && a.class_id === cls.id && a.staff_id).sort((a, b) => a.slot - b.slot);
                return (
                  <div key={cls.id} className="cs-notice__box">
                    <h4>{cls.name}</h4>
                    {list.length === 0 ? <p className="cs-muted">未安排</p> : list.map((a) => (
                      <p key={a.id}><b>{a.slot === 0 ? "主帶" : "助教"}</b>{h.staffById.get(a.staff_id)?.name}{a.shift_id ? <small>{h.shiftById.get(a.shift_id)?.name}</small> : null}</p>
                    ))}
                  </div>
                );
              })}
              {today.some((a) => a.kind === "special") && (
                <div className="cs-notice__box is-special">
                  <h4>特殊任務</h4>
                  {today.filter((a) => a.kind === "special").map((a) => (
                    <p key={a.id}><b>{a.role}</b>{h.staffById.get(a.staff_id)?.name}{a.content ? <small>{a.content}</small> : null}</p>
                  ))}
                </div>
              )}
              {today.some((a) => a.kind === "cleaning") && (
                <div className="cs-notice__box is-clean">
                  <h4>清潔</h4>
                  {today.filter((a) => a.kind === "cleaning").map((a) => (
                    <p key={a.id}><b>{h.taskById.get(a.task_id)?.name}</b>{h.staffById.get(a.staff_id)?.name}</p>
                  ))}
                </div>
              )}
            </div>
            {data.staff.some((s) => leaveOn(data.leaves, s.id, date)) && (
              <footer>
                今日請假：{data.staff.filter((s) => leaveOn(data.leaves, s.id, date)).map((s) => {
                  const l = leaveOn(data.leaves, s.id, date);
                  return `${s.name}${l.period === "整天" ? "" : `（${l.period}）`}`;
                }).join("、")}
              </footer>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ */

export default function CampTeacherWorkspace({ camp, section }) {
  const data = useCampStaffData(camp);
  const h = useMemo(() => buildHelpers(data), [data]);
  const [date, setDate] = useState("");

  useEffect(() => {
    if (!data.loading && data.dates?.length && !data.dates.includes(date)) setDate(data.dates[0]);
  }, [data.loading, data.dates, date]);

  if (data.loading) return <Skeleton lines={6} />;
  if (section !== "staff" && data.staff.length === 0) {
    return <EmptyState>先到「1. 工作人員」加入這次的老師</EmptyState>;
  }
  if (!date && section !== "staff") return <Skeleton lines={4} />;

  const props = { camp, data, h, date, setDate };
  if (section === "staff") return <StaffSection {...props} />;
  if (section === "schedule") return <ScheduleSection {...props} />;
  if (section === "leave") return <LeaveSection {...props} />;
  if (section === "special") return <SpecialSection {...props} />;
  if (section === "cleaning") return <CleaningSection {...props} />;
  if (section === "teacherExport") return <ExportSection {...props} />;
  return null;
}
