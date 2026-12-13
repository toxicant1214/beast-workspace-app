import { useEffect, useMemo, useRef, useState } from "react";
import "./home-scene.css";

// 首頁小驚喜：依「節日 → 天氣」換小怪獸的打扮和背景特效
// 節日優先（節日前 10 天開始）；沒有節日就看天氣；都沒有就揮手打招呼
// 圖是請 ChatGPT 畫的黏土風小怪獸，放在 public/mascot/<場景>.png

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

// 節日當天往前 10 天開始換裝（例如聖誕節 12/15～12/25）
const LEAD_DAYS = 10;

function dayDiff(date, y, mmdd) {
  const [m, d] = mmdd.split("-").map(Number);
  const center = new Date(y, m - 1, d);
  const today = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.round((today - center) / 86400000);
}

// 從節日前 10 天到節日當天（after 天後結束）
function inHoliday(date, mmdd, after = 0) {
  if (!mmdd) return false;
  const diff = dayDiff(date, date.getFullYear(), mmdd);
  return diff >= -LEAD_DAYS && diff <= after;
}

export function pickScene(date, weather) {
  const y = date.getFullYear();
  // 節日優先
  if (inHoliday(date, LUNAR_NEW_YEAR[y], 5)) return "cny"; // 除夕前 10 天～初五
  if (inHoliday(date, "12-25")) return "xmas";
  if (inHoliday(date, "10-31")) return "halloween";
  if (inHoliday(date, MID_AUTUMN[y])) return "moon";
  if (inHoliday(date, "04-04")) return "kids";
  // 沒有節日就看天氣
  if (weather) {
    const c = weather.condition || "";
    if (c.includes("雨") || c.includes("雷")) return "rain";
    if (weather.temperature >= 30) return "hot";
    if (weather.temperature <= 14) return "cold";
  }
  return "default";
}

const LINES = {
  default: [
    "今天也要加油喔！", "我是倍思小怪獸，請多指教", "你今天看起來很棒", "戳我幹嘛啦～",
    "喝水了沒？", "深呼吸，一件一件來", "我幫你顧著系統", "今天的你超有效率",
    "小朋友今天乖嗎？", "我偷吃了一塊點心（噓）", "累了就伸個懶腰", "你今天也辛苦了",
  ],
  rain: ["下雨了，記得帶傘！", "接車小心路滑喔", "雨天適合喝熱的", "我的傘比你的可愛", "鞋子濕了嗎？", "下雨天小朋友特別吵", "雨聲好好睡…不行要上班"],
  hot: ["好熱…我要融化了", "記得多喝水！", "冰淇淋分你一口？才不要", "冷氣開好開滿", "防曬擦了沒？", "接車記得戴帽子", "我想住在冰箱裡"],
  cold: ["好冷好冷，圍巾借你", "寒流來了，多穿一件", "今天適合喝熱可可", "我的鼻子凍紅了", "暖暖包分你一個", "被窩好難離開", "小朋友記得穿外套"],
  xmas: ["Merry Christmas！", "聖誕老人有收到你的願望", "今天可以多吃一塊蛋糕", "叮叮噹～", "禮物我先拆了", "Beastmas 要到囉", "我是最可愛的麋鹿"],
  cny: ["新年快樂！紅包拿來", "恭喜發財！", "過年不要吃太多喔（不可能）", "紅包可以分我一半嗎", "大掃除了沒？", "新的一年也要一起努力", "我想放年假"],
  halloween: ["不給糖就搗蛋！", "我才不是在扮鬼，我本來就長這樣", "南瓜是我的，不給", "Boo！嚇到了嗎", "糖果交出來", "HallowBeast 衝啊", "今天可以穿睡衣上班嗎"],
  moon: ["中秋節快樂！", "月餅我先吃一半", "今晚的月亮很圓喔", "烤肉不要烤焦", "柚子帽戴起來", "嫦娥有沒有在看我"],
  kids: ["兒童節快樂！", "我永遠是小朋友", "氣球給你一顆", "今天可以不寫功課嗎（不行）", "我要玩溜滑梯", "大人也可以當一天小孩"],
};

// 依時間的台詞與動作
const TIME_LINES = {
  morning: ["早安！今天也一起加油", "我還沒睡飽…", "伸個懶腰～", "早餐吃了沒？"],
  noon: ["肚子好餓，午餐吃什麼？", "吃飽才有力氣接小朋友", "午休一下下就好"],
  afternoon: ["下午茶時間到了嗎", "小朋友快放學了", "再撐一下就下班了"],
  evening: ["辛苦了，今天也很棒", "晚餐訂好了嗎？", "快下班了，衝"],
  late: ["這麼晚還在忙…", "Zzz…（假裝在睡）", "早點休息啦（我不是在叫你睡，是我想睡）"],
};

// 眨眼用的眼皮位置（依每張圖量出來的眼睛位置，單位是圖片的百分比）；萬聖節（眨一隻眼）和中秋（瞇眼笑）不眨
const EYES = {"default": [{"x": 36.42, "y": 38.12, "w": 16.9, "h": 15.95, "c": "#a9d3eb"}, {"x": 61.15, "y": 36.15, "w": 16.54, "h": 15.62, "c": "#afd8f2"}], "rain": [{"x": 33.44, "y": 48.23, "w": 13.73, "h": 12.96, "c": "#a7d2ee"}, {"x": 53.86, "y": 46.67, "w": 13.38, "h": 12.63, "c": "#aad4f1"}], "hot": [{"x": 39.74, "y": 32.4, "w": 19.01, "h": 17.94, "c": "#a4d1ef"}, {"x": 63.91, "y": 28.96, "w": 17.6, "h": 16.61, "c": "#a7d1ef"}], "cold": [{"x": 38.08, "y": 44.27, "w": 15.14, "h": 14.29, "c": "#aed5f1"}, {"x": 59.27, "y": 43.44, "w": 14.43, "h": 13.63, "c": "#aad3f0"}], "xmas": [{"x": 36.98, "y": 40.83, "w": 16.19, "h": 15.29, "c": "#a2d0f1"}, {"x": 59.38, "y": 39.58, "w": 15.49, "h": 14.62, "c": "#9ecdee"}], "cny": [{"x": 35.54, "y": 33.12, "w": 17.6, "h": 16.61, "c": "#a8d4f3"}, {"x": 59.38, "y": 30.94, "w": 17.25, "h": 16.28, "c": "#a7d3f2"}], "kids": [{"x": 31.35, "y": 44.06, "w": 15.49, "h": 14.62, "c": "#a3cfef"}, {"x": 52.1, "y": 39.79, "w": 14.78, "h": 13.96, "c": "#a1ccec"}]};

function timeOfDay(h) {
  if (h >= 5 && h < 11) return "morning";
  if (h >= 11 && h < 14) return "noon";
  if (h >= 14 && h < 18) return "afternoon";
  if (h >= 18 && h < 22) return "evening";
  return "late";
}

// 依今天的狀況，打開首頁時先說一句
function statusLine(mood, tod) {
  if (!mood) return "";
  const admin = mood.role === "admin";
  if (mood.overdue > 0) return admin ? `有 ${mood.overdue} 件任務逾期了，要不要催一下？` : `你有 ${mood.overdue} 件任務逾期了！`;
  if (admin && mood.waiting > 0) return `有 ${mood.waiting} 件等你確認喔`;
  if (!admin && mood.nextPickup) return `${mood.nextPickup.time} 要去接${mood.nextPickup.school}喔`;
  if (mood.makeups > 0) return admin ? `今天全校有 ${mood.makeups} 筆補課` : `今天你有 ${mood.makeups} 位學生補課`;
  if (mood.allClear) return "今天的事都清空了！太厲害了";
  if (new Date().getDay() === 5 && tod !== "late") return "今天星期五！再撐一下就週末";
  return TIME_LINES[tod][0];
}

function moodProp(mood, tod) {
  if (mood?.overdue > 0) return "sign";
  if (mood?.allClear) return "party";
  if (tod === "late") return "zzz";
  if (tod === "morning") return "stretch";
  return "";
}

function Particles({ scene }) {
  const kind = { rain: "drop", xmas: "snow", cold: "snow", cny: "envelope", halloween: "pumpkin", kids: "balloon", moon: "star" }[scene];
  if (!kind) return null;
  const count = kind === "drop" ? 26 : kind === "snow" ? (scene === "cold" ? 10 : 22) : 10;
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

export default function HomeScene({ weather, forceScene, mood }) {
  const scene = useMemo(() => forceScene || pickScene(new Date(), weather), [forceScene, weather]);
  const tod = timeOfDay(new Date().getHours());
  const [line, setLine] = useState("");
  const [hop, setHop] = useState(0);
  const said = useRef(false);
  const prop = moodProp(mood, tod);

  // 打開首頁時主動說一句跟今天有關的話（資料讀到才說，只說一次）
  useEffect(() => {
    if (said.current || !mood?.ready) return undefined;
    said.current = true;
    const id = setTimeout(() => setLine(statusLine(mood, tod)), 700);
    return () => clearTimeout(id);
  }, [mood, tod]);

  function poke() {
    const pool = [...(LINES[scene] || LINES.default), ...TIME_LINES[tod]];
    const status = statusLine(mood, tod);
    if (status) pool.push(status);
    setLine((prev) => {
      const others = pool.filter((l) => l !== prev);
      return others[Math.floor(Math.random() * others.length)];
    });
    setHop((h) => h + 1);
  }

  return (
    <div className={`scene is-${scene} tod-${tod}${prop ? ` has-${prop}` : ""}`}>
      <Particles scene={scene} />
      {prop === "party" ? <Particles scene="kids" /> : null}
      {line ? (
        <div className="scene__bubble" key={`b${hop}`}>
          {line}
        </div>
      ) : null}
      <button type="button" className="scene__monster" onClick={poke} aria-label="戳一下小怪獸">
        <span key={hop} className={hop ? "scene__hop" : ""}>
          <div className="scene__body">
            <img className="scene__img" src={`/mascot/${scene}.png`} alt="" draggable="false" />
            {(EYES[scene] || []).map((e, i) => (
              <i
                key={i}
                className="scene__lid"
                style={{ left: `${e.x - e.w / 2}%`, top: `${e.y - e.h / 2}%`, width: `${e.w}%`, height: `${e.h}%`, background: e.c }}
              />
            ))}
          </div>
        </span>
        {prop === "zzz" ? (
          <div className="scene__zzz" aria-hidden="true">
            <i>z</i>
            <i>z</i>
            <i>Z</i>
          </div>
        ) : null}
        {prop === "sign" ? (
          <div className="scene__sign" aria-hidden="true">
            逾期!
          </div>
        ) : null}
      </button>
    </div>
  );
}
