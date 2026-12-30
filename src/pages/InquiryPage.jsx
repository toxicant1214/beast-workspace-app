// 問班紀錄：有家長電話和孩子姓名，只有主管和被開權限的老師看得到
import { useCallback, useEffect, useState } from "react";
import { Chip, EmptyState, Skeleton } from "../components/ui/ui";
import InquiryDrawer from "../components/inquiry/InquiryDrawer";
import { canEditPage, isAdmin as checkAdmin } from "../services/permissionService";
import {
  COURSES, GRADES, STATUSES, emptyInquiry, isClosed, loadInquiries, loadSchoolNames, statusOf,
} from "../services/inquiryService";
import "./inquiry.css";

const todayKey = () => new Date().toLocaleDateString("sv-SE");
const md = (key) => `${Number(key.slice(5, 7))}/${Number(key.slice(8, 10))}`;
const visitText = (iso) =>
  new Date(iso).toLocaleString("zh-TW", { month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false });

/** 要聯絡的（越早越前面）→ 其他進行中 → 已結案 */
function sortRows(rows) {
  const rank = (r) => (isClosed(r) ? 2 : r.next_contact_on ? 0 : 1);
  return [...rows].sort((a, b) =>
    rank(a) - rank(b)
    || (rank(a) === 0 ? a.next_contact_on.localeCompare(b.next_contact_on) : 0)
    || b.created_at.localeCompare(a.created_at));
}

export default function InquiryPage({ currentTeacher, openId, onOpened, onEnroll }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  const [schools, setSchools] = useState([]);
  const [filter, setFilter] = useState("open");
  const [keyword, setKeyword] = useState("");
  const [open, setOpen] = useState(null);
  const canEdit = canEditPage(currentTeacher, "inquiries");
  const isAdmin = checkAdmin(currentTeacher);
  // 建立學生和編班用的是另外兩頁的權限
  const canEnroll = canEdit && canEditPage(currentTeacher, "students") && canEditPage(currentTeacher, "classes");

  const reload = useCallback(() => {
    loadInquiries()
      .then((data) => { setRows(data); setError(""); })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    reload();
    loadSchoolNames().then(setSchools);
  }, [reload]);

  // 編班完回來：打開原本那筆，方便接著處理下一個孩子
  useEffect(() => {
    if (!openId || !rows) return;
    const row = rows.find((r) => r.id === openId);
    if (row) setOpen(row);
    onOpened();
  }, [openId, rows, onOpened]);

  const today = todayKey();
  const isDue = (r) => !isClosed(r) && r.next_contact_on && r.next_contact_on <= today;
  const word = keyword.trim();
  const digits = word.replace(/\D/g, "");
  const matches = (r) => !word
    || r.children.some((c) => `${c.name}${c.school}`.includes(word))
    || (digits && r.parent_phone.replace(/\D/g, "").includes(digits));

  const all = rows || [];
  const filters = [
    { key: "open", label: "進行中", test: (r) => !isClosed(r) },
    { key: "due", label: "該聯絡了", test: isDue },
    ...STATUSES.map((s) => ({ key: s.key, label: s.label, test: (r) => r.status === s.key })),
  ];
  const active = filters.find((f) => f.key === filter);
  // 有輸入搜尋字時找全部，不受分類限制
  const list = sortRows(all.filter((r) => (word ? matches(r) : active.test(r))));

  const saved = (row) =>
    setRows((current) => [row, ...(current || []).filter((r) => r.id !== row.id)]);

  return (
    <div className="iq-page">
      <div className="iq-top">
        <input type="search" value={keyword} placeholder="找孩子姓名、學校或電話" aria-label="搜尋問班紀錄"
          onChange={(e) => setKeyword(e.target.value)} />
        {canEdit ? (
          <>
            <button type="button" className="iq-btn iq-btn--ghost"
              onClick={() => setOpen({ ...emptyInquiry(), status: "visited", startWithIntro: true })}>直接開始介紹</button>
            <button type="button" className="iq-btn" onClick={() => setOpen(emptyInquiry())}>＋ 新增問班</button>
          </>
        ) : null}
      </div>
      <div className="iq-chips">
        {filters.map((f) => (
          <button key={f.key} type="button" aria-pressed={!word && filter === f.key}
            className={`iq-chip${!word && filter === f.key ? " is-on" : ""}`}
            onClick={() => { setKeyword(""); setFilter(f.key); }}>
            {f.label} {all.filter(f.test).length}
          </button>
        ))}
      </div>

      {error ? (
        <div className="iq-error">讀取失敗：{error} <button type="button" className="iq-link" onClick={reload}>再試一次</button></div>
      ) : rows === null ? <Skeleton lines={4} height={40} /> : list.length === 0 ? (
        <EmptyState>{word ? "找不到符合的紀錄" : all.length ? "這個分類沒有紀錄" : "還沒有問班紀錄"}</EmptyState>
      ) : (
        <div className="iq-list">
          {list.map((r) => {
            const status = statusOf(r.status);
            const courses = [...new Set(r.children.flatMap((c) => c.courses))];
            return (
              <button type="button" className={`iq-row${isDue(r) ? " is-due" : ""}`} key={r.id} onClick={() => setOpen(r)}>
                <span className="iq-row__top">
                  <b>{r.children.map((c) => c.name || "（未填姓名）").join("、") || r.parent_phone}</b>
                  <Chip tone={status.tone}>{status.label}</Chip>
                </span>
                {r.children.length ? (
                  <span>{r.children.map((c) => [c.school, GRADES[c.grade]].filter(Boolean).join(" ")).join("、")}</span>
                ) : null}
                <span className="iq-row__meta">
                  {r.parent_phone ? <span>{r.parent_phone}</span> : null}
                  {r.visit_at ? <span>預約 {visitText(r.visit_at)}</span> : null}
                  {!isClosed(r) && r.next_contact_on ? <strong>{isDue(r) ? "該聯絡了" : "下次聯絡"} {md(r.next_contact_on)}</strong> : null}
                </span>
                {courses.length ? <span className="iq-row__meta">聊過 {courses.map((k) => COURSES[k] || k).join("、")}</span> : null}
              </button>
            );
          })}
        </div>
      )}

      {open ? (
        <InquiryDrawer initial={open} startWithIntro={Boolean(open.startWithIntro)} schools={schools} canEdit={canEdit} isAdmin={isAdmin}
          onEnroll={canEnroll ? onEnroll : undefined}
          onClose={() => setOpen(null)} onSaved={saved}
          onDeleted={(id) => { setRows((c) => c.filter((r) => r.id !== id)); setOpen(null); }} />
      ) : null}
    </div>
  );
}
