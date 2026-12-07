import { Skeleton } from "../ui/ui";
import { useEffect, useState } from "react";
import { loadClassFlavorCounts, loadTeacherSnackDay } from "../../services/teacherSnackDayService";
import { addDaysKey, localDateKey } from "../../services/homeService";

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

function label(key) {
  const [y, m, d] = key.split("-").map(Number);
  return `${m}/${d}（${WEEKDAYS[new Date(y, m - 1, d, 12).getDay()]}）`;
}

function FlavorPanel({ data, item, classInfo }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    loadClassFlavorCounts({
      semesterId: data.semesterId,
      item,
      classInfo,
      teacherChoices: data.teacherChoices,
    })
      .then((r) => alive && setResult(r))
      .catch((e) => {
        console.error("讀取口味失敗：", e);
        if (alive) setError("讀取口味失敗");
      });
    return () => {
      alive = false;
    };
  }, [data, item, classInfo]);

  if (error) return <p className="snackToday__muted">{error}</p>;
  if (!result) return <p className="snackToday__muted">計算中…</p>;

  return (
    <div className="snackToday__flavors">
      {result.rows.map((g) => (
        <div key={g.option.id} className="snackToday__flavor">
          <div className="snackToday__flavorHead">
            <span>{g.option.name}</span>
            <strong>{g.names.length}</strong>
          </div>
          {g.names.length ? <small>{g.names.join("、")}</small> : null}
        </div>
      ))}
      {result.unselected.length ? (
        <div className="snackToday__flavor is-warn">
          <div className="snackToday__flavorHead">
            <span>還沒選口味</span>
            <strong>{result.unselected.length}</strong>
          </div>
          <small>{result.unselected.join("、")}</small>
        </div>
      ) : null}
    </div>
  );
}

/** 老師手機版月點心表：今天自己班拿幾份＋點品項看口味 */
function TeacherSnackToday({ currentTeacher }) {
  const todayKey = localDateKey();
  const [day, setDay] = useState(todayKey);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [openItem, setOpenItem] = useState("");

  useEffect(() => {
    if (!currentTeacher?.id) return;
    let alive = true;
    setData(null);
    setError("");
    setOpenItem("");
    loadTeacherSnackDay(day, currentTeacher.id)
      .then((r) => alive && setData(r))
      .catch((e) => {
        console.error("讀取點心失敗：", e);
        if (alive) setError("讀取點心失敗，請稍後再試");
      });
    return () => {
      alive = false;
    };
  }, [day, currentTeacher?.id]);

  return (
    <div className="cleaningMobile">
      <div className="cleaningMobile__card snackToday">
        <div className="cleaningDay__nav">
          <button type="button" onClick={() => setDay(addDaysKey(day, -1))} aria-label="前一天">‹</button>
          <div className="cleaningDay__date">
            <strong>{label(day)}</strong>
            {day === todayKey ? (
              <small>今天</small>
            ) : (
              <button type="button" className="cleaningDay__today" onClick={() => setDay(todayKey)}>回到今天</button>
            )}
          </div>
          <button type="button" onClick={() => setDay(addDaysKey(day, 1))} aria-label="後一天">›</button>
        </div>

        {error ? (
          <p className="snackToday__muted">{error}</p>
        ) : !data ? (
          <Skeleton />
        ) : data.offReason ? (
          <p className="snackToday__muted">{data.offReason}</p>
        ) : data.classes.length === 0 ? (
          <p className="snackToday__muted">你目前沒有負責的班級，請主管在班級管理設定班級老師。</p>
        ) : (
          data.classes.map((c) => (
            <div key={c.id} className="snackToday__class">
              <div className="snackToday__total">
                <span>{c.name}　要拿</span>
                <strong>{c.total}</strong>
                <span>份</span>
              </div>
              <p className="snackToday__muted">
                學生 {c.eaters.length}
                {c.teacherEats ? "＋老師 1" : ""}
                {c.adjustment ? `，調整 ${c.adjustment > 0 ? "+" : ""}${c.adjustment}` : ""}
                {c.absent ? `（請假／不進班 ${c.absent} 人已扣除）` : ""}
              </p>

              {data.items.length ? (
                <>
                  <h3 className="cleaningDay__heading">拿點心時，點品項看口味</h3>
                  <div className="snackToday__items">
                    {data.items.map((item) => {
                      const key = `${c.id}:${item.id}`;
                      const open = openItem === key;
                      return (
                        <div key={item.id} className={`snackToday__item${open ? " is-open" : ""}`}>
                          <button type="button" onClick={() => setOpenItem(open ? "" : key)}>
                            <span>{item.name}</span>
                            <span>{open ? "收起 ▴" : "看口味 ▾"}</span>
                          </button>
                          {open ? <FlavorPanel data={data} item={item} classInfo={c} /> : null}
                        </div>
                      );
                    })}
                  </div>
                </>
              ) : null}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export default TeacherSnackToday;
