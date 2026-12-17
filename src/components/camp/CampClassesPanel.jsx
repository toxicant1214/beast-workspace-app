import { useCallback, useEffect, useRef, useState } from "react";

import { supabase } from "../../lib/supabase";
import { confirmDialog, toast } from "../ui/ui";
import CampSplitBoard from "./CampSplitBoard";

function formatDate(dateString) {
  if (!dateString) return "—";
  const [year, month, day] = String(dateString).split("-");
  return `${year}/${month}/${day}`;
}

const HINT =
  "安親在上、美語在下。每班選第一節或第二節，孩子的安親班和美語班排在同一節會標 ⚠。名字旁的小字是他另一邊的班。美語只排下午有來的孩子（只上上午、只來戶外教學的不排）。";

function CampClassesPanel({ camp }) {
  const [periods, setPeriods] = useState([]);
  const [periodId, setPeriodId] = useState("");
  const [dirtyMap, setDirtyMap] = useState({ CARE: false, ENGLISH: false });
  const dirty = dirtyMap.CARE || dirtyMap.ENGLISH;
  const [live, setLive] = useState({ CARE: null, ENGLISH: null });
  const [saving, setSaving] = useState(false);
  const careRef = useRef(null);
  const enRef = useRef(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [sync, setSync] = useState(null); // 試算表同步設定（只有主管讀得到）
  const [syncing, setSyncing] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      const { data, error } = await supabase
        .from("camp_periods")
        .select("id, name, start_date, end_date, sort_order")
        .eq("camp_id", camp.id)
        .order("sort_order", { ascending: true })
        .order("start_date", { ascending: true });
      if (!alive) return;
      if (error) setErrorMessage(`讀取活動梯次失敗：${error.message}`);
      const list = data ?? [];
      setPeriods(list);
      setPeriodId((cur) => (cur && list.some((p) => p.id === cur) ? cur : list[0]?.id || ""));
      setLoading(false);
      const sres = await supabase.from("camp_sheet_sync").select("trigger_url, last_synced_at").eq("camp_id", camp.id).maybeSingle();
      if (alive && sres.data?.trigger_url) setSync(sres.data);
    })();
    return () => {
      alive = false;
    };
  }, [camp.id]);

  const onCareDirty = useCallback((v) => setDirtyMap((m) => (m.CARE === v ? m : { ...m, CARE: v })), []);
  const onEnDirty = useCallback((v) => setDirtyMap((m) => (m.ENGLISH === v ? m : { ...m, ENGLISH: v })), []);
  const onState = useCallback((t, st) => setLive((m) => ({ ...m, [t]: st })), []);

  async function saveBoth() {
    const parts = [];
    const list = [
      ["安親", careRef.current],
      ["美語", enRef.current],
    ].filter(([, r]) => r?.isDirty());
    if (!list.length) return;
    for (const [lab, r] of list) {
      const x = r.summary();
      if (!x) continue;
      let t = `${lab}分班 ${x.n} 位`;
      if (x.un) t += `（${x.un} 位未分班）`;
      if (x.removed) t += `，減掉 ${x.removed} 個班${lab === "安親" ? "（排班大表上這些班的老師安排也會刪除）" : ""}`;
      parts.push(t);
    }
    const ok = await confirmDialog(`儲存：\n${parts.join("\n")}`, { okText: "儲存", title: "儲存分班" });
    if (!ok) return;
    setSaving(true);
    let all = true;
    for (const [, r] of list) {
      const done = await r.save({ noConfirm: true, quiet: true });
      if (!done) all = false;
    }
    setSaving(false);
    if (all) toast("已儲存分班", "success");
  }

  async function leaveOk() {
    if (!dirty) return true;
    return confirmDialog("這一頁有變更還沒儲存，離開的話會不見。確定要切換嗎？", { okText: "不存，切換", title: "還沒儲存" });
  }

  async function syncNow() {
    if (!sync?.trigger_url || syncing) return;
    if (dirty && !(await confirmDialog("同步完會重新讀取，還沒儲存的調整會不見。確定要同步嗎？", { okText: "同步", title: "還沒儲存" }))) return;
    setSyncing(true);
    try {
      const r = await fetch(sync.trigger_url);
      const j = await r.json().catch(() => ({}));
      if (!j.ok) throw new Error(j.error === "busy" ? "試算表正在同步中，等一下再按" : "同步沒有成功");
      const parts = [`共 ${j.students ?? "?"} 位`];
      if (j.added) parts.push(`新增 ${j.added}`);
      if (j.removed) parts.push(`移除 ${j.removed}`);
      toast(`已同步試算表：${parts.join("、")}`, "success");
      setSync((x) => ({ ...x, last_synced_at: new Date().toISOString() }));
      setReload((k) => k + 1);
    } catch (e) {
      toast(e.message || "同步失敗", "error");
    } finally {
      setSyncing(false);
    }
  }

  const syncTime = sync?.last_synced_at
    ? new Date(sync.last_synced_at).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })
    : "";


  return (
    <div className="campPage">
      <header className="campPage__header" style={{ marginTop: "8px", alignItems: "flex-end" }}>
        <div>
          <p className="campEyebrow">CAMP CLASSES</p>
          <h1>營隊編班</h1>
          <p className="campPage__summary">{HINT}</p>
        </div>
      </header>

      {errorMessage && <div className="campMessage campMessage--error">{errorMessage}</div>}

      {loading ? (
        <div className="campEmptyState">讀取中……</div>
      ) : !periods.length ? (
        <div className="campEmptyState">
          <strong>尚未建立活動梯次</strong>
          <p>請先回到「活動梯次」建立營隊梯次。</p>
        </div>
      ) : (
        <>
          <div className="cas-pageBar">
            <select
              value={periodId}
              onChange={async (e) => {
                const v = e.target.value;
                if (await leaveOk()) {
                  setLive({ CARE: null, ENGLISH: null });
                  setPeriodId(v);
                }
              }}
            >
              {periods.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}　{formatDate(p.start_date)}～{formatDate(p.end_date)}
                </option>
              ))}
            </select>
            {dirty && <span className="cas-dirty">● 有變更未儲存</span>}
            <button type="button" className="cas-btn is-pri" disabled={saving || !dirty} onClick={saveBoth}>
              {saving ? "儲存中…" : "儲存（安親＋美語）"}
            </button>
            {sync && (
              <div className="cas-sync">
                <button type="button" className="cas-btn is-ghost" disabled={syncing} onClick={syncNow}>
                  {syncing ? "同步中…（約 20 秒）" : "🔄 立刻同步試算表"}
                </button>
                {syncTime && <small>上次同步 {syncTime}</small>}
              </div>
            )}
          </div>

          {periodId && (
            <>
              <h2 className="cas-trackTitle is-care">安親分班</h2>
              <CampSplitBoard
                ref={careRef}
                key={`${periodId}-CARE-${reload}`}
                camp={camp}
                periodId={periodId}
                track="CARE"
                hideSave
                onDirtyChange={onCareDirty}
                onStateChange={onState}
                otherLive={live.ENGLISH}
              />
              <h2 className="cas-trackTitle is-en">美語分班</h2>
              <CampSplitBoard
                ref={enRef}
                key={`${periodId}-ENGLISH-${reload}`}
                camp={camp}
                periodId={periodId}
                track="ENGLISH"
                hideSave
                onDirtyChange={onEnDirty}
                onStateChange={onState}
                otherLive={live.CARE}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}

export default CampClassesPanel;
