// 遊覽車費用（車行請款）：只有主管能看、能改
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast, confirmDialog } from "../components/ui/ui";
import {
  PERIODS, VEHICLES_DEFAULT, loadBusMonth, buildMonth, mdOf, wdOf,
  saveDay, resetDay, saveSettings, addTaxi, deleteTaxi, downloadExcel,
  loadConfirmed, confirmMonth, unconfirmMonth, loadVendorLink, newVendorLink, disableVendorLinks, vendorUrl,
  savePayment, reportPayment, bossAccess, unlockMonth, pushMonth, builtFromSnapshot,
} from "../services/busFeeService";
import "./bus-fee.css";

const money = (n) => `$${Number(n || 0).toLocaleString()}`;
const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const shiftMonth = (m, n) => {
  const [y, mo] = m.split("-").map(Number);
  const d = new Date(y, mo - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

function TripEditor({ trips, setTrips, vehicles, prices }) {
  const upd = (i, k, v) => setTrips(trips.map((t, j) => (j === i ? { ...t, [k]: v } : t)));
  return (
    <div className="bf-trips">
      {trips.map((t, i) => (
        <div className="bf-trip" key={i}>
          <select value={t.period || "下午"} onChange={(e) => upd(i, "period", e.target.value)}>
            {PERIODS.map((p) => <option key={p}>{p}</option>)}
          </select>
          <input value={t.route} placeholder="路線，例如 新林+南勢" onChange={(e) => upd(i, "route", e.target.value)} />
          <select value={t.vehicle} onChange={(e) => upd(i, "vehicle", e.target.value)}>
            {vehicles.map((v) => <option key={v}>{v}</option>)}
          </select>
          <span className="bf-trip__price">{money(prices[t.vehicle])}</span>
          <button className="bf-del" onClick={() => setTrips(trips.filter((_, j) => j !== i))}>刪除</button>
        </div>
      ))}
      <button
        className="bf-add"
        onClick={() => setTrips([...trips, { period: trips.at(-1)?.period || "下午", route: trips.at(-1)?.route || "", vehicle: "大巴" }])}
      >
        ＋ 加一台車
      </button>
    </div>
  );
}

function DayModal({ day, data, onClose, onSaved }) {
  const vehicles = Object.keys(data.prices).length ? Object.keys(data.prices) : VEHICLES_DEFAULT;
  const base = data.weekly[String(day.wd)] || [];
  const saved = data.days[day.key];
  const [trips, setTrips] = useState(saved?.trips || (day.off && !saved?.off ? [] : day.trips.length ? day.trips : base));
  const [off, setOff] = useState(Boolean(saved?.off));
  const [reason, setReason] = useState(saved?.off_reason || "");
  const [note, setNote] = useState(saved?.note || "");
  const [busy, setBusy] = useState(false);
  const calMonth = day.key.slice(0, 7);
  const [billMonth, setBillMonth] = useState(saved?.bill_month || (calMonth !== data.month ? data.month : calMonth));
  const monthOpts = [...new Set([shiftMonth(calMonth, -1), calMonth, shiftMonth(calMonth, 1), data.month, saved?.bill_month].filter(Boolean))].sort();
  const autoOff = !saved?.extra && (day.holiday || day.outside);
  const amount = off ? 0 : trips.reduce((s, t) => s + (Number(data.prices[t.vehicle]) || 0), 0);

  async function save() {
    setBusy(true);
    try {
      const same = JSON.stringify(trips) === JSON.stringify(base);
      await saveDay(day.key, {
        trips: off || same ? null : trips,
        bill_month: billMonth === calMonth ? null : billMonth,
        off,
        off_reason: off ? reason || "停駛" : null,
        extra: Boolean(saved?.extra) || Boolean(autoOff && !off),
        note: note || null,
      });
      toast("已儲存");
      onSaved();
    } catch (e) {
      toast(`儲存失敗：${e.message}`, "error");
    } finally {
      setBusy(false);
    }
  }
  async function reset() {
    if (!(await confirmDialog(`${mdOf(day.key)} 改回每週固定的車趟？`))) return;
    await resetDay(day.key);
    toast("已改回固定");
    onSaved();
  }

  return (
    <div className="bf-modal" onClick={onClose}>
      <div className="bf-modal__card" onClick={(e) => e.stopPropagation()}>
        <div className="bf-modal__head">
          <b>{mdOf(day.key)}（{wdOf(day.key)}）</b>
          {autoOff && <span className="bf-tag">行事曆：{day.holiday || "寒暑假"}</span>}
          <button className="bf-x" onClick={onClose}>✕</button>
        </div>
        {autoOff && !saved && <p className="bf-hint">這天行事曆是放假，平常不算。這天如果有派車，直接加車儲存就會算進去。</p>}
        <label className="bf-check">
          <input type="checkbox" checked={off} onChange={(e) => setOff(e.target.checked)} /> 這天停駛
        </label>
        {off ? (
          <input className="bf-input" value={reason} placeholder="原因，例如 颱風假" onChange={(e) => setReason(e.target.value)} />
        ) : (
          <TripEditor trips={trips} setTrips={setTrips} vehicles={vehicles} prices={data.prices} />
        )}
        <label className="bf-billm">
          算在
          <select value={billMonth} onChange={(e) => setBillMonth(e.target.value)}>
            {monthOpts.map((mo) => <option key={mo} value={mo}>{Number(mo.slice(5))} 月</option>)}
          </select>
          請款{billMonth !== calMonth && <em>（併到 {Number(billMonth.slice(5))} 月）</em>}
        </label>
        <input className="bf-input" value={note} placeholder="備註（例如 返校日；會印在 Excel 日期旁）" onChange={(e) => setNote(e.target.value)} />
        <div className="bf-modal__foot">
          <span>這天 <b>{money(amount)}</b></span>
          {saved && <button className="bf-btn bf-btn--ghost" onClick={reset}>改回固定</button>}
          <button className="bf-btn" disabled={busy} onClick={save}>儲存</button>
        </div>
      </div>
    </div>
  );
}

function SettingsPanel({ data, onSaved }) {
  const [prices, setPrices] = useState(data.prices);
  const [weekly, setWeekly] = useState(data.weekly);
  const [wd, setWd] = useState("1");
  const [newV, setNewV] = useState("");
  const vehicles = Object.keys(prices);
  const dayTotal = (w) => (weekly[w] || []).reduce((s, t) => s + (Number(prices[t.vehicle]) || 0), 0);

  async function save() {
    try {
      await saveSettings(
        Object.fromEntries(Object.entries(prices).map(([k, v]) => [k, Number(v) || 0])),
        weekly
      );
      toast("固定車趟和價格已儲存");
      onSaved();
    } catch (e) {
      toast(`儲存失敗：${e.message}`, "error");
    }
  }

  return (
    <div className="bf-settings">
      <div className="bf-card">
        <h3>車型價格</h3>
        <div className="bf-prices">
          {vehicles.map((v) => (
            <label key={v}>
              {v}
              <input type="number" value={prices[v]} onChange={(e) => setPrices({ ...prices, [v]: e.target.value })} />
            </label>
          ))}
          <span className="bf-newv">
            <input value={newV} placeholder="新車型" onChange={(e) => setNewV(e.target.value)} />
            <button className="bf-add" onClick={() => { if (newV.trim()) { setPrices({ ...prices, [newV.trim()]: 0 }); setNewV(""); } }}>＋</button>
          </span>
        </div>
      </div>
      <div className="bf-card">
        <h3>每週固定車趟</h3>
        <div className="bf-wdtabs">
          {["1", "2", "3", "4", "5"].map((w) => (
            <button key={w} className={w === wd ? "is-on" : ""} onClick={() => setWd(w)}>
              週{"一二三四五"[w - 1]}<small>{money(dayTotal(w))}</small>
            </button>
          ))}
        </div>
        <TripEditor trips={weekly[wd] || []} setTrips={(t) => setWeekly({ ...weekly, [wd]: t })} vehicles={vehicles} prices={prices} />
      </div>
      <div className="bf-row-end">
        <button className="bf-btn" onClick={save}>儲存設定</button>
      </div>
    </div>
  );
}

function LinkModal({ onClose }) {
  const [link, setLink] = useState(undefined);
  useEffect(() => { loadVendorLink().then(setLink).catch((e) => { toast(e.message, "error"); setLink(null); }); }, []);
  const url = link ? vendorUrl(link.token) : "";
  async function make() {
    if (link && !(await confirmDialog("換新連結後，舊的連結就打不開了。確定？"))) return;
    try { setLink(await newVendorLink()); toast("已產生新連結"); } catch (e) { toast(e.message, "error"); }
  }
  async function stop() {
    if (!(await confirmDialog("停用後車行就打不開這條連結。確定？", { danger: true }))) return;
    await disableVendorLinks(); setLink(null); toast("已停用");
  }
  return (
    <div className="bf-modal" onClick={onClose}>
      <div className="bf-modal__card" onClick={(e) => e.stopPropagation()}>
        <div className="bf-modal__head"><b>車行連結</b><button className="bf-x" onClick={onClose}>✕</button></div>
        <p className="bf-hint">車行打開只看得到 2026/09 起、你按過「確認給車行看」的月份，只能看和下載 Excel。</p>
        {link === undefined ? <p className="bf-hint">讀取中…</p> : link ? (
          <>
            <input className="bf-input" readOnly value={url} onFocus={(e) => e.target.select()} />
            <div className="bf-modal__foot">
              <button className="bf-btn bf-btn--ghost" onClick={stop}>停用</button>
              <button className="bf-btn bf-btn--ghost" onClick={make}>換新連結</button>
              <button className="bf-btn" onClick={() => navigator.clipboard.writeText(url).then(() => toast("已複製"))}>複製連結</button>
            </div>
          </>
        ) : (
          <div className="bf-modal__foot"><span className="bf-hint">目前沒有連結</span><button className="bf-btn" onClick={make}>產生連結</button></div>
        )}
      </div>
    </div>
  );
}

function BossCard() {
  const [boss, setBoss] = useState(undefined);
  useEffect(() => { bossAccess().then(setBoss).catch((e) => setBoss({ error: e.message })); }, []);
  async function toggle() {
    const next = !boss?.enabled;
    if (next && !(await confirmDialog(`讓總校主管（${boss?.name || "檢視帳號"}）登入後可以看遊覽車費用（全部月份，包含還沒確認的），並填匯款日期？`))) return;
    try { setBoss(await bossAccess(next)); toast(next ? "已開放總校主管查看" : "已關閉總校主管查看"); } catch (e) { toast(e.message, "error"); }
  }
  return (
    <div className="bf-card">
      <h3>總校主管</h3>
      {boss === undefined ? <p className="bf-hint">讀取中…</p> : boss.error ? <p className="bf-hint">{boss.error}</p> : (
        <div className="bf-boss">
          <span>{boss.name}（{boss.username}）{boss.enabled ? "可以看遊覽車費用、填匯款日期" : "目前看不到遊覽車費用"}</span>
          <button className={`bf-btn${boss.enabled ? " bf-btn--ghost" : ""}`} onClick={toggle}>{boss.enabled ? "關閉" : "開放查看"}</button>
        </div>
      )}
    </div>
  );
}

export default function BusFeePage({ viewer = false }) {
  const [month, setMonth] = useState(() => {
    try {
      const u = new URL(window.location.href);
      const q = u.searchParams.get("month");
      if (q && /^\d{4}-\d{2}$/.test(q)) {
        u.searchParams.delete("month");
        window.history.replaceState(null, "", u.pathname + u.search + u.hash);
        return q;
      }
    } catch {
      // ignore
    }
    return thisMonth();
  });
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const [openDay, setOpenDay] = useState(null);
  const [tab, setTab] = useState("month");
  const [taxi, setTaxi] = useState({ day: "", reason: "", amount: "" });
  const [extraDay, setExtraDay] = useState("");
  const [confirmed, setConfirmed] = useState(null);
  const [showLink, setShowLink] = useState(false);

  const reload = useCallback(async () => {
    try {
      setErr("");
      const [d, c] = await Promise.all([loadBusMonth(month), loadConfirmed(month)]);
      setData(d);
      setConfirmed(c);
    } catch (e) {
      setErr(e.message);
    }
  }, [month]);
  useEffect(() => { setData(null); reload(); }, [reload]);

  const locked = Boolean(confirmed?.locked);
  const live = useMemo(() => (data ? buildMonth(data) : null), [data]);
  const built = useMemo(() => (locked && confirmed?.snapshot ? builtFromSnapshot(confirmed.snapshot) : live), [locked, confirmed, live]);
  const taxis = locked && confirmed?.snapshot ? confirmed.snapshot.taxis || [] : data?.taxis || [];
  const canEdit = !viewer && !locked;
  const weeks = useMemo(() => {
    if (!built) return [];
    const out = [];
    built.days.forEach((d) => {
      const dt = new Date(`${d.key}T12:00:00`);
      const col = d.wd === 0 ? 6 : d.wd - 1;
      if (!out.length || col === 0 || (out.at(-1).last >= col)) out.push({ cells: Array(5).fill(null), extra: [], last: -1 });
      const w = out.at(-1);
      if (col <= 4) w.cells[col] = d; else w.extra.push(d);
      w.last = col;
      void dt;
    });
    return out;
  }, [built]);

  async function submitTaxi() {
    const amount = Number(taxi.amount);
    if (!taxi.day || !amount) return toast("要填日期和金額", "error");
    try {
      await addTaxi({ day: taxi.day, reason: taxi.reason || "計程車", amount });
      setTaxi({ day: "", reason: "", amount: "" });
      reload();
    } catch (e) {
      toast(`新增失敗：${e.message}`, "error");
    }
  }
  async function removeTaxi(t) {
    if (!(await confirmDialog(`刪掉 ${mdOf(t.day)} ${t.reason} ${money(t.amount)}？`, { danger: true }))) return;
    await deleteTaxi(t.id);
    reload();
  }
  function addExtra() {
    if (!extraDay) return;
    const d = new Date(`${extraDay}T12:00:00`);
    const k = extraDay;
    const inSem = data.semesters.some((x) => x.start_date <= k && k <= x.end_date);
    const wd = d.getDay();
    const normal = inSem && wd >= 1 && wd <= 5;
    setOpenDay({ key: k, wd, trips: normal ? data.weekly[String(wd)] || [] : [], off: null, holiday: null, outside: !normal, extraNew: true });
    setExtraDay("");
  }

  const [y, m] = month.split("-").map(Number);
  const vendorMonth = month >= "2026-09";
  const changedSince = useMemo(() => {
    if (!confirmed || !live) return false;
    const s = confirmed.snapshot || {};
    const now = JSON.stringify([live.days.map((d) => [d.key, d.off, d.amount, d.trips, d.note]), data.taxis.map((t) => [t.day, t.reason, t.amount])]);
    const old = JSON.stringify([(s.days || []).map((d) => [d.key, d.off, d.amount, d.trips, d.note]), (s.taxis || []).map((t) => [t.day, t.reason, t.amount])]);
    return now !== old;
  }, [confirmed, live, data]);
  async function changePaid(v) {
    try {
      if (viewer) await reportPayment(month, v);
      else await savePayment(month, v);
      toast(v ? "已記下匯款日期" : "已改回未匯款");
      reload();
    } catch (e) {
      toast(`存檔失敗：${e.message}`, "error");
    }
  }
  async function doLock() {
    if (!(await confirmDialog(`鎖單 ${m} 月？\n本月請款 ${money(live.bill)}\n\n鎖單後車行看得到，也會用 LINE 推給你和總校主管；要再改得先解除鎖單。`))) return;
    try {
      await confirmMonth(data, live);
    } catch (e) {
      return toast(`鎖單失敗：${e.message}`, "error");
    }
    try {
      const r = await pushMonth(month);
      const names = (r.sent || []).map((n) => (n === "boss" ? "總校主管" : "你"));
      toast(`已鎖單，LINE 已推給${names.join("、")}${r.boss_bound ? "" : "（總校主管還沒綁 LINE）"}`);
    } catch (e) {
      toast(`已鎖單，但 LINE 推送失敗：${e.message}`, "error");
    }
    reload();
  }
  async function doUnlock() {
    if (!(await confirmDialog(`解除 ${m} 月鎖單？\n解除後可以再改；車行看到的還是上次鎖單的版本，改完要再鎖單一次。`))) return;
    try { await unlockMonth(month); toast("已解除鎖單"); reload(); } catch (e) { toast(e.message, "error"); }
  }


  return (
    <div className={`bf-page${canEdit ? "" : " is-viewer"}`}>
      <div className="bf-top">
        <div className="bf-monthnav">
          <button onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>
          <b>{y} 年 {m} 月</b>
          <button onClick={() => setMonth(shiftMonth(month, 1))}>›</button>
        </div>
        {!viewer && <div className="bf-tabs">
          <button className={tab === "month" ? "is-on" : ""} onClick={() => setTab("month")}>本月請款</button>
          <button className={tab === "set" ? "is-on" : ""} onClick={() => setTab("set")}>固定車趟／價格</button>
        </div>}
        {!viewer && <button className="bf-btn bf-btn--ghost bf-linkbtn" onClick={() => setShowLink(true)}>🔗 車行連結</button>}
        {built && tab === "month" && (
          <button className="bf-btn" onClick={() => downloadExcel({ ...data, taxis }, built).catch((e) => toast(`下載失敗：${e.message}`, "error"))}>⬇ 下載 Excel</button>
        )}
      </div>

      {err && <div className="bf-err">讀取失敗：{err}</div>}
      {!data && !err && <div className="bf-loading">讀取中…</div>}

      {data && tab === "set" && !viewer && <BossCard />}
      {data && tab === "set" && !viewer && <SettingsPanel key={month} data={data} onSaved={reload} />}

      {data && built && tab === "month" && (
        <>
          {!viewer && (
            <div className={`bf-confirm${locked ? " is-ok" : confirmed ? " is-changed" : ""}`}>
              {locked ? (
                <>
                  <span>🔒 已鎖單（{new Date(confirmed.confirmed_at).toLocaleDateString("zh-TW", { month: "numeric", day: "numeric" })}）{vendorMonth ? "，車行看得到" : ""}</span>
                  <button className="bf-btn bf-btn--ghost" onClick={doUnlock}>解除鎖單</button>
                </>
              ) : (
                <>
                  <span>
                    {confirmed ? <>解除鎖單中{vendorMonth && <b>・車行看到的還是 {new Date(confirmed.confirmed_at).toLocaleDateString("zh-TW", { month: "numeric", day: "numeric" })} 的版本</b>}</> : "這個月還沒鎖單"}
                  </span>
                  <button className="bf-btn" onClick={doLock}>🔒 鎖單並推送</button>
                </>
              )}
            </div>
          )}
          <div className="bf-sum">
            <div><small>車資合計</small><b>{money(built.total)}</b></div>
            <div><small>計程車費（扣）</small><b className="bf-neg">−{money(built.taxi)}</b></div>
            <div className="bf-sum__bill"><small>本月請款</small><b>{money(built.bill)}</b></div>
          </div>

          <div className={`bf-pay${data.payment?.paid_on ? " is-paid" : ""}`}>
            <span className="bf-pay__label">{data.payment?.paid_on ? "✔ 已匯款" : "未匯款"}</span>
            <label className="bf-date">
              <span>匯款日期</span>
              <input type="date" value={data.payment?.paid_on || ""} onChange={(e) => changePaid(e.target.value)} />
            </label>
            {data.payment?.paid_on && (
              <button className="bf-btn bf-btn--ghost" onClick={() => changePaid("")}>改回未匯款</button>
            )}
            {data.payment?.paid_on && data.payment?.reported_by && <small>（{data.payment.reported_by}填）</small>}
          </div>

          <div className="bf-card">
            <h3>計程車費（車行負擔，從請款扣掉）</h3>
            {taxis.length === 0 && <p className="bf-hint">這個月沒有</p>}
            {taxis.map((t) => (
              <div className="bf-taxi" key={t.id || t.day + t.reason}>
                <span>{mdOf(t.day)}</span>
                <span className="bf-taxi__r">{t.reason}</span>
                <b>{money(t.amount)}</b>
                {canEdit && <button className="bf-x" onClick={() => removeTaxi(t)}>✕</button>}
              </div>
            ))}
            {canEdit && <div className="bf-taxi bf-taxi--new">
              <label className="bf-date">
                <span>日期</span>
                <input type="date" value={taxi.day} min={`${month}-01`} max={`${month}-31`} onChange={(e) => setTaxi({ ...taxi, day: e.target.value })} />
              </label>
              <input value={taxi.reason} placeholder="原因，例如 自行前往學校" onChange={(e) => setTaxi({ ...taxi, reason: e.target.value })} />
              <input type="number" value={taxi.amount} placeholder="金額" onChange={(e) => setTaxi({ ...taxi, amount: e.target.value })} />
              <button className="bf-btn" onClick={submitTaxi}>新增</button>
            </div>}
          </div>
          <div className="bf-cal">
            <div className="bf-cal__head">{["一", "二", "三", "四", "五"].map((w) => <span key={w}>週{w}</span>)}</div>
            {weeks.map((w, i) => (
              <div className="bf-cal__row" key={i}>
                {w.cells.map((d, j) =>
                  d ? (
                    <button
                      key={j}
                      className={`bf-day${d.off ? " is-off" : ""}${d.edited ? " is-edited" : ""}`}
                      onClick={() => canEdit && setOpenDay(d)}
                    >
                      <span className="bf-day__date">{mdOf(d.key)}<small className="bf-day__wd">（{wdOf(d.key)}）</small>{d.moved ? <em>併入</em> : d.edited && <em>已調整</em>}</span>
                      {d.off ? (
                        <span className="bf-day__off">{d.off}</span>
                      ) : (
                        <span className="bf-day__trips">
                          {PERIODS.map((p) => {
                            const list = d.trips.filter((t) => (t.period || "下午") === p);
                            return list.length ? (
                              <span key={p}>
                                <i>{p}</i>
                                {list.map((t, k) => <span key={k}>{t.route}・{t.vehicle}</span>)}
                              </span>
                            ) : null;
                          })}
                        </span>
                      )}
                      {d.note && <span className="bf-day__note">{d.note}</span>}
                      <span className="bf-day__amt">{d.off ? "—" : money(d.amount)}</span>
                    </button>
                  ) : (
                    <span key={j} className="bf-day bf-day--empty" />
                  )
                )}
                {w.extra.map((d) => (
                  <button key={d.key} className="bf-day is-edited bf-day--wkend" onClick={() => canEdit && setOpenDay(d)}>
                    <span className="bf-day__date">{mdOf(d.key)}（{wdOf(d.key)}）</span>
                    <span className="bf-day__amt">{money(d.amount)}</span>
                  </button>
                ))}
              </div>
            ))}
            {(built.movedOut || []).length > 0 && (
              <div className="bf-moved">
                {built.movedOut.map((x) => (
                  <button key={x.key} onClick={() => setMonth(x.to)}>{mdOf(x.key)} 已併到 {Number(x.to.slice(5))} 月請款 ›</button>
                ))}
              </div>
            )}
            {canEdit && <div className="bf-extra">
              <span>另外加一天（例如返校日、週末，也可以選上個月或下個月的日子併進這個月）：</span>
              <input type="date" value={extraDay} min={`${shiftMonth(month, -1)}-01`} max={`${shiftMonth(month, 1)}-31`} onChange={(e) => setExtraDay(e.target.value)} />
              <button className="bf-add" onClick={addExtra}>＋ 加</button>
            </div>}
          </div>

        </>
      )}

      {showLink && <LinkModal onClose={() => setShowLink(false)} />}

      {openDay && data && (
        <DayModal
          day={openDay}
          data={data}
          onClose={() => setOpenDay(null)}
          onSaved={() => { setOpenDay(null); reload(); }}
        />
      )}
    </div>
  );
}
