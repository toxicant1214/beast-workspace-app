import { Skeleton } from "../ui/ui";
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
  // 這週一到週五（週末時顯示下一週）
  const monday = addDaysKey(dateKey, w === 0 ? 1 : w === 6 ? 2 : 1 - w);
  const weekKeys = [0, 1, 2, 3, 4].map((i) => addDaysKey(monday, i));

  return (
    <div className="myCleaning">
      <div className="cleaningDay__nav">
        <button type="button" onClick={() => setDateKey(addDaysKey(dateKey, -1))} aria-label="前一天">‹</button>
        <label className="cleaningDay__date">
          <strong>{m}/{d}（{WEEKDAYS[w]}）▾</strong>
          <small>{dateKey === todayKey ? "今天" : "點日期可選其他天"}</small>
          <input
            type="date"
            className="cleaningDay__picker"
            value={dateKey}
            onChange={(e) => e.target.value && setDateKey(e.target.value)}
            aria-label="選擇日期"
          />
        </label>
        <button type="button" onClick={() => setDateKey(addDaysKey(dateKey, 1))} aria-label="後一天">›</button>
      </div>

      <div className="cleaningDay__week">
        {weekKeys.map((key) => {
          const p = parts(key);
          return (
            <button
              key={key}
              type="button"
              className={`cleaningDay__chip${key === dateKey ? " is-active" : ""}${key === todayKey ? " is-today" : ""}`}
              onClick={() => setDateKey(key)}
            >
              <small>{WEEKDAYS[p.w]}</small>
              <strong>{p.d}</strong>
            </button>
          );
        })}
      </div>

      {dateKey !== todayKey ? (
        <button type="button" className="cleaningDay__today" onClick={() => setDateKey(todayKey)}>回到今天</button>
      ) : null}

      <h3 className="cleaningDay__heading">
        當天分工{tasks && tasks.length ? `（${tasks.length} 項）` : ""}
      </h3>

      {error ? (
        <p className="myCleaning__empty">{error}</p>
      ) : !tasks ? (
        <Skeleton />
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
