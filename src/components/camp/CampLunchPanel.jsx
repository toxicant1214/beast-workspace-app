// 營隊午餐：每天幾份（葷／素）、名單，素食在這裡標（整個營隊固定）
import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { supabase } from "../../lib/supabase";
import { toast } from "../ui/ui";
import "./camp-lunch.css";

const ABSENT = new Set(["ABSENT", "LEAVE", "CANCELLED", "請假", "缺席", "取消"]);
const WD = "日一二三四五六";
const md = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const wd = (d) => WD[new Date(`${d}T12:00:00`).getDay()];

export default function CampLunchPanel({ camp }) {
  const [data, setData] = useState(null);
  const [day, setDay] = useState(null);
  const [busyId, setBusyId] = useState(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const [dates, pdates, recs, stu, cls, asg] = await Promise.all([
        supabase.from("camp_dates").select("id, camp_date, day_type").eq("camp_id", camp.id).order("camp_date"),
        supabase.from("camp_period_dates").select("camp_date, day_type, period_id").eq("camp_id", camp.id),
        supabase.from("camp_student_daily_records").select("camp_date_id, student_id, attendance_status, meal").eq("camp_id", camp.id),
        supabase.from("camp_students").select("id, chinese_name, grade, vegetarian").eq("camp_id", camp.id),
        supabase.from("camp_classes").select("id, name, sort_order, period_id").eq("camp_id", camp.id).eq("track", "CARE"),
        supabase.from("camp_class_students").select("class_id, student_id, period_id").eq("camp_id", camp.id).eq("track", "CARE"),
      ]);
      if (!alive) return;
      const bad = [dates, pdates, recs, stu, cls, asg].find((x) => x.error);
      if (bad) return toast(`讀取失敗：${bad.error.message}`, "error");
      const days = (dates.data || []).filter((d) => d.day_type !== "CLOSED");
      const outing = new Set((pdates.data || []).filter((d) => d.day_type === "FIELD_TRIP" || d.day_type === "OVERNIGHT").map((d) => String(d.camp_date)));
      const dayPeriods = {};
      for (const r of pdates.data || []) (dayPeriods[String(r.camp_date)] ||= new Set()).add(r.period_id);
      const classById = Object.fromEntries((cls.data || []).map((c) => [c.id, c]));
      const byPeriod = {};
      for (const a of asg.data || []) if (classById[a.class_id]) (byPeriod[a.period_id] ||= {})[a.student_id] = classById[a.class_id];
      const dayKey = Object.fromEntries(days.map((d) => [d.id, d.camp_date]));
      const lunch = {}; // day -> [sid]
      for (const r of recs.data || []) {
        const d = dayKey[r.camp_date_id];
        if (!d || !r.meal || ABSENT.has(r.attendance_status || "NORMAL")) continue;
        (lunch[d] ||= []).push(r.student_id);
      }
      const students = Object.fromEntries((stu.data || []).map((s) => [s.id, s]));
      setData({ days: days.map((d) => d.camp_date), outing, dayPeriods, byPeriod, lunch, students });
      setDay((cur) => cur || days.find((d) => d.camp_date >= new Date().toISOString().slice(0, 10))?.camp_date || days[0]?.camp_date || null);
    })();
    return () => {
      alive = false;
    };
  }, [camp.id]);

  const classOf = (sid, d) => {
    for (const pid of data.dayPeriods[d] || []) {
      const c = data.byPeriod[pid]?.[sid];
      if (c) return c;
    }
    return null;
  };

  const summary = useMemo(() => {
    if (!data) return {};
    const out = {};
    for (const d of data.days) {
      const ids = data.lunch[d] || [];
      const veg = ids.filter((id) => data.students[id]?.vegetarian).length;
      out[d] = { total: ids.length, veg, meat: ids.length - veg };
    }
    return out;
  }, [data]);

  const groups = useMemo(() => {
    if (!data || !day) return [];
    const g = {};
    for (const sid of data.lunch[day] || []) {
      const s = data.students[sid];
      if (!s) continue;
      const c = classOf(sid, day);
      const k = c ? c.id : "_none";
      (g[k] ||= { name: c ? `安親 ${c.name} 班` : "還沒分班", order: c ? c.sort_order ?? 0 : 999, kids: [] }).kids.push(s);
    }
    return Object.values(g)
      .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
      .map((x) => ({ ...x, kids: x.kids.sort((a, b) => a.chinese_name.localeCompare(b.chinese_name, "zh-Hant")) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, day]);

  async function toggleVeg(s) {
    setBusyId(s.id);
    const next = !s.vegetarian;
    const r = await supabase.from("camp_students").update({ vegetarian: next }).eq("id", s.id);
    setBusyId(null);
    if (r.error) return toast(`改不了：${r.error.message}`, "error");
    setData((x) => ({ ...x, students: { ...x.students, [s.id]: { ...s, vegetarian: next } } }));
    toast(`${s.chinese_name} 改成${next ? "素食" : "葷食"}（每天都一樣）`, "success");
  }

  function download() {
    const rows = [["日期", "星期", "葷", "素", "合計", "素食名單"]];
    for (const d of data.days) {
      const x = summary[d];
      const vegNames = (data.lunch[d] || []).map((id) => data.students[id]).filter((s) => s?.vegetarian).map((s) => s.chinese_name);
      rows.push([md(d), wd(d) + (data.outing.has(d) ? "（戶外教學）" : ""), x.meat, x.veg, x.total, vegNames.join("、")]);
    }
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws["!cols"] = [{ wch: 8 }, { wch: 14 }, { wch: 6 }, { wch: 6 }, { wch: 6 }, { wch: 40 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "便當訂單");
    XLSX.writeFile(wb, `${camp.name}_便當訂單.xlsx`);
  }

  if (!data) return <div className="cl-loading">讀取中…</div>;
  const cur = summary[day] || { total: 0, veg: 0, meat: 0 };

  return (
    <div className="cl">
      <div className="cl-head">
        <div>
          <h2>🍱 午餐</h2>
          <p>點日期看名單；點孩子切換葷／素（素食整個營隊固定，改一次每天都跟著變）</p>
        </div>
        <button type="button" className="cl-btn" onClick={download}>⬇ 下載便當訂單</button>
      </div>

      <div className="cl-days">
        {data.days.map((d) => {
          const x = summary[d];
          return (
            <button key={d} type="button" className={`cl-day${d === day ? " is-on" : ""}`} onClick={() => setDay(d)}>
              <small>{md(d)}（{wd(d)}）</small>
              <b>{x.total}</b>
              <span>
                <em className="is-meat">葷 {x.meat}</em>
                <em className="is-veg">素 {x.veg}</em>
                {data.outing.has(d) && <em className="is-out">戶外</em>}
              </span>
            </button>
          );
        })}
      </div>

      {day && (
        <div className="cl-card">
          <div className="cl-cardHead">
            <b>{md(day)}（{wd(day)}）午餐名單</b>
            <em className="is-meat">葷 {cur.meat}</em>
            <em className="is-veg">素 {cur.veg}</em>
          </div>
          {groups.length === 0 && <p className="cl-hint">這天沒有人吃午餐</p>}
          {groups.map((g) => (
            <div key={g.name} className="cl-group">
              <h4>{g.name}（{g.kids.length}）</h4>
              <div className="cl-kids">
                {g.kids.map((s) => (
                  <button key={s.id} type="button" disabled={busyId === s.id} className={`cl-kid${s.vegetarian ? " is-veg" : ""}`} onClick={() => toggleVeg(s)} title="點一下切換葷／素">
                    {s.vegetarian && "🥬 "}
                    {s.chinese_name}
                  </button>
                ))}
              </div>
            </div>
          ))}
          <p className="cl-hint">只上上午／只上下午不含餐的孩子不會列出；請假的會自動扣掉。</p>
        </div>
      )}
    </div>
  );
}
