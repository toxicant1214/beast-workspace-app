import { Fragment, forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";
import { confirmDialog, toast } from "../ui/ui";
import "./camp-auto-split.css";
import { celebrate } from "../ui/Delight";

/* =========================================================
   營隊編班看板（安親分班／美語分班）
   - 以年級為主，一班最多兩個相鄰年級（最高年級那班可放三個年級）
   - 讓每一天、每一班的「座位數」盡量一樣
     座位 = max(上午在班, 下午在班)（只上美語的不排安親）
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
/** 美語：只算下午在班（全天、下午、只上美語） */
function pmOf(c) {
  return c.F + c.P + c.E;
}

/* ---------- 排班演算法 ---------- */
function makeSolver(students, nDays, balanceDays, K, allowThreeTop, seatFn = seatOf, caps = null) {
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
        const raw = seatFn(counts[k][d]);
        // 有教室容量：超過坐不下重罰；平均用「坐滿幾成」比
        let v = raw;
        if (caps) {
          const over = raw - caps[k];
          if (over > 0) total += over * over * 2000;
          v = (raw * 15) / caps[k];
        }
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
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const CODE_TEXT = { F: "全天", A: "上午", P: "下午", E: "英文", ".": "—" };
const TAG_CLASS = { 上: "t-am", 下: "t-pm", 上下: "t-ap", 英: "t-en" };
const SLOTS = { 1: { label: "第一節", time: "13:30–15:00" }, 2: { label: "第二節", time: "15:10–16:40" } };
const BIG_ROOM = 20;
const SMALL_ROOM = 15;
const MAX_BIG = 3;
const capOf = (c) => c?.capacity || SMALL_ROOM;

function halfTag(codes) {
  const a = codes.includes("A");
  const p = codes.includes("P");
  if (a && p) return "上下";
  if (a) return "上";
  if (p) return "下";
  if (codes.every((c) => c === "E" || c === ".")) return "英";
  return "";
}
const classLabel = (name) => (/^[A-Za-z0-9]{1,2}$/.test(name || "") ? `${name} 班` : name || "（未命名）");
let tempSeq = 0;
const newKey = () => `new-${++tempSeq}`;

function defaultClasses(track, careClasses) {
  if (track === "ENGLISH") {
    const base = careClasses?.length ? careClasses.map((c) => c.name) : LETTERS.slice(0, 5).split("");
    return base.map((n) => ({ key: newKey(), id: null, name: `美語 ${n}` }));
  }
  return LETTERS.slice(0, 5).split("").map((n) => ({ key: newKey(), id: null, name: n }));
}

function nextName(track, classes) {
  const used = new Set(classes.map((c) => c.name));
  for (const L of LETTERS) {
    const n = track === "ENGLISH" ? `美語 ${L}` : L;
    if (!used.has(n)) return n;
  }
  return `新班 ${classes.length + 1}`;
}

// 同一頁有安親、美語兩塊：Ctrl+Z 只作用在最後點過的那塊
let lastBoard = null;

const CampSplitBoard = forwardRef(function CampSplitBoard({ camp, periodId, track, onDirtyChange, onStateChange, otherLive, readOnly: readOnlyProp, canSkip, canGrade }, ref) {
  const isEn = track === "ENGLISH";
  const otherTrack = isEn ? "CARE" : "ENGLISH";
  const [dragCls, setDragCls] = useState(null);
  const [showTable, setShowTable] = useState(false);
  const [data, setData] = useState(null);
  const [st, setSt] = useState(null); // { classes:[{key,id,name}], assign:{sid:key|null} }
  const [saved, setSaved] = useState(null); // 已存版本（比對有沒有變更）
  const [savedIds, setSavedIds] = useState([]);
  const [hist, setHist] = useState([]);
  const [fut, setFut] = useState([]);
  const [allowThree, setAllowThree] = useState(true);
  const [seed, setSeed] = useState(0);
  const [busy, setBusy] = useState(false);
  const [dragId, setDragId] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [editKey, setEditKey] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  // 一次只能一個人編：lock = { mine, locked, holder_name, saved_at, saved_by, can_force }
  const [lock, setLock] = useState(null);
  const [saveState, setSaveState] = useState(null); // { kind: "saving"|"saved"|"error", at }
  const [kicked, setKicked] = useState(null); // 被別人接手時的提示
  const lockRef = useRef(null);
  lockRef.current = lock;
  const savingRef = useRef(false);
  const seenSavedRef = useRef(null);
  const readOnly = readOnlyProp || Boolean(lock?.locked);
  const lockCall = useCallback(
    async (action) => {
      const r = await supabase.rpc("camp_board_lock", { p_camp: camp.id, p_period: periodId, p_track: track, p_action: action });
      if (r.error) throw r.error;
      setLock(r.data);
      return r.data;
    },
    [camp.id, periodId, track]
  );

  const snap = (s) => (s ? JSON.stringify({ c: s.classes.map((c) => [c.id, c.name, c.slot ?? null, c.capacity ?? null]), a: s.assign }) : "");
  const dirty = !!st && snap(st) !== saved;
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    if (st) onStateChange?.(track, st);
  }, [st, track, onStateChange]);

  useEffect(() => {
    if (!dirty) return undefined;
    const h = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  /* ---------- 讀資料 ---------- */
  useEffect(() => {
    let alive = true;
    setData(null);
    setSt(null);
    setHist([]);
    setFut([]);
    setOpenId(null);
    (async () => {
      const [stu, dates, recs, cls, asg, careCls, careAsg] = await Promise.all([
        supabase.rpc("camp_split_students", { p_camp_id: camp.id }),
        supabase.from("camp_period_dates").select("camp_date, day_type").eq("camp_id", camp.id).eq("period_id", periodId).order("camp_date"),
        supabase.rpc("camp_split_attendance", { p_camp_id: camp.id }),
        supabase.from("camp_classes").select("id, name, sort_order, slot, capacity").eq("camp_id", camp.id).eq("period_id", periodId).eq("track", track).order("sort_order").order("name"),
        supabase.from("camp_class_students").select("class_id, student_id").eq("camp_id", camp.id).eq("period_id", periodId).eq("track", track),
        // 另一邊（美語看安親、安親看美語）：用來比對時段打結、復原成安親編班
        supabase.from("camp_classes").select("id, name, sort_order, slot").eq("camp_id", camp.id).eq("period_id", periodId).eq("track", otherTrack).order("sort_order").order("name"),
        supabase.from("camp_class_students").select("class_id, student_id").eq("camp_id", camp.id).eq("period_id", periodId).eq("track", otherTrack),
      ]);
      if (!alive) return;
      const bad = [stu, dates, recs, cls, asg, careCls, careAsg].find((x) => x.error);
      if (bad) {
        toast(`讀取失敗：${bad.error.message}`, "error");
        return;
      }
      const days = (dates.data || []).filter((d) => d.day_type !== "CLOSED").map((d) => d.camp_date);
      const outing = new Set((dates.data || []).filter((d) => d.day_type === "FIELD_TRIP" || d.day_type === "OVERNIGHT").map((d) => d.camp_date));
      const idx = Object.fromEntries(days.map((d, i) => [d, i]));
      const codes = {};
      for (const r of recs.data || []) {
        const d = r.camp_date;
        if (idx[d] == null) continue;
        if (isEn && outing.has(d)) continue; // 戶外教學那天不上美語
        (codes[r.student_id] ||= Array(days.length).fill("."))[idx[d]] = codeOf(r);
      }
      // 美語：下午有來的（全天、下午、只上美語）；安親：上午或下午有來的，每天都只上美語的不排
      const want = isEn ? (c) => c === "F" || c === "P" || c === "E" : (c) => c === "F" || c === "A" || c === "P";
      const all = (stu.data || [])
        .filter((s) => codes[s.id] && codes[s.id].some(want))
        .map((s) => ({
          skip: isEn && Boolean(s.skip_english),
          id: s.id,
          name: s.chinese_name,
          en: s.english_name,
          grade: s.grade,
          g: GRADE_NUM[s.grade] ?? null,
          codes: codes[s.id],
          tag: halfTag(codes[s.id]),
        }))
        .sort((a, b) => (a.g ?? 99) - (b.g ?? 99) || a.name.localeCompare(b.name, "zh-Hant"));
      // 不上美語的孩子：美語分班不排
      const students = all.filter((s) => !s.skip);
      const skipped = all.filter((s) => s.skip);
      const ids = new Set(students.map((s) => s.id));

      let classes = (cls.data || []).map((c) => ({ key: c.id, id: c.id, name: c.name, slot: c.slot ?? null, capacity: c.capacity ?? null }));
      const assign = Object.fromEntries(students.map((s) => [s.id, null]));
      for (const a of asg.data || []) if (ids.has(a.student_id) && classes.some((c) => c.key === a.class_id)) assign[a.student_id] = a.class_id;
      const savedState = { classes, assign: { ...assign } };

      let start = savedState;
      let needAuto = false;
      if (!classes.length) {
        classes = defaultClasses(track, careCls.data);
        const nextAssign = { ...assign };
        if (isEn && (careCls.data || []).length) {
          // 一開始照安親分班帶入
          const map = Object.fromEntries((careCls.data || []).map((c, i) => [c.id, classes[i]?.key]));
          for (const a of careAsg.data || []) if (ids.has(a.student_id) && map[a.class_id]) nextAssign[a.student_id] = map[a.class_id];
        }
        start = { classes, assign: nextAssign };
        needAuto = !Object.values(nextAssign).some(Boolean);
      } else if (!Object.values(assign).some(Boolean)) {
        needAuto = true;
      }
      setSaved(snap(savedState));
      setSavedIds(savedState.classes.map((c) => c.id));
      setData({ days, outing, students, skipped, other: { classes: careCls.data || [], asg: careAsg.data || [] } });
      setSt(start);
      if (needAuto && !isEn && !readOnly && students.length) setTimeout(() => autoArrange(start, 0, { days, outing, students }, true), 0);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camp.id, periodId, track, reloadKey]);

  /* ---------- 變更（可上一步） ---------- */
  function commit(next) {
    if (readOnly) return;
    const prev = st;
    setHist((h) => [...h.slice(-49), st]);
    setFut([]);
    setSt(next);
    if (!readOnlyProp && !lockRef.current?.mine) {
      lockCall("acquire")
        .then((l) => {
          if (!l.mine) {
            setSt(prev);
            setHist((h) => h.slice(0, -1));
            toast(`${l.holder_name || "其他人"}正在編輯${isEn ? "美語" : "安親"}分班，等他改完再改`, "error");
          }
        })
        .catch((e) => toast(`無法開始編輯：${e.message}`, "error"));
    }
  }
  function undo() {
    if (!hist.length || readOnly) return;
    setFut((f) => [st, ...f]);
    setSt(hist[hist.length - 1]);
    setHist((h) => h.slice(0, -1));
  }
  function redo() {
    if (!fut.length || readOnly) return;
    setHist((h) => [...h, st]);
    setSt(fut[0]);
    setFut((f) => f.slice(1));
  }
  useEffect(() => {
    const h = (e) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z") return;
      if (lastBoard && lastBoard !== track) return;
      if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "")) return;
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });

  const balanceDays = useMemo(() => (data ? data.days.map((d, i) => (data.outing.has(d) ? -1 : i)).filter((i) => i >= 0) : []), [data]);

  function autoArrange(base = st, nextSeed = seed, d = data, silentHistory = false) {
    if (!d || !base) return;
    const K = base.classes.length;
    if (K < 1) return toast("先加一個班", "error");
    setBusy(true);
    setTimeout(() => {
      const bd = d.days.map((x, i) => (d.outing.has(x) ? -1 : i)).filter((i) => i >= 0);
      const solver = makeSolver(d.students, d.days.length, bd, K, allowThree, isEn ? pmOf : seatOf, isEn ? null : base.classes.map(capOf));
      const r = K === 1 ? { assign: d.students.map(() => 0) } : solver.best(nextSeed * 40, 40);
      setBusy(false);
      if (!r) return toast("這個條件排不出來，試試看勾選「最高年級那班可以三個年級」或減一班", "error");
      const next = { classes: base.classes, assign: Object.fromEntries(d.students.map((s, i) => [s.id, base.classes[r.assign[i]].key])) };
      if (silentHistory) setSt(next);
      else commit(next);
    }, 30);
  }

  function moveTo(sid, key) {
    if (st.assign[sid] === key) return;
    commit({ ...st, assign: { ...st.assign, [sid]: key } });
    setOpenId(null);
  }
  function addClass() {
    commit({ ...st, classes: [...st.classes, { key: newKey(), id: null, name: nextName(track, st.classes) }] });
  }
  async function removeClass() {
    if (st.classes.length <= 1) return;
    const last = st.classes[st.classes.length - 1];
    if (last.id) {
      const ok = await confirmDialog(
        `減掉「${classLabel(last.name)}」？班上的孩子會回到未分班${isEn ? "" : "，排班大表上這班的老師安排也會一起刪除"}。`,
        { okText: "減一班", title: "減一班" }
      );
      if (!ok) return;
    }
    const assign = { ...st.assign };
    for (const k of Object.keys(assign)) if (assign[k] === last.key) assign[k] = null;
    commit({ classes: st.classes.slice(0, -1), assign });
  }
  async function setSkip(stu, on) {
    const ok = await confirmDialog(
      on ? `${stu.name} 不上美語？美語分班、美語點名都不會再排他。` : `${stu.name} 改回要上美語？他會先放在「未分班」。`,
      { okText: on ? "不上美語" : "改回來", title: "美語" }
    );
    if (!ok) return;
    const wasClean = !dirty;
    const r = await supabase.from("camp_students").update({ skip_english: on }).eq("id", stu.id);
    if (r.error) return toast(`改不了：${r.error.message}`, "error");
    if (on) {
      const d = await supabase.from("camp_class_students").delete().eq("student_id", stu.id).eq("track", "ENGLISH").eq("period_id", periodId);
      if (d.error) return toast(`改不了：${d.error.message}`, "error");
      setOpenId(null);
      setData((x) => ({ ...x, students: x.students.filter((y) => y.id !== stu.id), skipped: [...x.skipped, { ...stu, skip: true }] }));
      const { [stu.id]: _drop, ...rest } = st.assign;
      const next = { ...st, assign: rest };
      setSt(next);
      if (wasClean) setSaved(snap(next));
    } else {
      setData((x) => ({ ...x, skipped: x.skipped.filter((y) => y.id !== stu.id), students: [...x.students, { ...stu, skip: false }] }));
      const next = { ...st, assign: { ...st.assign, [stu.id]: null } };
      setSt(next);
      if (wasClean) setSaved(snap(next));
    }
    toast(on ? `${stu.name} 不上美語` : `${stu.name} 改回要上美語`, "success");
  }

  async function setGrade(stu, grade) {
    if (stu.grade === grade) return;
    const r = await supabase.from("camp_students").update({ grade_override: grade, grade }).eq("id", stu.id);
    if (r.error) return toast(`改不了：${r.error.message}`, "error");
    const fix = (x) => (x.id === stu.id ? { ...x, grade, g: GRADE_NUM[grade] ?? null } : x);
    setData((x) => ({ ...x, students: x.students.map(fix), skipped: x.skipped.map(fix) }));
    toast(`${stu.name} 改成${GRADE_LABEL[grade]}年級（安親、美語一起改）`, "success");
    window.dispatchEvent(new CustomEvent("camp-grade-changed", { detail: { id: stu.id, grade } }));
  }
  useEffect(() => {
    const h = (e) => {
      const { id, grade } = e.detail || {};
      setData((x) => (x ? { ...x, students: x.students.map((y) => (y.id === id ? { ...y, grade, g: GRADE_NUM[grade] ?? null } : y)), skipped: x.skipped.map((y) => (y.id === id ? { ...y, grade } : y)) } : x));
    };
    window.addEventListener("camp-grade-changed", h);
    return () => window.removeEventListener("camp-grade-changed", h);
  }, []);

  function setRoom(key, cap) {
    const cur = st.classes.find((c) => c.key === key);
    if (!cur || capOf(cur) === cap) return;
    if (cap === BIG_ROOM && st.classes.filter((c) => capOf(c) === BIG_ROOM).length >= MAX_BIG) {
      return toast(`大教室只有 ${MAX_BIG} 間，先把另一班改成小教室`, "error");
    }
    commit({ ...st, classes: st.classes.map((c) => (c.key === key ? { ...c, capacity: cap } : c)) });
  }
  function setSlot(key, slot) {
    const cur = st.classes.find((c) => c.key === key);
    if (!cur) return;
    commit({ ...st, classes: st.classes.map((c) => (c.key === key ? { ...c, slot: c.slot === slot ? null : slot } : c)) });
  }
  function moveClass(fromKey, toKey) {
    if (!fromKey || fromKey === toKey) return;
    const list = [...st.classes];
    const from = list.findIndex((c) => c.key === fromKey);
    const to = list.findIndex((c) => c.key === toKey);
    if (from < 0 || to < 0) return;
    const [c] = list.splice(from, 1);
    list.splice(to, 0, c);
    commit({ ...st, classes: list });
  }
  async function restoreFromCare() {
    const care = other.classes;
    if (!care.length) return toast("安親還沒分班", "error");
    const ok = await confirmDialog(
      `美語分班會變回跟安親一樣：${care.length} 個班，名單照安親（只來戶外教學、只上上午的不排）。\n會自動儲存；不滿意可以按「上一步」。`,
      { okText: "復原", title: "復原成安親編班" }
    );
    if (!ok) return;
    const classes = care.map((c, i) => {
      const old = st.classes[i];
      return { key: old?.key || newKey(), id: old?.id || null, name: `美語 ${c.name}`, slot: c.slot ? 3 - c.slot : old?.slot ?? null };
    });
    const map = Object.fromEntries(care.map((c, i) => [c.id, classes[i].key]));
    const ids = new Set(data.students.map((x) => x.id));
    const assign = Object.fromEntries(data.students.map((x) => [x.id, null]));
    for (const a of other.asg) if (ids.has(a.student_id) && map[a.class_id]) assign[a.student_id] = map[a.class_id];
    commit({ classes, assign });
  }
  function rename(key, name) {
    setEditKey(null);
    const n = name.trim();
    const cur = st.classes.find((c) => c.key === key);
    if (!n || !cur || cur.name === n) return;
    if (st.classes.some((c) => c.key !== key && c.name === n)) return toast("已經有同名的班", "error");
    commit({ ...st, classes: st.classes.map((c) => (c.key === key ? { ...c, name: n } : c)) });
  }

  /* ---------- 統計 ---------- */
  // 另一邊：同一頁正在編的版本優先，沒有就用已儲存的
  const other = useMemo(() => {
    if (otherLive)
      return {
        classes: otherLive.classes.map((c) => ({ id: c.key, name: c.name, slot: c.slot ?? null })),
        asg: Object.entries(otherLive.assign)
          .filter(([, k]) => k)
          .map(([sid, k]) => ({ student_id: sid, class_id: k })),
      };
    return data?.other || { classes: [], asg: [] };
  }, [otherLive, data]);

  const grid = useMemo(() => {
    if (!data || !st) return null;
    const K = st.classes.length;
    const pos = Object.fromEntries(st.classes.map((c, i) => [c.key, i]));
    const counts = Array.from({ length: K }, () => data.days.map(() => ({ F: 0, A: 0, P: 0, E: 0 })));
    const members = Array.from({ length: K }, () => []);
    const unassigned = [];
    const all = data.days.map(() => ({ F: 0, A: 0, P: 0, E: 0 }));
    for (const s of data.students) {
      s.codes.forEach((c, d) => {
        if (c !== ".") all[d][c]++;
      });
      const k = pos[st.assign[s.id]];
      if (k == null) {
        unassigned.push(s);
        continue;
      }
      members[k].push(s);
      s.codes.forEach((c, d) => {
        if (c !== ".") counts[k][d][c]++;
      });
    }
    const fn = isEn ? pmOf : seatOf;
    const seats = counts.map((row) => row.map(fn));
    const spread = data.days.map((_, d) => (K ? Math.max(...seats.map((r) => r[d])) - Math.min(...seats.map((r) => r[d])) : 0));
    const avg = data.days.map((_, d) => (K ? seats.reduce((a, r) => a + r[d], 0) / K : 0));
    const totals = {
      am: all.map((c) => c.F + c.A),
      pm: all.map((c) => c.F + c.P),
      en: all.map((c) => c.E),
      seat: data.days.map((_, d) => seats.reduce((a, r) => a + r[d], 0)),
    };
    // 時段打結：孩子的安親班和美語班排在同一節
    const otherSlot = Object.fromEntries(other.classes.map((c) => [c.id, c]));
    const otherOf = {};
    for (const a of other.asg) otherOf[a.student_id] = otherSlot[a.class_id];
    const clash = {};
    const clashBy = Array(K).fill(0);
    for (const s of data.students) {
      const k = pos[st.assign[s.id]];
      if (k == null) continue;
      const mine = st.classes[k];
      const o = otherOf[s.id];
      if (mine.slot && o?.slot && mine.slot === o.slot) {
        clash[s.id] = { mine, other: o };
        clashBy[k]++;
      }
    }
    const info = {};
    for (const s of data.students) if (otherOf[s.id]) info[s.id] = otherOf[s.id];
    return { members, unassigned, seats, counts, spread, avg, totals, clash, clashBy, otherOf: info };
  }, [data, st, isEn, other]);

  /* ---------- 儲存 ---------- */
  async function save(opts = {}) {
    if (!grid) return false;
    const cur = st;
    const keep = new Set(cur.classes.map((c) => c.id).filter(Boolean));
    const removed = savedIds.filter((id) => id && !keep.has(id));
    const n = data.students.length - grid.unassigned.length;
    let msg = `儲存${isEn ? "美語" : "安親"}分班？共 ${n} 位學生${grid.unassigned.length ? `，還有 ${grid.unassigned.length} 位未分班` : ""}。`;
    if (removed.length) msg += `\n有 ${removed.length} 個班被減掉，${isEn ? "" : "排班大表上這些班的老師安排也會一起刪除，"}確定嗎？`;
    const ok = opts.noConfirm || (await confirmDialog(msg, { okText: "儲存", title: "儲存分班" }));
    if (!ok) return false;
    setBusy(true);
    try {
      if (removed.length) {
        const r = await supabase.from("camp_classes").delete().in("id", removed);
        if (r.error) throw r.error;
      }
      // 先把既有班改成暫時名稱，避免互換名稱時撞名
      const existing = cur.classes.filter((c) => c.id);
      for (const c of existing) {
        const r = await supabase.from("camp_classes").update({ name: `__tmp_${c.id}` }).eq("id", c.id);
        if (r.error) throw r.error;
      }
      const keyToId = {};
      for (let i = 0; i < cur.classes.length; i++) {
        const c = cur.classes[i];
        if (c.id) {
          const r = await supabase.from("camp_classes").update({ name: c.name, sort_order: i, slot: c.slot ?? null, capacity: c.capacity ?? null }).eq("id", c.id);
          if (r.error) throw r.error;
          keyToId[c.key] = c.id;
        } else {
          const r = await supabase
            .from("camp_classes")
            .insert({ camp_id: camp.id, period_id: periodId, class_period_id: null, name: c.name, sort_order: i, track, slot: c.slot ?? null, capacity: c.capacity ?? null })
            .select("id")
            .single();
          if (r.error) throw r.error;
          keyToId[c.key] = r.data.id;
        }
      }
      // 試算表同步可能剛刪掉某些孩子：只寫入還在的學生。
      // 用 camp_split_students（主管、美語檢視帳號都讀得到）；直接讀 camp_students 檢視帳號會讀到空的，曾經因此把美語分班整個清掉。
      const alive = await supabase.rpc("camp_split_students", { p_camp_id: camp.id });
      if (alive.error) throw alive.error;
      const aliveIds = new Set((alive.data || []).map((x) => x.id));
      if (!aliveIds.size) throw new Error("讀不到學生名單，先不存，請重新整理再試");
      const old = await supabase.from("camp_class_students").select("class_id, student_id").eq("camp_id", camp.id).eq("period_id", periodId).eq("track", track);
      if (old.error) throw old.error;
      const rows = data.students
        .filter((s) => keyToId[cur.assign[s.id]] && aliveIds.has(s.id))
        .map((s) => ({ camp_id: camp.id, period_id: periodId, class_period_id: null, class_id: keyToId[cur.assign[s.id]], student_id: s.id, track }));
      // 保險：畫面上有分班，寫入卻變成很少，代表哪裡讀錯了，不要把資料清掉
      const shownCount = data.students.filter((s) => keyToId[cur.assign[s.id]]).length;
      if (shownCount > 0 && rows.length < shownCount * 0.5) throw new Error("要存的分班人數不對，先不存，請重新整理再試");
      const del = await supabase.from("camp_class_students").delete().eq("camp_id", camp.id).eq("period_id", periodId).eq("track", track);
      if (del.error) throw del.error;
      for (let i = 0; i < rows.length; i += 200) {
        const ins = await supabase.from("camp_class_students").insert(rows.slice(i, i + 200));
        if (ins.error) {
          // 寫入失敗：把原本的分班放回去，避免資料不見
          await supabase.from("camp_class_students").delete().eq("camp_id", camp.id).eq("period_id", periodId).eq("track", track);
          const back = (old.data || [])
            .filter((r) => aliveIds.has(r.student_id) && Object.values(keyToId).includes(r.class_id))
            .map((r) => ({ camp_id: camp.id, period_id: periodId, class_period_id: null, class_id: r.class_id, student_id: r.student_id, track }));
          if (back.length) await supabase.from("camp_class_students").insert(back);
          throw ins.error;
        }
      }
      if (!opts.quiet) {
        toast("已儲存分班", "success");
        celebrate();
      }
      // 不重新讀取（保留上一步）：把新班的 id 補進現在和歷史版本
      const withIds = (x) => (x ? { ...x, classes: x.classes.map((c) => (!c.id && keyToId[c.key] ? { ...c, id: keyToId[c.key] } : c)) } : x);
      const savedNow = withIds(cur);
      setSaved(snap(savedNow));
      setSavedIds(savedNow.classes.map((c) => c.id));
      setSt((x) => withIds(x));
      setHist((h) => h.map(withIds));
      setFut((f) => f.map(withIds));
      return true;
    } catch (e) {
      toast(`${isEn ? "美語" : "安親"}分班儲存失敗：${e.message}`, "error");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function autoSave() {
    if (savingRef.current || readOnlyProp) return;
    savingRef.current = true;
    setSaveState({ kind: "saving" });
    try {
      const l = await lockCall("heartbeat");
      if (!l.mine) {
        setKicked(`${l.holder_name || "其他人"}正在編輯，你剛才的最後一個調整沒有存到`);
        setReloadKey((k) => k + 1);
        setSaveState(null);
        return;
      }
      const ok = await save({ noConfirm: true, quiet: true });
      if (ok) {
        const r = await lockCall("saved");
        seenSavedRef.current = r.saved_at;
        setSaveState({ kind: "saved", at: new Date() });
      } else setSaveState({ kind: "error" });
    } catch (e) {
      toast(`自動儲存失敗：${e.message}`, "error");
      setSaveState({ kind: "error" });
    } finally {
      savingRef.current = false;
    }
  }
  // 有變更停 1.5 秒就自動存
  useEffect(() => {
    if (!dirty || readOnly || busy) return undefined;
    const t = setTimeout(autoSave, 1500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st, dirty, readOnly, busy, saved]);

  // 每 5 秒看一下：有沒有人在編、有沒有人剛存過
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const before = lockRef.current;
        const l = await lockCall("status");
        if (!alive) return;
        if (before?.mine && l.locked) {
          setKicked(`${l.holder_name || "主任"}已接手編輯${isEn ? "美語" : "安親"}分班`);
          setReloadKey((k) => k + 1);
        } else if (!l.mine && l.saved_at && seenSavedRef.current && l.saved_at !== seenSavedRef.current && !savingRef.current) {
          setReloadKey((k) => k + 1); // 別人存了新的版本
        }
        if (l.saved_at) seenSavedRef.current = l.saved_at;
      } catch {
        // 網路不穩就下次再看
      }
    };
    tick();
    const t = setInterval(tick, 5000);
    return () => {
      alive = false;
      clearInterval(t);
      if (lockRef.current?.mine) lockCall("release").catch(() => {});
    };
  }, [lockCall, isEn]);

  async function takeOver() {
    const ok = await confirmDialog(`接手編輯${isEn ? "美語" : "安親"}分班？${lock?.holder_name || "對方"}的畫面會變成只能看。`, { okText: "接手", title: "接手編輯" });
    if (!ok) return;
    try {
      await lockCall("force");
      setKicked(null);
      setReloadKey((k) => k + 1);
    } catch (e) {
      toast(e.message, "error");
    }
  }

  useImperativeHandle(ref, () => ({
    flush: async () => {
      if (dirty && !readOnly) await autoSave();
    },
    isDirty: () => dirty,
    summary: () => (grid ? { n: data.students.length - grid.unassigned.length, un: grid.unassigned.length, removed: savedIds.filter((id) => id && !st.classes.some((c) => c.id === id)).length } : null),
    save,
  }));

  const gradeMix = (list) => {
    const m = {};
    for (const s of list) m[s.grade] = (m[s.grade] || 0) + 1;
    return Object.entries(m)
      .sort((a, b) => (GRADE_NUM[a[0]] ?? 99) - (GRADE_NUM[b[0]] ?? 99))
      .map(([g, c]) => `${GRADE_LABEL[g] || g}年級 ${c}`)
      .join("・");
  };

  if (!data || !st || !grid) return <div className="cas-loading">讀取中…</div>;

  const renderChip = (s) => (
    <Fragment key={s.id}>
      <button
        type="button"
        draggable={!readOnly}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = "move";
          setDragId(s.id);
        }}
        onDragEnd={() => setDragId(null)}
        onClick={() => setOpenId(openId === s.id ? null : s.id)}
        className={`cas-chip g-${s.grade}${openId === s.id ? " is-moving" : ""}${grid.clash[s.id] ? " is-clash" : ""}`}
        title={`${s.name}${s.en ? ` ${s.en}` : ""}`}
      >
        <i>{GRADE_LABEL[s.grade] || "？"}</i>
        {s.name}
        {s.tag && <em className={TAG_CLASS[s.tag]}>{s.tag}</em>}
        {grid.clash[s.id] && <b className="cas-clashIc">⚠</b>}
      </button>
      {openId === s.id && (
        <div className="cas-pop">
          <div className="cas-popHead">
            <strong>{s.name}</strong>
            {s.en && <span>{s.en}</span>}
            <button type="button" onClick={() => setOpenId(null)}>×</button>
          </div>
          {(() => {
            const mine = st.classes.find((c) => c.key === st.assign[s.id]);
            const o = grid.otherOf[s.id];
            if (!mine && !o) return null;
            const line = (lab, c, prefix) =>
              c ? (
                <span>
                  {lab}：<b>{prefix && !String(c.name).startsWith("美語") ? `${prefix}${c.name}` : c.name}</b>　{c.slot ? `${SLOTS[c.slot].label} ${SLOTS[c.slot].time}` : "還沒選節次"}
                </span>
              ) : (
                <span>{lab}：未分班</span>
              );
            const care = isEn ? o : mine;
            const en = isEn ? mine : o;
            return (
              <div className={`cas-popSlot${grid.clash[s.id] ? " is-clash" : ""}`}>
                {line("安親", care, "")}
                {line("美語", en, "")}
                {grid.clash[s.id] && <strong>⚠ 兩邊都在{SLOTS[grid.clash[s.id].mine.slot].label}，時段打結</strong>}
              </div>
            );
          })()}
          <div className="cas-popGrid">
            {data.days.map((d, i) => (
              <span key={d} className={s.codes[i] === "." ? "is-none" : ""}>
                <small>{md(d)}</small>
                {CODE_TEXT[s.codes[i]]}
              </span>
            ))}
          </div>
          {canGrade && (
            <div className="cas-popGrade">
              年級
              {["G1", "G2", "G3", "G4", "G5", "G6"].map((g) => (
                <button key={g} type="button" className={s.grade === g ? "is-on" : ""} onClick={() => setGrade(s, g)}>
                  {GRADE_LABEL[g]}
                </button>
              ))}
            </div>
          )}
          {isEn && canSkip && !readOnly && (
            <button type="button" className="cas-skipBtn" onClick={() => setSkip(s, true)}>🚫 不上美語</button>
          )}
          {!readOnly && <div className="cas-popMove">
            移到
            {st.classes.map((c) => (
              <button key={c.key} type="button" disabled={st.assign[s.id] === c.key} onClick={() => moveTo(s.id, c.key)}>
                {c.name}
              </button>
            ))}
            <button type="button" disabled={!st.assign[s.id]} onClick={() => moveTo(s.id, null)}>未分班</button>
          </div>}
        </div>
      )}
    </Fragment>
  );

  const dropProps = (key) => readOnly ? {} : ({
    onDragOver: (e) => e.preventDefault(),
    onDrop: (e) => {
      e.preventDefault();
      if (dragCls) {
        if (key) moveClass(dragCls, key);
        setDragCls(null);
        return;
      }
      if (dragId) moveTo(dragId, key);
      setDragId(null);
    },
  });

  return (
    <div className="cas-board" onMouseDown={() => (lastBoard = track)}>
      {kicked && (
        <div className="cas-kicked">
          {kicked}
          <button type="button" onClick={() => setKicked(null)}>知道了</button>
        </div>
      )}
      {readOnly ? (
        <div className="cas-tools">
          {lock?.locked && !readOnlyProp ? (
            <span className="cas-lock">
              🔒 {lock.holder_name || "其他人"}正在編輯{isEn ? "美語" : "安親"}分班，改完會自動更新
              {lock.can_force && (
                <button type="button" className="cas-btn is-ghost" onClick={takeOver}>接手編輯</button>
              )}
            </span>
          ) : (
            <span className="cas-chk is-ro">只能看，不能修改</span>
          )}
          {st.classes.length > 0 && (
            <button type="button" className="cas-btn is-ghost" onClick={() => setShowTable((v) => !v)}>
              📊 {isEn ? "每天下午人數" : "每天座位"} {showTable ? "▾" : "▸"}
            </button>
          )}
        </div>
      ) : (
      <div className="cas-tools">
        {isEn ? (
          <span className="cas-chk" />
        ) : (
          <>
            <label className="cas-chk">
              <input type="checkbox" checked={allowThree} onChange={(e) => setAllowThree(e.target.checked)} />
              最高年級那班可以三個年級
            </label>
            <button type="button" className="cas-btn" disabled={busy} onClick={() => { const s = seed + 1; setSeed(s); autoArrange(st, s); }}>
              {busy ? "排班中…" : "✨ 自動排"}
            </button>
          </>
        )}
        <button type="button" className="cas-btn is-ghost" disabled={!hist.length || busy} onClick={undo} title="Ctrl＋Z">↶ 上一步</button>
        <button type="button" className="cas-btn is-ghost" disabled={!fut.length || busy} onClick={redo} title="Ctrl＋Shift＋Z">↷ 下一步</button>
        {isEn && (
          <button type="button" className="cas-btn is-restore" disabled={busy} onClick={restoreFromCare}>↺ 復原成安親編班</button>
        )}
        <button type="button" className="cas-btn is-ghost" disabled={busy} onClick={addClass}>＋ 加一班</button>
        <button type="button" className="cas-btn is-ghost" disabled={busy || st.classes.length <= 1} onClick={removeClass}>－ 減一班</button>
        <span className={`cas-save is-${saveState?.kind || (dirty ? "dirty" : "idle")}`}>
          {saveState?.kind === "saving"
            ? "儲存中…"
            : saveState?.kind === "error"
            ? "⚠ 沒有存到，再動一下會重試"
            : dirty
            ? "● 等一下自動儲存"
            : saveState?.kind === "saved"
            ? `✔ 已自動儲存 ${saveState.at.toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", hour12: false })}`
            : "自動儲存"}
        </span>
        {st.classes.length > 0 && (
          <button type="button" className="cas-btn is-ghost" onClick={() => setShowTable((v) => !v)}>
            📊 {isEn ? "每天下午人數" : "每天座位"} {showTable ? "▾" : "▸"}
          </button>
        )}
      </div>
      )}

      {isEn && data.skipped?.length > 0 && (
        <div className="cas-skipList">
          <b>不上美語 {data.skipped.length} 位：</b>
          {data.skipped.map((x) => (
            <span key={x.id}>
              {x.name}
              {canSkip && !readOnly && (
                <button type="button" onClick={() => setSkip(x, false)}>改回來</button>
              )}
            </span>
          ))}
        </div>
      )}

      {showTable && st.classes.length > 0 && (
        <div className="cas-tableWrap">
          <table className="cas-table">
            <thead>
              <tr>
                <th>{isEn ? "每天下午人數" : "每天座位"}</th>
                {data.days.map((d) => (
                  <th key={d} className={data.outing.has(d) ? "is-out" : ""}>
                    {md(d)}<small>{data.outing.has(d) ? "戶外" : `週${wd(d)}`}</small>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {st.classes.map((c, k) => (
                <tr key={c.key}>
                  <th>{classLabel(c.name)}{!isEn && <small className="cas-capTag">{capOf(c)} 人</small>}</th>
                  {data.days.map((d, di) =>
                    (() => {
                      if (isEn) return <td key={d} className={data.outing.has(d) ? "is-out" : ""}>{grid.seats[k][di]}</td>;
                      const cnt = grid.counts[k][di];
                      const seat = grid.seats[k][di];
                      const cap = capOf(c);
                      const lv = data.outing.has(d) ? "is-out" : seat > cap ? "is-over" : seat >= cap - 1 ? "is-near" : "";
                      return (
                        <td key={d} className={`cas-seat ${lv}`}>
                          <b>{seat}</b>
                          <small>上{cnt.F + cnt.A}・下{cnt.F + cnt.P}{cnt.E ? `・英${cnt.E}` : ""}</small>
                        </td>
                      );
                    })()
                  )}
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
              {(isEn
                ? [["下午合計", "seat"]]
                : [["上午人數", "am"], ["下午人數", "pm"], ["座位合計", "seat"]]
              ).map(([label, key], i, arr) => (
                <tr key={key} className={`cas-total${i === 0 ? " is-first" : ""}${i === arr.length - 1 ? " is-seat" : ""}`}>
                  <th>{label}</th>
                  {data.days.map((d, di) => (
                    <td key={d}>{grid.totals[key][di] || (key === "en" ? "" : 0)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {Object.keys(grid.clash).length > 0 && !(isEn && otherLive) && (
        <div className="cas-clashBar">
          <strong>⚠ {Object.keys(grid.clash).length} 位孩子時段打結</strong>
          <span>安親班和美語班排在同一節，兩邊同時要他。點名字可以看是哪兩班。</span>
        </div>
      )}

      <div className={`cas-cols${grid.unassigned.length ? "" : " is-unEmpty"}`} style={{ "--k": st.classes.length }}>
        <section className={`cas-col is-un${dragId ? " is-drop" : ""}`} {...dropProps(null)}>
          <header>
            <strong>未分班</strong>
            <span>{grid.unassigned.length} 人</span>
          </header>
          <small className="cas-mix">{grid.unassigned.length ? gradeMix(grid.unassigned) : "新報名的孩子會出現在這裡"}</small>
          <div className="cas-chips">{grid.unassigned.map(renderChip)}</div>
        </section>
        {st.classes.map((c, k) => (
          <section
            key={c.key}
            className={`cas-col${dragId ? " is-drop" : ""}${dragCls && dragCls !== c.key ? " is-clsDrop" : ""}${dragCls === c.key ? " is-clsDrag" : ""}`}
            {...dropProps(c.key)}
          >
            <header>
              {!readOnly && <span
                className="cas-grip"
                draggable
                title="按住拖到其他位置"
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "move";
                  setDragCls(c.key);
                }}
                onDragEnd={() => setDragCls(null)}
              >
                ⠿
              </span>}
              {editKey === c.key ? (
                <input
                  className="cas-rename"
                  autoFocus
                  defaultValue={c.name}
                  onBlur={(e) => rename(c.key, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") setEditKey(null);
                  }}
                />
              ) : (
                <strong className="cas-name" onClick={() => !readOnly && setEditKey(c.key)} title={readOnly ? undefined : "點一下改班名"}>
                  {classLabel(c.name)}{!readOnly && <i>✎</i>}
                </strong>
              )}
              <span>
                {grid.members[k].length} 人{grid.clashBy[k] ? <b className="cas-clashN"> ⚠ {grid.clashBy[k]}</b> : null}
              </span>
            </header>
            <div className="cas-slot">
              {[1, 2].map((n) => (
                <button key={n} type="button" disabled={readOnly} className={c.slot === n ? "is-on" : ""} onClick={() => setSlot(c.key, n)}>
                  {SLOTS[n].label}
                  <small>{SLOTS[n].time}</small>
                </button>
              ))}
            </div>
            {!isEn && (
              <div className="cas-room">
                {[BIG_ROOM, SMALL_ROOM].map((cap) => (
                  <button key={cap} type="button" disabled={readOnly} className={capOf(c) === cap ? "is-on" : ""} onClick={() => setRoom(c.key, cap)}>
                    {cap === BIG_ROOM ? "大教室" : "小教室"}<small>{cap} 人</small>
                  </button>
                ))}
              </div>
            )}
            {!isEn && (() => {
              const worst = Math.max(0, ...data.days.map((d, di) => (data.outing.has(d) ? 0 : grid.seats[k][di])));
              return worst > capOf(c) ? <small className="cas-over">⚠ 最多 {worst} 個座位，超過 {capOf(c)} 人</small> : null;
            })()}
            <small className="cas-mix">{gradeMix(grid.members[k])}</small>
            <div className="cas-chips">{grid.members[k].map(renderChip)}</div>
          </section>
        ))}
      </div>

      <p className="cas-note">
        標記：<em className="t-am">上</em>半天都是上午　<em className="t-pm">下</em>半天都是下午　<em className="t-ap">上下</em>有上午也有下午　<em className="t-en">英</em>只上美語。
        點學生名字可以看每天明細、換班；電腦也可以直接拖曳。
        {isEn ? "美語只排下午有來的孩子，只上上午、只來戶外教學的不排。每班選第一節或第二節，跟安親排在同一節的孩子會標 ⚠。" : "座位＝上午、下午人數取多的那個；同一班半天的孩子可以共用座位。只上美語的孩子不排安親，請到美語分班排。"}
      </p>
    </div>
  );
});

export default CampSplitBoard;
