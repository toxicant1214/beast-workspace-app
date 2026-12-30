import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { confirmDialog, toast } from "../ui/ui";
import {
  CARES, COURSES, GRADES, STATUSES, deleteInquiry, mergeIntroChildren, newChild, saveInquiry,
} from "../../services/inquiryService";
import IntroOverlay from "./IntroOverlay";
import EnrollChild from "./EnrollChild";

const pad = (n) => String(n).padStart(2, "0");
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysLater = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return dayKey(d); };
const toLocalInput = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  return `${dayKey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

function Toggles({ options, value, onChange, disabled }) {
  return (
    <div className="iq-chips">
      {Object.entries(options).map(([key, label]) => {
        const on = value.includes(key);
        return (
          <button
            key={key} type="button" disabled={disabled} aria-pressed={on}
            className={`iq-chip${on ? " is-on" : ""}`}
            onClick={() => onChange(on ? value.filter((k) => k !== key) : [...value, key])}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

const hasContact = (row) => Boolean(row.parent_phone.trim() || row.children.some((c) => c.name.trim()));
const newIntroSession = (row) => ({ base: row.children, row, newIds: {}, timer: null, chain: Promise.resolve(), waiting: null, error: null });

export default function InquiryDrawer({ initial, startWithIntro = false, schools, canEdit, isAdmin, onEnroll, onClose, onSaved, onDeleted }) {
  const [form, setForm] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [introOpen, setIntroOpen] = useState(startWithIntro);
  const introRef = useRef(startWithIntro ? newIntroSession(initial) : null);

  const set = (patch) => { setForm((f) => ({ ...f, ...patch })); setDirty(true); };
  const setChild = (id, patch) =>
    set({ children: form.children.map((c) => (c.id === id ? { ...c, ...patch } : c)) });

  function addChild(grade) {
    const school = form.children.at(-1)?.school || "";
    const children = [...form.children, newChild(grade, school)];
    set({ children: children.sort((a, b) => a.grade - b.grade) });
  }

  async function removeChildren(list) {
    const filled = list.filter((c) => c.name.trim() || c.cares.length || c.courses.length);
    if (filled.length) {
      const names = filled.map((c) => c.name.trim() || GRADES[c.grade]).join("、");
      if (!(await confirmDialog(`移除 ${names}？已填的資料會一起拿掉。`, { okText: "移除", danger: true }))) return;
    }
    const ids = list.map((c) => c.id);
    set({ children: form.children.filter((c) => !ids.includes(c.id)) });
  }

  function toggleGrade(grade) {
    const list = form.children.filter((c) => c.grade === grade);
    if (list.length) removeChildren(list);
    else addChild(grade);
  }

  async function save() {
    if (!hasContact(form)) {
      toast("請先填家長電話或孩子姓名", "error");
      return null;
    }
    setBusy(true);
    try {
      const row = await saveInquiry({
        ...form,
        parent_phone: form.parent_phone.trim(),
        children: form.children.map((c) => ({ ...c, name: c.name.trim(), school: c.school.trim() })),
      });
      setForm(row);
      setDirty(false);
      onSaved(row);
      return row;
    } catch (e) {
      toast(`儲存失敗：${e.message}`, "error");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function close() {
    if (busy) return;
    if (dirty && !(await confirmDialog("還沒儲存，確定離開？", { okText: "不儲存離開", danger: true }))) return;
    onClose();
  }

  async function remove() {
    if (!(await confirmDialog("刪除這筆問班紀錄？", { okText: "刪除", danger: true }))) return;
    try {
      await deleteInquiry(form.id);
      toast("已刪除");
      onDeleted(form.id);
    } catch (e) {
      toast(`刪除失敗：${e.message}`, "error");
    }
  }

  // ── 介紹網頁：表單填過姓名或電話就先存檔再打開；什麼都沒填的，網頁上填了才建立新紀錄。
  // 網頁上點的東西邊講邊存，存檔一次一筆照順序來 ──
  async function openIntro() {
    const row = canEdit && (form.id ? dirty : hasContact(form)) ? await save() : form;
    if (!row) return;
    introRef.current = newIntroSession(row);
    setIntroOpen(true);
  }

  function flushIntro() {
    const session = introRef.current;
    clearTimeout(session.timer);
    session.chain = session.chain.then(async () => {
      const patch = session.waiting;
      if (!patch || !hasContact(patch)) return;
      session.waiting = null;
      try {
        session.row = await saveInquiry({ ...session.row, ...patch });
        onSaved(session.row);
      } catch (e) {
        session.waiting ||= patch;
        session.error = e;
      }
    });
    return session.chain;
  }

  function receiveIntro(data) {
    const session = introRef.current;
    if (!canEdit) return;
    session.waiting = {
      parent_phone: typeof data.phone === "string" ? data.phone : session.row.parent_phone,
      children: mergeIntroChildren(session.base, data.children, session.newIds),
    };
    clearTimeout(session.timer);
    session.timer = setTimeout(flushIntro, 1200);
  }

  async function closeIntro() {
    const session = introRef.current;
    session.error = null;
    await flushIntro();
    setIntroOpen(false);
    if (!session.row.id && !session.waiting?.children.length && !session.waiting?.parent_phone.trim()) {
      // 新的介紹什麼都沒填：不留空白紀錄
      if (startWithIntro) onClose();
    } else if (session.waiting) {
      // 沒存成功：把內容留在表單上，讓老師再按一次儲存
      setForm({ ...session.row, ...session.waiting });
      setDirty(true);
      toast(session.error
        ? `介紹時填的內容還沒存進去：${session.error.message}`
        : "請補上孩子姓名或家長電話，再按儲存", "error");
    } else {
      setForm(session.row);
      if (session.row.id) setDirty(false);
    }
  }

  useEffect(() => () => clearTimeout(introRef.current?.timer), []);

  const ro = !canEdit;

  return createPortal(
    <>
    <div className="iq-modal" role="dialog" aria-modal="true" aria-label="問班紀錄" onClick={close}>
      <div className="iq-modal__card" onClick={(e) => e.stopPropagation()}>
        <header className="iq-modal__head">
          <b>{form.id ? "問班紀錄" : "新增問班"}</b>
          <button type="button" className="iq-x" onClick={close} aria-label="關閉">✕</button>
        </header>

        <div className="iq-modal__body">
          <section>
            <h3>來之前</h3>
            <label className="iq-field">家長電話
              <input type="tel" value={form.parent_phone} disabled={ro} placeholder="09xx-xxx-xxx"
                onChange={(e) => set({ parent_phone: e.target.value })} />
            </label>
            <label className="iq-field">預約時間（還沒約可以空白）
              <input type="datetime-local" value={toLocalInput(form.visit_at)} disabled={ro}
                onChange={(e) => set({ visit_at: e.target.value ? new Date(e.target.value).toISOString() : null })} />
            </label>
            <span className="iq-label">年級（可複選，選了就會多一個孩子）</span>
            <div className="iq-chips">
              {GRADES.map((label, grade) => {
                const count = form.children.filter((c) => c.grade === grade).length;
                return (
                  <button key={label} type="button" disabled={ro} aria-pressed={count > 0}
                    className={`iq-chip${count ? " is-on" : ""}`} onClick={() => toggleGrade(grade)}>
                    {label}{count > 1 ? ` ×${count}` : ""}
                  </button>
                );
              })}
            </div>
          </section>

          {form.children.map((child) => (
            <section className="iq-child" key={child.id}>
              <div className="iq-child__head">
                <b>{GRADES[child.grade]}</b>
                {ro ? null : (
                  <>
                    <button type="button" className="iq-link" onClick={() => addChild(child.grade)}>＋同年級再一位</button>
                    <button type="button" className="iq-link is-danger" onClick={() => removeChildren([child])}>移除</button>
                  </>
                )}
              </div>
              <div className="iq-two">
                <label className="iq-field">孩子姓名
                  <input value={child.name} disabled={ro} onChange={(e) => setChild(child.id, { name: e.target.value })} />
                </label>
                <label className="iq-field">學校
                  <input value={child.school} disabled={ro} list="iq-schools" onChange={(e) => setChild(child.id, { school: e.target.value })} />
                </label>
              </div>
              <span className="iq-label">最在意什麼（現場再問）</span>
              <Toggles options={CARES} value={child.cares} disabled={ro} onChange={(cares) => setChild(child.id, { cares })} />
              <span className="iq-label">聊過的課</span>
              <Toggles options={COURSES} value={child.courses} disabled={ro} onChange={(courses) => setChild(child.id, { courses })} />
              {form.status === "enrolled" && onEnroll ? (
                <EnrollChild
                  child={child} phone={form.parent_phone} busy={busy}
                  // 先存檔，之後連到學生名單時才不會漏掉剛改的內容
                  onPrepare={async () => (dirty || !form.id ? await save() : form)}
                  onLinked={(row) => { setForm(row); onSaved(row); }}
                  onEnroll={onEnroll}
                />
              ) : null}
            </section>
          ))}
          <datalist id="iq-schools">{schools.map((s) => <option key={s} value={s} />)}</datalist>

          <section>
            <h3>離開後</h3>
            <span className="iq-label">狀態</span>
            <div className="iq-chips">
              {STATUSES.map((s) => (
                <button key={s.key} type="button" disabled={ro} aria-pressed={form.status === s.key}
                  className={`iq-chip${form.status === s.key ? " is-on" : ""}`} onClick={() => set({ status: s.key })}>
                  {s.label}
                </button>
              ))}
            </div>
            <label className="iq-field">下次聯絡日
              <input type="date" value={form.next_contact_on || ""} disabled={ro}
                onChange={(e) => set({ next_contact_on: e.target.value || null })} />
            </label>
            {ro ? null : (
              <div className="iq-chips">
                {[["明天", 1], ["3 天後", 3], ["一週後", 7]].map(([label, n]) => (
                  <button key={n} type="button" className="iq-chip" onClick={() => set({ next_contact_on: daysLater(n) })}>{label}</button>
                ))}
                {form.next_contact_on ? (
                  <button type="button" className="iq-chip" onClick={() => set({ next_contact_on: null })}>不用再聯絡</button>
                ) : null}
              </div>
            )}
            <label className="iq-field">家長的顧慮
              <textarea rows={2} value={form.concerns} disabled={ro} onChange={(e) => set({ concerns: e.target.value })} />
            </label>
            <label className="iq-field">備註、聯絡經過
              <textarea rows={3} value={form.note} disabled={ro} onChange={(e) => set({ note: e.target.value })} />
            </label>
          </section>
        </div>

        <footer className="iq-modal__foot">
          {isAdmin && form.id ? <button type="button" className="iq-link is-danger" onClick={remove}>刪除</button> : null}
          <button type="button" className="iq-btn iq-btn--ghost" disabled={busy} onClick={openIntro}>打開介紹網頁</button>
          {ro ? null : <button type="button" className="iq-btn" disabled={busy} onClick={async () => { if (await save()) { toast("已儲存"); onClose(); } }}>儲存</button>}
        </footer>
      </div>
    </div>
    {/* 放在 iq-modal 外面：不然在介紹畫面點一下會冒泡成「點背景關閉」 */}
    {introOpen ? <IntroOverlay inquiry={introRef.current.row} onUpdate={receiveIntro} onClose={closeIntro} /> : null}
    </>,
    document.body
  );
}
