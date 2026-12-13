import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../lib/supabase";
import { Icon } from "./ui/ui";
import "./global-search.css";

/* =========================================================
   全站搜尋（⌘K／Ctrl+K，手機點上方放大鏡）
   - 頁面：只列出這個帳號看得到的頁面
   - 學生：有「學生資料」頁權限才搜尋；資料庫 RLS 也會擋
   - 老師：只有主管搜尋得到（只讀名字，不讀聯絡方式、帳號）
   ========================================================= */

const clean = (q) => q.replace(/[%,()*\\]/g, " ").trim();

export default function GlobalSearch({ pages = [], isAdmin = false, onGo }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [students, setStudents] = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef(null);
  const canStudents = pages.includes("學生資料");
  const canTeachers = isAdmin && pages.includes("老師管理");

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (open) {
      setQ("");
      setStudents([]);
      setTeachers([]);
      setActive(0);
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);

  // 打字後 250ms 才查，避免每個字都查一次
  useEffect(() => {
    const word = clean(q);
    if (!open || word.length < 1) {
      setStudents([]);
      setTeachers([]);
      return undefined;
    }
    setBusy(true);
    const id = setTimeout(async () => {
      const like = `%${word}%`;
      const [s, t] = await Promise.all([
        canStudents
          ? supabase
              .from("students")
              .select("id, chinese_name, english_name, current_grade, school")
              .or(`chinese_name.ilike.${like},english_name.ilike.${like}`)
              .limit(8)
          : Promise.resolve({ data: [] }),
        canTeachers
          ? supabase.from("teachers").select("id, chinese_name, english_name, status").or(`chinese_name.ilike.${like},english_name.ilike.${like}`).limit(5)
          : Promise.resolve({ data: [] }),
      ]);
      setStudents(s.data || []);
      setTeachers(t.data || []);
      setBusy(false);
      setActive(0);
    }, 250);
    return () => clearTimeout(id);
  }, [q, open, canStudents, canTeachers]);

  const pageHits = useMemo(() => {
    const word = q.trim();
    if (!word) return pages.slice(0, 8);
    return pages.filter((p) => p.includes(word)).slice(0, 6);
  }, [q, pages]);

  const results = [
    ...pageHits.map((p) => ({ key: `p-${p}`, type: "頁面", title: p, icon: p, go: () => onGo(p) })),
    ...students.map((s) => ({
      key: `s-${s.id}`,
      type: "學生",
      title: s.chinese_name,
      sub: [s.english_name, s.current_grade, s.school].filter(Boolean).join("・"),
      icon: "學生資料",
      go: () => {
        sessionStorage.setItem("openStudentId", String(s.id));
        onGo("學生資料");
      },
    })),
    ...teachers.map((t) => ({
      key: `t-${t.id}`,
      type: "老師",
      title: t.chinese_name || t.english_name,
      sub: t.status === "active" ? "在職" : "停用",
      icon: "老師管理",
      go: () => onGo("老師管理"),
    })),
  ];

  function pick(r) {
    setOpen(false);
    r.go();
  }

  return (
    <>
      <button type="button" className="gsearch__open" onClick={() => setOpen(true)} aria-label="搜尋">
        <span aria-hidden="true">🔍</span>
        <span className="gsearch__openText">搜尋</span>
        <kbd className="gsearch__kbd">⌘K</kbd>
      </button>
      {open
        ? createPortal(
            <div className="gsearch" onClick={() => setOpen(false)}>
              <div className="gsearch__box" onClick={(e) => e.stopPropagation()}>
                <div className="gsearch__bar">
                  <span aria-hidden="true">🔍</span>
                  <input
                    ref={inputRef}
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder={canStudents ? "找學生、老師或頁面，例如「點心」" : "找頁面，例如「點心」"}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowDown") {
                        e.preventDefault();
                        setActive((a) => Math.min(results.length - 1, a + 1));
                      } else if (e.key === "ArrowUp") {
                        e.preventDefault();
                        setActive((a) => Math.max(0, a - 1));
                      } else if (e.key === "Enter" && results[active]) {
                        pick(results[active]);
                      }
                    }}
                  />
                  <button type="button" className="gsearch__close" onClick={() => setOpen(false)}>
                    取消
                  </button>
                </div>
                <div className="gsearch__list">
                  {results.map((r, i) => (
                    <button
                      key={r.key}
                      type="button"
                      className={`gsearch__row${i === active ? " is-active" : ""}`}
                      onMouseEnter={() => setActive(i)}
                      onClick={() => pick(r)}
                    >
                      <span className="gsearch__icon clayIcon">
                        <Icon name={r.icon} size={18} />
                      </span>
                      <span className="gsearch__main">
                        <b>{r.title}</b>
                        {r.sub ? <small>{r.sub}</small> : null}
                      </span>
                      <span className="gsearch__type">{r.type}</span>
                    </button>
                  ))}
                  {q.trim() && !busy && !results.length ? <p className="gsearch__empty">找不到「{q.trim()}」</p> : null}
                  {busy ? <p className="gsearch__empty">搜尋中…</p> : null}
                </div>
              </div>
            </div>,
            document.body
          )
        : null}
    </>
  );
}
