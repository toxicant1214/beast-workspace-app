import { useEffect, useMemo, useRef, useState } from "react";
import { toPng } from "html-to-image";

import { supabase } from "../../lib/supabase";
import { EmptyState, Skeleton, confirmDialog, toast } from "../ui/ui";
import "./camp-board.css";

const TASKS = ["跟團", "留守", "行政", "支援"];
const DEFAULT_DUTIES = ["開門", "關門", "一樓廁所", "二樓廁所", "中午收餐", "倒垃圾"];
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
      supabase.from("camp_classes").select("id, name, sort_order").eq("camp_id", id).order("sort_order"),
      supabase.from("camp_duties").select("*").eq("camp_id", id).order("sort_order").order("created_at"),
      supabase.from("camp_staff_days").select("*").eq("camp_id", id),
      supabase.from("camp_duty_days").select("*").eq("camp_id", id),
      supabase.from("camp_periods").select("id, name, start_date, end_date, sort_order").eq("camp_id", id).order("sort_order").order("start_date"),
      supabase.from("camp_period_dates").select("period_id, camp_date, day_type").eq("camp_id", id).order("camp_date"),
      supabase.from("teachers").select("id, chinese_name").eq("status", "active").order("chinese_name"),
    ]);
    const bad = r.slice(0, 7).find((x) => x.error);
    if (bad) {
      toast(`讀取失敗：${bad.error.message}`, "error");
      setS((p) => ({ ...p, loading: false }));
      return;
    }
    const [staff, classes, duties, days, dutyDays, periods, pdates, teachers] = r.map((x) => x.data || []);
    const dayType = {};
    const periodDates = {};
    for (const d of pdates) {
      if (d.day_type === "CLOSED") continue;
      dayType[d.camp_date] = d.day_type;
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
      dutyDays: Object.fromEntries(dutyDays.map((d) => [key(d.duty_id, d.camp_date), d])),
      tabs,
      dayType,
      teachers,
      defStart: hm(camp.staff_default_start) || "08:00",
      defEnd: hm(camp.staff_default_end) || "17:00",
    });
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camp.id]);

  const set = (fn) => setS((p) => ({ ...p, ...fn(p) }));
  return { ...s, reload: load, set };
}

/** 寫入老師某天的格子；value 為 null 代表清空 */
async function saveDays(camp, b, entries) {
  const upserts = [];
  const deletes = [];
  for (const { staffId, date, value } of entries) {
    if (!value) deletes.push({ staffId, date });
    else
      upserts.push({
        camp_id: camp.id,
        staff_id: staffId,
        camp_date: date,
        class_id: value.class_id || null,
        task: value.task || null,
        start_time: value.off === "全天" ? null : value.start_time || null,
        end_time: value.off === "全天" ? null : value.end_time || null,
        off: value.off || null,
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

async function saveDuty(camp, b, entries) {
  const ups = entries.filter((e) => e.staffId).map((e) => ({ camp_id: camp.id, duty_id: e.dutyId, camp_date: e.date, staff_id: e.staffId }));
  const dels = entries.filter((e) => !e.staffId);
  if (ups.length) {
    const { data, error } = await supabase.from("camp_duty_days").upsert(ups, { onConflict: "duty_id,camp_date" }).select();
    if (error) return toast(error.message, "error");
    b.set((p) => {
      const dutyDays = { ...p.dutyDays };
      for (const d of data) dutyDays[key(d.duty_id, d.camp_date)] = d;
      return { dutyDays };
    });
  }
  for (const e of dels) {
    const { error } = await supabase.from("camp_duty_days").delete().eq("duty_id", e.dutyId).eq("camp_date", e.date);
    if (error) return toast(error.message, "error");
  }
  if (dels.length) {
    b.set((p) => {
      const dutyDays = { ...p.dutyDays };
      for (const e of dels) delete dutyDays[key(e.dutyId, e.date)];
      return { dutyDays };
    });
  }
}

function helpers(b) {
  const className = Object.fromEntries((b.classes || []).map((c) => [c.id, c.name]));
  const staffName = Object.fromEntries((b.staff || []).map((x) => [x.id, x.name]));
  const day = (staffId, date) => b.days?.[key(staffId, date)] || null;
  const offAll = (staffId, date) => day(staffId, date)?.off === "全天";
  const label = (d) => (d?.class_id ? className[d.class_id] || "（已刪除的班）" : d?.task || "");
  const working = (date) => (b.staff || []).filter((x) => !offAll(x.id, date) && label(day(x.id, date)));
  /** 某人最常排的工作（取消請假時用來還原） */
  function usual(staffId, dates) {
    for (const d of dates) {
      const v = day(staffId, d);
      if (v && v.off !== "全天" && (v.class_id || v.task)) return { class_id: v.class_id, task: v.task, start_time: hm(v.start_time), end_time: hm(v.end_time) };
    }
    return null;
  }
  function problems(date) {
    const out = [];
    for (const c of b.classes || []) {
      if (!(b.staff || []).some((x) => !offAll(x.id, date) && day(x.id, date)?.class_id === c.id)) out.push(`${c.name}沒人`);
    }
    if (DAY_TYPE[b.dayType?.[date]]) {
      for (const t of ["跟團", "留守"]) if (!(b.staff || []).some((x) => day(x.id, date)?.task === t)) out.push(`沒排${t}`);
    }
    for (const du of b.duties || []) {
      const p = b.dutyDays?.[key(du.id, date)]?.staff_id;
      if (!p) out.push(`${du.name}沒人`);
      else if (offAll(p, date)) out.push(`${du.name}的人請假`);
    }
    return out;
  }
  return { className, staffName, day, offAll, label, working, usual, problems };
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
  const [what, setWhat] = useState(cur?.class_id ? `c:${cur.class_id}` : cur?.task ? `t:${cur.task}` : "");
  const [offAll, setOffAll] = useState(cur?.off === "全天");
  const [half, setHalf] = useState(cur?.off && cur.off !== "全天" ? cur.off : "");
  const [start, setStart] = useState(hm(cur?.start_time) || b.defStart);
  const [end, setEnd] = useState(hm(cur?.end_time) || b.defEnd);
  const [rest, setRest] = useState(false);

  function save() {
    let value;
    if (offAll) value = { off: "全天" };
    else {
      if (!what) return toast("請選擇做什麼", "error");
      value = {
        class_id: what.startsWith("c:") ? what.slice(2) : null,
        task: what.startsWith("t:") ? what.slice(2) : null,
        start_time: start,
        end_time: end,
        off: half || null,
      };
    }
    const targets = dates.filter((d) => d === date || (rest && d > date));
    onSave(targets.map((d) => ({ staffId: staff.id, date: d, value })));
  }

  return (
    <Sheet title={`${staff.name}・${md(date)}（${wd(date)}）`} sub={DAY_TYPE[b.dayType[date]] || "一般營隊日"} onClose={onClose}>
      <div className="cb-lab">做什麼</div>
      <div className="cb-opts">
        {b.classes.map((c) => (
          <button key={c.id} type="button" className={`cb-opt${!offAll && what === `c:${c.id}` ? " is-on" : ""}`} onClick={() => { setWhat(`c:${c.id}`); setOffAll(false); }}>{c.name}</button>
        ))}
        {TASKS.map((t) => (
          <button key={t} type="button" className={`cb-opt is-task${!offAll && what === `t:${t}` ? " is-on" : ""}`} onClick={() => { setWhat(`t:${t}`); setOffAll(false); }}>{t}</button>
        ))}
        <button type="button" className={`cb-opt is-off${offAll ? " is-on" : ""}`} onClick={() => setOffAll(!offAll)}>休假</button>
      </div>
      {!offAll && (
        <>
          <div className="cb-lab">時間</div>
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
      <label className="cb-chk"><input type="checkbox" checked={rest} onChange={(e) => setRest(e.target.checked)} /> 這個梯次之後每一天都照這樣排</label>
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
    if (!(await confirmDialog(`刪除職務「${d.name}」？`, { danger: true, okText: "刪除" }))) return;
    const { error } = await supabase.from("camp_duties").delete().eq("id", d.id);
    if (error) return toast(error.message, "error");
    b.reload();
  }
  async function saveTime(field, value) {
    const { error } = await supabase.from("camps").update({ [field]: value }).eq("id", camp.id);
    if (error) return toast(error.message, "error");
    b.set(() => (field === "staff_default_start" ? { defStart: value } : { defEnd: value }));
    toast("已儲存");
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
        <h3>每日職務（{b.duties.length} 項）</h3>
        <div className="cb-tags">
          {b.duties.map((d) => (
            <span key={d.id} className="cb-tag is-duty">{d.name}<button type="button" onClick={() => removeDuty(d)} aria-label="刪除">×</button></span>
          ))}
        </div>
        <div className="cb-row">
          <input value={dutyName} onChange={(e) => setDutyName(e.target.value)} placeholder="例：中午收餐" onKeyDown={(e) => isEnter(e) && addDuties([dutyName.trim()])} />
          <button type="button" className="cb-pri" onClick={() => addDuties([dutyName.trim()])}>新增職務</button>
        </div>
        {b.duties.length === 0 && (
          <button type="button" className="cb-sec cb-mt" onClick={() => addDuties(DEFAULT_DUTIES)}>一次加入常用職務：{DEFAULT_DUTIES.join("、")}</button>
        )}
      </section>

      <section className="cb-card">
        <h3>預設上班時間</h3>
        <p className="cb-mute">新排的格子會先帶入這個時間，例外再個別改。</p>
        <div className="cb-times">
          <input type="time" defaultValue={b.defStart} onBlur={(e) => e.target.value !== b.defStart && saveTime("staff_default_start", e.target.value)} /> 到
          <input type="time" defaultValue={b.defEnd} onBlur={(e) => e.target.value !== b.defEnd && saveTime("staff_default_end", e.target.value)} />
        </div>
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 排班大表                                                              */
/* ------------------------------------------------------------------ */

function BoardSection({ camp, b, h, tab, setTab }) {
  const [leaveMode, setLeaveMode] = useState(false);
  const [sheet, setSheet] = useState(null);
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
    const base = cur && cur.off !== "全天" && (cur.class_id || cur.task) ? { class_id: cur.class_id, task: cur.task, start_time: hm(cur.start_time), end_time: hm(cur.end_time) } : h.usual(staff.id, dates);
    let value;
    if (!kind) value = base;
    else if (kind === "全天") value = { off: "全天" };
    else value = { ...(base || {}), start_time: kind === "上午" ? "13:00" : base?.start_time || b.defStart, end_time: kind === "下午" ? "12:00" : base?.end_time || b.defEnd, off: kind };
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
  async function copyRow(staff) {
    const first = h.day(staff.id, dates[0]);
    if (!first) return toast(`先排好 ${md(dates[0])} 這格`, "error");
    if (!(await confirmDialog(`把 ${staff.name} 在 ${md(dates[0])} 的安排套用到這個梯次每一天？已經排的會被覆蓋。`, { okText: "套用" }))) return;
    const value = { class_id: first.class_id, task: first.task, start_time: hm(first.start_time), end_time: hm(first.end_time), off: first.off };
    await saveDays(camp, b, dates.slice(1).map((d) => ({ staffId: staff.id, date: d, value })));
  }
  async function copyDuty(duty) {
    const first = b.dutyDays[key(duty.id, dates[0])]?.staff_id;
    if (!first) return toast(`先排好 ${md(dates[0])} 這格`, "error");
    await saveDuty(camp, b, dates.slice(1).map((d) => ({ dutyId: duty.id, date: d, staffId: first })));
  }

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
        <span className="cb-mute">{leaveMode ? "點格子＝整天休假，再點一次取消；按右鍵或長按可選上午／下午" : "點老師的格子安排工作；點下面職務的格子選人"}</span>
      </div>

      <div className="cb-sheetWrap">
        <table className="cb-grid">
          <thead>
            <tr>
              <th className="cb-name">工作人員</th>
              {dates.map((d) => (
                <th key={d}>{md(d)}<small>週{wd(d)}</small>{DAY_TYPE[b.dayType[d]] && <em>{DAY_TYPE[b.dayType[d]]}</em>}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {b.staff.map((x) => {
              const offs = dates.filter((d) => h.offAll(x.id, d)).length;
              return (
                <tr key={x.id}>
                  <th className="cb-name">
                    {x.name}
                    <small>上班 {dates.length - offs} 天{offs ? `・休 ${offs}` : ""}</small>
                    <div className="cb-rowtools">
                      {leaveMode ? (
                        <button type="button" onClick={() => allOff(x)}>{dates.every((d) => h.offAll(x.id, d)) ? "取消整梯請假" : "整梯請假"}</button>
                      ) : (
                        <button type="button" onClick={() => copyRow(x)}>第一天套用全部</button>
                      )}
                    </div>
                  </th>
                  {dates.map((d) => {
                    const v = h.day(x.id, d);
                    const myDuty = b.duties.filter((du) => b.dutyDays[key(du.id, d)]?.staff_id === x.id).map((du) => du.name);
                    const handlers = {
                      onClick: () => (leaveMode ? toggleLeave(x, d) : setSheet({ type: "work", staff: x, date: d })),
                      onContextMenu: (e) => { if (leaveMode) { e.preventDefault(); setSheet({ type: "half", staff: x, date: d }); } },
                      onTouchStart: () => { if (leaveMode) press.current = setTimeout(() => { press.current = "fired"; setSheet({ type: "half", staff: x, date: d }); }, 500); },
                      onTouchEnd: (e) => { if (press.current === "fired") { e.preventDefault(); } else clearTimeout(press.current); press.current = null; },
                    };
                    if (v?.off === "全天") return <td key={d}><button type="button" className="cb-cell is-off" {...handlers}><b>休</b></button></td>;
                    const text = h.label(v);
                    if (!text) return <td key={d}><button type="button" className="cb-cell is-empty" {...handlers}>＋</button></td>;
                    return (
                      <td key={d}>
                        <button type="button" className={`cb-cell${v.task ? " is-task" : ""}${v.off ? " is-half" : ""}`} {...handlers}>
                          {v.off && <small className="cb-red">{v.off}休</small>}
                          <b>{text}</b>
                          <small>{hm(v.start_time)}–{hm(v.end_time)}</small>
                          {myDuty.length > 0 && <span className="cb-dutyTag">{myDuty.join("・")}</span>}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
            {b.duties.length > 0 && (
              <tr className="cb-sep"><th className="cb-name" colSpan={dates.length + 1}>每日職務</th></tr>
            )}
            {b.duties.map((du) => (
              <tr key={du.id} className="cb-dutyRow">
                <th className="cb-name">
                  {du.name}
                  <div className="cb-rowtools"><button type="button" onClick={() => copyDuty(du)}>第一天套用全部</button></div>
                </th>
                {dates.map((d) => {
                  const p = b.dutyDays[key(du.id, d)]?.staff_id;
                  const bad = p && h.offAll(p, d);
                  return (
                    <td key={d}>
                      <button type="button" className={`cb-cell${!p ? " is-miss" : bad ? " is-bad" : ""}`} onClick={() => setSheet({ type: "duty", duty: du, date: d })}>
                        {p ? `${h.staffName[p] || "?"}${bad ? "（請假）" : ""}` : "沒人"}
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
                return <td key={d} className={p.length ? "" : "is-ok"}>{p.length ? p.map((t) => <div key={t}>{t}</div>) : "✓ 完整"}</td>;
              })}
            </tr>
          </tbody>
        </table>
      </div>

      {sheet?.type === "work" && (
        <WorkSheet b={b} h={h} staff={sheet.staff} date={sheet.date} dates={dates} onClose={() => setSheet(null)}
          onSave={async (entries) => { await saveDays(camp, b, entries); setSheet(null); }} />
      )}
      {sheet?.type === "duty" && (
        <PickSheet title={`${sheet.duty.name}・${md(sheet.date)}（${wd(sheet.date)}）`} list={h.working(sheet.date)} onClose={() => setSheet(null)}
          onPick={async (id) => { await saveDuty(camp, b, [{ dutyId: sheet.duty.id, date: sheet.date, staffId: id }]); setSheet(null); }} />
      )}
      {sheet?.type === "half" && (
        <HalfSheet staff={sheet.staff} date={sheet.date} onClose={() => setSheet(null)} onPick={(k) => setHalf(sheet.staff, sheet.date, k)} />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 每日檢查                                                              */
/* ------------------------------------------------------------------ */

function CheckSection({ camp, b, h, tab, setTab }) {
  const [date, setDate] = useState(tab.dates[0]);
  const [pick, setPick] = useState(null);
  const boardRef = useRef(null);
  useEffect(() => {
    if (!tab.dates.includes(date)) setDate(tab.dates[0]);
  }, [tab, date]);
  if (!date) return null;

  const offList = b.staff.filter((x) => h.day(x.id, date)?.off);
  const tasks = b.staff.filter((x) => !h.offAll(x.id, date) && h.day(x.id, date)?.task);
  const needT = DAY_TYPE[b.dayType[date]] ? ["跟團", "留守"].filter((t) => !tasks.some((x) => h.day(x.id, date).task === t)) : [];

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
            <small>週{wd(d)}{DAY_TYPE[b.dayType[d]] ? `・${DAY_TYPE[b.dayType[d]]}` : ""}</small>
            {h.problems(d).length > 0 && <i />}
          </button>
        ))}
      </div>

      <div ref={boardRef} className="cb-notice">
        <header>
          <img src="/beast-logo.png" alt="" />
          <div>
            <h2>{md(date)}（{wd(date)}）工作分配</h2>
            <p>{camp.name}・{DAY_TYPE[b.dayType[date]] || "一般營隊日"}</p>
          </div>
        </header>
        <div className="cb-cards">
          {b.classes.map((c) => {
            const who = b.staff.filter((x) => !h.offAll(x.id, date) && h.day(x.id, date)?.class_id === c.id);
            return (
              <div key={c.id} className={`cb-ccard${who.length ? "" : " is-miss"}`}>
                <h4>{c.name}</h4>
                {who.length === 0 && <p className="cb-red">還沒人帶</p>}
                {who.map((x) => {
                  const v = h.day(x.id, date);
                  return <p key={x.id}><b>{x.name}</b><span>{v.off ? `${v.off}休・` : ""}{hm(v.start_time)}–{hm(v.end_time)}</span></p>;
                })}
                <button type="button" className="cb-add" data-noexport="1" onClick={() => setPick(c)}>＋ 安排老師</button>
              </div>
            );
          })}
          {(tasks.length > 0 || needT.length > 0) && (
            <div className={`cb-ccard${needT.length ? " is-miss" : ""}`}>
              <h4>任務</h4>
              {tasks.map((x) => <p key={x.id}><b>{h.day(x.id, date).task}</b><span>{x.name}</span></p>)}
              {needT.map((t) => <p key={t} className="cb-red">還沒排{t}</p>)}
            </div>
          )}
          {b.duties.length > 0 && (
            <div className={`cb-ccard${b.duties.some((du) => { const p = b.dutyDays[key(du.id, date)]?.staff_id; return !p || h.offAll(p, date); }) ? " is-miss" : ""}`}>
              <h4>每日職務</h4>
              {b.duties.map((du) => {
                const p = b.dutyDays[key(du.id, date)]?.staff_id;
                const bad = !p || h.offAll(p, date);
                return <p key={du.id} className={bad ? "cb-red" : ""}><b>{du.name}</b><span>{p ? `${h.staffName[p]}${h.offAll(p, date) ? "（請假）" : ""}` : "沒人"}</span></p>;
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
              await saveDays(camp, b, [{ staffId: id, date, value: { class_id: pick.id, task: null, start_time: hm(cur?.start_time) || b.defStart, end_time: hm(cur?.end_time) || b.defEnd, off: cur?.off || null } }]);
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
  return null;
}
