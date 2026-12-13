import { useEffect, useMemo, useState } from "react";
import { fortuneFor, fortuneStorageKey, hasDrawnToday } from "../../data/fortunes";
import { hasDrawnRemote, markDrawnRemote } from "../../services/fortuneService";
import "./fortune.css";

// 首頁「今日運勢」：每人每天抽一次（結果由 id＋日期決定，抽過就直接顯示）
const DRAWN_EVENT = "fortune-drawn";
const CONFETTI = ["#ffc9d6", "#ffd9a8", "#bfe3d2", "#cddcff", "#e2d4ff", "#ffe08a"];

export default function FortuneCard({ personId, dateKey, big = false, preview = false, onDrawn }) {
  const key = fortuneStorageKey(personId, dateKey);
  const fortune = useMemo(() => fortuneFor(personId, dateKey), [personId, dateKey]);
  const [state, setState] = useState(() => (!preview && hasDrawnToday(personId, dateKey) ? "shown" : "idle"));
  const [party, setParty] = useState(false);

  // 在另一台裝置抽過了：直接顯示
  useEffect(() => {
    if (preview || state !== "idle") return undefined;
    let alive = true;
    hasDrawnRemote(personId, dateKey).then((done) => {
      if (alive && done) setState("shown");
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personId, dateKey, preview]);

  // 別的地方（例如每天第一次的抽籤視窗）抽完，這裡也跟著顯示
  useEffect(() => {
    const onDrawnElsewhere = (e) => {
      if (e.detail === key) setState("shown");
    };
    window.addEventListener(DRAWN_EVENT, onDrawnElsewhere);
    return () => window.removeEventListener(DRAWN_EVENT, onDrawnElsewhere);
  }, [key]);

  function draw() {
    if (state !== "idle") return;
    setState("shaking");
    setTimeout(() => {
      setState("shown");
      if (preview) {
        if (fortune.level === "大吉") setParty(true);
        onDrawn?.(fortune);
        return;
      }
      markDrawnRemote(personId, dateKey);
      if (fortune.level === "大吉") setParty(true);
      window.dispatchEvent(new CustomEvent(DRAWN_EVENT, { detail: key }));
      onDrawn?.(fortune);
    }, 950);
  }

  return (
    <section className={`fortune${state === "shown" ? " is-shown" : ""}${big ? " is-big" : ""}`}>
      {party ? (
        <div className="fortune__confetti" aria-hidden="true">
          {Array.from({ length: 28 }, (_, i) => (
            <i
              key={i}
              style={{
                left: `${(i * 37) % 100}%`,
                background: CONFETTI[i % CONFETTI.length],
                animationDelay: `${(i % 7) * 0.08}s`,
                transform: `rotate(${i * 29}deg)`,
              }}
            />
          ))}
        </div>
      ) : null}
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
