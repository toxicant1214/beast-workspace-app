import { useEffect, useState } from "react";
import { hasDrawnRemote } from "../../services/fortuneService";
import { fortuneEnabledFor, hasDrawnToday } from "../../data/fortunes";
import { localDateKey } from "../../services/homeService";
import FortuneCard from "./FortuneCard";

// 每天第一次打開網站：先抽今日運勢，抽完才能開始用
const TAGLINES = [
  "不抽不准上班，這是規定（剛剛才訂的）",
  "系統偵測到你今天還沒被宇宙祝福",
  "抽完再工作，運氣比較好，這是科學（不是）",
  "今天的運氣已經準備好了，就差你的手指",
  "先抽籤，再上班，人生要有儀式感",
  "據說不抽的人，今天影印機會卡紙",
  "請搖晃籤筒，不要搖晃手機",
];
export default function FortuneGate({ teacher }) {
  const dateKey = localDateKey();
  const enabled = fortuneEnabledFor(teacher);
  // 主管測試用：網址加 ?fortunetest 就會再跳一次（不會記錄）
  const test = teacher?.role === "admin" && new URLSearchParams(window.location.search).has("fortunetest");
  const [open, setOpen] = useState(() => enabled && (test || !hasDrawnToday(teacher.id, dateKey)));
  // 這台裝置沒抽過，但另一台裝置今天抽過了：就不用再抽（查到之前先不跳出來，避免閃一下）
  const [checked, setChecked] = useState(() => test || !open);
  useEffect(() => {
    if (checked) return undefined;
    let alive = true;
    hasDrawnRemote(teacher.id, dateKey).then((done) => {
      if (!alive) return;
      if (done) setOpen(false);
      setChecked(true);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [drawn, setDrawn] = useState(false);
  if (!enabled || !open || !checked) return null;
  const name = teacher.display_name || teacher.chinese_name || "";

  return (
    <div className="fortuneGate" role="dialog" aria-modal="true" aria-label="今日運勢">
      <div className="fortuneGate__box">
        <h2>{name ? `${name}，` : ""}先抽一支今天的籤</h2>
        <p>{TAGLINES[new Date().getDate() % TAGLINES.length]}</p>
        <FortuneCard personId={teacher.id} dateKey={dateKey} big preview={test} onDrawn={() => setDrawn(true)} />
        {drawn ? (
          <button type="button" className="fortuneGate__go" onClick={() => {
              setOpen(false);
              if (test) window.history.replaceState(null, "", window.location.pathname);
            }}>
            開始今天的工作 →
          </button>
        ) : null}
      </div>
    </div>
  );
}
