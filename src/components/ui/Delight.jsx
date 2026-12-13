import { useEffect, useRef, useState } from "react";
import "./delight.css";

/* =========================================================
   完成回饋小動畫：彩球、數字跳動、進度環
   - 彩球會從「最後一次點擊的位置」噴出來，呼叫 celebrate() 就好
   - 使用者系統設定「減少動態效果」時不播
   ========================================================= */

const COLORS = ["#ffb067", "#ff9a8b", "#f6a5c8", "#7fd3b5", "#b9b0f2", "#ffd479"];
let lastPoint = null;

if (typeof window !== "undefined") {
  window.addEventListener(
    "pointerdown",
    (e) => {
      lastPoint = { x: e.clientX, y: e.clientY };
    },
    { capture: true, passive: true }
  );
}

function reducedMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

export function celebrate(point) {
  if (typeof document === "undefined" || reducedMotion()) return;
  const p = point || lastPoint || { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  const layer = document.createElement("div");
  layer.className = "delight-layer";
  document.body.appendChild(layer);
  const n = 24;
  for (let i = 0; i < n; i += 1) {
    const b = document.createElement("i");
    b.className = "delight-ball";
    const size = 8 + Math.random() * 8;
    b.style.width = `${size}px`;
    b.style.height = `${size}px`;
    b.style.left = `${p.x - size / 2}px`;
    b.style.top = `${p.y - size / 2}px`;
    b.style.background = COLORS[i % COLORS.length];
    layer.appendChild(b);
    const a = Math.random() * Math.PI * 2;
    const v = 70 + Math.random() * 90;
    b.animate(
      [
        { transform: "translate(0,0) scale(1)", opacity: 1 },
        { transform: `translate(${Math.cos(a) * v}px, ${Math.sin(a) * v + 70}px) scale(0.35)`, opacity: 0 },
      ],
      { duration: 900 + Math.random() * 500, easing: "cubic-bezier(.2,.7,.4,1)", fill: "forwards" }
    );
  }
  try {
    navigator.vibrate?.(18);
  } catch {
    /* 有些瀏覽器不支援震動 */
  }
  setTimeout(() => layer.remove(), 1600);
}

/** 數字從上一個值跳到新的值 */
export function CountUp({ value, duration = 900 }) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const target = Number(value);
    if (!Number.isFinite(target)) return undefined;
    if (reducedMotion()) {
      setShown(target);
      from.current = target;
      return undefined;
    }
    const start = performance.now();
    const begin = from.current;
    let raf = 0;
    const tick = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setShown(Math.round(begin + (target - begin) * eased));
      if (t < 1) raf = requestAnimationFrame(tick);
      else from.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  if (value === null || value === undefined || value === "") return "—";
  return shown;
}

/** 進度環：done / total，滿了會噴彩球（只在數字變滿的那一刻） */
export function ProgressRing({ done, total, size = 44, label }) {
  const [drawn, setDrawn] = useState(0);
  const prev = useRef(null);
  const ref = useRef(null);
  const ratio = total ? Math.min(1, done / total) : 0;
  useEffect(() => {
    const id = requestAnimationFrame(() => setDrawn(ratio));
    if (prev.current !== null && prev.current < 1 && ratio >= 1 && ref.current) {
      const r = ref.current.getBoundingClientRect();
      celebrate({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
    }
    prev.current = ratio;
    return () => cancelAnimationFrame(id);
  }, [ratio]);
  const stroke = Math.max(4, Math.round(size / 9));
  const radius = (size - stroke) / 2;
  const circ = 2 * Math.PI * radius;
  return (
    <span className={`delight-ring${ratio >= 1 ? " is-full" : ""}`} ref={ref} title={label}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={radius} className="delight-ring__track" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          className="delight-ring__bar"
          strokeWidth={stroke}
          strokeDasharray={circ}
          strokeDashoffset={circ * (1 - drawn)}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <b>
        {done}/{total}
      </b>
    </span>
  );
}

/* ---------- 全站「讀取中」改成黏土動畫 ---------- */
const LOADING_RE = /^\s*(正在讀取|讀取中)/;
function markLoading(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    const el = node.parentElement;
    if (el && LOADING_RE.test(node.nodeValue) && !el.closest("button, option, select, .delight-loading, .ui-skeleton")) {
      const own = [...el.childNodes].every((c) => c.nodeType === 3 || c.nodeName === "BR");
      if (own) el.classList.add("delight-loading");
    }
    node = walker.nextNode();
  }
}

export function startLoadingWatcher() {
  if (typeof document === "undefined" || window.__delightWatcher) return;
  window.__delightWatcher = true;
  markLoading(document.body);
  const obs = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === "characterData") {
        const el = m.target.parentElement;
        if (el) {
          el.classList.remove("delight-loading");
          markLoading(el);
        }
      } else {
        m.addedNodes.forEach((n) => {
          if (n.nodeType === 1) markLoading(n);
          else if (n.nodeType === 3 && n.parentElement) markLoading(n.parentElement);
        });
        if (m.target.nodeType === 1 && m.target.classList?.contains("delight-loading") && !LOADING_RE.test(m.target.textContent || "")) {
          m.target.classList.remove("delight-loading");
        }
      }
    }
  });
  obs.observe(document.body, { childList: true, subtree: true, characterData: true });
}

/* ---------- 背景隨時間變色 ---------- */
function partOfDay(h) {
  if (h >= 5 && h < 11) return "morning";
  if (h >= 11 && h < 16) return "noon";
  if (h >= 16 && h < 19) return "dusk";
  return "night";
}

export function startDayTint() {
  if (typeof document === "undefined" || window.__delightTint) return;
  window.__delightTint = true;
  const apply = () => {
    const part = partOfDay(new Date().getHours());
    ["morning", "noon", "dusk", "night"].forEach((k) => document.body.classList.toggle(`tod-${k}`, k === part));
  };
  apply();
  setInterval(apply, 5 * 60 * 1000);
}

/* ---------- 電腦：卡片傾斜反光、主要按鈕果凍、小怪獸看游標 ---------- */
const TILT_SEL = ".homeStat, .campFolderCard, .courseHub__tab, .campStatCard";
const JELLY_SEL = 'button[class*="rimary"], .cas-btn.is-pri, .campPrimaryButton, .homeHeader .scene__monster, .gsearch__open, [class*="__add"], [class*="AddButton"]';

export function startMotion() {
  if (typeof document === "undefined" || window.__delightMotion || reducedMotion()) return;
  window.__delightMotion = true;
  const finePointer = window.matchMedia?.("(hover: hover) and (pointer: fine)").matches;

  if (finePointer) {
    let current = null;
    const leave = (el) => {
      el.classList.add("is-leaving");
      el.style.transform = "";
      el.querySelector(":scope > .delight-shine")?.remove();
      setTimeout(() => el.classList.remove("is-leaving"), 450);
    };
    document.addEventListener(
      "pointermove",
      (e) => {
        const el = e.target.closest?.(TILT_SEL);
        if (current && current !== el) {
          leave(current);
          current = null;
        }
        if (!el) return;
        current = el;
        el.classList.add("delight-tilt");
        const r = el.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width - 0.5;
        const y = (e.clientY - r.top) / r.height - 0.5;
        el.style.transform = `perspective(700px) rotateY(${x * 8}deg) rotateX(${-y * 8}deg) translateY(-3px)`;
        let shine = el.querySelector(":scope > .delight-shine");
        if (!shine) {
          shine = document.createElement("span");
          shine.className = "delight-shine";
          el.appendChild(shine);
        }
        shine.style.background = `radial-gradient(circle at ${(x + 0.5) * 100}% ${(y + 0.5) * 100}%, rgba(255,255,255,0.7), transparent 55%)`;
      },
      { passive: true }
    );

    // 小怪獸：頭輕輕往游標那邊歪
    document.addEventListener(
      "pointermove",
      (e) => {
        const m = document.querySelector(".scene__monster .scene__img");
        if (!m) return;
        const r = m.getBoundingClientRect();
        const dx = e.clientX - (r.left + r.width / 2);
        const dy = e.clientY - (r.top + r.height / 2);
        const tilt = Math.max(-8, Math.min(8, dx / 40));
        const lift = Math.max(-4, Math.min(4, dy / 80));
        m.style.transform = `rotate(${tilt}deg) translate(${tilt * 0.4}px, ${lift}px)`;
        m.style.transition = "transform 0.4s ease";
      },
      { passive: true }
    );
  }

  document.addEventListener("click", (e) => {
    const b = e.target.closest?.(JELLY_SEL);
    if (!b) return;
    b.classList.remove("delight-jelly");
    void b.offsetWidth;
    b.classList.add("delight-jelly");
    b.addEventListener("animationend", () => b.classList.remove("delight-jelly"), { once: true });
  });
}
