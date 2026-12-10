import { useState } from "react";
import { fortuneEnabledFor, hasDrawnToday } from "../../data/fortunes";
import { localDateKey } from "../../services/homeService";
import FortuneCard from "./FortuneCard";

// 每天第一次打開網站：先抽今日運勢，抽完才能開始用
export default function FortuneGate({ teacher }) {
  const dateKey = localDateKey();
  const enabled = fortuneEnabledFor(teacher);
  const [open, setOpen] = useState(() => enabled && !hasDrawnToday(teacher.id, dateKey));
  const [drawn, setDrawn] = useState(false);
  if (!enabled || !open) return null;
  const name = teacher.display_name || teacher.chinese_name || "";

  return (
    <div className="fortuneGate" role="dialog" aria-modal="true" aria-label="今日運勢">
      <div className="fortuneGate__box">
        <h2>{name ? `${name}，` : ""}先抽一支今天的籤</h2>
        <p>每天第一次進來都要抽，抽完才能開始工作 🙏</p>
        <FortuneCard personId={teacher.id} dateKey={dateKey} big onDrawn={() => setDrawn(true)} />
        {drawn ? (
          <button type="button" className="fortuneGate__go" onClick={() => setOpen(false)}>
            開始今天的工作 →
          </button>
        ) : null}
      </div>
    </div>
  );
}
