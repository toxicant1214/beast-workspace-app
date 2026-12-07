import { Skeleton } from "../ui/ui";
import { useEffect, useState } from "react";
import { loadCleaningDays } from "../../services/cleaningDayService";
import { localDateKey } from "../../services/homeService";

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

function dateLabel(key) {
  const [y, m, d] = key.split("-").map(Number);
  const w = new Date(y, m - 1, d, 12).getDay();
  return `${m}/${d}（${WEEKDAYS[w]}）`;
}

function isWeekend(key) {
  const [y, m, d] = key.split("-").map(Number);
  const w = new Date(y, m - 1, d, 12).getDay();
  return w === 0 || w === 6;
}

/** 老師自己的清潔：今天要做什麼＋教室提醒＋下次輪值＋今天全校分工 */
function MyCleaningCard({ teacherId, showTitle = true }) {
  const todayKey = localDateKey();
  const [days, setDays] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    loadCleaningDays(todayKey, 21)
      .then((map) => alive && setDays(map))
      .catch((e) => {
        console.error("讀取清潔失敗：", e);
        if (alive) setError("讀取清潔失敗，請稍後再試");
      });
    return () => {
      alive = false;
    };
  }, [todayKey]);

  if (error) return <p className="myCleaning__empty">{error}</p>;
  if (!days) return <Skeleton />;

  const todayTasks = days.get(todayKey) || [];
  const mine = todayTasks.filter((t) => t.teacherId === teacherId);
  let next = null;
  for (const [key, tasks] of days) {
    if (key <= todayKey) continue;
    const my = tasks.filter((t) => t.teacherId === teacherId);
    if (my.length) {
      next = { key, names: my.map((t) => t.itemName).join("、") };
      break;
    }
  }
  const weekend = isWeekend(todayKey);

  return (
    <div className="myCleaning">
      {showTitle ? <h2 className="myCleaning__title">今天 {dateLabel(todayKey)}</h2> : null}

      {weekend ? (
        <p className="myCleaning__off">今天放假，沒有清潔工作</p>
      ) : (
        <>
          {mine.length ? (
            <div className="myCleaning__duty">
              <span className="myCleaning__label">你的輪值清潔</span>
              {mine.map((t) => (
                <strong key={t.id} className="myCleaning__item">🧹 {t.itemName}</strong>
              ))}
            </div>
          ) : null}

          <div className="myCleaning__remind">
            <p>{mine.length ? "教室也要顧好：" : "今天沒有輪值清潔，記得顧好自己的教室："}</p>
            <ul>
              <li>離開前地面不留垃圾</li>
              <li>每週至少拖地一次</li>
            </ul>
          </div>
        </>
      )}

      {next ? (
        <p className="myCleaning__next">
          下次輪值：{dateLabel(next.key)} {next.names}
        </p>
      ) : null}

      {!weekend && todayTasks.length ? (
        <div className="myCleaning__all">
          <span className="myCleaning__label">今天全校分工</span>
          {todayTasks.map((t) => (
            <div key={t.id} className={`myCleaning__row${t.teacherId === teacherId ? " is-me" : ""}`}>
              <span>{t.itemName}</span>
              <span>{t.teacherName}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default MyCleaningCard;
