import { useEffect, useState } from "react";
import { loadCleaningDays } from "../../services/cleaningDayService";
import { addDaysKey, localDateKey } from "../../services/homeService";

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

function parts(key) {
  const [y, m, d] = key.split("-").map(Number);
  return { m, d, w: new Date(y, m - 1, d, 12).getDay() };
}

/** 主管手機版：每天誰打掃，可切換日期 */
function CleaningDayView() {
  const todayKey = localDateKey();
  const [dateKey, setDateKey] = useState(todayKey);
  const [tasks, setTasks] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    setTasks(null);
    setError("");
    loadCleaningDays(dateKey, 1)
      .then((map) => alive && setTasks(map.get(dateKey) || []))
      .catch((e) => {
        console.error("讀取清潔失敗：", e);
        if (alive) setError("讀取清潔失敗，請稍後再試");
      });
    return () => {
      alive = false;
    };
  }, [dateKey]);

  const { m, d, w } = parts(dateKey);
  const weekend = w === 0 || w === 6;

  return (
    <div className="myCleaning">
      <div className="cleaningDay__nav">
        <button type="button" onClick={() => setDateKey(addDaysKey(dateKey, -1))} aria-label="前一天">‹</button>
        <div className="cleaningDay__date">
          <strong>{m}/{d}（{WEEKDAYS[w]}）</strong>
          {dateKey === todayKey ? (
            <small>今天</small>
          ) : (
            <button type="button" className="cleaningDay__today" onClick={() => setDateKey(todayKey)}>回到今天</button>
          )}
        </div>
        <button type="button" onClick={() => setDateKey(addDaysKey(dateKey, 1))} aria-label="後一天">›</button>
      </div>

      <input
        type="date"
        className="cleaningDay__picker"
        value={dateKey}
        onChange={(e) => e.target.value && setDateKey(e.target.value)}
      />

      {error ? (
        <p className="myCleaning__empty">{error}</p>
      ) : !tasks ? (
        <p className="myCleaning__empty">讀取中…</p>
      ) : tasks.length === 0 ? (
        <p className="myCleaning__off">{weekend ? "放假，沒有清潔工作" : "這天沒有排清潔"}</p>
      ) : (
        <div className="cleaningDay__list">
          {tasks.map((t) => (
            <div key={t.id} className="cleaningDay__row">
              <span>🧹 {t.itemName}</span>
              <strong>{t.teacherName || "未指定"}</strong>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default CleaningDayView;
