import { confirmDialog, Skeleton, Chip, toast } from "../components/ui/ui";
import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import "./dinner-teacher-meals.css";
import {
  addOrder,
  billingRange,
  buildPayouts,
  pushBilling,
  uploadBillingExcel,
  reportPayment,
  bossAccess,
  loadTeacherMealReceipts,
  addTeacherMealReceipt,
  deleteTeacherMealReceipt,
  loadCompanyHandovers,
  addCompanyHandover,
  deleteCompanyHandover,
  loadVendorLinks,
  ensureVendorLink,
  setVendorLinkActive,
  regenerateVendorLink,
  vendorLinkUrl,
  loadPayments,
  savePayment,
  loadVendorAccounts,
  saveVendorAccount,
  buildSummaryText,
  loadBillingLock,
  lockBilling,
  lockDay,
  unlockDay,
  unlockBilling,
  dayLabel,
  givenName,
  isPastCutoff,
  isWeekend,
  loadDinnerDay,
  loadDinnerMonth,
  localDay,
  orderNamesForClass,
  removeOrder,
  saveDinnerDay,
  saveVendor,
  setOrderIsOther,
  setOrderOther,
  setOrderPrice,
  shiftDay,
  submitDinner,
  billingMonthOf,
} from "../services/dinnerService";

const C = {
  green: "#915d30",
  ink: "#433426",
  muted: "#847567",
  line: "#f2eade",
  late: "#c2410c",
};

const btn = {
  padding: "8px 14px",
  border: "1px solid #e4dcd2",
  borderRadius: 10,
  background: "#fff",
  color: C.ink,
  font: "inherit",
  fontSize: 14,
  cursor: "pointer",
};
const primaryBtn = { ...btn, background: C.green, borderColor: C.green, color: "#fff" };
const input = {
  padding: "8px 10px",
  border: "1px solid #e4dcd2",
  borderRadius: 10,
  font: "inherit",
  fontSize: 15,
  boxSizing: "border-box",
};

function useNarrow() {
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && window.innerWidth < 760);
  useEffect(() => {
    const f = () => setNarrow(window.innerWidth < 760);
    window.addEventListener("resize", f);
    return () => window.removeEventListener("resize", f);
  }, []);
  return narrow;
}

function DayNav({ day, setDay }) {
  const today = localDay();
  const navBtn = { ...btn, width: 44, height: 44, padding: 0, borderRadius: "50%", fontSize: 22, color: C.green };
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
      <button type="button" style={navBtn} onClick={() => setDay(shiftDay(day, -1))} aria-label="前一天">‹</button>
      <div style={{ textAlign: "center" }}>
        <strong style={{ fontSize: 20, color: C.ink }}>{dayLabel(day)}</strong>
        <div style={{ fontSize: 12 }}>
          {day === today ? (
            <span style={{ color: C.green }}>今天</span>
          ) : (
            <button type="button" onClick={() => setDay(today)} style={{ border: 0, background: "none", color: C.green, textDecoration: "underline", cursor: "pointer", padding: 0, font: "inherit" }}>
              回到今天
            </button>
          )}
        </div>
      </div>
      <button type="button" style={navBtn} onClick={() => setDay(shiftDay(day, 1))} aria-label="後一天">›</button>
    </div>
  );
}

function useDinnerDay(day, teacherId) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setError("");
    loadDinnerDay(day, { teacherId })
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(`讀取失敗：${e.message}`));
    return () => {
      alive = false;
    };
  }, [day, teacherId, tick]);
  return { data, error, reload: () => setTick((t) => t + 1), setData };
}

// ---------------------------------------------------------
// 老師：只能訂餐（手機、電腦都是這個畫面）
// 點名字勾選／取消（另外點由主管在電腦版決定）
// 按「確認送出」跳出確認視窗才真的送出
// ---------------------------------------------------------
function TeacherDinner({ currentTeacher, canAddAfterLock = false }) {
  const [day, setDay] = useState(localDay());
  const { data, error, reload } = useDinnerDay(day, currentTeacher?.id);
  const [draft, setDraft] = useState(null); // Map key -> { other, note }
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  // 主管按了「鎖單」才算截止（不再固定 5 點）
  const past = Boolean(data?.dayRow?.locked_at);
  const myId = currentTeacher?.id;
  const myName = currentTeacher?.chinese_name || "我";

  const orderByKey = useMemo(() => {
    const map = new Map();
    (data?.orders || []).forEach((o) => {
      if (o.student_id) map.set(`s:${o.student_id}`, o);
      if (o.teacher_id) map.set(`t:${o.teacher_id}`, o);
      if (o.extra_diner_id) map.set(`x:${o.extra_diner_id}`, o);
    });
    return map;
  }, [data]);
  const myExtras = data?.extras || [];

  // 已送出的訂單 → 初始狀態
  const saved = useMemo(() => {
    const map = new Map();
    orderByKey.forEach((o, key) => {
      if (key.startsWith("s:") || key.startsWith("x:") || key === `t:${myId}`) map.set(key, { other: Boolean(o.is_other), note: o.other_vendor || "" });
    });
    return map;
  }, [orderByKey, myId]);

  useEffect(() => {
    setDraft(new Map(saved));
  }, [saved]);

  useEffect(() => {
    setMsg("");
    setConfirming(false);
  }, [day]);

  function toggle(key) {
    if (!draft) return;
    if (data?.locked) {
      setMsg("這天已結算，不能再修改。");
      return;
    }
    if (past && saved.has(key)) {
      setMsg("主管已鎖單，已送出的不能更改，請找主管處理。");
      return;
    }
    if (past && !canAddAfterLock && !draft.has(key)) {
      setMsg("主管已鎖單，不能再加訂。要加訂請找主管或晚餐負責老師。");
      return;
    }
    const next = new Map(draft);
    if (next.has(key)) next.delete(key); // 再點一下：取消
    else next.set(key, saved.get(key) || { other: false, note: "" }); // 點一下：訂（另外點由主管決定，取消又點回來保留原設定）
    setDraft(next);
    setMsg("");
  }

  const classes = data?.classes || [];
  const myClassId = classes[0]?.id || null;
  const confirmedClassIds = new Set((data?.confirmations || []).map((c) => c.class_id));
  const same = (a, b) => a && b && a.other === b.other && (a.note || "") === (b.note || "");

  const plan = useMemo(() => {
    if (!data || !draft) return null;
    const keysOf = (c) => c.students.map((s) => ({ key: `s:${s.id}`, s }));
    const perClass = classes.map((c) => {
      const keys = keysOf(c);
      const normal = keys.filter((k) => draft.get(k.key) && !draft.get(k.key).other);
      const other = keys.filter((k) => draft.get(k.key)?.other);
      const added = keys.filter((k) => draft.has(k.key) && !saved.has(k.key));
      const removed = keys.filter((k) => !draft.has(k.key) && saved.has(k.key));
      const changed = keys.filter((k) => draft.has(k.key) && saved.has(k.key) && !same(draft.get(k.key), saved.get(k.key)));
      return { c, normal, other, added, removed, changed };
    });
    const selfKey = `t:${myId}`;
    const self = {
      state: draft.get(selfKey) || null,
      added: draft.has(selfKey) && !saved.has(selfKey),
      removed: !draft.has(selfKey) && saved.has(selfKey),
      changed: draft.has(selfKey) && saved.has(selfKey) && !same(draft.get(selfKey), saved.get(selfKey)),
    };
    // 我的孩子等（不是安親學生）
    const extras = myExtras.map((x) => {
      const key = `x:${x.id}`;
      return {
        x,
        key,
        state: draft.get(key) || null,
        added: draft.has(key) && !saved.has(key),
        removed: !draft.has(key) && saved.has(key),
        changed: draft.has(key) && saved.has(key) && !same(draft.get(key), saved.get(key)),
      };
    });
    const dirty =
      perClass.some((p) => p.added.length || p.removed.length || p.changed.length) ||
      self.added || self.removed || self.changed ||
      extras.some((e) => e.added || e.removed || e.changed);
    const unconfirmed = classes.some((c) => !confirmedClassIds.has(c.id));
    return { perClass, self, extras, dirty, unconfirmed };
  }, [data, draft, saved, myId]);

  async function submit() {
    if (!plan) return;
    setSaving(true);
    setMsg("");
    try {
      const adds = [];
      const removes = [];
      const pushAdd = (key, classId, studentId, teacherId, extraDinerId = null) => {
        const st = draft.get(key);
        adds.push({ classId, studentId, teacherId, extraDinerId, isOther: st.other, otherVendor: st.other ? st.note.trim() : null });
      };
      plan.perClass.forEach((p) => {
        p.added.forEach((k) => pushAdd(k.key, p.c.id, k.s.id, null));
        [...p.removed, ...p.changed].forEach((k) => {
          const o = orderByKey.get(k.key);
          if (o) removes.push(o.id);
        });
        p.changed.forEach((k) => pushAdd(k.key, p.c.id, k.s.id, null));
      });
      const selfKey = `t:${myId}`;
      if (plan.self.removed || plan.self.changed) {
        const o = orderByKey.get(selfKey);
        if (o) removes.push(o.id);
      }
      if (plan.self.added || plan.self.changed) pushAdd(selfKey, myClassId, null, myId);
      plan.extras.forEach((e) => {
        if (e.removed || e.changed) {
          const o = orderByKey.get(e.key);
          if (o) removes.push(o.id);
        }
        if (e.added || e.changed) pushAdd(e.key, myClassId, null, null, e.x.id);
      });
      const extraCount = plan.extras.filter((e) => e.state).length;
      const counts = Object.fromEntries(plan.perClass.map((p) => [p.c.id, p.normal.length + p.other.length + (p.c.id === myClassId ? extraCount : 0)]));
      const result = await submitDinner({ day, adds, removes, classIds: classes.map((c) => c.id), teacherId: myId, counts });
      setConfirming(false);
      setMsg(result.lateCount ? "已送出加訂，主管會收到 LINE 通知。" : "已送出 ✓");
      const totalCount = Object.values(counts).reduce((a, b) => a + b, 0);
      toast(
        result.lateCount
          ? `已送出加訂 ${result.lateCount} 份，主管會收到 LINE 通知`
          : `已送出 ${dayLabel(day)} 晚餐・共 ${totalCount} 份`,
        "success"
      );
      if (navigator.vibrate) navigator.vibrate(15);
      reload();
    } catch (e) {
      setMsg(`送出失敗：${e.message.includes("duplicate") ? "有人已經被訂過了，請重新整理" : e.message}`);
      reload();
    } finally {
      setSaving(false);
    }
  }

  const chip = (st, late, locked) => {
    const color = !st ? C.ink : late ? C.late : st.other ? "#c98447" : C.green;
    return {
      padding: "10px 6px",
      borderRadius: 12,
      border: `1.5px solid ${st ? color : C.line}`,
      background: !st ? "#fff" : late ? "#f9f4ec" : st.other ? "#eaf1ff" : "#f8f3eb",
      color,
      fontWeight: st ? 700 : 400,
      fontSize: 15,
      cursor: locked ? "not-allowed" : "pointer",
      opacity: locked ? 0.7 : 1,
      font: "inherit",
    };
  };
  const chipText = (st, name) => (st ? (st.other ? `另｜${name}` : `✓ ${name}`) : name);

  const card = { background: "rgba(255,255,255,0.66)", borderRadius: 16, padding: 16, boxShadow: "0 1px 4px rgba(0,0,0,.06)" };
  const weekend = isWeekend(day);

  return (
    <div style={{ padding: 16, paddingBottom: 0, display: "grid", gap: 12, maxWidth: 720, margin: "0 auto" }}>
      <div style={{ ...card, display: "grid", gap: 12 }}>
        <DayNav day={day} setDay={setDay} />
        {weekend ? (
          <p style={{ color: C.muted, margin: 0 }}>週末不用訂晚餐。</p>
        ) : (
          <>
            <div style={{ fontSize: 14, borderRadius: 10, padding: "8px 12px", background: past ? "#f8f3eb" : "#f8f3eb", color: past ? "#8a5a12" : C.ink, lineHeight: 1.7 }}>
              {past ? (
                canAddAfterLock
                  ? "🔒 主管已鎖單（已經跟店家訂好）。你還可以加訂（主管會收到通知），已送出的不能更改。"
                  : "🔒 主管已鎖單（已經跟店家訂好），不能再加訂或更改。要加訂請找主管或晚餐負責老師。"
              ) : (
                <>
                  點名字勾選，再點一下取消。
                  <br />
                  最後按下方「確認送出」才算訂好。全部班級都確認後，系統會自動鎖單，鎖單後就不能再改或加訂。
                </>
              )}
            </div>
            {data?.locked ? <div style={{ fontSize: 14, color: C.late, fontWeight: 700 }}>🔒 這天已結算，不能再修改。</div> : null}
            {data?.dayRow?.vendor_name ? <div style={{ fontSize: 14, color: C.muted }}>今天店家：{data.dayRow.vendor_name}</div> : null}
            {msg ? <div style={{ fontSize: 14, color: msg.startsWith("已送出") ? C.green : C.late, fontWeight: 700 }}>{msg}</div> : null}
          </>
        )}
      </div>

      {error ? <p style={{ color: C.late }}>{error}</p> : null}
      {!data || !draft ? <Skeleton /> : null}

      {data && draft && !weekend ? (
        <>
          <div style={card}>
            <strong style={{ display: "block", marginBottom: 8 }}>我自己</strong>
            {(() => {
              const key = `t:${myId}`;
              const st = draft.get(key);
              const o = orderByKey.get(key);
              return (
                <button type="button" style={{ ...chip(st, o?.is_late, past && o), width: "100%" }} onClick={() => toggle(key)}>
                  {st ? (st.other ? `另｜${myName}（別家）` : `✓ ${myName}要吃`) : `${myName}（點一下訂自己的）`}
                </button>
              );
            })()}
          </div>

          {classes.length === 0 ? (
            <p style={{ color: C.muted }}>你目前沒有負責的班級，請主管在班級管理設定班級老師。</p>
          ) : (
            classes.map((c) => {
              const classExtras = c.id === myClassId ? myExtras : [];
              const count = c.students.filter((s) => draft.has(`s:${s.id}`)).length + classExtras.filter((x) => draft.has(`x:${x.id}`)).length;
              const confirmed = confirmedClassIds.has(c.id);
              return (
                <div key={c.id} style={card}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 10 }}>
                    <strong style={{ fontSize: 17 }}>{c.class_name}</strong>
                    <span>
                      <span style={{ fontSize: 12, marginRight: 8, color: confirmed ? C.green : C.late }}>{confirmed ? "✓ 已送出" : "尚未送出"}</span>
                      <span style={{ color: C.green, fontWeight: 700 }}>{count} 份</span>
                    </span>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(92px, 1fr))", gap: 8 }}>
                    {c.students.map((s) => {
                      const key = `s:${s.id}`;
                      const st = draft.get(key);
                      const o = orderByKey.get(key);
                      return (
                        <button key={s.id} type="button" style={chip(st, o?.is_late, past && o)} onClick={() => toggle(key)}>
                          {chipText(st, givenName(s.name))}
                        </button>
                      );
                    })}
                    {classExtras.map((x) => {
                      const key = `x:${x.id}`;
                      const st = draft.get(key);
                      const o = orderByKey.get(key);
                      return (
                        <button key={x.id} type="button" style={chip(st, o?.is_late, past && o)} onClick={() => toggle(key)}>
                          {chipText(st, givenName(x.name))}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </>
      ) : null}

      {data && draft && !weekend && plan && !data.locked ? (
        <div className="ui-sticky-bottom" style={{ position: "sticky", bottom: 0, margin: "0 -16px", padding: "12px 16px calc(12px + env(safe-area-inset-bottom))", background: "rgba(255,255,255,.97)", borderTop: `1px solid ${C.line}`, boxShadow: "0 -4px 12px rgba(0,0,0,.05)", zIndex: 50 }}>
          <div style={{ maxWidth: 720, margin: "0 auto", display: "flex", gap: 10, alignItems: "center" }}>
            <span style={{ fontSize: 13, color: plan.dirty || plan.unconfirmed ? C.late : C.muted, flex: 1 }}>
              {plan.dirty ? "有變更還沒送出" : plan.unconfirmed ? "今天還沒送出" : "已送出，沒有新變更"}
            </span>
            <button
              type="button"
              disabled={!plan.dirty && !plan.unconfirmed}
              style={{ ...primaryBtn, padding: "12px 22px", fontSize: 16, opacity: !plan.dirty && !plan.unconfirmed ? 0.5 : 1 }}
              onClick={() => setConfirming(true)}
            >
              確認送出
            </button>
          </div>
        </div>
      ) : null}
      {data && draft && !weekend && plan && !data.locked ? <div className="ui-sticky-spacer" aria-hidden="true" /> : null}

      {confirming && plan ? (
        <div onClick={() => !saving && setConfirming(false)} style={{ position: "fixed", inset: 0, zIndex: 100, background: "rgba(34, 23, 14,.45)", display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
          <div onClick={(e) => e.stopPropagation()} style={{ width: "min(560px, 100%)", maxHeight: "85vh", overflowY: "auto", background: "rgba(255,255,255,0.66)", borderRadius: "18px 18px 0 0", padding: 18, display: "grid", gap: 12, boxShadow: "0 8px 24px rgba(162, 101, 47,0.08)" }}>
            <strong style={{ fontSize: 18 }}>確認 {dayLabel(day)} 晚餐</strong>
            {past ? <div style={{ fontSize: 14, color: C.late }}>主管已鎖單，這次新增的會算「加訂」，主管會另外訂並收到通知。</div> : null}

            {plan.self.state || plan.self.removed ? (
              <div style={{ fontSize: 15 }}>
                <b>我自己：</b>
                {!plan.self.state ? <span style={{ color: C.late }}>取消</span> : plan.self.state.other ? "另外點" : "要吃"}
                {plan.self.added ? <span style={{ color: C.green }}>（新增）</span> : null}

              </div>
            ) : null}
            {plan.extras.filter((e) => e.state || e.removed).map((e) => (
              <div key={e.key} style={{ fontSize: 15 }}>
                <b>{e.x.name}：</b>
                {!e.state ? <span style={{ color: C.late }}>取消</span> : e.state.other ? "另外點" : "要吃"}
                {e.added ? <span style={{ color: C.green }}>（新增）</span> : null}
              </div>
            ))}

            {plan.perClass.map((p) => {
              const total = p.normal.length + p.other.length;
              return (
                <div key={p.c.id} style={{ border: `1px solid ${C.line}`, borderRadius: 12, padding: "10px 12px", background: total ? "#fff" : "#fbf7f2", display: "grid", gap: 6 }}>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <b>{p.c.class_name}</b>
                    <b style={{ color: total ? C.green : C.late }}>{total} 份</b>
                  </div>
                  {!total ? <div style={{ fontSize: 14, color: C.late }}>今天 0 份，確定沒有人要訂嗎？</div> : null}
                  {p.normal.length ? (
                    <div style={{ fontSize: 14, lineHeight: 1.7 }}>
                      <span style={{ color: C.green, fontWeight: 700 }}>訂 {p.normal.length}：</span>
                      {p.normal.map((k) => givenName(k.s.name)).join("、")}
                    </div>
                  ) : null}
                  {p.other.length ? (
                    <div style={{ fontSize: 14, lineHeight: 1.7 }}>
                      <span style={{ color: "#c98447", fontWeight: 700 }}>另外點 {p.other.length}：</span>
                      {p.other.map((k) => `${givenName(k.s.name)}${draft.get(k.key)?.note ? `（${draft.get(k.key).note}）` : ""}`).join("、")}
                    </div>
                  ) : null}
                  {p.added.length ? <div style={{ fontSize: 13, color: C.green }}>＋ 新增：{p.added.map((k) => givenName(k.s.name)).join("、")}</div> : null}
                  {p.removed.length ? <div style={{ fontSize: 13, color: C.late }}>－ 取消：{p.removed.map((k) => givenName(k.s.name)).join("、")}</div> : null}
                </div>
              );
            })}
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" style={{ ...btn, flex: 1, padding: 12 }} disabled={saving} onClick={() => setConfirming(false)}>再檢查一下</button>
              <button type="button" style={{ ...primaryBtn, flex: 2, padding: 12, fontSize: 16 }} disabled={saving} onClick={submit}>
                {saving ? "送出中…" : "確定送出"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------
// 主管手機：看各班點餐狀況
// ---------------------------------------------------------
function DayLockButton({ day, data, currentTeacher, reload, full = false }) {
  const [busy, setBusy] = useState(false);
  if (!data || isWeekend(day)) return null;
  const lockedAt = data.dayRow?.locked_at;
  async function lock() {
    if (!(await confirmDialog(`確定鎖單？\n${dayLabel(day)} 目前共 ${data.orders.length} 份。\n鎖單後老師不能取消，新增的會算加訂。`))) return;
    setBusy(true);
    try {
      await lockDay(day, currentTeacher?.id);
      reload();
    } catch (e) {
      window.alert(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function unlock() {
    if (!(await confirmDialog("確定解除鎖單？解除後老師可以再修改、取消。"))) return;
    setBusy(true);
    try {
      await unlockDay(day);
      reload();
    } catch (e) {
      window.alert(e.message);
    } finally {
      setBusy(false);
    }
  }
  if (lockedAt) {
    const t = new Date(lockedAt);
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <Chip tone="red" icon="lock">
          已鎖單 {String(t.getHours()).padStart(2, "0")}:{String(t.getMinutes()).padStart(2, "0")}
        </Chip>
        <button type="button" style={{ ...btn, color: "#9b2c2c" }} disabled={busy} onClick={unlock}>解除鎖單</button>
      </div>
    );
  }
  return (
    <button type="button" style={{ ...btn, background: "#9b2c2c", borderColor: "#9b2c2c", color: "#fff", fontWeight: 700, ...(full ? { width: "100%", padding: 12 } : {}) }} disabled={busy} onClick={lock}>
      🔒 鎖單（已跟店家訂好）
    </button>
  );
}

function AdminDinnerMobile({ currentTeacher }) {
  const [day, setDay] = useState(localDay());
  const { data, error, reload } = useDinnerDay(day, null);
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(buildSummaryText(data));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* 複製失敗就算了 */
    }
  }

  return (
    <div style={{ padding: 16, display: "grid", gap: 12 }}>
      <div style={{ background: "rgba(255,255,255,0.66)", borderRadius: 16, padding: 16, display: "grid", gap: 10, boxShadow: "0 1px 4px rgba(0,0,0,.06)" }}>
        <DayNav day={day} setDay={setDay} />
        {data && !isWeekend(day) ? (
          <div style={{ display: "flex", alignItems: "baseline", gap: 6, background: "#f8f3eb", borderRadius: 12, padding: "12px 14px" }}>
            <span>共</span>
            <strong style={{ fontSize: 34, color: C.green, lineHeight: 1 }}>{data.orders.length}</strong>
            <span>份</span>
            <span style={{ marginLeft: "auto", fontSize: 13, color: C.muted }}>
              {data.dayRow?.vendor_name ? `${data.dayRow.vendor_name}${data.dayRow.price ? `｜${data.dayRow.price} 元` : ""}` : "店家未填"}
            </span>
          </div>
        ) : null}
        {data && !isWeekend(day) ? (
          <button type="button" style={primaryBtn} onClick={copy}>
            {copied ? "已複製 ✓" : "複製訂餐彙整（貼給店家）"}
          </button>
        ) : null}
        <DayLockButton day={day} data={data} currentTeacher={currentTeacher} reload={reload} full />
      </div>
      {error ? <p style={{ color: C.late }}>{error}</p> : null}
      {!data ? <Skeleton /> : null}
      {data && isWeekend(day) ? <p style={{ color: C.muted }}>週末沒有晚餐。</p> : null}
      {data && !isWeekend(day)
        ? data.classes.map((c) => {
            const names = orderNamesForClass(c, data.orders, data.teacherName, data.extraName);
            return (
              <div key={c.id} style={{ background: "#fff", borderRadius: 14, padding: "12px 14px", border: `1px solid ${C.line}` }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                  <strong>{c.class_name}</strong>
                  <span>
                    {data.confirmations.some((x) => x.class_id === c.id) ? (
                      <Chip tone="green" icon="check" style={{ marginRight: 8 }}>已確認</Chip>
                    ) : (
                      <Chip tone="amber" style={{ marginRight: 8 }}>未確認</Chip>
                    )}
                    <strong style={{ color: names.length ? C.green : C.muted }}>{names.length}</strong>
                  </span>
                </div>
                {names.length ? (
                  <div style={{ marginTop: 4, fontSize: 14, lineHeight: 1.7 }}>
                    {names.map((n, i) => (
                      <span key={n.id} style={{ color: n.late ? C.late : n.other ? "#c98447" : C.ink, fontWeight: n.late || n.other ? 700 : 400 }}>
                        {n.label}
                        {i < names.length - 1 ? "、" : ""}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })
        : null}
    </div>
  );
}

// ---------------------------------------------------------
// 主管電腦：每日（店家、價錢、明細）、月結、店家管理
// ---------------------------------------------------------
function AdminDayTab({ currentTeacher }) {
  const [day, setDay] = useState(localDay());
  const { data, error, reload } = useDinnerDay(day, null);
  const [form, setForm] = useState({ vendorId: "", vendorName: "", price: "", note: "" });
  const [msg, setMsg] = useState("");
  const [adding, setAdding] = useState("");

  useEffect(() => {
    if (!data) return;
    setForm({
      vendorId: data.dayRow?.vendor_id || (data.dayRow?.vendor_name ? "__other" : ""),
      vendorName: data.dayRow?.vendor_name || "",
      price: data.dayRow?.price ?? "",
      note: data.dayRow?.note || "",
    });
  }, [data?.day, data?.dayRow?.updated_at]);

  const activeVendors = (data?.vendors || []).filter((v) => v.is_active);

  async function saveDay() {
    try {
      const vendor = activeVendors.find((v) => v.id === form.vendorId);
      await saveDinnerDay(day, {
        vendorId: vendor?.id || null,
        vendorName: vendor ? vendor.name : form.vendorName.trim(),
        price: form.price,
        note: form.note,
      });
      setMsg("已儲存。");
      reload();
    } catch (e) {
      setMsg(`儲存失敗：${e.message}`);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(buildSummaryText(data));
      setMsg("已複製彙整。");
    } catch {
      setMsg("複製失敗。");
    }
  }

  async function toggleStudent(c, s, order) {
    try {
      if (order) await removeOrder(order.id);
      else await addOrder({ day, classId: c.id, studentId: s.id });
      reload();
    } catch (e) {
      setMsg(e.message);
    }
  }

  async function confirmClass(c, count) {
    if (!count && !(await confirmDialog(`${c.class_name} 今天 0 份，確定沒有人要訂嗎？`))) return;
    try {
      await submitDinner({ day, adds: [], removes: [], classIds: [c.id], teacherId: currentTeacher?.id, counts: { [c.id]: count } });
      reload();
    } catch (e) {
      setMsg(e.message);
    }
  }

  async function confirmAll() {
    const pending = (data?.classes || []).filter((c) => !data.confirmations.some((x) => x.class_id === c.id));
    if (!pending.length) return;
    const zero = pending.filter((c) => !data.orders.some((o) => o.class_id === c.id));
    const lines = pending.map((c) => `${c.class_name}：${data.orders.filter((o) => o.class_id === c.id).length} 份`).join("\n");
    if (!(await confirmDialog(`確認以下 ${pending.length} 班？\n${lines}${zero.length ? `\n\n其中 ${zero.map((c) => c.class_name).join("、")} 是 0 份。` : ""}`))) return;
    try {
      await submitDinner({
        day,
        adds: [],
        removes: [],
        classIds: pending.map((c) => c.id),
        teacherId: currentTeacher?.id,
        counts: Object.fromEntries(pending.map((c) => [c.id, data.orders.filter((o) => o.class_id === c.id).length])),
      });
      reload();
    } catch (e) {
      setMsg(e.message);
    }
  }

  // 掛在負責老師的班（老師畫面用的是第一個班，這裡一樣）
  function extraClassId(x) {
    const order = data?.orders.find((o) => o.extra_diner_id === x.id);
    if (order?.class_id) return order.class_id;
    return (data?.classes || []).find((c) => c.teachers.some((t) => t.id === x.teacher_id))?.id || null;
  }

  async function toggleExtra(x, order) {
    try {
      if (order) await removeOrder(order.id);
      else await addOrder({ day, classId: extraClassId(x), extraDinerId: x.id });
      reload();
    } catch (e) {
      setMsg(e.message);
    }
  }

  async function addTeacher(c, teacherId) {
    if (!teacherId) return;
    try {
      await addOrder({ day, classId: c.id, teacherId });
      setAdding("");
      reload();
    } catch (e) {
      setMsg(e.message.includes("duplicate") ? "這位老師已經訂過了。" : e.message);
    }
  }

  const dayPrice = data?.dayRow?.price;

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
        <div style={{ width: 280 }}><DayNav day={day} setDay={setDay} /></div>
        <input type="date" style={input} value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
        {data ? <strong style={{ fontSize: 18 }}>共 {data.orders.length} 份</strong> : null}
        {data ? <button type="button" style={btn} onClick={copy}>複製訂餐彙整</button> : null}
        {data && !isWeekend(day) && data.classes.some((c) => !data.confirmations.some((x) => x.class_id === c.id)) ? (
          <button type="button" style={{ ...btn, borderColor: C.late, color: C.late }} onClick={confirmAll}>
            確認全部未確認的班（{data.classes.filter((c) => !data.confirmations.some((x) => x.class_id === c.id)).length}）
          </button>
        ) : null}
        <DayLockButton day={day} data={data} currentTeacher={currentTeacher} reload={reload} />
      </div>

      <div style={{ background: "#fff", border: `1px solid ${C.line}`, borderRadius: 14, padding: 14, display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
        <label style={{ display: "grid", gap: 4, fontSize: 13, color: C.muted }}>
          店家
          <select
            style={{ ...input, minWidth: 180 }}
            value={form.vendorId}
            onChange={(e) => {
              const v = activeVendors.find((x) => x.id === e.target.value);
              setForm({
                ...form,
                vendorId: e.target.value,
                vendorName: v ? v.name : e.target.value === "__other" ? form.vendorName : "",
                price: v && v.default_price !== null ? v.default_price : form.price,
              });
            }}
          >
            <option value="">（還沒決定）</option>
            {activeVendors.map((v) => (
              <option key={v.id} value={v.id}>{v.name}{v.default_price !== null ? `｜${v.default_price}` : ""}</option>
            ))}
            <option value="__other">其他（自己輸入）</option>
          </select>
        </label>
        {form.vendorId === "__other" ? (
          <label style={{ display: "grid", gap: 4, fontSize: 13, color: C.muted }}>
            店名
            <input style={input} value={form.vendorName} onChange={(e) => setForm({ ...form, vendorName: e.target.value })} placeholder="例如：巷口炒飯" />
          </label>
        ) : null}
        <label style={{ display: "grid", gap: 4, fontSize: 13, color: C.muted }}>
          每份價錢
          <input style={{ ...input, width: 100 }} type="number" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} placeholder="可之後補" />
        </label>
        <label style={{ display: "grid", gap: 4, fontSize: 13, color: C.muted, flex: 1, minWidth: 160 }}>
          備註
          <input style={input} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
        </label>
        <button type="button" style={primaryBtn} onClick={saveDay}>儲存</button>
      </div>
      {data?.locked ? (
        <div style={{ background: "#fdecea", color: "#9b2c2c", borderRadius: 10, padding: "8px 12px", fontSize: 14, fontWeight: 700 }}>
          🔒 這天所在的帳期已結算鎖定，不能修改。要改請到「月結」解除鎖定。
        </div>
      ) : null}
      {msg ? <div style={{ color: msg.includes("鎖定") || msg.includes("失敗") ? C.late : C.green, fontSize: 14 }}>{msg}</div> : null}
      {error ? <div style={{ color: C.late }}>{error}</div> : null}
      {!data ? <Skeleton /> : null}

      <datalist id="dinner-vendor-list">
        {(data?.vendors || []).filter((v) => v.is_active).map((v) => (
          <option key={v.id} value={v.name} />
        ))}
      </datalist>
      {data ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: 12, pointerEvents: data.locked ? "none" : "auto", opacity: data.locked ? 0.6 : 1 }}>
          {data.classes.map((c) => {
            const classOrders = data.orders.filter((o) => o.class_id === c.id);
            const teacherOrders = classOrders.filter((o) => o.teacher_id);
            return (
              <div key={c.id} style={{ background: "#fff", border: `1px solid ${C.line}`, borderRadius: 14, padding: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                  <strong>{c.class_name}</strong>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                    {data.confirmations.some((x) => x.class_id === c.id) ? (
                      <Chip tone="green" icon="check">已確認</Chip>
                    ) : (
                      <button
                        type="button"
                        style={{ ...btn, padding: "3px 10px", fontSize: 12, borderColor: C.late, color: C.late }}
                        onClick={() => confirmClass(c, classOrders.length)}
                        title="點完名字後按這裡，就跟老師按確認送出一樣"
                      >
                        確認這班
                      </button>
                    )}
                    <strong style={{ color: C.green }}>{classOrders.length} 份</strong>
                  </span>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {c.students.map((s) => {
                    const order = data.orders.find((o) => o.student_id === s.id);
                    return (
                      <span key={s.id} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                        <button
                          type="button"
                          onClick={() => toggleStudent(c, s, order)}
                          style={{
                            ...btn,
                            padding: "5px 10px",
                            fontSize: 13,
                            borderColor: order ? (order.is_late ? C.late : order.is_other ? "#c98447" : C.green) : C.line,
                            background: order ? (order.is_late ? "#f9f4ec" : order.is_other ? "#eaf1ff" : "#f8f3eb") : "#fff",
                            color: order ? (order.is_late ? C.late : order.is_other ? "#c98447" : C.green) : C.muted,
                            fontWeight: order ? 700 : 400,
                          }}
                          title={order ? "點一下取消" : "點一下訂餐"}
                        >
                          {order?.is_other ? "另｜" : ""}
                          {givenName(s.name)}
                        </button>
                        {order ? (
                          <button
                            type="button"
                            title={order.is_other ? "改回一般" : "改成另外點（別家）"}
                            onClick={() => setOrderIsOther(order.id, !order.is_other).then(reload).catch((er) => setMsg(er.message))}
                            style={{
                              ...btn,
                              padding: "3px 7px",
                              fontSize: 12,
                              borderColor: "#9db8f0",
                              background: order.is_other ? "#c98447" : "#fff",
                              color: order.is_other ? "#fff" : "#c98447",
                            }}
                          >
                            另
                          </button>
                        ) : null}
                        {order?.is_other ? (
                          <input
                            list="dinner-vendor-list"
                            style={{ ...input, width: 96, padding: "4px 6px", fontSize: 13, borderColor: "#9db8f0" }}
                            placeholder="店家"
                            defaultValue={order.other_vendor || ""}
                            onBlur={(e) => {
                              const v = e.target.value.trim();
                              if (v !== (order.other_vendor || "")) setOrderOther(order.id, { otherVendor: v, price: order.price }).then(reload).catch((er) => setMsg(er.message));
                            }}
                          />
                        ) : null}
                        {order ? (
                          <input
                            style={{ ...input, width: 64, padding: "4px 6px", fontSize: 13, ...(order.is_other && (order.price === null || order.price === undefined) && !((order.other_vendor || "").trim() && (order.other_vendor || "").trim() === (data.dayRow?.vendor_name || "").trim() && dayPrice !== null && dayPrice !== undefined) ? { borderColor: C.late } : {}) }}
                            type="number"
                            placeholder={order.is_other && (order.other_vendor || "").trim() !== (data.dayRow?.vendor_name || "").trim() ? "價" : dayPrice ?? "價"}
                            defaultValue={order.price ?? ""}
                            onBlur={(e) => {
                              const v = e.target.value;
                              if (String(v) !== String(order.price ?? "")) setOrderPrice(order.id, v).then(reload).catch((er) => setMsg(er.message));
                            }}
                            title="跟當天價錢不同才填"
                          />
                        ) : null}
                      </span>
                    );
                  })}
                  {(data.extras || []).filter((x) => extraClassId(x) === c.id).map((x) => {
                    const order = data.orders.find((o) => o.extra_diner_id === x.id);
                    return (
                      <span key={x.id} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                        <button
                          type="button"
                          onClick={() => toggleExtra(x, order)}
                          style={{ ...btn, padding: "5px 10px", fontSize: 13, borderColor: order ? C.green : C.line, background: order ? "#f8f3eb" : "#fff", color: order ? C.green : C.muted, fontWeight: order ? 700 : 400 }}
                          title={order ? "點一下取消" : "點一下訂餐"}
                        >
                          {givenName(x.name)}
                        </button>
                        {order ? (
                          <input
                            style={{ ...input, width: 64, padding: "4px 6px", fontSize: 13 }}
                            type="number"
                            placeholder={dayPrice ?? "價"}
                            defaultValue={order.price ?? ""}
                            onBlur={(e) => {
                              const v = e.target.value;
                              if (String(v) !== String(order.price ?? "")) setOrderPrice(order.id, v).then(reload).catch((er) => setMsg(er.message));
                            }}
                          />
                        ) : null}
                      </span>
                    );
                  })}
                </div>
                <div style={{ marginTop: 8, display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", fontSize: 13 }}>
                  {teacherOrders.map((o) => (
                    <span key={o.id} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <button type="button" style={{ ...btn, padding: "5px 10px", fontSize: 13, borderColor: C.green, background: "#f8f3eb", color: C.green, fontWeight: 700 }} onClick={() => removeOrder(o.id).then(reload).catch((er) => setMsg(er.message))} title="點一下取消">
                        {givenName(data.teacherName(o.teacher_id))}老師
                      </button>
                      <input
                        style={{ ...input, width: 64, padding: "4px 6px", fontSize: 13 }}
                        type="number"
                        placeholder={dayPrice ?? "價"}
                        defaultValue={o.price ?? ""}
                        onBlur={(e) => {
                          const v = e.target.value;
                          if (String(v) !== String(o.price ?? "")) setOrderPrice(o.id, v).then(reload).catch((er) => setMsg(er.message));
                        }}
                      />
                    </span>
                  ))}
                  {adding === c.id ? (
                    <select style={{ ...input, padding: "4px 6px", fontSize: 13 }} defaultValue="" onChange={(e) => addTeacher(c, e.target.value)}>
                      <option value="">選老師…</option>
                      {c.teachers.filter((t) => !teacherOrders.some((o) => o.teacher_id === t.id) && !data.orders.some((o) => o.teacher_id === t.id)).map((t) => (
                        <option key={t.id} value={t.id}>{t.name}</option>
                      ))}
                    </select>
                  ) : (
                    <button type="button" style={{ ...btn, padding: "4px 10px", fontSize: 13 }} onClick={() => setAdding(c.id)}>＋ 老師</button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
      <p style={{ color: C.muted, fontSize: 13 }}>
        點名字可以幫忙訂或取消（主管不受鎖單限制）。綠色名字旁的小格子只有價錢跟當天不同時才要填，空白就用當天價錢。
        <b style={{ color: C.late }}>橘色是鎖單後加訂</b>，會自動當成另外點：請在旁邊補店家和價錢（不會套用當天價錢）。
        名字旁的 <b style={{ color: "#c98447" }}>「另」</b> 也可以手動把孩子改成另外點別家；再按一次改回一般。
      </p>
    </div>
  );
}

// 選帳期：上一期／下一期按鈕＋下拉選單（Safari 沒有月份選擇器，打字會打到一半）
function shiftMonth(m, n) {
  const [y, mm] = m.split("-").map(Number);
  const d = new Date(y, mm - 1 + n, 1, 12);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function MonthPicker({ value, onChange }) {
  const now = billingMonthOf(localDay());
  const opts = [];
  for (let i = 2; i >= -24; i -= 1) opts.push(shiftMonth(now, i));
  if (!opts.includes(value)) opts.push(value);
  const label = (m) => `${m.slice(0, 4)} 年 ${Number(m.slice(5))} 月`;
  const arrow = { ...btn, padding: "6px 12px", fontSize: 16, lineHeight: 1 };
  return (
    <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
      <button type="button" style={arrow} onClick={() => onChange(shiftMonth(value, -1))} aria-label="上一期">‹</button>
      <select style={{ ...input, width: "auto" }} value={value} onChange={(e) => onChange(e.target.value)}>
        {opts.map((m) => <option key={m} value={m}>{label(m)}</option>)}
      </select>
      <button type="button" style={arrow} onClick={() => onChange(shiftMonth(value, 1))} aria-label="下一期">›</button>
    </span>
  );
}

function AdminMonthTab({ currentTeacher, viewer = false }) {
  const [month, setMonth] = useState(() => billingMonthOf(localDay()));
  const [data, setData] = useState(null);
  const [lock, setLock] = useState(null);
  const [payments, setPayments] = useState(new Map());
  const [receipts, setReceipts] = useState([]);
  const [handovers, setHandovers] = useState([]);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const range = billingRange(month);
  const rangeLabel = `${dayLabel(range.start)}～${dayLabel(range.lastFriday)}`;

  useEffect(() => {
    let alive = true;
    setData(null);
    setError("");
    Promise.all([
      loadDinnerMonth(month),
      loadBillingLock(month),
      loadPayments(month).catch(() => new Map()),
      loadTeacherMealReceipts(month).catch(() => []),
      loadCompanyHandovers(month).catch(() => []),
    ])
      .then(([d, l, pm, rc, ho]) => {
        if (!alive) return;
        setData(d);
        setLock(l);
        setPayments(pm);
        setReceipts(rc);
        setHandovers(ho);
      })
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [month, tick]);

  const [boss, setBoss] = useState(null);
  useEffect(() => {
    if (viewer) return;
    bossAccess().then(setBoss).catch(() => setBoss(null));
  }, [viewer]);

  async function toggleBoss() {
    const next = !boss?.enabled;
    if (next && !(await confirmDialog(`讓總校主管（${boss?.name || "檢視帳號"}，帳號 ${boss?.username || ""}）登入後可以看晚餐月結，包含廠商戶名與匯款帳號，並填匯款日期？`))) return;
    try {
      setBoss(await bossAccess(next));
      toast(next ? "已開放總校主管查看月結" : "已關閉總校主管查看月結");
    } catch (e) {
      toast(e.message, "error");
    }
  }

  async function changePaid(payee, amount, value) {
    try {
      if (viewer) await reportPayment(month, payee, value);
      else await savePayment(month, payee, amount, value, "秋萍老師");
      setPayments(await loadPayments(month));
    } catch (e) {
      window.alert(`匯款日期存檔失敗：${e.message}`);
    }
  }

  function PaidCell({ payee, amount }) {
    const r = payments.get(payee);
    return (
      <span style={{ display: "inline-flex", gap: 6, alignItems: "center", fontSize: 13, whiteSpace: "nowrap" }}>
        {r?.paid_on ? <Chip tone="green" icon="check">已匯</Chip> : <Chip tone="amber">未匯款</Chip>}
        <input
          type="date"
          style={{ ...input, padding: "2px 6px", fontSize: 13, width: 140 }}
          value={r?.paid_on || ""}
          onChange={(e) => changePaid(payee, amount, e.target.value)}
        />
        {r?.paid_on ? (
          <button type="button" style={{ ...btn, padding: "2px 8px", fontSize: 12 }} onClick={() => changePaid(payee, amount, "")}>清除</button>
        ) : null}
        {r?.paid_on && r?.reported_by ? <span style={{ color: C.muted }}>（{r.reported_by}填）</span> : null}
      </span>
    );
  }

  async function doLock() {
    if (table?.missingDays.length) {
      if (!(await confirmDialog(`還有 ${table.missingDays.length} 天沒填價錢，確定要先鎖定嗎？`))) return;
    }
    if (!(await confirmDialog(`確定結算 ${Number(month.slice(5))} 月帳期（${rangeLabel}）？\n鎖定後這段期間的訂單和價錢都不能再改。`))) return;
    try {
      await lockBilling(month, currentTeacher?.id);
      setTick((t) => t + 1);
    } catch (e) {
      setError(e.message);
    }
  }

  const [pushing, setPushing] = useState(false);
  async function doPush() {
    const warn = table?.missingDays.length ? `\n\n⚠️ 還有 ${table.missingDays.length} 天沒填價錢，金額會不含那些。` : "";
    if (!(await confirmDialog(`把 ${Number(month.slice(5))} 月晚餐月結（${rangeLabel}）用 LINE 傳給你和總校主管？${warn}`))) return;
    setPushing(true);
    try {
      // 附一份 Excel（不含銀行帳號）給總校主管開單
      let filePath = null;
      const wb = buildWorkbook(false);
      if (wb) {
        const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" });
        filePath = await uploadBillingExcel(month, buf);
      }
      const r = await pushBilling(month, filePath, excelName());
      window.alert(r.message || "已傳送");
    } catch (e) {
      window.alert(`傳送失敗：${e.message}`);
    } finally {
      setPushing(false);
    }
  }

  async function doUnlock() {
    if (!(await confirmDialog(`確定解除 ${Number(month.slice(5))} 月的結算鎖定？\n解除後老師和你都可以再修改這段期間的訂單。`))) return;
    try {
      await unlockBilling(month);
      setTick((t) => t + 1);
    } catch (e) {
      setError(e.message);
    }
  }

  const table = useMemo(() => {
    if (!data) return null;
    const dayMap = new Map(data.days.map((d) => [d.order_date, d]));
    const dates = [...new Set(data.orders.map((o) => o.order_date))].sort();
    const classMap = new Map(data.classes.map((c) => [c.id, c.class_name]));
    const dirMap = new Map(data.directory.map((t) => [t.id, t.chinese_name || t.english_name || "老師"]));
    const rows = new Map();
    for (const o of data.orders) {
      const key = o.student_id ? `s:${o.student_id}` : o.extra_diner_id ? `x:${o.extra_diner_id}` : `t:${o.teacher_id}`;
      if (!rows.has(key)) {
        rows.set(key, {
          key,
          className: o.teacher_id ? "老師" : classMap.get(o.class_id) || (o.extra_diner_id ? "其他" : ""),
          name: o.teacher_id
            ? `${dirMap.get(o.teacher_id)}`
            : o.extra_diner_id
              ? o.dinner_extra_diners?.name || "其他"
              : o.students?.chinese_name || o.students?.english_name || "",
          isTeacher: Boolean(o.teacher_id),
          cells: {},
        });
      }
      const dayRow = dayMap.get(o.order_date);
      // 加點選的剛好是當天的廠商 → 用當天價錢
      const sameVendor = o.is_other && (o.other_vendor || "").trim() && (o.other_vendor || "").trim() === (dayRow?.vendor_name || "").trim();
      const price = o.price ?? (!o.is_other || sameVendor ? dayRow?.price ?? null : null);
      rows.get(key).cells[o.order_date] = { price, late: o.is_late, other: o.is_other, vendor: o.other_vendor };
    }
    const list = [...rows.values()].sort((a, b) =>
      a.isTeacher !== b.isTeacher ? (a.isTeacher ? 1 : -1) : a.className.localeCompare(b.className, "zh-Hant") || a.name.localeCompare(b.name, "zh-Hant")
    );
    for (const r of list) {
      const vals = Object.values(r.cells);
      r.total = vals.reduce((s, c) => s + (c.price === null ? 0 : Number(c.price)), 0);
      r.missing = vals.filter((c) => c.price === null).length;
    }
    const missingDays = dates.filter((d) =>
      data.orders.some(
        (o) =>
          o.order_date === d &&
          (o.price === null || o.price === undefined) &&
          ((o.is_other && (o.other_vendor || "").trim() !== (dayMap.get(d)?.vendor_name || "").trim()) ||
            dayMap.get(d)?.price === null ||
            dayMap.get(d)?.price === undefined)
      )
    );
    const colTotals = Object.fromEntries(dates.map((d) => [d, list.reduce((s, r) => s + (r.cells[d]?.price ? Number(r.cells[d].price) : 0), 0)]));
    const colCounts = Object.fromEntries(dates.map((d) => [d, list.filter((r) => r.cells[d]).length]));
    return { dates, list, dayMap, missingDays, colTotals, colCounts, grand: list.reduce((s, r) => s + r.total, 0) };
  }, [data]);

  const payouts = useMemo(() => (data ? buildPayouts(data) : null), [data]);
  // 老師自己訂的餐（私下付給主管）
  // 合作店家（有帳號、公司直接匯）的老師餐：老師的錢你另外交公司，不從你這筆扣；只扣非合作店家（你先付）的
  const directNames = useMemo(() => new Set((payouts?.direct || []).map((p) => p.name)), [payouts]);
  const teacherMeals = useMemo(() => {
    if (!table) return [];
    return table.list
      .filter((r) => r.isTeacher)
      .map((r) => {
        let selfAmount = 0;
        for (const [d, c] of Object.entries(r.cells)) {
          if (c.price === null || c.price === undefined) continue;
          const vendorName = ((c.other ? c.vendor : table.dayMap.get(d)?.vendor_name) || "").trim();
          if (!directNames.has(vendorName)) selfAmount += Number(c.price);
        }
        return { ...r, selfAmount };
      });
  }, [table, directNames]);
  // 老師可以分很多次給：收到的錢先抵你墊的（非合作），多的才是要交公司的（合作店家）
  const teacherLedger = useMemo(
    () =>
      teacherMeals.map((r) => {
        const id = r.key.slice(2);
        const list = receipts.filter((x) => x.teacher_id === id);
        const received = list.reduce((sum, x) => sum + Number(x.amount), 0);
        const coAmount = r.total - r.selfAmount;
        const selfGot = Math.min(received, r.selfAmount);
        const coGot = Math.max(0, Math.min(received - r.selfAmount, coAmount));
        return { ...r, id, list, received, coAmount, selfGot, coGot, owe: Math.max(0, r.total - received), extra: Math.max(0, received - r.total) };
      }),
    [teacherMeals, receipts]
  );
  const teacherPaidSum = teacherLedger.reduce((sum, r) => sum + r.selfGot, 0);
  const selfTotal = teacherLedger.reduce((sum, r) => sum + r.selfAmount, 0);
  const coTotal = teacherLedger.reduce((sum, r) => sum + r.coAmount, 0);
  const coCollected = teacherLedger.reduce((sum, r) => sum + r.coGot, 0);
  const handedSum = handovers.reduce((sum, x) => sum + Number(x.amount), 0);
  const onHand = coCollected - handedSum;
  const selfNet = payouts ? payouts.self.amount - teacherPaidSum : 0;
  const [receiveFor, setReceiveFor] = useState(null);
  const [receiveAmt, setReceiveAmt] = useState("");
  const [handOpen, setHandOpen] = useState(false);
  const [handAmt, setHandAmt] = useState("");

  async function refreshLedger() {
    const [rc, ho] = await Promise.all([loadTeacherMealReceipts(month), loadCompanyHandovers(month)]);
    setReceipts(rc);
    setHandovers(ho);
  }

  async function saveReceipt(row) {
    const amt = Math.round(Number(receiveAmt));
    if (!(amt > 0)) return toast("請輸入金額", "error");
    try {
      await addTeacherMealReceipt(month, row.id, amt);
      setReceiveFor(null);
      await refreshLedger();
      toast(`已記 ${row.name} ${amt} 元`);
    } catch (e) {
      toast(e.message, "error");
    }
  }

  async function removeReceipt(row, x) {
    if (!(await confirmDialog(`刪掉 ${row.name} ${x.received_on.slice(5).replace("-", "/")} 收的 ${Number(x.amount)} 元？`))) return;
    try {
      await deleteTeacherMealReceipt(x.id);
      await refreshLedger();
    } catch (e) {
      toast(e.message, "error");
    }
  }

  async function saveHandover() {
    const amt = Math.round(Number(handAmt));
    if (!(amt > 0)) return toast("請輸入金額", "error");
    try {
      await addCompanyHandover(month, amt);
      setHandOpen(false);
      await refreshLedger();
      toast(`已記交公司 ${amt} 元`);
    } catch (e) {
      toast(e.message, "error");
    }
  }

  async function removeHandover(x) {
    if (!(await confirmDialog(`刪掉 ${x.handed_on.slice(5).replace("-", "/")} 交公司的 ${Number(x.amount)} 元？`))) return;
    try {
      await deleteCompanyHandover(x.id);
      await refreshLedger();
    } catch (e) {
      toast(e.message, "error");
    }
  }

  function excelName() {
    return `晚餐月結_${month}（${range.start.slice(5).replace("-", "")}-${range.lastFriday.slice(5).replace("-", "")}）${lock ? "_已結算" : ""}.xlsx`;
  }

  function exportExcel() {
    const wb = buildWorkbook(true);
    if (wb) XLSX.writeFile(wb, excelName());
  }

  function buildWorkbook(withAccounts) {
    if (!table) return null;
    const header1 = ["班級", "姓名", ...table.dates.map((d) => dayLabel(d)), "總計"];
    const header2 = ["", "店家", ...table.dates.map((d) => table.dayMap.get(d)?.vendor_name || ""), ""];
    const body = table.list.map((r) => [
      r.className,
      r.name,
      ...table.dates.map((d) => (r.cells[d] ? (r.cells[d].price === null ? "待補" : Number(r.cells[d].price)) : "")),
      r.total,
    ]);
    const foot = ["", "份數", ...table.dates.map((d) => table.colCounts[d]), ""];
    const foot2 = ["", "金額", ...table.dates.map((d) => table.colTotals[d]), table.grand];
    const ws = XLSX.utils.aoa_to_sheet([header1, header2, ...body, foot, foot2]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, month);
    if (payouts) {
      const rows = [
        withAccounts ? ["付款對象", "份數", "金額", "待補價錢", "銀行", "帳號", "戶名", "說明", "匯款日期"] : ["付款對象", "份數", "金額", "待補價錢", "", "", "", "說明", "匯款日期"],
      ];
      payouts.direct.forEach((p) =>
        rows.push(
          withAccounts
            ? [p.account.account_name ? `${p.account.account_name}／${p.name}` : p.name, p.count, p.amount, p.missing || "", p.account.bank_name || "", p.account.account_no || "", p.account.account_name || "", "", payments.get(p.name)?.paid_on || ""]
            : [p.account.account_name ? `${p.account.account_name}／${p.name}` : p.name, p.count, p.amount, p.missing || "", "", "", "", "", payments.get(p.name)?.paid_on || ""]
        )
      );
      if (payouts.self.count) {
        rows.push([
          payouts.self.name,
          payouts.self.count,
          Math.round(selfNet),
          payouts.self.missing || "",
          "",
          "",
          "",
          payouts.self.parts.map((p) => `${p.name} ${p.count}份 ${p.amount}元`).join("、"),
          payments.get(payouts.self.name)?.paid_on || "",
        ]);
      }
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "付款");
    }
    return wb;
  }

  const th = { padding: "6px 8px", borderBottom: `1px solid ${C.line}`, background: "#f8f2ea", fontSize: 12.5, whiteSpace: "nowrap", position: "sticky", top: 0 };
  const td = { padding: "5px 8px", borderBottom: "1px solid #f6f0e8", fontSize: 13.5, textAlign: "center", whiteSpace: "nowrap" };

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <MonthPicker value={month} onChange={setMonth} />
        <span style={{ color: C.muted }}>帳期 {rangeLabel}</span>
        {table ? <strong>合計 {table.grand.toLocaleString()} 元</strong> : null}
        <button type="button" style={btn} onClick={exportExcel} disabled={!table}>匯出 Excel</button>
        {viewer ? null : <button type="button" style={btn} onClick={doPush} disabled={!table || pushing}>{pushing ? "傳送中…" : "📤 傳給我和總校主管"}</button>}
        {viewer ? (
          lock ? <Chip tone="red" icon="lock">已結算（{new Date(lock.locked_at).toLocaleDateString("zh-TW")}）</Chip> : null
        ) : lock ? (
          <>
            <Chip tone="red" icon="lock">已結算（{new Date(lock.locked_at).toLocaleDateString("zh-TW")}）</Chip>
            <button type="button" style={{ ...btn, color: "#9b2c2c" }} onClick={doUnlock}>解除鎖定</button>
          </>
        ) : (
          <button type="button" style={primaryBtn} onClick={doLock} disabled={!table}>結算並鎖定</button>
        )}
      </div>
      <p style={{ color: C.muted, fontSize: 13, margin: 0 }}>帳期規則：每一週看週五落在哪個月，整週就算那個月。</p>
      {!viewer && boss ? (
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, color: C.ink, cursor: "pointer" }}>
          <input type="checkbox" checked={Boolean(boss.enabled)} onChange={toggleBoss} />
          讓總校主管（{boss.name}）登入查看月結與匯款帳號
          {boss.enabled ? <Chip tone="blue">已開放</Chip> : <Chip tone="gray">未開放</Chip>}
        </label>
      ) : null}
      {error ? <p style={{ color: C.late }}>{error}</p> : null}
      {table?.missingDays.length ? (
        <div style={{ background: "#f8f3eb", color: "#8a5a12", borderRadius: 10, padding: "8px 12px", fontSize: 14 }}>
          ⚠️ 這幾天還沒填價錢：{table.missingDays.map((d) => `${dayLabel(d)}${table.dayMap.get(d)?.vendor_name ? ` ${table.dayMap.get(d).vendor_name}` : ""}`).join("、")}。請到「每日」補上。
        </div>
      ) : null}
      {payouts && (payouts.direct.length || payouts.self.count) ? (
        <div style={{ background: "#fff", border: `1px solid ${C.line}`, borderRadius: 12, padding: 14, display: "grid", gap: 8 }}>
          <strong style={{ fontSize: 16 }}>💰 付款明細｜{rangeLabel}</strong>
          {payouts.direct.map((p) => (
            <div key={p.name} style={{ display: "flex", flexWrap: "wrap", gap: "6px 14px", alignItems: "center", borderTop: "1px solid #f6f0e8", paddingTop: 8 }}>
              <b style={{ minWidth: 170 }}>{p.account.account_name ? `${p.account.account_name}／${p.name}` : p.name}</b>
              <span style={{ color: C.muted }}>{p.count} 份</span>
              <b style={{ fontSize: 17, color: C.green }}>
                {p.amount.toLocaleString()} 元{p.missing ? <span style={{ color: C.late, fontSize: 12 }}>（{p.missing} 筆待補）</span> : null}
              </b>
              <span style={{ fontSize: 13, color: C.ink }}>
                {[p.account.bank_name, p.account.account_no].filter(Boolean).join(" ")}
              </span>
              <PaidCell payee={p.name} amount={Math.round(p.amount)} />
            </div>
          ))}
          {payouts.self.count ? (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 14px", alignItems: "center", borderTop: "1px solid #f6f0e8", paddingTop: 8 }}>
              <b style={{ minWidth: 170 }}>{payouts.self.name}</b>
              <span style={{ color: C.muted }}>{payouts.self.count} 份</span>
              <b style={{ fontSize: 17, color: selfNet < 0 ? C.late : C.green }}>
                {selfNet < 0 ? `需退回 ${(-selfNet).toLocaleString()} 元` : `${selfNet.toLocaleString()} 元`}
                {payouts.self.missing ? <span style={{ color: C.late, fontSize: 12 }}>（{payouts.self.missing} 筆待補）</span> : null}
              </b>
              {teacherPaidSum ? (
                <span style={{ fontSize: 13, color: C.muted }}>
                  {payouts.self.amount.toLocaleString()} − 老師已付 {teacherPaidSum.toLocaleString()}
                </span>
              ) : null}
              <PaidCell payee={payouts.self.name} amount={Math.round(selfNet)} />
            </div>
          ) : null}
          <span style={{ fontSize: 12, color: C.muted }}>合作店家在「合作店家」填了帳號就會直接列出；沒填帳號的店家都歸給秋萍老師。</span>
        </div>
      ) : null}
      {teacherMeals.length ? (
        <div style={{ background: "rgba(255,255,255,0.66)", border: `1px solid ${C.line}`, borderRadius: 12, padding: 14, display: "grid", gap: 8 }}>
          <strong style={{ fontSize: 16 }}>🧑‍🏫 老師自己訂的餐</strong>
          <span style={{ fontSize: 13, color: C.muted }}>
            老師每給一次錢就按「＋收錢」記一筆，一次給或分很多次都可以。收到的錢先抵你墊的（非合作店家），多的就是要交公司的（合作店家）。
          </span>
          {teacherLedger.map((r) => {
            const pct = r.total ? Math.min(100, (r.received / r.total) * 100) : 100;
            const open = receiveFor === r.id;
            return (
              <div key={r.key} className="tmeal">
                <div className="tmeal__row">
                  <b className="tmeal__name">{r.name}</b>
                  <span className="tmeal__total">
                    <b>{r.total.toLocaleString()} 元</b>
                    <small>{Object.keys(r.cells).length} 份</small>
                  </span>
                  <div className="tmeal__mid">
                    <div className="tmeal__bar"><i style={{ width: `${pct}%` }} /></div>
                    <div className="tmeal__chips">
                      {r.selfAmount ? <span className="tmeal__pill is-me">還你 {r.selfAmount.toLocaleString()}</span> : null}
                      {r.coAmount ? <span className="tmeal__pill is-co">交公司 {r.coAmount.toLocaleString()}</span> : null}
                      {r.list.map((x) => (
                        <span key={x.id} className="tmeal__log">
                          {x.received_on.slice(5).replace("-", "/")} 收 {Number(x.amount).toLocaleString()}
                          {viewer ? null : (
                            <button type="button" className="tmeal__x" title="刪掉這筆" onClick={() => removeReceipt(r, x)}>×</button>
                          )}
                        </span>
                      ))}
                    </div>
                  </div>
                  <span className="tmeal__st">
                    {r.owe === 0 ? (
                      <Chip tone="green" icon="check">付清{r.extra ? `（多收 ${r.extra}）` : ""}</Chip>
                    ) : (
                      <>
                        <span className="tmeal__owe">還差 {r.owe.toLocaleString()}</span>
                        {viewer ? null : (
                          <button
                            type="button"
                            className="tmeal__add"
                            onClick={() => {
                              setReceiveFor(open ? null : r.id);
                              setReceiveAmt(String(r.owe));
                            }}
                          >
                            ＋收錢
                          </button>
                        )}
                      </>
                    )}
                  </span>
                </div>
                {open ? (
                  <div className="tmeal__pop">
                    <b>{r.name} 收多少？</b>
                    <input type="number" inputMode="numeric" min="1" value={receiveAmt} autoFocus onChange={(e) => setReceiveAmt(e.target.value)} onKeyDown={(e) => e.key === "Enter" && saveReceipt(r)} />
                    <button type="button" className="tmeal__quick" onClick={() => setReceiveAmt(String(r.owe))}>全部 {r.owe}</button>
                    <button type="button" className="tmeal__save" onClick={() => saveReceipt(r)}>記下來（今天 {localDay().slice(5).replace("-", "/")}）</button>
                    <button type="button" className="tmeal__cancel" onClick={() => setReceiveFor(null)}>取消</button>
                  </div>
                ) : null}
              </div>
            );
          })}
          <div className="tmeal__sum">
            <div className="tmeal__box is-me">
              <span className="tmeal__lbl">① 給你的（你先墊的）</span>
              <div>
                <b>已收 {teacherPaidSum.toLocaleString()}</b>
                <small>／共 {selfTotal.toLocaleString()}{selfTotal - teacherPaidSum ? `，還差 ${(selfTotal - teacherPaidSum).toLocaleString()}` : " ✓"}</small>
              </div>
              <small>收到的會自動從秋萍老師的晚餐款扣掉，不用另外處理</small>
            </div>
            <div className="tmeal__box is-co">
              <span className="tmeal__lbl">② 給公司的（合作店家）</span>
              <div>
                <b>手上 {onHand.toLocaleString()}</b>
                <small>
                  ／共 {coTotal.toLocaleString()}
                  {handedSum ? `，已交 ${handedSum.toLocaleString()}` : ""}
                  {coTotal - coCollected ? `，老師還差 ${(coTotal - coCollected).toLocaleString()}` : ""}
                </small>
              </div>
              {handovers.length ? (
                <div className="tmeal__chips">
                  {handovers.map((x) => (
                    <span key={x.id} className="tmeal__log">
                      {x.handed_on.slice(5).replace("-", "/")} 已交 {Number(x.amount).toLocaleString()}
                      {viewer ? null : <button type="button" className="tmeal__x" title="刪掉這筆" onClick={() => removeHandover(x)}>×</button>}
                    </span>
                  ))}
                </div>
              ) : null}
              {viewer ? null : handOpen ? (
                <div className="tmeal__pop is-inline">
                  <input type="number" inputMode="numeric" min="1" value={handAmt} autoFocus onChange={(e) => setHandAmt(e.target.value)} onKeyDown={(e) => e.key === "Enter" && saveHandover()} />
                  <button type="button" className="tmeal__save is-co" onClick={saveHandover}>記下來（今天）</button>
                  <button type="button" className="tmeal__cancel" onClick={() => setHandOpen(false)}>取消</button>
                </div>
              ) : onHand > 0 ? (
                <button
                  type="button"
                  className="tmeal__hand"
                  onClick={() => {
                    setHandAmt(String(onHand));
                    setHandOpen(true);
                  }}
                >
                  我已交給公司
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
      {!table ? <Skeleton /> : table.list.length === 0 ? <p style={{ color: C.muted }}>這個月沒有訂餐紀錄。</p> : (
        <div style={{ overflow: "auto", maxHeight: "70vh", border: `1px solid ${C.line}`, borderRadius: 12, background: "#fff" }}>
          <table style={{ borderCollapse: "collapse", width: "max-content", minWidth: "100%" }}>
            <thead>
              <tr>
                <th style={th}>班級</th>
                <th style={th}>姓名</th>
                {table.dates.map((d) => (
                  <th key={d} style={th}>
                    {dayLabel(d)}
                    <div style={{ fontWeight: 400, color: C.muted }}>{table.dayMap.get(d)?.vendor_name || "—"}</div>
                  </th>
                ))}
                <th style={th}>總計</th>
              </tr>
            </thead>
            <tbody>
              {table.list.map((r) => (
                <tr key={r.key}>
                  <td style={{ ...td, textAlign: "left" }}>{r.className}</td>
                  <td style={{ ...td, textAlign: "left", fontWeight: 600 }}>{r.name}</td>
                  {table.dates.map((d) => {
                    const c = r.cells[d];
                    return (
                      <td
                        key={d}
                        title={c?.other ? `另外點${c.vendor ? `：${c.vendor}` : ""}` : ""}
                        style={{ ...td, background: c ? (c.price === null ? "#f8f3eb" : c.other ? "#eaf1ff" : "#fbf8f3") : "transparent", color: c?.late ? C.late : c?.other ? "#c98447" : C.ink }}
                      >
                        {c ? (c.price === null ? "待補" : c.price) : ""}
                        {c?.other ? <div style={{ fontSize: 11 }}>{c.vendor || "另外點"}</div> : null}
                      </td>
                    );
                  })}
                  <td style={{ ...td, fontWeight: 700 }}>{r.total.toLocaleString()}{r.missing ? <span style={{ color: C.late, fontSize: 12 }}>（{r.missing} 筆待補）</span> : null}</td>
                </tr>
              ))}
              <tr>
                <td style={{ ...td, fontWeight: 700 }} colSpan={2}>份數／金額</td>
                {table.dates.map((d) => (
                  <td key={d} style={{ ...td, fontWeight: 700 }}>{table.colCounts[d]}<div style={{ fontWeight: 400, color: C.muted, fontSize: 12 }}>{table.colTotals[d].toLocaleString()}</div></td>
                ))}
                <td style={{ ...td, fontWeight: 700 }}>{table.grand.toLocaleString()}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function VendorTab() {
  const [vendors, setVendors] = useState(null);
  const [accounts, setAccounts] = useState({});
  const [links, setLinks] = useState({});
  const [form, setForm] = useState({ name: "", default_price: "" });
  const [msg, setMsg] = useState("");

  async function load() {
    try {
      const [d, a, l] = await Promise.all([loadDinnerDay(localDay()), loadVendorAccounts(), loadVendorLinks().catch(() => ({}))]);
      setVendors(d.vendors);
      setAccounts(a);
      setLinks(l);
    } catch (e) {
      setMsg(e.message);
    }
  }

  function saveAcct(v, field, value) {
    const cur = accounts[v.id] || {};
    if ((cur[field] || "") === value.trim()) return;
    saveVendorAccount(v.id, { ...cur, [field]: value.trim() })
      .then(() => {
        setMsg("已儲存匯款資訊。");
        load();
      })
      .catch((e) => setMsg(e.message));
  }
  useEffect(() => {
    load();
  }, []);

  async function copyLink(v) {
    try {
      const row = await ensureVendorLink(v.id);
      const url = vendorLinkUrl(row.token);
      try {
        await navigator.clipboard.writeText(url);
        toast(`已複製 ${v.name} 的查詢連結，可以貼到 LINE 傳給店家`);
      } catch {
        window.prompt("複製這個連結傳給店家：", url);
      }
      load();
    } catch (e) {
      toast(e.message, "error");
    }
  }

  async function toggleLink(v) {
    const row = links[v.id];
    if (!row) return;
    if (row.active && !(await confirmDialog(`停用 ${v.name} 的查詢頁？店家點連結會看到「已停用」，之後可以再啟用。`))) return;
    try {
      await setVendorLinkActive(v.id, !row.active);
      toast(row.active ? "已停用查詢頁" : "已重新啟用查詢頁");
      load();
    } catch (e) {
      toast(e.message, "error");
    }
  }

  async function renewLink(v) {
    if (!(await confirmDialog(`換掉 ${v.name} 的查詢連結？舊連結會馬上失效，要把新連結再傳給店家。`, { danger: true, okText: "換新連結" }))) return;
    try {
      await regenerateVendorLink(v.id);
      toast("已換新連結，按「複製連結」傳給店家");
      load();
    } catch (e) {
      toast(e.message, "error");
    }
  }

  async function add() {
    if (!form.name.trim()) return;
    try {
      await saveVendor(form);
      setForm({ name: "", default_price: "" });
      load();
    } catch (e) {
      setMsg(e.message);
    }
  }

  return (
    <div style={{ display: "grid", gap: 12, maxWidth: 820 }}>
      <p style={{ color: C.muted, fontSize: 14, margin: 0 }}>合作店家設定好之後，每天在「每日」直接從選單選。填了匯款帳號的店家，月結會直接列出要匯多少；沒填的都歸給秋萍老師。匯款資訊只有主管看得到。「店家查詢頁」是給店家自己看每月份數、金額、有沒有匯款的專屬連結（不用登入、看不到別家和帳號）。</p>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input style={{ ...input, flex: 1 }} placeholder="店名，例如：梁社漢" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <input style={{ ...input, width: 110 }} type="number" placeholder="預設價錢" value={form.default_price} onChange={(e) => setForm({ ...form, default_price: e.target.value })} />
        <button type="button" style={primaryBtn} onClick={add}>新增</button>
      </div>
      {msg ? <div style={{ color: C.late }}>{msg}</div> : null}
      {!vendors ? <Skeleton /> : vendors.length === 0 ? <p style={{ color: C.muted }}>還沒有店家。</p> : (
        <div style={{ background: "#fff", border: `1px solid ${C.line}`, borderRadius: 12 }}>
          {vendors.map((v) => (
            <div key={v.id} style={{ display: "grid", gap: 6, padding: "10px 12px", borderBottom: "1px solid #f6f0e8", opacity: v.is_active ? 1 : 0.5 }}>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input style={{ ...input, flex: 1, fontWeight: 700 }} defaultValue={v.name} onBlur={(e) => e.target.value.trim() && e.target.value !== v.name && saveVendor({ ...v, name: e.target.value }).then(load)} />
                <input style={{ ...input, width: 100 }} type="number" placeholder="預設價錢" defaultValue={v.default_price ?? ""} onBlur={(e) => String(e.target.value) !== String(v.default_price ?? "") && saveVendor({ ...v, default_price: e.target.value }).then(load)} />
                <button type="button" style={btn} onClick={() => saveVendor({ ...v, is_active: !v.is_active }).then(load)}>{v.is_active ? "停用" : "啟用"}</button>
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, color: C.muted }}>
                匯款
                <input style={{ ...input, width: 150, fontSize: 13 }} placeholder="銀行（例：玉山 808）" defaultValue={accounts[v.id]?.bank_name || ""} onBlur={(e) => saveAcct(v, "bank_name", e.target.value)} />
                <input style={{ ...input, flex: 1, fontSize: 13 }} placeholder="帳號" defaultValue={accounts[v.id]?.account_no || ""} onBlur={(e) => saveAcct(v, "account_no", e.target.value)} />
                <input style={{ ...input, width: 140, fontSize: 13 }} placeholder="戶名" defaultValue={accounts[v.id]?.account_name || ""} onBlur={(e) => saveAcct(v, "account_name", e.target.value)} />
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, color: C.muted, flexWrap: "wrap" }}>
                店家查詢頁
                {links[v.id] ? (links[v.id].active ? <Chip tone="green">開放中</Chip> : <Chip tone="gray">已停用</Chip>) : <Chip tone="gray">還沒建立</Chip>}
                <button type="button" style={{ ...btn, padding: "4px 10px", fontSize: 13 }} onClick={() => copyLink(v)}>複製連結</button>
                {links[v.id] ? (
                  <button type="button" style={{ ...btn, padding: "4px 10px", fontSize: 13 }} onClick={() => toggleLink(v)}>{links[v.id].active ? "停用連結" : "啟用連結"}</button>
                ) : null}
                {links[v.id] ? (
                  <button type="button" style={{ ...btn, padding: "4px 10px", fontSize: 13, color: "#9b2c2c" }} onClick={() => renewLink(v)}>換新連結</button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

let monthTabConsumed = null;
function wantsMonthTab() {
  // 只看一次：讀完就把 ?tab=month 拿掉，之後打開晚餐頁回到每日
  if (monthTabConsumed !== null) return false;
  try {
    const url = new URL(window.location.href);
    monthTabConsumed = url.searchParams.get("tab") === "month";
    if (monthTabConsumed) {
      url.searchParams.delete("tab");
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    }
  } catch {
    monthTabConsumed = false;
  }
  return monthTabConsumed;
}

function AdminDinnerDesktop({ currentTeacher }) {
  const isAdmin = currentTeacher?.role === "admin";
  const [tab, setTab] = useState(() => (isAdmin && wantsMonthTab() ? "month" : "day"));
  // 月結、合作店家（含匯款帳號）只有主管看得到
  const tabs = isAdmin
    ? [
        ["day", "每日訂餐"],
        ["month", "月結"],
        ["vendor", "合作店家"],
      ]
    : [["day", "每日訂餐"]];
  return (
    <main style={{ padding: 24, display: "grid", gap: 16 }}>
      <div>
        <h1 style={{ margin: 0 }}>晚餐訂餐</h1>
      </div>
      <div style={{ display: "flex", gap: 6 }}>
        {tabs.map(([k, label]) => (
          <button key={k} type="button" onClick={() => setTab(k)} style={tab === k ? primaryBtn : btn}>{label}</button>
        ))}
      </div>
      {tab === "day" ? <AdminDayTab currentTeacher={currentTeacher} /> : tab === "month" ? <AdminMonthTab currentTeacher={currentTeacher} /> : <VendorTab />}
    </main>
  );
}

// 手機主管：預設每日；從 LINE「打開月結」進來（?tab=month）就直接看月結
function AdminMobileWrap({ currentTeacher }) {
  const [month, setMonth] = useState(wantsMonthTab);
  const tabBtn = (active) => ({
    flex: 1,
    height: 40,
    borderRadius: 12,
    border: 0,
    fontSize: 15,
    background: active ? "#a2652f" : "rgba(162, 101, 47,0.08)",
    color: active ? "#fff" : "#5e4834",
  });
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" style={tabBtn(!month)} onClick={() => setMonth(false)}>每日訂餐</button>
        <button type="button" style={tabBtn(month)} onClick={() => setMonth(true)}>月結</button>
      </div>
      {month ? <AdminMonthTab currentTeacher={currentTeacher} /> : <AdminDinnerMobile currentTeacher={currentTeacher} />}
    </div>
  );
}

function DinnerPage({ currentTeacher }) {
  const narrow = useNarrow();
  const isAdmin = currentTeacher?.role === "admin";
  if (currentTeacher?.role === "viewer") {
    return (
      <div style={{ display: "grid", gap: 14, padding: narrow ? 0 : "0 4px" }}>
        <h1 style={{ margin: 0 }}>晚餐月結</h1>
        <p style={{ color: C.muted, margin: 0 }}>可以查看每月金額、付款對象的戶名與帳號；匯款後在付款明細選日期，秋萍老師會收到通知。</p>
        <AdminMonthTab currentTeacher={currentTeacher} viewer />
      </div>
    );
  }
  // 有「晚餐電腦版輸入」權限的老師：電腦版可以幫各班輸入；手機版維持自己的班
  const canInput = isAdmin || Boolean(currentTeacher?.permissions?.dinner_input?.edit);
  if (isAdmin) {
    if (narrow) return <AdminMobileWrap currentTeacher={currentTeacher} />;
    return <AdminDinnerDesktop currentTeacher={currentTeacher} />;
  }
  if (canInput && !narrow) return <AdminDinnerDesktop currentTeacher={currentTeacher} />;
  return <TeacherDinner currentTeacher={currentTeacher} canAddAfterLock={canInput} />;
}

export default DinnerPage;
