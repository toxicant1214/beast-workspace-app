import { useMemo, useState } from "react";
import "./home-scene.css";

// 首頁小驚喜：依「節日 → 天氣」換小怪獸的打扮和背景特效
// 節日優先；沒有節日就看天氣；都沒有就揮手打招呼

export const SCENES = ["default", "rain", "hot", "cold", "xmas", "cny", "halloween", "moon", "kids"];

export const SCENE_LABELS = {
  default: "平常",
  rain: "下雨",
  hot: "很熱",
  cold: "寒流",
  xmas: "聖誕節",
  cny: "過年",
  halloween: "萬聖節",
  moon: "中秋節",
  kids: "兒童節",
};

// 農曆節日（除夕～初五、中秋前後）每年日期不同，先寫好這幾年
const LUNAR_NEW_YEAR = { 2027: "02-05", 2028: "01-25", 2029: "02-12", 2030: "02-02" };
const MID_AUTUMN = { 2026: "09-25", 2027: "09-15", 2028: "10-03", 2029: "09-22", 2030: "09-12" };

function inWindow(date, mmdd, before, after) {
  if (!mmdd) return false;
  const [m, d] = mmdd.split("-").map(Number);
  const center = new Date(date.getFullYear(), m - 1, d);
  const diff = Math.round((new Date(date.getFullYear(), date.getMonth(), date.getDate()) - center) / 86400000);
  return diff >= -before && diff <= after;
}

export function pickScene(date, weather) {
  const m = date.getMonth() + 1;
  const d = date.getDate();
  const y = date.getFullYear();
  if (inWindow(date, LUNAR_NEW_YEAR[y], 0, 5)) return "cny";
  if (m === 12 && d >= 18 && d <= 25) return "xmas";
  if (m === 10 && d >= 25) return "halloween";
  if (inWindow(date, MID_AUTUMN[y], 2, 1)) return "moon";
  if (m === 4 && (d === 3 || d === 4)) return "kids";
  if (weather) {
    const c = weather.condition || "";
    if (c.includes("雨") || c.includes("雷")) return "rain";
    if (weather.temperature >= 30) return "hot";
    if (weather.temperature <= 14) return "cold";
  }
  return "default";
}

const LINES = {
  default: ["今天也要加油喔！", "我是倍思小怪獸，請多指教", "你今天看起來很棒", "戳我幹嘛啦～"],
  rain: ["下雨了，記得帶傘！", "接車小心路滑喔", "雨天適合喝熱的", "我的傘比你的可愛"],
  hot: ["好熱…我要融化了", "記得多喝水！", "冰淇淋分你一口？才不要", "冷氣開好開滿"],
  cold: ["好冷好冷，圍巾借你", "寒流來了，多穿一件", "今天適合喝熱可可", "我的鼻子凍紅了"],
  xmas: ["Merry Christmas！", "聖誕老人有收到你的願望", "今天可以多吃一塊蛋糕", "叮叮噹～"],
  cny: ["新年快樂！紅包拿來", "恭喜發財！", "過年不要吃太多喔（不可能）", "龍年？兔年？我也忘了"],
  halloween: ["不給糖就搗蛋！", "我才不是在扮鬼，我本來就長這樣", "南瓜是我的，不給", "Boo！嚇到了嗎"],
  moon: ["中秋節快樂！", "月餅我先吃一半", "今晚的月亮很圓喔", "烤肉不要烤焦"],
  kids: ["兒童節快樂！", "我永遠是小朋友", "氣球給你一顆", "今天可以不寫功課嗎（不行）"],
};

function Particles({ scene }) {
  const kind = { rain: "drop", xmas: "snow", cold: "snow", cny: "envelope", halloween: "pumpkin", kids: "balloon", moon: "star", hot: "sun" }[scene];
  if (!kind) return null;
  const count = kind === "drop" ? 26 : kind === "snow" ? (scene === "cold" ? 10 : 22) : kind === "sun" ? 0 : 10;
  return (
    <div className={`scene__fx is-${kind}`} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <i
          key={i}
          style={{
            left: `${(i * 41 + 7) % 100}%`,
            animationDelay: `${((i * 0.37) % 3).toFixed(2)}s`,
            animationDuration: `${(kind === "drop" ? 0.8 : 4) + ((i * 0.53) % 2.5)}s`,
          }}
        >
          {kind === "envelope" ? "🧧" : kind === "pumpkin" ? "🎃" : kind === "balloon" ? "🎈" : kind === "star" ? "✦" : null}
        </i>
      ))}
    </div>
  );
}

function Monster({ scene }) {
  return (
    <svg viewBox="0 0 140 140" className="scene__svg" aria-hidden="true">
      <defs>
        <radialGradient id="mBody" cx="38%" cy="32%" r="75%">
          <stop offset="0%" stopColor="#a9c2ff" />
          <stop offset="60%" stopColor="#6f8fe0" />
          <stop offset="100%" stopColor="#4d6cc2" />
        </radialGradient>
        <radialGradient id="mHorn" cx="35%" cy="30%" r="80%">
          <stop offset="0%" stopColor="#ffd0e1" />
          <stop offset="100%" stopColor="#e8789a" />
        </radialGradient>
      </defs>

      {/* 背景小物 */}
      {scene === "moon" ? <circle cx="112" cy="26" r="18" fill="#ffe08a" opacity="0.95" /> : null}
      {scene === "hot" ? (
        <g className="scene__sun">
          <circle cx="114" cy="24" r="14" fill="#ffd36b" />
          {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
            <rect key={a} x="112.5" y="2" width="3" height="7" rx="1.5" fill="#ffc24a" transform={`rotate(${a} 114 24)`} />
          ))}
        </g>
      ) : null}
      {scene === "kids" ? (
        <g>
          <path d="M104 70 C 106 52, 110 40, 112 30" stroke="#b8a690" strokeWidth="1.5" fill="none" />
          <ellipse cx="112" cy="22" rx="11" ry="13" fill="#ff9fb6" />
          <path d="M100 70 C 98 55, 96 45, 94 36" stroke="#b8a690" strokeWidth="1.5" fill="none" />
          <ellipse cx="94" cy="28" rx="10" ry="12" fill="#9fd8c0" />
        </g>
      ) : null}
      {scene === "halloween" ? (
        <g transform="translate(100 98)">
          <ellipse cx="14" cy="16" rx="16" ry="13" fill="#ff9f43" />
          <path d="M8 6 Q14 10 20 6" stroke="#d9771f" strokeWidth="2" fill="none" />
          <rect x="12" y="0" width="4" height="6" rx="2" fill="#5b8c3e" />
          <path d="M7 15 l3 -3 l3 3 z M16 15 l3 -3 l3 3 z" fill="#5a3410" />
          <path d="M8 20 q6 5 12 0" stroke="#5a3410" strokeWidth="2" fill="none" />
        </g>
      ) : null}

      {/* 雨傘（在身體後面） */}
      {scene === "rain" ? (
        <g>
          <path d="M84 26 L 84 92" stroke="#8a7c6a" strokeWidth="3" strokeLinecap="round" />
          <path d="M40 34 Q 84 -6 128 34 Q 117 28 106 34 Q 95 28 84 34 Q 73 28 62 34 Q 51 28 40 34 Z" fill="#ffc9d6" stroke="#e8789a" strokeWidth="2" />
        </g>
      ) : null}

      {/* 角 */}
      <path d="M44 46 Q 36 22 50 26 Q 54 36 56 44 Z" fill="url(#mHorn)" />
      <path d="M96 46 Q 104 22 90 26 Q 86 36 84 44 Z" fill="url(#mHorn)" />

      {/* 身體 */}
      <path d="M30 92 Q 26 46 70 42 Q 114 46 110 92 Q 108 124 70 124 Q 32 124 30 92 Z" fill="url(#mBody)" />
      <ellipse cx="54" cy="58" rx="12" ry="7" fill="#fff" opacity="0.35" />

      {/* 臉 */}
      <ellipse cx="57" cy="80" rx="8" ry="9" fill="#fff" />
      <ellipse cx="83" cy="80" rx="8" ry="9" fill="#fff" />
      <circle className="scene__eye" cx="58" cy="82" r="4.5" fill="#2b2a3a" />
      <circle className="scene__eye" cx="84" cy="82" r="4.5" fill="#2b2a3a" />
      <circle cx="59.5" cy="80" r="1.5" fill="#fff" />
      <circle cx="85.5" cy="80" r="1.5" fill="#fff" />
      <ellipse cx="46" cy="94" rx="6" ry="3.5" fill="#ff9fb6" opacity="0.8" />
      <ellipse cx="94" cy="94" rx="6" ry="3.5" fill="#ff9fb6" opacity="0.8" />
      {scene === "hot" ? (
        <path d="M64 96 Q 70 104 76 96 Q 70 99 64 96 Z" fill="#c2415f" />
      ) : scene === "halloween" ? (
        <path d="M62 95 l3 4 l3 -4 l3 4 l3 -4 l3 4 l3 -4" stroke="#2b2a3a" strokeWidth="2" fill="none" strokeLinejoin="round" />
      ) : (
        <path d="M63 95 Q 70 102 77 95" stroke="#2b2a3a" strokeWidth="2.5" fill="none" strokeLinecap="round" />
      )}
      {scene === "cold" ? <circle cx="70" cy="90" r="2.5" fill="#ff8aa5" /> : null}

      {/* 手 */}
      {scene === "default" ? (
        <g className="scene__wave">
          <ellipse cx="114" cy="78" rx="8" ry="11" fill="#6f8fe0" transform="rotate(-25 114 78)" />
        </g>
      ) : (
        <ellipse cx="112" cy="96" rx="8" ry="10" fill="#6f8fe0" />
      )}
      <ellipse cx="28" cy="98" rx="8" ry="10" fill="#6f8fe0" />

      {/* 配件 */}
      {scene === "hot" ? (
        <g transform="translate(104 64)">
          <path d="M2 18 L 10 40 L 18 18 Z" fill="#e3b06b" />
          <circle cx="10" cy="14" r="9" fill="#ffc9d6" />
          <circle cx="10" cy="6" r="6" fill="#bfe3d2" />
        </g>
      ) : null}
      {scene === "cold" ? (
        <g>
          <path d="M34 104 Q 70 116 106 104 L 106 112 Q 70 124 34 112 Z" fill="#e8789a" />
          <rect x="88" y="108" width="11" height="20" rx="4" fill="#e8789a" />
          <path d="M40 106 L 40 113 M 50 108 L 50 116 M 60 110 L 60 118" stroke="#ffc9d6" strokeWidth="2" />
        </g>
      ) : null}
      {scene === "xmas" ? (
        <g>
          <path d="M42 50 Q 70 8 102 44 Q 70 36 42 50 Z" fill="#e5484d" />
          <path d="M40 50 Q 70 40 104 46" stroke="#fff" strokeWidth="7" strokeLinecap="round" fill="none" />
          <circle cx="104" cy="40" r="6" fill="#fff" />
        </g>
      ) : null}
      {scene === "halloween" ? (
        <g>
          <path d="M70 6 L 50 46 L 90 46 Z" fill="#4b3a6b" />
          <ellipse cx="70" cy="46" rx="34" ry="6" fill="#4b3a6b" />
          <rect x="56" y="38" width="28" height="5" fill="#ff9f43" />
        </g>
      ) : null}
      {scene === "cny" ? (
        <g transform="translate(102 82)">
          <rect x="0" y="0" width="18" height="24" rx="3" fill="#e5484d" />
          <circle cx="9" cy="10" r="4" fill="#ffd36b" />
        </g>
      ) : null}
      {scene === "moon" ? (
        <g transform="translate(100 86)">
          <circle cx="12" cy="12" r="12" fill="#d99a4e" />
          <circle cx="12" cy="12" r="7" fill="none" stroke="#b97a32" strokeWidth="2" />
        </g>
      ) : null}
    </svg>
  );
}

export default function HomeScene({ weather, forceScene }) {
  const scene = useMemo(() => forceScene || pickScene(new Date(), weather), [forceScene, weather]);
  const [line, setLine] = useState("");
  const [hop, setHop] = useState(0);

  function poke() {
    const lines = LINES[scene] || LINES.default;
    setLine((prev) => {
      const others = lines.filter((l) => l !== prev);
      return others[Math.floor(Math.random() * others.length)];
    });
    setHop((h) => h + 1);
  }

  return (
    <div className={`scene is-${scene}`}>
      <Particles scene={scene} />
      {line ? (
        <div className="scene__bubble" key={`b${hop}`}>
          {line}
        </div>
      ) : null}
      <button type="button" className="scene__monster" onClick={poke} aria-label="戳一下小怪獸">
        <span key={hop} className={hop ? "scene__hop" : ""}>
          <Monster scene={scene} />
        </span>
      </button>
    </div>
  );
}
