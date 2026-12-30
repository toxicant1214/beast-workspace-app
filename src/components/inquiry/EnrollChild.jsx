import { useState } from "react";
import { toast } from "../ui/ui";
import { GRADES, findStudentMatches, linkInquiryStudent } from "../../services/inquiryService";

const stateOf = (s) =>
  s.student_status === "WITHDRAWN" ? "已退班"
    : s.student_status === "GRADUATED" ? "已畢業"
      : s.className ? `在 ${s.className}`
        : s.record_scope === "PICKUP_ONLY" ? "接送專用" : "還沒編班";

const SCOPES = [["NORMAL", "安親班"], ["PICKUP_ONLY", "接送專用"]];
// 只是預選，可以改：一、二年級通常是接送專用；幼兒園不預選，由老師決定
const defaultScope = (grade) => (grade === 0 ? "" : grade <= 2 ? "PICKUP_ONLY" : "NORMAL");

/** 已報名的孩子 → 學生名單與班級。先找有沒有同一個人，沒有才帶資料去「新增學生」選班。 */
export default function EnrollChild({ child, phone, busy, onPrepare, onLinked, onEnroll }) {
  const [matches, setMatches] = useState(null);
  const [working, setWorking] = useState(false);
  const [inquiryId, setInquiryId] = useState(null);
  const [scope, setScope] = useState(() => defaultScope(child.grade));

  const goNew = (id) => onEnroll({
    inquiryId: id,
    childId: child.id,
    student: {
      chinese_name: child.name.trim(),
      school: child.school.trim(),
      current_grade: GRADES[child.grade],
      record_scope: scope,
      primary_parent_phone: phone.trim(),
    },
  });

  async function start() {
    if (!child.name.trim()) {
      toast("請先填孩子姓名", "error");
      return;
    }
    if (!scope) {
      toast("請先選安親班或接送專用", "error");
      return;
    }
    setWorking(true);
    try {
      const row = await onPrepare();
      if (!row) return;
      setInquiryId(row.id);
      const found = await findStudentMatches(child.name, phone);
      if (found.length) setMatches(found);
      else goNew(row.id);
    } catch (e) {
      toast(`讀取學生名單失敗：${e.message}`, "error");
    } finally {
      setWorking(false);
    }
  }

  async function link(student) {
    setWorking(true);
    try {
      onLinked(await linkInquiryStudent(inquiryId, child.id, student.id));
      setMatches(null);
      toast(student.className
        ? `已連到 ${student.chinese_name}（${student.className}）`
        : `已連到 ${student.chinese_name}，目前${stateOf(student)}`);
    } catch (e) {
      toast(`連結失敗：${e.message}`, "error");
    } finally {
      setWorking(false);
    }
  }

  if (child.student_id) {
    return (
      <div className="iq-enroll is-done">
        <span>✓ 已在學生名單</span>
        <button type="button" className="iq-link" disabled={busy} onClick={() => onEnroll({ openStudentId: child.student_id })}>看學生資料</button>
      </div>
    );
  }

  if (!matches) {
    return (
      <div className="iq-enroll">
        <span className="iq-label">報名後</span>
        <div className="iq-chips">
          {SCOPES.map(([key, label]) => (
            <button key={key} type="button" disabled={busy || working} aria-pressed={scope === key}
              className={`iq-chip${scope === key ? " is-on" : ""}`} onClick={() => setScope(key)}>
              {label}
            </button>
          ))}
        </div>
        <button type="button" className="iq-btn" disabled={busy || working} onClick={start}>
          {working ? "查學生名單中…" : "加入學生名單"}
        </button>
      </div>
    );
  }

  return (
    <div className="iq-enroll is-matches">
      <b>學生名單裡有同名或同電話的人，是同一個孩子嗎？</b>
      {matches.map((s) => (
        <div className="iq-match" key={s.id}>
          <span>
            <strong>{s.chinese_name}</strong>{" "}
            {[s.school, s.current_grade, stateOf(s)].filter(Boolean).join("・")}
            {s.sameName ? "" : "（電話相同，可能是兄弟姊妹）"}
          </span>
          <button type="button" className="iq-chip" disabled={working} onClick={() => link(s)}>就是這位</button>
        </div>
      ))}
      <button type="button" className="iq-btn" disabled={working} onClick={() => goNew(inquiryId)}>都不是，新增學生</button>
    </div>
  );
}
