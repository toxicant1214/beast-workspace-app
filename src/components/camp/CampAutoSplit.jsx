import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";
import { confirmDialog, toast } from "../ui/ui";
import "./camp-auto-split.css";

/* =========================================================
   營隊自動分班建議
   - 以年級為主，一班最多兩個相鄰年級（最高年級那班可放三個年級）
   - 讓每一天、每一班的「座位數」盡量一樣
     座位 = max(上午在班, 下午在班) + 只上美語
     （只上上午、只上下午的孩子同一班可共用座位）
   - 戶外教學、兩天一夜的日子大家一起出門，不拿來平衡
   ========================================================= */

const GRADE_NUM = { K: 0, G1: 1, G2: 2, G3: 3, G4: 4, G5: 5, G6: 6, GRADUATED: 7 };
const GRADE_LABEL = { K: "幼", G1: "一", G2: "二", G3: "三", G4: "四", G5: "五", G6: "六", GRADUATED: "畢", OTHER: "？" };
const md = (d) => {
  const [, m, x] = d.split("-");
  return `${Number(m)}/${Number(x)}`;
};
const W = "日一二三四五六";
const wd = (d) => {
  const [y, m, x] = d.split("-").map(Number);
  return W[new Date(y, m - 1, x).getDay()];
};

function codeOf(r) {
  if (!r || String(r.attendance_status).toUpperCase() === "ABSENT") return ".";
  if (r.morning && r.afternoon) return "F";
  if (r.morning) return "A";
  if (r.afternoon) return "P";
  return "E";
}

/** 一個班某一天要幾個座位 */
function seatOf(c) {
  return Math.max(c.F + c.A, c.F + c.P) + c.E;
}

/* ---------- 排班演算法 ---------- */
function makeSolver(students, nDays, balanceDays, K, allowThreeTop) {
  const n = students.length;
  const grades = students.map((s) => s.g);
  const known = grades.filter((g) => g != null);
  const topGrade = known.length ? Math.max(...known) : null;

  function emptyCounts() {
    return Array.from({ length: K }, () => Array.from({ length: nDays }, () => ({ F: 0, A: 0, P: 0, E: 0 })));
  }
  function addTo(counts, k, i, sign) {
    const codes = students[i].codes;
    for (let d = 0; d < nDays; d++) {
      const c = codes[d];
      if (c !== ".") counts[k][d][c] += sign;
    }
  }
  function cost(counts) {
    let total = 0;
    for (const d of balanceDays) {
      let mx = -1, mn = 1e9, sum = 0;
      const col = [];
      for (let k = 0; k < K; k++) {
        const v = seatOf(counts[k][d]);
        col.push(v);
        sum += v;
        if (v > mx) mx = v;
        if (v < mn) mn = v;
      }
      const avg = sum / K;
      total += (mx - mn) * (mx - mn) * 10;
      for (const v of col) total += (v - avg) * (v - avg);
    }
    return total;
  }
  function valid(assign) {
    const lo = Array(K).fill(99), hi = Array(K).fill(-1), cnt = Array(K).fill(0);
    for (let i = 0; i < n; i++) {
      const k = assign[i];
      cnt[k]++;
      const g = grades[i];
      if (g == null) continue;
      if (g < lo[k]) lo[k] = g;
      if (g > hi[k]) hi[k] = g;
    }
    let prevHi = -1;
    for (let k = 0; k < K; k++) {
      if (!cnt[k]) return false;
      if (hi[k] < 0) continue;
      const span = hi[k] - lo[k];
      const maxSpan = allowThreeTop && hi[k] === topGrade ? 2 : 1;
      if (span > maxSpan) return false;
      if (lo[k] < prevHi) return false;
      prevHi = hi[k];
    }
    return true;
  }
  function solve(seed) {
    let s = seed * 9301 + 49297;
    const rand = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    // 同年級內打亂後，依年級排好切成 K 段
    const order = [...Array(n).keys()].sort((a, b) => {
      const ga = grades[a] ?? 99, gb = grades[b] ?? 99;
      return ga - gb || rand() - 0.5;
    });
    const assign = Array(n).fill(0);
    const per = n / K;
    const jitter = seed === 0 ? 0 : per * 0.35;
    const cuts = Array.from({ length: K - 1 }, (_, i) => Math.round(per * (i + 1) + (rand() - 0.5) * 2 * jitter));
    let k = 0;
    order.forEach((i, pos) => {
      while (k < K - 1 && pos >= cuts[k]) k++;
      assign[i] = k;
    });
    if (!valid(assign)) return null;
    const counts = emptyCounts();
    for (let i = 0; i < n; i++) addTo(counts, assign[i], i, 1);
    let c = cost(counts);
    let improved = true;
    let guard = 0;
    while (improved && guard++ < 60) {
      improved = false;
      for (let i = 0; i < n; i++) {
        for (const nk of [assign[i] - 1, assign[i] + 1]) {
          if (nk < 0 || nk >= K) continue;
          const old = assign[i];
          assign[i] = nk;
          if (valid(assign)) {
            addTo(counts, old, i, -1);
            addTo(counts, nk, i, 1);
            const c2 = cost(counts);
            if (c2 < c) {
              c = c2;
              improved = true;
              break;
            }
            addTo(counts, nk, i, -1);
            addTo(counts, old, i, 1);
          }
          assign[i] = old;
        }
      }
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          const a = assign[i], b = assign[j];
          if (Math.abs(a - b) !== 1) continue;
          assign[i] = b;
          assign[j] = a;
          if (valid(assign)) {
            addTo(counts, a, i, -1); addTo(counts, b, i, 1);
            addTo(counts, b, j, -1); addTo(counts, a, j, 1);
            const c2 = cost(counts);
            if (c2 < c) {
              c = c2;
              improved = true;
              continue;
            }
            addTo(counts, b, i, -1); addTo(counts, a, i, 1);
            addTo(counts, a, j, -1); addTo(counts, b, j, 1);
          }
          assign[i] = a;
          assign[j] = b;
        }
      }
    }
    return { cost: c, assign: assign.slice() };
  }
  function best(startSeed, tries = 40) {
    let out = null;
    for (let t = 0; t < tries; t++) {
      const r = solve(startSeed + t);
      if (r && (!out || r.cost < out.cost)) out = r;
    }
    return out;
  }
  return { best };
}

/* ---------- 畫面 ---------- */
export default function CampAutoSplit({ camp, periodId, classes, onClose, onSaved }) {
  const [data, setData] = useState(null);
  const [assign, setAssign] = useState(null); // studentId -> class index
  const [allowThree, setAllowThree] = useState(true);
  const [seed, setSeed] = useState(0);
  const [busy, setBusy] = useState(false);
  const [dragId, setDragId] = useState(null);
  const [moving, setMoving] = useState(null);
  const K = classes.length;
  const tableRef = useRef(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const [stu, dates, recs] = await Promise.all([
        supabase.from("camp_students").select("id, chinese_name, english_name, grade").eq("camp_id", camp.id),
        supabase.from("camp_period_dates").select("camp_date, day_type").eq("camp_id", camp.id).eq("period_id", periodId).order("camp_date"),
        supabase
          .from("camp_student_daily_records")
          .select("student_id, attendance_status, morning, afternoon, camp_dates ( camp_date )")
          .eq("camp_id", camp.id),
      ]);
      if (!alive) return;
      const bad = [stu, dates, recs].find((x) => x.error);
      if (bad) {
        toast(`讀取失敗：${bad.error.message}`, "error");
        return;
      }
      const days = (dates.data || []).filter((d) => d.day_type !== "CLOSED").map((d) => d.camp_date);
      const outing = new Set((dates.data || []).filter((d) => d.day_type === "FIELD_TRIP" || d.day_type === "OVERNIGHT").map((d) => d.camp_date));
      const idx = Object.fromEntries(days.map((d, i) => [d, i]));
      const codes = {};
      for (const r of recs.data || []) {
        const d = r.camp_dates?.camp_date;
        if (idx[d] == null) continue;
        (codes[r.student_id] ||= Array(days.length).fill("."))[idx[d]] = codeOf(r);
      }
      const students = (stu.data || [])
        .filter((s) => codes[s.id] && codes[s.id].some((c) => c !== "."))
        .map((s) => ({
          id: s.id,
          name: s.chinese_name,
          en: s.english_name,
          grade: s.grade,
          g: GRADE_NUM[s.grade] ?? null,
          codes: codes[s.id],
        }))
        .sort((a, b) => (a.g ?? 99) - (b.g ?? 99) || a.name.localeCompare(b.name, "zh-Hant"));
      setData({ days, outing, students });
    })();
    return () => {
      alive = false;
    };
  }, [camp.id, periodId]);

  const balanceDays = useMemo(() => (data ? data.days.map((d, i) => (data.outing.has(d) ? -1 : i)).filter((i) => i >= 0) : []), [data]);

  function runSolver(nextSeed = seed) {
    if (!data || !K) return;
    setBusy(true);
    setTimeout(() => {
      const solver = makeSolver(data.students, data.days.length, balanceDays, K, allowThree);
      const r = solver.best(nextSeed * 40, 40);
      if (!r) {
        toast("這個條件排不出來，試試看打開「最高年級那班可以三個年級」", "error");
      } else {
        setAssign(Object.fromEntries(data.students.map((s, i) => [s.id, r.assign[i]])));
      }
      setBusy(false);
    }, 30);
  }

  useEffect(() => {
    if (data && !assign) runSolver(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const grid = useMemo(() => {
    if (!data || !assign) return null;
    const counts = Array.from({ length: K }, () => data.days.map(() => ({ F: 0, A: 0, P: 0, E: 0 })));
    const members = Array.from({ length: K }, () => []);
    for (const s of data.students) {
      const k = assign[s.id];
      if (k == null) continue;
      members[k].push(s);
      s.codes.forEach((c, d) => {
        if (c !== ".") counts[k][d][c]++;
      });
    }
    const seats = counts.map((row) => row.map(seatOf));
    const spread = data.days.map((_, d) => {
      const col = seats.map((r) => r[d]);
      return Math.max(...col) - Math.min(...col);
    });
    const avg = data.days.map((_, d) => seats.reduce((a, r) => a + r[d], 0) / K);
    const sum = (f) => data.days.map((_, d) => counts.reduce((a, row) => a + f(row[d]), 0));
    const totals = {
      am: sum((c) => c.F + c.A),
      pm: sum((c) => c.F + c.P),
      en: sum((c) => c.E),
      seat: data.days.map((_, d) => seats.reduce((a, r) => a + r[d], 0)),
    };
    return { members, seats, spread, avg, totals };
  }, [data, assign, K]);

  function moveTo(studentId, k) {
    setAssign((a) => ({ ...a, [studentId]: k }));
    setMoving(null);
  }

  async function save() {
    if (!grid) return;
    const ok = await confirmDialog(`照這個結果分班？這個梯次原本的分班會被取代（共 ${data.students.length} 位學生）。`, { okText: "儲存分班", title: "儲存自動分班" });
    if (!ok) return;
    setBusy(true);
    const del = await supabase.from("camp_class_students").delete().eq("camp_id", camp.id).eq("period_id", periodId);
    if (del.error) {
      setBusy(false);
      return toast(`儲存失敗：${del.error.message}`, "error");
    }
    const rows = data.students.map((s) => ({
      camp_id: camp.id,
      period_id: periodId,
      class_period_id: null,
      class_id: classes[assign[s.id]].id,
      student_id: s.id,
    }));
    for (let i = 0; i < rows.length; i += 200) {
      const ins = await supabase.from("camp_class_students").insert(rows.slice(i, i + 200));
      if (ins.error) {
        setBusy(false);
        return toast(`儲存失敗：${ins.error.message}`, "error");
      }
    }
    setBusy(false);
    toast("已儲存分班", "success");
    onSaved?.();
  }

  const gradeMix = (list) => {
    const m = {};
    for (const s of list) m[s.grade] = (m[s.grade] || 0) + 1;
    return Object.entries(m)
      .sort((a, b) => (GRADE_NUM[a[0]] ?? 99) - (GRADE_NUM[b[0]] ?? 99))
      .map(([g, c]) => `${GRADE_LABEL[g] || g}年級 ${c}`)
      .join("・");
  };

  return (
    <div className="cas-back" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="cas">
        <header className="cas-head">
          <div>
            <h2>自動分班建議</h2>
            <p>年級為主、可以混隔壁年級；讓每天每班的座位數盡量一樣。拖曳學生可以換班，下面的數字會即時更新。</p>
          </div>
          <button type="button" className="cas-x" onClick={onClose} disabled={busy}>×</button>
        </header>

        {!data || !grid ? (
          <div className="cas-loading">{busy || !data ? "排班中…" : "排不出來"}</div>
        ) : (
          <>
            <div className="cas-tools">
              <label className="cas-chk">
                <input type="checkbox" checked={allowThree} onChange={(e) => setAllowThree(e.target.checked)} />
                最高年級那班可以三個年級（人數少時）
              </label>
              <button type="button" className="cas-btn" disabled={busy} onClick={() => { const s = seed + 1; setSeed(s); runSolver(s); }}>
                {busy ? "排班中…" : "重新排一次"}
              </button>
              <button type="button" className="cas-btn is-pri" disabled={busy} onClick={save}>儲存分班</button>
            </div>

            <div className="cas-tableWrap" ref={tableRef}>
              <table className="cas-table">
                <thead>
                  <tr>
                    <th>每天座位</th>
                    {data.days.map((d) => (
                      <th key={d} className={data.outing.has(d) ? "is-out" : ""}>
                        {md(d)}<small>{data.outing.has(d) ? "戶外" : `週${wd(d)}`}</small>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {classes.map((c, k) => (
                    <tr key={c.id}>
                      <th>{c.name} 班</th>
                      {data.days.map((d, di) => {
                        const v = grid.seats[k][di];
                        const off = v - grid.avg[di];
                        const tone = data.outing.has(d) ? " is-out" : off >= 2 ? " is-high" : off <= -2 ? " is-low" : "";
                        return <td key={d} className={tone}>{v}</td>;
                      })}
                    </tr>
                  ))}
                  <tr className="cas-spread">
                    <th>最多差</th>
                    {data.days.map((d, di) => (
                      <td key={d} className={data.outing.has(d) ? "is-out" : grid.spread[di] <= 2 ? "is-ok" : "is-bad"}>
                        {data.outing.has(d) ? "—" : grid.spread[di]}
                      </td>
                    ))}
                  </tr>
                  {[
                    ["上午人數", "am"],
                    ["下午人數", "pm"],
                    ["只上美語", "en"],
                    ["座位合計", "seat"],
                  ].map(([label, key]) => (
                    <tr key={key} className={`cas-total${key === "am" ? " is-first" : ""}${key === "seat" ? " is-seat" : ""}`}>
                      <th>{label}</th>
                      {data.days.map((d, di) => (
                        <td key={d}>{grid.totals[key][di] || (key === "en" ? "" : 0)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="cas-cols" style={{ "--k": K }}>
              {classes.map((c, k) => (
                <section
                  key={c.id}
                  className={`cas-col${dragId ? " is-drop" : ""}`}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => dragId && moveTo(dragId, k)}
                >
                  <header>
                    <strong>{c.name} 班</strong>
                    <span>{grid.members[k].length} 人</span>
                  </header>
                  <small className="cas-mix">{gradeMix(grid.members[k])}</small>
                  <div className="cas-chips">
                    {grid.members[k].map((s) => {
                      const half = s.codes.some((x) => x === "A" || x === "P");
                      const eng = s.codes.some((x) => x === "E");
                      const nDays = s.codes.filter((x) => x !== ".").length;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          draggable
                          onDragStart={() => setDragId(s.id)}
                          onDragEnd={() => setDragId(null)}
                          onClick={() => setMoving(moving === s.id ? null : s.id)}
                          className={`cas-chip g-${s.grade}${moving === s.id ? " is-moving" : ""}`}
                          title={`${s.name}${s.en ? ` ${s.en}` : ""}・${nDays} 天${half ? "・有半天" : ""}${eng ? "・只上美語" : ""}`}
                        >
                          <i>{GRADE_LABEL[s.grade] || "？"}</i>
                          {s.name}
                          {half && <em>半</em>}
                          {eng && <em>英</em>}
                        </button>
                      );
                    })}
                  </div>
                  {moving && assign[moving] !== k && (
                    <button type="button" className="cas-here" onClick={() => moveTo(moving, k)}>移到這班</button>
                  )}
                </section>
              ))}
            </div>
            <p className="cas-note">
              座位＝上午、下午人數取多的那個，再加只上美語的人。標「半」的孩子有半天的日子，同一班的上午／下午可以共用座位。
              手機上可以點一下學生，再點「移到這班」。
            </p>
          </>
        )}
      </div>
    </div>
  );
}
