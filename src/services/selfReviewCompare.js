// 教師自評 × 考核紀錄 對照（只有主管看得到；不計分，只把事實並列）
import { getActiveTeachers } from "./teacherService";
import { getTeacherAssignments } from "./teacherAssignmentService";
import { getAdminExclusions, getEventTypes, getEvents } from "./evaluationService";
import {
  RATING_ITEMS,
  computeTeacherYear,
  evaluationYearInfo,
  getYearSettings,
  loadEvaluationSources,
  semEntry,
} from "./evaluationDataService";

/** 某學期每位老師的考核事實：{ [teacherId]: { [evalKey]: { name, detail, score } } } */
export async function loadEvaluationFacts(periodKey) {
  const year = Number(String(periodKey).slice(0, 4));
  const semKey = String(periodKey).endsWith("fall") ? "fall" : "spring";
  const info = evaluationYearInfo(year);
  const [teachers, types, events, settings, assignments, exclusions, sources] = await Promise.all([
    getActiveTeachers(),
    getEventTypes(),
    getEvents(info.range),
    getYearSettings(year),
    getTeacherAssignments().catch(() => []),
    getAdminExclusions().catch(() => ({})),
    loadEvaluationSources(),
  ]);
  const list = (teachers || []).filter((t) => t.role !== "admin");
  const typeMap = Object.fromEntries((types || []).map((t) => [t.name, t]));
  const teacherIds = list.map((t) => t.id);
  const byTeacher = {};

  for (const teacher of list) {
    const facts = {};
    const res = computeTeacherYear({ teacher, info, sources, events, assignments: assignments || [], exclusions: exclusions || {}, settings, typeMap, teacherIds });
    const sem = res[semKey];
    for (const [cat, inds] of Object.entries(sem?.categories || {})) {
      for (const ind of inds || []) {
        if (cat === "E") continue;
        facts[`${cat}.${ind.key}`] = { name: ind.name, detail: ind.detail, score: ind.score };
      }
    }
    const rating = semEntry(settings, semKey, teacher.id).rating || {};
    for (const it of RATING_ITEMS) {
      const v = rating.boss?.[it.key];
      if (v === undefined || v === null || v === "") continue;
      const n = Number(v);
      const anchor = it.anchors?.[Math.round(n)] || "";
      facts[`E.${it.key}`] = { name: it.name, detail: `你評 ${n} 分${anchor ? `：${anchor}` : ""}`, score: null, rating: n, note: rating.notes?.[it.key] || "" };
    }
    byTeacher[teacher.id] = facts;
  }
  return { byTeacher, semLabel: semKey === "fall" ? info.fall.label : info.spring.label };
}
