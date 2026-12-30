import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const INTRO_URL = "/intro/index.html";

/** 全螢幕介紹網頁。資料用 postMessage 帶入，不放網址；狀態、顧慮、備註不會傳過去。 */
export default function IntroOverlay({ inquiry, onUpdate, onClose }) {
  const frameRef = useRef(null);
  const handlers = useRef({ onUpdate, onClose });
  // 只帶入打開當下的資料，之後以網頁上的為準
  const startRef = useRef(inquiry);

  const [closing, setClosing] = useState(false);

  useEffect(() => { handlers.current = { onUpdate, onClose }; }, [onUpdate, onClose]);

  useEffect(() => {
    function receive(event) {
      const frame = frameRef.current?.contentWindow;
      if (!frame || event.source !== frame || event.origin !== window.location.origin) return;
      const { id = "new", parent_phone: phone, children } = startRef.current;
      if (event.data?.type === "beast:intro:ready") {
        frame.postMessage(
          { type: "beast:intro:prefill", v: 1, inquiry: { id, phone, children } },
          window.location.origin
        );
      } else if (event.data?.type === "beast:intro:update" && event.data.id === id) {
        handlers.current.onUpdate(event.data);
      } else if (event.data?.type === "beast:intro:done" && event.data.id === id) {
        handlers.current.onClose();
      }
    }
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, []);

  // 網頁會等打字停下來（約 0.4 秒）才送出，等最後一次送到再關
  useEffect(() => {
    if (!closing) return undefined;
    const timer = setTimeout(() => handlers.current.onClose(), 600);
    return () => clearTimeout(timer);
  }, [closing]);

  return createPortal(
    <div className="iq-intro" role="dialog" aria-modal="true" aria-label="課程介紹">
      <iframe ref={frameRef} src={INTRO_URL} title="課程介紹" />
      <button type="button" className="iq-intro__close" disabled={closing} onClick={() => setClosing(true)}>{closing ? "儲存中…" : "結束介紹"}</button>
    </div>,
    document.body
  );
}
