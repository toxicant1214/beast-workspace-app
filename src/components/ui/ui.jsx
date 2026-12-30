import { useEffect, useState } from "react";

/* =========================================================
   倍思 UI 小工具：圖示、浮出提示、確認彈窗、骨架、狀態標籤、空狀態
   ========================================================= */

const ICONS = {
  home: "M3 11l9-7 9 7M5 10v10h5v-6h4v6h5V10",
  tasks: "M9 11l3 3 8-8M20 12v7a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h11",
  calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  users: "M16 20v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 20v-1a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8",
  layers: "M12 3l9 5-9 5-9-5 9-5zM3 13l9 5 9-5",
  bus: "M5 17V6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v11M5 11h14M7 17v2M17 17v2M4 17h16M8 14h.01M16 14h.01",
  snack: "M4 11h16a8 8 0 0 1-16 0zM8 7c0-1 1-1 1-2M12 7c0-1 1-1 1-2M16 7c0-1 1-1 1-2",
  menu: "M4 5h16v14H4zM4 9h16M9 9v10",
  pick: "M9 12l2 2 4-4M4 4h16v16H4z",
  dinner: "M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M16 3c-2 0-3 2-3 5s1 4 3 4v9",
  star: "M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9L12 3z",
  chart: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  book: "M4 4h6a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4zM20 4h-6a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h7z",
  flag: "M5 21V4M5 4h11l-2 4 2 4H5",
  idcard: "M3 5h18v14H3zM8 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM5 16a3 3 0 0 1 6 0M14 9h4M14 13h4",
  clipboard: "M9 4h6v3H9zM7 5H5v16h14V5h-2M9 12h6M9 16h4",
  leave: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M9 15l6-3",
  broom: "M14 4l6 6M12 6l6 6-6 6H6v-6zM6 18l-3 3",
  compass: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM15.5 8.5l-2 5-5 2 2-5z",
  award: "M12 14a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM8.5 13L7 21l5-3 5 3-1.5-8",
  message: "M4 5h16v11H8l-4 4z",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  wallet: "M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 7l12-4v4M17 14h.01",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  check: "M5 12l5 5 9-10",
  x: "M6 6l12 12M18 6L6 18",
  alert: "M12 3l10 18H2zM12 10v5M12 18h.01",
  info: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 11v6M12 7h.01",
  lock: "M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4",
};

export const PAGE_ICONS = {
  首頁: "home",
  任務中心: "tasks",
  行事曆: "calendar",
  學生資料: "users",
  問班紀錄: "message",
  班級管理: "layers",
  接送管理: "bus",
  點心管理: "snack",
  月點心表: "menu",
  點心選擇: "snack",
  晚餐訂餐: "dinner",
  每月一星: "star",
  學生成績: "chart",
  課程管理: "book",
  營隊管理: "flag",
  老師管理: "idcard",
  老師任務: "clipboard",
  休假管理: "leave",
  清潔分配: "broom",
  教師考核: "award",
  教師自評: "compass",
  "LINE 提醒": "message",
  檢視帳號管理: "eye",
  營運財務: "wallet",
  遊覽車費用: "bus",
};

export function Icon({ name, size = 20, stroke = 1.8, className = "", style }) {
  const d = ICONS[name] || ICONS[PAGE_ICONS[name]];
  if (!d) return null;
  return (
    <svg
      className={`ui-icon ${className}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={style}
    >
      <path d={d} />
    </svg>
  );
}

/* ---------------- 浮出提示與確認彈窗（全站一個 host） ---------------- */
const listeners = new Set();
let seq = 0;
function emit(event) {
  listeners.forEach((fn) => fn(event));
}

function guessTone(text) {
  return /失敗|錯誤|無法|不能|請先|沒有權限|error/i.test(String(text)) ? "error" : "success";
}

export function toast(message, tone) {
  emit({ type: "toast", id: ++seq, message: String(message ?? ""), tone: tone || guessTone(message) });
}

export function confirmDialog(message, { okText = "確定", cancelText = "取消", danger = false, title = "" } = {}) {
  return new Promise((resolve) => {
    emit({ type: "confirm", id: ++seq, message: String(message ?? ""), okText, cancelText, danger, title, resolve });
  });
}

/** 把瀏覽器內建的 alert 換成浮出提示（不會擋住操作） */
export function installAlert() {
  if (typeof window === "undefined" || window.__uiAlertInstalled) return;
  window.__uiAlertInstalled = true;
  window.alert = (message) => toast(message);
}

export function UIHost() {
  const [toasts, setToasts] = useState([]);
  const [dialog, setDialog] = useState(null);

  useEffect(() => {
    const fn = (event) => {
      if (event.type === "toast") {
        setToasts((list) => [...list.slice(-2), event]);
        const ms = event.tone === "error" ? 5000 : Math.min(6000, 2200 + event.message.length * 40);
        setTimeout(() => setToasts((list) => list.filter((t) => t.id !== event.id)), ms);
      } else if (event.type === "confirm") {
        setDialog(event);
      }
    };
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, []);

  function close(answer) {
    dialog?.resolve(answer);
    setDialog(null);
  }

  return (
    <>
      <div className="ui-toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`ui-toast is-${t.tone}`} onClick={() => setToasts((l) => l.filter((x) => x.id !== t.id))}>
            <span className="ui-toast__icon">
              <Icon name={t.tone === "error" ? "alert" : "check"} size={16} stroke={2.4} />
            </span>
            <span className="ui-toast__text">{t.message}</span>
          </div>
        ))}
      </div>
      {dialog ? (
        <div className="ui-modal" role="dialog" aria-modal="true" onClick={() => close(false)}>
          <div className="ui-modal__box glass" onClick={(e) => e.stopPropagation()}>
            {dialog.title ? <h3 className="ui-modal__title">{dialog.title}</h3> : null}
            <p className="ui-modal__text">{dialog.message}</p>
            <div className="ui-modal__actions">
              <button type="button" className="ui-btn ui-btn--ghost" onClick={() => close(false)}>
                {dialog.cancelText}
              </button>
              <button type="button" className={`ui-btn ${dialog.danger ? "ui-btn--danger" : "ui-btn--primary"}`} onClick={() => close(true)} autoFocus>
                {dialog.okText}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

/* ---------------- 骨架、狀態標籤、空狀態 ---------------- */
export function Skeleton({ lines = 3, height = 14 }) {
  return (
    <div className="ui-skeleton" aria-label="讀取中">
      {Array.from({ length: lines }).map((_, i) => (
        <span key={i} className="ui-skeleton__line" style={{ height, width: `${i === lines - 1 ? 60 : 100 - i * 8}%` }} />
      ))}
    </div>
  );
}

export function Chip({ tone = "gray", icon, children, style }) {
  return (
    <span className={`ui-chip is-${tone}`} style={style}>
      {icon ? <Icon name={icon} size={13} stroke={2.4} /> : null}
      {children}
    </span>
  );
}

export function EmptyState({ children, compact = false }) {
  return (
    <div className={`ui-empty${compact ? " is-compact" : ""}`}>
      <img src="/beast-logo.png" alt="" />
      <span>{children}</span>
    </div>
  );
}
