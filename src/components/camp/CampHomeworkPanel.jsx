import { useEffect, useMemo, useState } from "react";
import { supabase } from "../../lib/supabase";
import { confirmDialog, toast } from "../ui/ui";
import "./camp-homework.css";

/* 寒假作業總表（主管）：誰今天還沒登記、誰落後；老師的專屬登記連結 */

const ABSENT = new Set(["ABSENT", "LEAVE", "CANCELLED", "請假", "缺席", "取消"]);
const WEEK = "日一二三四五六";
const md = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const wd = (d) => WEEK[new Date(`${d}T00:00:00`).getDay()];
const todayKey = () => {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
};
const pct = (items) => {
  if (!items?.length) return null;
  let s = 0;
  for (const i of items) {
    const t = i.unit === "check" ? 1 : i.total || 0;
    s += t ? Math.min(1, (i.done || 0) / t) : 0;
  }
  return Math.round((s / items.length) * 100);
};

async function callLinks(campId, resetStaffId) {
  const base = import.meta.env.VITE_API_BASE_URL;
  if (!base) throw new Error("沒有設定後端網址");
  const { data: { session } = {} } = await supabase.auth.getSession();
  const res = await fetch(`${base}/api/camp/hw-links`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` },
    body: JSON.stringify({ camp_id: campId, reset_staff_id: resetStaffId || null }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) throw new Error(data.message || "讀取連結失敗");
  return data.links || [];
}

async function callSendLinks(campId, preview) {
  const base = import.meta.env.VITE_API_BASE_URL;
  if (!base) throw new Error("沒有設定後端網址");
  const { data: { session } = {} } = await supabase.auth.getSession();
  const res = await fetch(`${base}/api/camp/hw-links/send`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` },
    body: JSON.stringify({ camp_id: campId, preview: Boolean(preview) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) throw new Error(data.message || "發送失敗");
  return data;
}

export default function CampHomeworkPanel({ camp }) {
  const [s, setS] = useState(null);
  const [date, setDate] = useState("");
  const [filter, setFilter] = useState("todo");
  const [links, setLinks] = useState(null);
  const [open, setOpen] = useState(null);
  const [view, setView] = useState("kids"); // kids | logs
  const [who, setWho] = useState("");
  const [range, setRange] = useState("day"); // day | all
  const [clsF, setClsF] = useState("");

  async function load() {
    const id = camp.id;
    const [days, recs, studs, items, logs, staff, cls, ccs, pdates] = await Promise.all([
      supabase.from("camp_dates").select("id, camp_date, day_type").eq("camp_id", id).order("camp_date"),
      supabase.from("camp_student_daily_records").select("camp_date_id, student_id, attendance_status, morning, afternoon").eq("camp_id", id),
      supabase.from("camp_students").select("id, chinese_name").eq("camp_id", id),
      supabase.from("camp_hw_items").select("*").eq("camp_id", id).order("sort_order"),
      supabase.from("camp_hw_logs").select("*").eq("camp_id", id),
      supabase.from("camp_staff").select("id, name").eq("camp_id", id),
      supabase.from("camp_classes").select("id, name").eq("camp_id", id).eq("track", "CARE"),
      supabase.from("camp_class_students").select("student_id, class_id, period_id").eq("camp_id", id),
      supabase.from("camp_period_dates").select("period_id, camp_date").eq("camp_id", id),
    ]);
    const err = [days, recs, studs, items, logs, staff, cls, ccs, pdates].find((r) => r.error);
    if (err) return toast(err.error.message, "error");
    const dayList = (days.data || []).filter((d) => d.day_type !== "CLOSED");
    const dayById = Object.fromEntries(dayList.map((d) => [d.id, d.camp_date]));
    const att = {};
    for (const r of recs.data || []) {
      const d = dayById[r.camp_date_id];
      if (!d || ABSENT.has(r.attendance_status || "NORMAL") || !(r.morning || r.afternoon)) continue;
      (att[d] ||= new Set()).add(r.student_id);
    }
    const clsName = Object.fromEntries((cls.data || []).map((c) => [c.id, c.name]));
    // 安親班級跟著「那天的梯次」走；營隊編班改了，這裡重新整理就跟著變
    const periodsOn = {};
    for (const r of pdates.data || []) (periodsOn[r.camp_date] ||= new Set()).add(r.period_id);
    const classRows = (ccs.data || []).filter((r) => clsName[r.class_id]);
    const clsOn = (day) => {
      const ps = periodsOn[day];
      const out = {};
      for (const r of classRows) if (!ps || ps.has(r.period_id)) out[r.student_id] = clsName[r.class_id];
      return out;
    };
    const itemsOf = {};
    for (const it of items.data || []) (itemsOf[it.student_id] ||= []).push(it);
    setS({
      days: dayList.map((d) => d.camp_date),
      att,
      names: Object.fromEntries((studs.data || []).map((x) => [x.id, x.chinese_name])),
      clsOn,
      itemsOf,
      logs: logs.data || [],
      staffName: Object.fromEntries((staff.data || []).map((x) => [x.id, x.name])),
    });
  }

  useEffect(() => {
    load();
  }, [camp.id]);

  useEffect(() => {
    if (!s || date) return;
    const t = todayKey();
    setDate(s.days.includes(t) ? t : s.days.find((d) => d > t) || s.days[s.days.length - 1] || "");
  }, [s, date]);

  const rows = useMemo(() => {
    if (!s || !date) return [];
    const ids = [...(s.att[date] || [])];
    const clsOf = s.clsOn(date);
    const later = s.days.filter((d) => d > date);
    return ids
      .map((id) => {
        const items = s.itemsOf[id] || [];
        const myLogs = s.logs.filter((l) => l.student_id === id && l.camp_date <= date).sort((a, b) => (a.camp_date < b.camp_date ? 1 : -1));
        const todayLogs = myLogs.filter((l) => l.camp_date === date);
        const today = todayLogs.length ? todayLogs : null;
        const last = myLogs.find((l) => l.note);
        const p = pct(items);
        const left = later.filter((d) => s.att[d]?.has(id)).length;
        return {
          id,
          name: s.names[id] || "（已刪除）",
          cls: clsOf[id] || "",
          items,
          p,
          left,
          today,
          last,
          late: p !== null && p < 100 && left <= 2 && p < 70,
          final: left === 0,
        };
      })
      .sort((a, b) => (a.cls || "Z").localeCompare(b.cls || "Z") || (a.today ? 1 : 0) - (b.today ? 1 : 0) || (b.late ? 1 : 0) - (a.late ? 1 : 0) || a.name.localeCompare(b.name, "zh-Hant"));
  }, [s, date]);

  if (!s) return <div className="chw"><p className="chw-mute">讀取中…</p></div>;

  // 每筆登記：看出哪裡不對勁（沒進度、倒退、一次寫太多）
  const flagOf = (l) => {
    if (l.kind === "list") return [];
    const all = l.changes || [];
    const ch = all.filter((c) => "from" in c);
    const flags = [];
    if (all.some((c) => c.nohw)) flags.push(["none", "沒帶作業"]);
    else if (!all.length || (ch.length && ch.every((c) => c.to === c.from) && !all.some((c) => c.returned))) flags.push(["none", "沒有進度"]);
    if (ch.some((c) => c.to < c.from)) flags.push(["back", "倒退"]);
    // 第一次填進度（剛建清單時）不算「一次很多」
    if (ch.filter((c) => !c.first).reduce((sum, c) => sum + Math.max(0, c.to - c.from), 0) > 20) flags.push(["big", "一次很多"]);
    return flags;
  };
  const logRows = s.logs
    .filter((l) => (range === "day" ? l.camp_date === date : true) && (!who || l.staff_id === who))
    .sort((a, b) => ((a.created_at || "") < (b.created_at || "") ? 1 : -1));
  const teacherStats = Object.entries(
    s.logs.reduce((acc, l) => {
      const k = l.staff_id || "";
      acc[k] ||= { n: 0, none: 0, back: 0 };
      acc[k].n += 1;
      const f = flagOf(l).map((x) => x[0]);
      if (f.includes("none")) acc[k].none += 1;
      if (f.includes("back")) acc[k].back += 1;
      return acc;
    }, {})
  ).sort((a, b) => b[1].n - a[1].n);

  const todo = rows.filter((r) => !r.today);
  const late = rows.filter((r) => r.late);
  const noList = rows.filter((r) => !r.items.length);
  const finals = rows.filter((r) => r.final);
  const notBack = finals.filter((r) => r.items.some((i) => !i.returned_at));
  const finalsNoList = finals.filter((r) => !r.items.length);
  const classes = [...new Set(rows.map((r) => r.cls).filter(Boolean))].sort();
  const shown = (filter === "todo" ? todo : filter === "late" ? late : filter === "nolist" ? noList : rows).filter((r) => !clsF || r.cls === clsF);

  async function showLinks(resetId) {
    try {
      setLinks(await callLinks(camp.id, resetId));
    } catch (e) {
      toast(e.message, "error");
    }
  }
  async function openMine() {
    // 先開空白分頁（手機瀏覽器才不會擋），拿到連結再導過去
    const win = window.open("", "_blank");
    try {
      const base = import.meta.env.VITE_API_BASE_URL;
      const { data: { session } = {} } = await supabase.auth.getSession();
      const res = await fetch(`${base}/api/camp/hw-links`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` },
        body: JSON.stringify({ camp_id: camp.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.message || "讀取連結失敗");
      if (!data.mine) throw new Error("營隊工作人員裡沒有對應到你的帳號，請到「人員與設定」把自己對應到系統帳號");
      if (win) win.location.href = data.mine;
      else window.location.href = data.mine;
    } catch (e) {
      if (win) win.close();
      toast(e.message, "error");
    }
  }
  // 刪一筆登記，並把那筆造成的進度改回去
  async function deleteLog(l) {
    if (!(await confirmDialog(`刪掉 ${s.names[l.student_id] || ""} 這筆登記？這筆造成的進度會改回去。`, { okText: "刪除", danger: true }))) return;
    const items = Object.fromEntries((s.itemsOf[l.student_id] || []).map((i) => [i.name, { ...i }]));
    for (const c of [...(l.changes || [])].reverse()) {
      const it = items[c.item];
      if (!it) continue;
      if (c.returned === true && it.returned_at) {
        await supabase.from("camp_hw_items").update({ returned_at: null, returned_by: null }).eq("id", it.id);
        it.returned_at = null;
      } else if ("from" in c && it.done === c.to) {
        await supabase.from("camp_hw_items").update({ done: c.from || 0 }).eq("id", it.id);
        it.done = c.from || 0;
      }
    }
    const { error } = await supabase.from("camp_hw_logs").delete().eq("id", l.id);
    if (error) return toast(error.message, "error");
    toast("已刪除");
    load();
  }
  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast("已複製連結，貼到 LINE 私訊給老師");
    } catch {
      window.prompt("複製這條連結：", text);
    }
  }

  return (
    <div className="chw">
      <div className="chw-head">
        <div>
          <h3>寒假作業</h3>
          <p className="chw-mute">老師用自己的專屬連結登記；營隊開始前可以先建作業清單，每一筆都記得是誰做的。</p>
        </div>
        <span className="chw-headBtns">
          <button type="button" className="chw-sec" onClick={openMine}>✏️ 開我的登記頁</button>
          <button type="button" className="chw-pri" onClick={() => showLinks()}>🔗 老師的登記連結</button>
        </span>
      </div>

      <div className="chw-tabs">
        <button type="button" className={view === "kids" ? "is-on" : ""} onClick={() => setView("kids")}>孩子進度</button>
        <button type="button" className={view === "logs" ? "is-on" : ""} onClick={() => setView("logs")}>每筆登記</button>
      </div>

      <div className="chw-days">
        {s.days.map((d) => (
          <button key={d} type="button" className={d === date ? "is-on" : ""} onClick={() => setDate(d)}>
            {md(d)}<small>{wd(d)}</small>
          </button>
        ))}
      </div>

      {view === "logs" && (
        <div className="chw-logs">
          <div className="chw-filter">
            <select value={who} onChange={(e) => setWho(e.target.value)}>
              <option value="">全部老師</option>
              {teacherStats.map(([id]) => <option key={id} value={id}>{s.staffName[id] || "（已刪除）"}</option>)}
            </select>
            <select value={range} onChange={(e) => setRange(e.target.value)}>
              <option value="day">只看 {md(date)}</option>
              <option value="all">整個營隊</option>
            </select>
          </div>
          <div className="chw-tstats">
            {teacherStats.map(([id, t]) => (
              <button key={id} type="button" className={who === id ? "is-on" : ""} onClick={() => setWho(who === id ? "" : id)}>
                <b>{s.staffName[id] || "（已刪除）"}</b>
                <span>{t.n} 筆</span>
                {t.none > 0 && <em className="is-none">沒進度 {t.none}</em>}
                {t.back > 0 && <em className="is-back">倒退 {t.back}</em>}
              </button>
            ))}
          </div>
          <div className="chw-table">
            {logRows.length === 0 && <p className="chw-mute">沒有登記紀錄</p>}
            {logRows.map((l) => (
              <div key={l.id} className="chw-log">
                <div className="chw-logH">
                  <b>{s.names[l.student_id] || "（已刪除）"}</b>
                  <span>{md(l.camp_date)}（{wd(l.camp_date)}）{l.created_at ? ` ${new Date(l.created_at).toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", hour12: false })}` : ""}・{s.staffName[l.staff_id] || "（已刪除）"}</span>
                  {flagOf(l).map(([k, t]) => <em key={k} className={`is-${k}`}>{t}</em>)}
                  {l.kind !== "list" && <button type="button" className="chw-del" title="刪掉這筆" onClick={() => deleteLog(l)}>×</button>}
                </div>
                {(l.changes || []).length > 0 && (
                  <div className="chw-ch">
                    {l.changes.map((c, i) =>
                      c.list ? (
                        <span key={i} className="is-list">📝 {c.item}：{c.list}</span>
                      ) : c.nohw ? (
                        <span key={i} className="is-none">沒帶作業</span>
                      ) : "returned" in c ? (
                        <span key={i} className="is-ret">{c.item} {c.returned ? "🎒 發回" : "取消發回"}</span>
                      ) : (
                        <span key={i}>{c.item} {c.unit === "page" ? "p." : ""}{c.from}→{c.unit === "page" ? "p." : ""}{c.to}{c.to > c.from ? `（+${c.to - c.from}）` : c.to < c.from ? `（${c.to - c.from}）` : ""}</span>
                      )
                    )}
                  </div>
                )}
                {l.note && <div className="chw-note">💬 {l.note}</div>}
              </div>
            ))}
          </div>
        </div>
      )}

      {view === "kids" && finals.length > 0 && (
        <div className="chw-final">
          🎒 這天最後一天來、要把寒假作業帶回家：{finals.map((r) => r.name).join("、")}
          {notBack.length > 0 && <><br />還有作業沒標「發回」：{notBack.map((r) => r.name).join("、")}</>}
          {finalsNoList.length > 0 && <><br />還沒建作業清單，無法確認：{finalsNoList.map((r) => r.name).join("、")}</>}
          {notBack.length === 0 && finalsNoList.length === 0 && <><br />作業都發回了 ✓</>}
        </div>
      )}

      {view === "kids" && <div className="chw-stats">
        <button type="button" className={filter === "todo" ? "is-on" : ""} onClick={() => setFilter("todo")}><b>{todo.length}</b>還沒登記</button>
        <button type="button" className={filter === "nolist" ? "is-on" : ""} onClick={() => setFilter("nolist")}><b>{noList.length}</b>沒有作業清單</button>
        <button type="button" className={filter === "all" ? "is-on" : ""} onClick={() => setFilter("all")}><b>{rows.length}</b>今天來</button>
      </div>}

      {view === "kids" && classes.length > 0 && (
        <div className="chw-cls">
          <button type="button" className={!clsF ? "is-on" : ""} onClick={() => setClsF("")}>全部班</button>
          {classes.map((c) => (
            <button key={c} type="button" className={clsF === c ? "is-on" : ""} onClick={() => setClsF(clsF === c ? "" : c)}>
              {c} 班<small>{rows.filter((r) => r.cls === c && !r.today).length} 沒登記</small>
            </button>
          ))}
        </div>
      )}

      {view === "kids" && <div className="chw-table">
        {shown.length === 0 && <p className="chw-mute">{rows.length ? "這一類沒有孩子 🎉" : "這天沒有孩子報名"}</p>}
        {shown.map((r, idx) => (
          <div key={r.id} className="chw-row">
            {(idx === 0 || shown[idx - 1].cls !== r.cls) && (
              <div className="chw-grp">{r.cls ? `${r.cls} 班` : "未分班"}・{shown.filter((x) => x.cls === r.cls).length} 人</div>
            )}
            <button type="button" className="chw-main" onClick={() => setOpen(open === r.id ? null : r.id)}>
              <span className="chw-ring" style={{ background: `conic-gradient(#e48b4a ${r.p ?? 0}%, #f1e6d8 0)` }}>
                <i>{r.p === null ? "—" : r.p === 100 ? "✓" : `${r.p}%`}</i>
              </span>
              <span className="chw-nm">
                <b>{r.name}</b>
                <small>{r.cls ? `${r.cls} 班・` : ""}{r.items.length ? `之後還來 ${r.left} 次` : "還沒建清單"}{r.final && <em className="is-final">最後一天・作業帶回</em>}</small>
              </span>
              <span className={`chw-st${r.today ? " is-ok" : ""}`}>{r.today ? `✓ ${r.today.map((l) => s.staffName[l.staff_id] || "").join("、")}` : "還沒登記"}</span>
            </button>
            {open === r.id && (
              <div className="chw-detail">
                {r.items.map((i) => (
                  <div key={i.id} className="chw-it">
                    <span>{i.name}</span>
                    <span>
                      {i.unit === "check" ? (i.done ? "✓ 完成" : "未完成") : `${i.done}／${i.total || "?"}${i.unit === "page" ? " 頁" : " 篇"}`}
                      {i.returned_at ? `・已發回 ${md(String(i.returned_at).slice(0, 10))}` : ""}
                    </span>
                  </div>
                ))}
                {r.last && <div className="chw-note">💬 {md(r.last.camp_date)} {s.staffName[r.last.staff_id] || ""}：{r.last.note}</div>}
              </div>
            )}
          </div>
        ))}
      </div>}

      {links && (
        <div className="chw-mask" onClick={(e) => e.target === e.currentTarget && setLinks(null)}>
          <div className="chw-sheet">
            <h3>老師的登記連結</h3>
            <p className="chw-mute">
              每人一條，私訊給他本人就好（點一次、加到主畫面）。營隊開始前看得到所有報名的孩子，可以先建作業清單；營隊期間只看得到當天有來的孩子。營隊結束隔天自動失效。
              有系統帳號的老師，前一晚的 LINE 提醒裡也會附上。傳錯人或外流，按「重發」舊的就失效。
            </p>
            <button
              type="button"
              className="chw-pri"
              style={{ marginBottom: 10 }}
              onClick={async () => {
                try {
                  const pv = await callSendLinks(camp.id, true);
                  if (!pv.names?.length) return toast("沒有會收到 LINE 的老師", "error");
                  if (!(await confirmDialog(`現在用 LINE 把各自的登記連結傳給：${pv.names.join("、")}（${pv.names.length} 位）？\n系統外的老師請用下面的「複製」自己傳。`, { okText: "發送" }))) return;
                  const r = await callSendLinks(camp.id, false);
                  toast(r.failed?.length ? `已發送 ${r.sent.length} 位，${r.failed.join("、")} 失敗` : `已發送給 ${r.sent.length} 位老師`, r.failed?.length ? "error" : "success");
                } catch (e) {
                  toast(e.message, "error");
                }
              }}
            >
              📨 現在用 LINE 發送登記連結
            </button>
            <div className="chw-links">
              {links.map((l) => (
                <div key={l.staff_id} className="chw-link">
                  <b>{l.name}</b>
                  <small>{l.system ? "LINE 會自動附" : "要私訊給他"}{l.last_used_at ? "・用過" : ""}</small>
                  <button type="button" onClick={() => copy(l.url)}>複製</button>
                  <button
                    type="button"
                    className="is-dan"
                    onClick={async () => {
                      if (await confirmDialog(`停用 ${l.name} 的舊連結，產生一條新的？舊連結會馬上失效。`, { okText: "重發" })) showLinks(l.staff_id);
                    }}
                  >
                    重發
                  </button>
                </div>
              ))}
            </div>
            <div className="chw-acts">
              <button type="button" onClick={() => setLinks(null)}>關閉</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
