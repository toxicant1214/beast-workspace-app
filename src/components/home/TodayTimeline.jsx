import { useEffect, useMemo, useState } from "react";
import "./today-timeline.css";

/* =========================================================
   首頁「今天時間軸」
   - 電腦：橫的一條時間線，小指針跟著現在時間走
   - 手機：直的時間線，「現在」那一行夾在已過去和還沒到的事情中間
   items：[{ time: "12:20", title, sub, kind: "pickup" | "makeup" | "sub" | "task" }]
   allDay：[{ title, kind: "leave" | "event" | "off" }]
   ========================================================= */

const KIND_ICON = { pickup: "🚌", makeup: "📚", sub: "🙋", task: "📌", snack: "🍪" };

const toMin = (t) => {
  const [h, m] = String(t || "").split(":").map(Number);
  return Number.isFinite(h) ? h * 60 + (m || 0) : null;
};
const fmt = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60 * 1000);
    return () => clearInterval(id);
  }, []);
  return now.getHours() * 60 + now.getMinutes();
}

function usePhone() {
  const q = "(max-width: 720px)";
  const [v, setV] = useState(() => typeof window !== "undefined" && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const h = () => setV(m.matches);
    m.addEventListener("change", h);
    return () => m.removeEventListener("change", h);
  }, []);
  return v;
}

export default function TodayTimeline({ items, allDay = [], title = "今天時間軸", loading = false, emptyText = "今天沒有排定時間的事" }) {
  const now = useNow();
  const isPhone = usePhone();

  // 同一個時間（15 分鐘內）的事情合成一個點
  const groups = useMemo(() => {
    const sorted = (items || [])
      .map((it) => ({ ...it, min: toMin(it.time) }))
      .filter((it) => it.min !== null)
      .sort((a, b) => a.min - b.min);
    const out = [];
    sorted.forEach((it) => {
      const last = out[out.length - 1];
      if (last && it.min - last.min <= 15) last.items.push(it);
      else out.push({ min: it.min, items: [it] });
    });
    return out;
  }, [items]);

  const start = Math.min(11 * 60, ...(groups.length ? [Math.floor(groups[0].min / 60) * 60] : []));
  const end = Math.max(20 * 60, ...(groups.length ? [Math.ceil((groups[groups.length - 1].min + 30) / 60) * 60] : []));
  const pct = (m) => `${((Math.min(Math.max(m, start), end) - start) / (end - start)) * 100}%`;
  const nowIn = now >= start && now <= end;
  const nextIndex = groups.findIndex((g) => g.min >= now);

  return (
    <section className="ttl">
      <div className="ttl__head">
        <h2>{title}</h2>
        <span className="ttl__now">現在 {fmt(now)}</span>
      </div>

      {allDay.length ? (
        <div className="ttl__allDay">
          {allDay.map((a, i) => (
            <span key={i} className={`ttl__chip is-${a.kind || "event"}`}>
              {a.title}
            </span>
          ))}
        </div>
      ) : null}

      {loading ? (
        <div className="ttl__empty">讀取中…</div>
      ) : !groups.length ? (
        <div className="ttl__empty">{emptyText}</div>
      ) : isPhone ? (
        <ol className="ttl__v">
          {groups.map((g, gi) => (
            <li key={gi} className={`ttl__vRow${g.min < now ? " is-past" : ""}${gi === nextIndex ? " is-next" : ""}`}>
              {gi === nextIndex ? (
                <div className="ttl__vNow">
                  <i />
                  現在 {fmt(now)}
                </div>
              ) : null}
              <strong className="ttl__vTime">{fmt(g.min)}</strong>
              <span className="ttl__vDot" />
              <div className="ttl__vBody">
                {g.items.map((it, i) => (
                  <div key={i} className={`ttl__item is-${it.kind}`}>
                    <span>{KIND_ICON[it.kind] || "•"}</span>
                    <b>{it.title}</b>
                    {it.sub ? <small>{it.sub}</small> : null}
                  </div>
                ))}
              </div>
            </li>
          ))}
          {nextIndex === -1 ? (
            <li className="ttl__vRow">
              <div className="ttl__vNow">
                <i />
                現在 {fmt(now)}・今天的事都過了
              </div>
            </li>
          ) : null}
        </ol>
      ) : (
        <div className="ttl__h">
          <div className="ttl__track">
            <div className="ttl__done" style={{ width: nowIn ? pct(now) : now > end ? "100%" : "0%" }} />
            {Array.from({ length: (end - start) / 60 + 1 }, (_, i) => start + i * 60).map((h) => (
              <span key={h} className="ttl__tick" style={{ left: pct(h) }}>
                {h / 60}
              </span>
            ))}
            {nowIn ? (
              <span className="ttl__needle" style={{ left: pct(now) }}>
                <em>{fmt(now)}</em>
              </span>
            ) : null}
            {groups.map((g, gi) => (
              <div
                key={gi}
                className={`ttl__pin${gi % 2 ? " is-down" : ""}${g.min < now ? " is-past" : ""}${gi === nextIndex ? " is-next" : ""}`}
                style={{ left: pct(g.min) }}
              >
                <span className="ttl__dot" />
                <div className="ttl__card">
                  <strong>{fmt(g.min)}</strong>
                  {g.items.slice(0, 3).map((it, i) => (
                    <div key={i} className={`ttl__item is-${it.kind}`}>
                      <span>{KIND_ICON[it.kind] || "•"}</span>
                      <b>{it.title}</b>
                    </div>
                  ))}
                  {g.items.length > 3 ? <small>還有 {g.items.length - 3} 項</small> : null}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
