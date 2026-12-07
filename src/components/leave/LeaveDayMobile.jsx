import { Skeleton } from "../ui/ui";
import { useEffect, useState } from "react";
import { loadLeavesForDay } from "../../services/leaveDayService";
import { addDaysKey, localDateKey } from "../../services/homeService";

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

function parts(key) {
  const [y, m, d] = key.split("-").map(Number);
  return { m, d, w: new Date(y, m - 1, d, 12).getDay() };
}

/** 主管手機版休假管理：當天誰請假、各時段誰代班 */
function LeaveDayMobile() {
  const todayKey = localDateKey();
  const [day, setDay] = useState(todayKey);
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    setRows(null);
    setError("");
    loadLeavesForDay(day)
      .then((r) => alive && setRows(r))
      .catch((e) => {
        console.error("讀取請假失敗：", e);
        if (alive) setError("讀取請假失敗，請稍後再試");
      });
    return () => {
      alive = false;
    };
  }, [day]);

  const { m, d, w } = parts(day);
  const monday = addDaysKey(day, w === 0 ? 1 : w === 6 ? 2 : 1 - w);
  const weekKeys = [0, 1, 2, 3, 4].map((i) => addDaysKey(monday, i));
  const uncovered = (rows || []).reduce(
    (sum, r) => sum + r.slots.filter((s) => !s.substitute).length,
    0
  );

  return (
    <div className="cleaningMobile">
      <div className="cleaningMobile__card myCleaning">
        <div className="cleaningDay__nav">
          <button type="button" onClick={() => setDay(addDaysKey(day, -1))} aria-label="前一天">‹</button>
          <label className="cleaningDay__date">
            <strong>{m}/{d}（{WEEKDAYS[w]}）▾</strong>
            <small>{day === todayKey ? "今天" : "點日期可選其他天"}</small>
            <input
              type="date"
              className="cleaningDay__picker"
              value={day}
              onChange={(e) => e.target.value && setDay(e.target.value)}
              aria-label="選擇日期"
            />
          </label>
          <button type="button" onClick={() => setDay(addDaysKey(day, 1))} aria-label="後一天">›</button>
        </div>

        <div className="cleaningDay__week">
          {weekKeys.map((key) => {
            const p = parts(key);
            return (
              <button
                key={key}
                type="button"
                className={`cleaningDay__chip${key === day ? " is-active" : ""}${key === todayKey ? " is-today" : ""}`}
                onClick={() => setDay(key)}
              >
                <small>{WEEKDAYS[p.w]}</small>
                <strong>{p.d}</strong>
              </button>
            );
          })}
        </div>

        {day !== todayKey ? (
          <button type="button" className="cleaningDay__today" onClick={() => setDay(todayKey)}>回到今天</button>
        ) : null}

        {error ? (
          <p className="myCleaning__empty">{error}</p>
        ) : !rows ? (
          <Skeleton />
        ) : rows.length === 0 ? (
          <p className="myCleaning__off">這天沒有人請假 👍</p>
        ) : (
          <>
            <h3 className="cleaningDay__heading">
              {rows.length} 位請假{uncovered ? `｜⚠️ ${uncovered} 個時段還沒安排代班` : "｜代班都排好了"}
            </h3>
            {rows.map((r) => (
              <div key={r.id} className="leaveDay__card">
                <div className="leaveDay__head">
                  <strong>{r.teacherName}</strong>
                  <span>{r.leaveType}</span>
                </div>
                {r.slots.length === 0 ? (
                  <p className="myCleaning__empty">沒有登記時段</p>
                ) : (
                  r.slots.map((s) => (
                    <div key={s.id} className={`leaveDay__slot${s.substitute ? "" : " is-missing"}`}>
                      <div>
                        <b>{s.time || "整天"}</b>
                        {s.title ? <small>{s.title}</small> : null}
                      </div>
                      <span>{s.substitute ? `→ ${s.substitute}` : "未安排"}</span>
                    </div>
                  ))
                )}
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

export default LeaveDayMobile;
