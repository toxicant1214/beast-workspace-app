import { useEffect, useRef, useState } from "react";

// 從手機桌面圖示打開（全螢幕 App 模式）時沒有重新整理按鈕：
// 1) 在頁面最上面往下拉 → 放開就重新載入
// 2) 網站有新版本 → 上方跳出「有新版本，點一下更新」

const PULL_TRIGGER = 80;
const CHECK_EVERY_MS = 5 * 60 * 1000;

function isStandalone() {
  return window.navigator.standalone === true || window.matchMedia?.("(display-mode: standalone)").matches;
}

export function currentBundle() {
  const el = document.querySelector('script[type="module"][src*="/assets/"]');
  return el ? new URL(el.src, location.href).pathname : null;
}

export async function latestBundle() {
  const res = await fetch(`/?v=${Date.now()}`, { cache: "no-store" });
  const html = await res.text();
  const m = html.match(/<script[^>]+type="module"[^>]+src="([^"]*\/assets\/[^"]+)"/) || html.match(/src="(\/assets\/index-[^"]+\.js)"/);
  return m ? new URL(m[1], location.href).pathname : null;
}

// 手指底下有沒有已經捲下去的區塊（例如彈出視窗、可捲的表格）→ 那時不要觸發
function scrolledAncestor(node) {
  let el = node instanceof Element ? node : null;
  while (el && el !== document.body) {
    if (el.scrollTop > 0) return true;
    el = el.parentElement;
  }
  return false;
}

// 存檔前用：網站已有新版本時回傳 true（一分鐘內只查一次）
let _staleAt = 0; let _stale = false;
export async function isOutdated() {
  if (Date.now() - _staleAt < 60000) return _stale;
  try {
    const cur = currentBundle(); const next = await latestBundle();
    _stale = !!(cur && next && cur !== next);
  } catch { _stale = false; }
  _staleAt = Date.now();
  return _stale;
}

export default function AppRefresh() {
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [hasUpdate, setHasUpdate] = useState(false);
  const start = useRef(null);
  const pullRef = useRef(0);

  // 往下拉重新整理（只在 App 模式）
  useEffect(() => {
    if (!isStandalone()) return undefined;
    const onStart = (e) => {
      if (window.scrollY > 0 || e.touches.length !== 1) return;
      if (document.querySelector(".ui-more, .ui-modal")) return;
      if (scrolledAncestor(e.target)) return;
      start.current = e.touches[0].clientY;
    };
    const onMove = (e) => {
      if (start.current === null) return;
      const dy = e.touches[0].clientY - start.current;
      pullRef.current = dy <= 0 || window.scrollY > 0 ? 0 : Math.min(dy * 0.5, 120);
      setPull(pullRef.current);
    };
    const onEnd = () => {
      if (start.current === null) return;
      start.current = null;
      if (pullRef.current >= PULL_TRIGGER) {
        setRefreshing(true);
        setTimeout(() => location.reload(), 250);
        return;
      }
      pullRef.current = 0;
      setPull(0);
    };
    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: true });
    window.addEventListener("touchend", onEnd, { passive: true });
    window.addEventListener("touchcancel", onEnd, { passive: true });
    return () => {
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", onEnd);
    };
  }, []);

  // 新版本提醒（手機、電腦都有）
  useEffect(() => {
    const mine = currentBundle();
    if (!mine) return undefined; // 本機開發模式
    let alive = true;
    const check = async () => {
      try {
        const latest = await latestBundle();
        if (alive && latest && latest !== mine) setHasUpdate(true);
      } catch {
        // 沒網路就下次再查
      }
    };
    const onVisible = () => document.visibilityState === "visible" && check();
    check();
    const timer = setInterval(check, CHECK_EVERY_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const ready = pull >= PULL_TRIGGER || refreshing;

  return (
    <>
      {pull > 0 || refreshing ? (
        <div className="appPull" style={{ transform: `translate(-50%, ${refreshing ? 70 : pull}px)` }} aria-hidden="true">
          <span className={`appPull__ball${ready ? " is-ready" : ""}${refreshing ? " is-spinning" : ""}`} style={{ transform: refreshing ? undefined : `rotate(${pull * 3}deg)` }}>
            ↻
          </span>
        </div>
      ) : null}
      {hasUpdate ? (
        <button type="button" className="appUpdate" onClick={() => location.reload()}>
          <span>✨ 有新版本</span>
          <b>點一下更新</b>
        </button>
      ) : null}
    </>
  );
}
