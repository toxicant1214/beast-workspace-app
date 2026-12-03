// 主管手機版：某天誰請假、各時段誰代班
import { supabase } from "../lib/supabase";
import { getTeacherDirectory } from "./leaveWorkflowService";

function personName(p) {
  return p?.chinese_name || p?.english_name || p?.name || "";
}

function hhmm(t) {
  return t ? String(t).slice(0, 5) : "";
}

export async function loadLeavesForDay(day) {
  const [{ data, error }, directory] = await Promise.all([
    supabase
      .from("leave_requests")
      .select(
        "id, teacher_id, status, start_date, end_date, leave_types ( name ), leave_request_items ( id, item_date, start_time, end_time, title, substitute_teacher_id, substitute_external_id, substitute_name, substitute_external:substitute_external_id ( name ) )"
      )
      .neq("status", "cancelled")
      .lte("start_date", day)
      .gte("end_date", day),
    getTeacherDirectory().catch(() => []),
  ]);
  if (error) throw error;
  const byId = new Map((directory || []).map((t) => [String(t.id), t]));

  return (data || [])
    .map((request) => {
      const slots = (request.leave_request_items || [])
        .filter((i) => i.item_date === day)
        .map((i) => ({
          id: i.id,
          time: [hhmm(i.start_time), hhmm(i.end_time)].filter(Boolean).join("–"),
          sortKey: hhmm(i.start_time) || "99",
          // 標題常以時間開頭（例如「16:30–16:45 點心」），去掉重複的時間
          title: (i.title || "").replace(/^\s*\d{1,2}:\d{2}\s*[–~\-－]\s*\d{1,2}:\d{2}\s*/, "").trim(),
          substitute:
            personName(byId.get(String(i.substitute_teacher_id))) ||
            personName(i.substitute_external) ||
            (i.substitute_name || "").trim(),
        }))
        .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
        // 同一時段、同一內容有多位代班：合併成一行
        .reduce((list, slot) => {
          const same = list.find((x) => x.time === slot.time && x.title === slot.title);
          if (!same) return [...list, slot];
          if (slot.substitute) {
            same.substitute = same.substitute
              ? same.substitute.split("、").includes(slot.substitute)
                ? same.substitute
                : `${same.substitute}、${slot.substitute}`
              : slot.substitute;
          }
          return list;
        }, []);
      return {
        id: request.id,
        teacherName: personName(byId.get(String(request.teacher_id))) || "老師",
        leaveType: request.leave_types?.name || "請假",
        status: request.status,
        slots,
      };
    })
    .sort((a, b) => a.teacherName.localeCompare(b.teacherName, "zh-Hant"));
}
