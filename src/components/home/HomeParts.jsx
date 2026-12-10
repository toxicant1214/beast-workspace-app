import { Skeleton, EmptyState } from "../ui/ui";
import { useEffect, useState } from "react";
import { getWeather } from "../../services/weatherService";
import HomeScene, { SCENES, SCENE_LABELS } from "./HomeScene";

const WEEKDAY_TEXT = ["日", "一", "二", "三", "四", "五", "六"];

const CATEGORY_COLORS = {
  SCHOOL: "#4a78b5",
  ADMIN: "#66778a",
  ACADEMIC: "#3a77ad",
  CLASSROOM: "#d08a3c",
  SOCIAL: "#8b6bb8",
};

export function greetingText(date = new Date()) {
  const hour = date.getHours();
  if (hour >= 5 && hour < 11) return "早安";
  if (hour >= 11 && hour < 17) return "午安";
  if (hour >= 17) return "晚安";
  return "夜深了";
}

function weatherEmoji(condition) {
  if (!condition) return "🌤️";
  if (condition.includes("雷")) return "⛈️";
  if (condition.includes("雨")) return "🌧️";
  if (condition.includes("晴")) return "☀️";
  if (condition.includes("雲")) return "☁️";
  if (condition.includes("霧")) return "🌫️";
  return "🌤️";
}

export function HomeHeader({ name, scene = false, scenePreview = false }) {
  const [weather, setWeather] = useState(null);
  const [force, setForce] = useState("");

  useEffect(() => {
    getWeather()
      .then(setWeather)
      .catch(() => {});
  }, []);

  const today = new Date();

  return (
    <header className={`homeHeader${scene ? " has-scene" : ""}`}>
      <div>
        <h1>
          {greetingText(today)}，{name}
        </h1>
        <p>
          {today.getMonth() + 1}/{today.getDate()}（{WEEKDAY_TEXT[today.getDay()]}）
          {weather ? (
            <span>
              {" "}
              ・林口 {weatherEmoji(weather.condition)} {weather.condition} {weather.temperature}°C
            </span>
          ) : null}
        </p>
        {scene && scenePreview ? (
          <div className="scenePreview" aria-label="預覽小怪獸場景">
            {SCENES.map((key) => (
              <button key={key} type="button" className={force === key ? "is-on" : ""} onClick={() => setForce(force === key ? "" : key)}>
                {SCENE_LABELS[key]}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {scene ? <HomeScene key={force || "auto"} weather={weather} forceScene={force || null} /> : null}
    </header>
  );
}

export function HomeCard({ title, action, onAction, children }) {
  return (
    <section className="homeCard">
      <div className="homeCard__head">
        <h2>{title}</h2>
        {action ? (
          <button type="button" className="homeCard__link" onClick={onAction}>
            {action} ›
          </button>
        ) : null}
      </div>
      {children}
    </section>
  );
}

export function StatTile({ label, value, tone = "normal", onClick }) {
  return (
    <button
      type="button"
      className={`homeStat homeStat--${value > 0 ? tone : "zero"}`}
      onClick={onClick}
    >
      <strong>{value ?? "—"}</strong>
      <span>{label}</span>
    </button>
  );
}

export function EmptyLine({ children }) {
  if (children === "讀取中…") return <Skeleton lines={2} />;
  return <EmptyState compact>{children}</EmptyState>;
}

export function UpcomingList({ items, todayKey }) {
  if (!items) return <EmptyLine>讀取中…</EmptyLine>;
  if (items.length === 0) return <EmptyLine>接下來 7 天沒有行程</EmptyLine>;

  const byDate = [];
  items.forEach((item) => {
    let day = byDate[byDate.length - 1];
    if (!day || day.date !== item.date) {
      day = { date: item.date, items: [] };
      byDate.push(day);
    }
    day.items.push(item);
  });

  return (
    <div className="homeUpcoming">
      {byDate.map((day) => {
        const date = new Date(`${day.date}T12:00:00`);
        const isToday = day.date === todayKey;
        return (
          <div key={day.date} className="homeUpcoming__day">
            <div className={`homeUpcoming__date${isToday ? " is-today" : ""}`}>
              <strong>
                {date.getMonth() + 1}/{date.getDate()}
              </strong>
              <span>{isToday ? "今天" : `週${WEEKDAY_TEXT[date.getDay()]}`}</span>
            </div>
            <div className="homeUpcoming__items">
              {day.items.map((item) => (
                <div key={item.id} className={`homeUpcoming__item${item.isOff ? " is-off" : ""}`}>
                  {item.isOff ? (
                    <b>放假｜{item.title}</b>
                  ) : (
                    <>
                      <i style={{ background: CATEGORY_COLORS[item.category] || "#868e98" }} />
                      <span>
                        {item.title}
                        {item.endDate ? (
                          <small>
                            {item.ongoing ? "進行中～" : "～"}
                            {Number(item.endDate.slice(5, 7))}/{Number(item.endDate.slice(8))}
                          </small>
                        ) : null}
                      </span>
                    </>
                  )}
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function PickupList({ data, emptyText }) {
  if (!data) return <EmptyLine>讀取中…</EmptyLine>;
  if (data.offReason) return <EmptyLine>今天沒有接車（{data.offReason}）</EmptyLine>;
  if (data.groups.length === 0) return <EmptyLine>{emptyText}</EmptyLine>;

  const now = new Date();
  const nowTime = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

  return (
    <div className="homeList">
      {data.groups.map((group) => (
        <div
          key={group.key}
          className={`homeList__row${group.pickupTime < nowTime ? " is-past" : ""}`}
        >
          <strong className="homeList__time">{group.pickupTime}</strong>
          <span className="homeList__main">
            {group.school}
            <small>{group.teacherNames.join("、") || "未指派老師"}</small>
          </span>
          <span className="homeList__end">{group.count} 人</span>
        </div>
      ))}
    </div>
  );
}
