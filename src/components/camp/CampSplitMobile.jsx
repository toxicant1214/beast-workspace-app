import { useEffect, useMemo, useState } from "react";
import { supabase } from "../../lib/supabase";
import "./camp-split-mobile.css";

/* 手機：只看安親／美語分班（不能編輯），時段打結標 ⚠ */

const SLOTS = { 1: "第一節 13:30–15:00", 2: "第二節 15:10–16:40" };
const GRADE_NUM = { K: 0, G1: 1, G2: 2, G3: 3, G4: 4, G5: 5, G6: 6 };
const GRADE_LABEL = { K: "幼", G1: "一", G2: "二", G3: "三", G4: "四", G5: "五", G6: "六" };
const label = (n) => (/^[A-Za-z0-9]{1,2}$/.test(n || "") ? `${n} 班` : n);

export default function CampSplitMobile({ camp, onBack }) {
  const [periods, setPeriods] = useState([]);
  const [periodId, setPeriodId] = useState("");
  const [track, setTrack] = useState("CARE");
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState(null);

  useEffect(() => {
    supabase
      .from("camp_periods")
      .select("id, name, start_date")
      .eq("camp_id", camp.id)
      .order("sort_order")
      .order("start_date")
      .then(({ data: d, error }) => {
        if (error) return setErr(error.message);
        setPeriods(d || []);
        setPeriodId(d?.[0]?.id || "");
      });
  }, [camp.id]);

  useEffect(() => {
    if (!periodId) return;
    let alive = true;
    setData(null);
    Promise.all([
      supabase.rpc("camp_split_students", { p_camp_id: camp.id }),
      supabase.from("camp_classes").select("id, name, sort_order, slot, track").eq("camp_id", camp.id).eq("period_id", periodId).order("sort_order").order("name"),
      supabase.from("camp_class_students").select("class_id, student_id, track").eq("camp_id", camp.id).eq("period_id", periodId),
    ]).then(([stu, cls, asg]) => {
      if (!alive) return;
      const bad = [stu, cls, asg].find((x) => x.error);
      if (bad) return setErr(bad.error.message);
      setData({ students: stu.data || [], classes: cls.data || [], asg: asg.data || [] });
    });
    return () => {
      alive = false;
    };
  }, [camp.id, periodId]);

  const view = useMemo(() => {
    if (!data) return null;
    const byId = Object.fromEntries(data.classes.map((c) => [c.id, c]));
    const stu = Object.fromEntries(data.students.map((s) => [s.id, s]));
    const of = { CARE: {}, ENGLISH: {} };
    for (const a of data.asg) if (byId[a.class_id]) of[a.track][a.student_id] = byId[a.class_id];
    const other = track === "CARE" ? "ENGLISH" : "CARE";
    const clash = (sid) => {
      const a = of.CARE[sid];
      const b = of.ENGLISH[sid];
      return a?.slot && b?.slot && a.slot === b.slot;
    };
    const classes = data.classes
      .filter((c) => c.track === track)
      .map((c) => {
        const kids = data.asg
          .filter((a) => a.class_id === c.id && stu[a.student_id])
          .map((a) => ({ ...stu[a.student_id], clash: clash(a.student_id), other: of[other][a.student_id] }))
          .sort((x, y) => (GRADE_NUM[x.grade] ?? 99) - (GRADE_NUM[y.grade] ?? 99) || x.chinese_name.localeCompare(y.chinese_name, "zh-Hant"));
        return { ...c, kids, clashN: kids.filter((k) => k.clash).length };
      });
    const total = new Set(data.asg.filter((a) => clash(a.student_id)).map((a) => a.student_id)).size;
    return { classes, total };
  }, [data, track]);

  return (
    <div className="csm">
      <header className="csm-top">
        <button type="button" className="csm-back" onClick={onBack}>‹</button>
        <div>
          <strong>{camp.name}</strong>
          <small>營隊編班（只能看）</small>
        </div>
      </header>

      {periods.length > 1 && (
        <select className="csm-period" value={periodId} onChange={(e) => setPeriodId(e.target.value)}>
          {periods.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      )}

      <div className="csm-seg">
        {[["CARE", "安親分班"], ["ENGLISH", "美語分班"]].map(([k, l]) => (
          <button key={k} type="button" className={track === k ? "is-on" : ""} onClick={() => setTrack(k)}>{l}</button>
        ))}
      </div>

      {err && <div className="csm-err">讀取失敗：{err}</div>}
      {!view && !err && <div className="csm-loading">讀取中…</div>}

      {view && (
        <>
          {view.total > 0 && <div className="csm-clash">⚠ {view.total} 位孩子時段打結</div>}
          {!view.classes.length && <div className="csm-loading">還沒有分班</div>}
          {view.classes.map((c) => (
            <section key={c.id} className="csm-cls">
              <button type="button" className="csm-head" onClick={() => setOpen(open === c.id ? null : c.id)}>
                <strong>{label(c.name)}</strong>
                <span className="csm-slot">{c.slot ? SLOTS[c.slot] : "還沒選節次"}</span>
                <span className="csm-n">
                  {c.kids.length} 人{c.clashN ? <b> ⚠ {c.clashN}</b> : null}
                </span>
              </button>
              {open === c.id && (
                <div className="csm-kids">
                  {c.kids.map((k) => (
                    <div key={k.id} className={`csm-kid${k.clash ? " is-clash" : ""}`}>
                      <i>{GRADE_LABEL[k.grade] || "？"}</i>
                      <span>{k.chinese_name}</span>
                      {k.clash && (
                        <small>
                          ⚠ 跟{track === "CARE" ? "美語" : "安親"}「{k.other?.name}」同一節
                        </small>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          ))}
        </>
      )}
    </div>
  );
}
