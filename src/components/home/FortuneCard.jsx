import { useMemo, useState } from "react";
import { fortuneFor } from "../../data/fortunes";
import "./fortune.css";

// 首頁「今日運勢」：每人每天抽一次（結果由 id＋日期決定，抽過就直接顯示）
export default function FortuneCard({ personId, dateKey }) {
  const key = `fortune:${personId}:${dateKey}`;
  const fortune = useMemo(() => fortuneFor(personId, dateKey), [personId, dateKey]);
  const [state, setState] = useState(() => {
    try {
      return window.localStorage.getItem(key) ? "shown" : "idle";
    } catch {
      return "idle";
    }
  });

  function draw() {
    if (state !== "idle") return;
    setState("shaking");
    setTimeout(() => {
      setState("shown");
      try {
        window.localStorage.setItem(key, "1");
      } catch {
        // 記不住就算了，明天一樣是同一支籤
      }
    }, 950);
  }

  return (
    <section className={`fortune${state === "shown" ? " is-shown" : ""}`}>
      <button
        type="button"
        className={`fortune__tube${state === "shaking" ? " is-shaking" : ""}`}
        onClick={draw}
        aria-label="抽今日運勢"
        disabled={state === "shown"}
      >
        <span className="fortune__stick" style={{ transform: "translateX(-14px) rotate(-8deg)" }} />
        <span className={`fortune__stick is-lucky${state === "shown" ? " is-out" : ""}`} />
        <span className="fortune__stick" style={{ transform: "translateX(14px) rotate(8deg)" }} />
        <span className="fortune__body">籤</span>
      </button>

      {state === "shown" ? (
        <div className="fortune__result">
          <div className="fortune__head">
            <span className="fortune__level" style={{ background: fortune.tone.bg, color: fortune.tone.ink }}>
              {fortune.level}
            </span>
            <small>今日運勢</small>
          </div>
          <p className="fortune__text">{fortune.text}</p>
          <div className="fortune__tags">
            <span className="is-yi">宜：{fortune.yi}</span>
            <span className="is-ji">忌：{fortune.ji}</span>
            <span className="is-item">幸運物：{fortune.item}</span>
            <span style={{ background: fortune.color[1] }}>幸運色：{fortune.color[0]}</span>
          </div>
        </div>
      ) : (
        <div className="fortune__intro">
          <strong>今日運勢</strong>
          <p>{state === "shaking" ? "搖啊搖……" : "點一下籤筒，抽今天的籤"}</p>
        </div>
      )}
    </section>
  );
}
