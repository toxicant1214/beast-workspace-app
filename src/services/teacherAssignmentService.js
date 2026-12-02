import { authHeaders } from "../lib/apiAuth";
import { supabase } from "../lib/supabase";

const ASSIGNMENT_TABLE = "teacher_assignments";
const MEMBER_TABLE = "teacher_assignment_members";

/**
 * 取得全部老師任務
 * 同時帶回每位被指派老師的完成狀態與老師資料
 */
export async function getTeacherAssignments() {
  const { data, error } = await supabase
    .from(ASSIGNMENT_TABLE)
    .select(`
      *,
      teacher_assignment_members (
        id,
        teacher_id,
        teacher_completed,
        teacher_completed_at,
        admin_confirmed,
        admin_confirmed_at,
        teachers (
          id,
          chinese_name,
          english_name,
          position,
          status
        )
      )
    `)
    .order("deadline", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: false });

  if (error) {
    console.error("取得老師任務失敗：", error);
    throw error;
  }

  console.log(data);
  return data ?? [];
}

/**
 * 新增老師任務
 *
 * assignmentData:
 * {
 *   title,
 *   description,
 *   deadline,
 *   priority,
 *   teacherIds,
 *   reminderOffsets
 * }
 */
export async function createTeacherAssignment(assignmentData) {
  const title = assignmentData.title?.trim();

  if (!title) {
    throw new Error("請輸入任務名稱");
  }

  if (
    !Array.isArray(assignmentData.teacherIds) ||
    assignmentData.teacherIds.length === 0
  ) {
    throw new Error("請至少指派一位老師");
  }

  const reminderOffsets = Array.isArray(assignmentData.reminderOffsets)
    ? [
        ...new Set(
          assignmentData.reminderOffsets
            .map((offset) => Number(offset))
            .filter(
              (offset) =>
                Number.isInteger(offset) &&
                offset > 0
            )
        ),
      ].sort((a, b) => b - a)
    : [];

  const assignmentPayload = {
    title,
    description: assignmentData.description?.trim() || null,
    deadline: assignmentData.deadline || null,
    priority: assignmentData.priority || "normal",
    status: "active",
    reminder_offsets: reminderOffsets,
  };

  const { data: assignment, error: assignmentError } = await supabase
    .from(ASSIGNMENT_TABLE)
    .insert([assignmentPayload])
    .select("*")
    .single();

  if (assignmentError) {
    console.error("新增老師任務失敗：", assignmentError);
    throw assignmentError;
  }

  const memberPayload = assignmentData.teacherIds.map((teacherId) => ({
    assignment_id: assignment.id,
    teacher_id: teacherId,
    teacher_completed: false,
    teacher_completed_at: null,
    admin_confirmed: false,
    admin_confirmed_at: null,
  }));

  const { error: memberError } = await supabase
    .from(MEMBER_TABLE)
    .insert(memberPayload);

  if (memberError) {
    console.error("新增任務指派老師失敗：", memberError);

    await supabase
      .from(ASSIGNMENT_TABLE)
      .delete()
      .eq("id", assignment.id);

    throw memberError;
  }

  return assignment;
}

/**
 * 修改手動建立的老師任務
 *
 * 行事曆同步任務（calendar_event_id 不為 null）不允許從這裡修改，
 * 必須回到行事曆修改後再同步。
 */
export async function updateTeacherAssignment(
  assignmentId,
  assignmentData
) {
  if (!assignmentId) {
    throw new Error("缺少任務 ID");
  }

  const title = assignmentData.title?.trim();

  if (!title) {
    throw new Error("請輸入任務名稱");
  }

  if (
    !Array.isArray(assignmentData.teacherIds) ||
    assignmentData.teacherIds.length === 0
  ) {
    throw new Error("請至少指派一位老師");
  }

  const cleanTeacherIds = [
    ...new Set(assignmentData.teacherIds.filter(Boolean)),
  ];

  const reminderOffsets = Array.isArray(
    assignmentData.reminderOffsets
  )
    ? [
        ...new Set(
          assignmentData.reminderOffsets
            .map((offset) => Number(offset))
            .filter(
              (offset) =>
                Number.isInteger(offset) && offset > 0
            )
        ),
      ].sort((a, b) => b - a)
    : [];

  const {
    data: existingAssignment,
    error: existingAssignmentError,
  } = await supabase
    .from(ASSIGNMENT_TABLE)
    .select("id, calendar_event_id")
    .eq("id", assignmentId)
    .single();

  if (existingAssignmentError) {
    console.error(
      "查詢老師任務失敗：",
      existingAssignmentError
    );
    throw existingAssignmentError;
  }

  if (existingAssignment?.calendar_event_id) {
    throw new Error(
      "這筆任務由行事曆同步，請回到行事曆修改。"
    );
  }

  const {
    data: existingMembers,
    error: memberQueryError,
  } = await supabase
    .from(MEMBER_TABLE)
    .select(`
      id,
      teacher_id,
      teacher_completed,
      admin_confirmed
    `)
    .eq("assignment_id", assignmentId);

  if (memberQueryError) {
    console.error(
      "查詢老師任務成員失敗：",
      memberQueryError
    );
    throw memberQueryError;
  }

  const members = existingMembers ?? [];
  const desiredTeacherSet = new Set(cleanTeacherIds);

  const protectedRemovedMembers = members.filter(
    (member) =>
      !desiredTeacherSet.has(member.teacher_id) &&
      (member.teacher_completed === true ||
        member.admin_confirmed === true)
  );

  if (protectedRemovedMembers.length > 0) {
    throw new Error(
      "已有老師回報或完成確認，不能直接取消該老師的指派。請先保留該老師，避免完成紀錄被刪除。"
    );
  }

  const assignmentPayload = {
    title,
    description: assignmentData.description?.trim() || null,
    deadline: assignmentData.deadline || null,
    priority: assignmentData.priority || "normal",
    reminder_offsets: reminderOffsets,
  };

  const { data: updatedAssignment, error: updateError } =
    await supabase
      .from(ASSIGNMENT_TABLE)
      .update(assignmentPayload)
      .eq("id", assignmentId)
      .select("*")
      .single();

  if (updateError) {
    console.error("修改老師任務失敗：", updateError);
    throw updateError;
  }

  const existingTeacherSet = new Set(
    members.map((member) => member.teacher_id)
  );

  const teacherIdsToAdd = cleanTeacherIds.filter(
    (teacherId) => !existingTeacherSet.has(teacherId)
  );

  if (teacherIdsToAdd.length > 0) {
    const newMembers = teacherIdsToAdd.map((teacherId) => ({
      assignment_id: assignmentId,
      teacher_id: teacherId,
      teacher_completed: false,
      teacher_completed_at: null,
      admin_confirmed: false,
      admin_confirmed_at: null,
    }));

    const { error: addError } = await supabase
      .from(MEMBER_TABLE)
      .insert(newMembers);

    if (addError) {
      console.error("新增老師任務成員失敗：", addError);
      throw addError;
    }
  }

  const memberIdsToRemove = members
    .filter(
      (member) =>
        !desiredTeacherSet.has(member.teacher_id) &&
        member.teacher_completed !== true &&
        member.admin_confirmed !== true
    )
    .map((member) => member.id);

  if (memberIdsToRemove.length > 0) {
    const { error: removeError } = await supabase
      .from(MEMBER_TABLE)
      .delete()
      .in("id", memberIdsToRemove);

    if (removeError) {
      console.error("移除老師任務成員失敗：", removeError);
      throw removeError;
    }
  }

  return updatedAssignment;
}

/**
 * 老師自行回報完成
 */
export async function markTeacherAssignmentCompleted(memberId) {
  if (!memberId) {
    throw new Error("缺少任務成員 ID");
  }

  const apiBaseUrl = import.meta.env.VITE_API_BASE_URL;

  if (!apiBaseUrl) {
    throw new Error("缺少 VITE_API_BASE_URL");
  }

  const response = await fetch(
    `${apiBaseUrl}/api/teacher-assignments/${memberId}/complete`,
    {
      method: "POST",
      headers: await authHeaders({
        "Content-Type": "application/json",
      }),
    }
  );

  const result = await response.json();

  if (!response.ok || !result.success) {
    console.error("老師回報完成失敗：", result);
    throw new Error(result.message || "老師回報完成失敗");
  }

  return result.member;
}

/**
 * 取消老師的完成回報
 */
export async function undoTeacherAssignmentCompleted(memberId) {
  if (!memberId) {
    throw new Error("缺少任務成員 ID");
  }

  const { data, error } = await supabase
    .from(MEMBER_TABLE)
    .update({
      teacher_completed: false,
      teacher_completed_at: null,
      admin_confirmed: false,
      admin_confirmed_at: null,
    })
    .eq("id", memberId)
    .select()
    .single();

  if (error) {
    console.error("取消完成回報失敗：", error);
    throw error;
  }

  return data;
}

/**
 * 主管確認老師已完成
 */
export async function confirmTeacherAssignment(memberId) {
  if (!memberId) {
    throw new Error("缺少任務成員 ID");
  }

  const { data, error } = await supabase
    .from(MEMBER_TABLE)
    .update({
      admin_confirmed: true,
      admin_confirmed_at: new Date().toISOString(),
    })
    .eq("id", memberId)
    .eq("teacher_completed", true)
    .select()
    .single();

  if (error) {
    console.error("主管確認完成失敗：", error);
    throw error;
  }

  return data;
}

/**
 * 取消主管確認
 */
export async function undoConfirmTeacherAssignment(memberId) {
  if (!memberId) {
    throw new Error("缺少任務成員 ID");
  }

  const { data, error } = await supabase
    .from(MEMBER_TABLE)
    .update({
      admin_confirmed: false,
      admin_confirmed_at: null,
    })
    .eq("id", memberId)
    .select()
    .single();

  if (error) {
    console.error("取消主管確認失敗：", error);
    throw error;
  }

  return data;
}

/**
 * 刪除整筆老師任務
 *
 * teacher_assignment_members 會因 on delete cascade 一起刪除。
 */
export async function deleteTeacherAssignment(assignmentId) {
  if (!assignmentId) {
    throw new Error("缺少任務 ID");
  }

  const { error } = await supabase
    .from(ASSIGNMENT_TABLE)
    .delete()
    .eq("id", assignmentId);

  if (error) {
    console.error("刪除老師任務失敗：", error);
    throw error;
  }

  return true;
}

/**
 * 將行事曆「任務型」事件同步到老師任務系統
 */
export async function syncCalendarEventAssignment(
  calendarEvent,
  teacherIds = []
) {
  if (!calendarEvent?.id) {
    throw new Error("缺少行事曆事件 ID");
  }

  const cleanTeacherIds = [
    ...new Set((teacherIds || []).filter(Boolean)),
  ];

  if (cleanTeacherIds.length === 0) {
    throw new Error("行事曆任務至少需要一位老師");
  }

  const title =
    calendarEvent.title?.trim() ||
    "未命名行事曆任務";

  const daysBefore = Number(
    calendarEvent.reminder_days_before || 0
  );

  const reminderOffsets =
    Number.isInteger(daysBefore) &&
    daysBefore > 0
      ? [daysBefore * 24 * 60]
      : [];

  const assignmentPayload = {
    title,
    description:
      calendarEvent.notes?.trim() || null,

    // 有結束日：結束日當晚 23:00 截止
    // 沒有結束日：開始日當晚 23:00 截止
    deadline:
      calendarEvent.end_date || calendarEvent.start_date
        ? `${
            calendarEvent.end_date ||
            calendarEvent.start_date
          }T23:00:00+08:00`
        : null,

    priority: "normal",
    status: "active",
    reminder_offsets: reminderOffsets,
    calendar_event_id: calendarEvent.id,
  };

  // 先找這筆行事曆是否已經有對應任務
  const {
    data: existing,
    error: existingError,
  } = await supabase
    .from(ASSIGNMENT_TABLE)
    .select("id")
    .eq(
      "calendar_event_id",
      calendarEvent.id
    )
    .maybeSingle();

  if (existingError) {
    console.error(
      "查詢行事曆對應任務失敗：",
      existingError
    );
    throw existingError;
  }

  let assignmentId;

  // 有 → 更新原本任務
  if (existing?.id) {
    const {
      data: updated,
      error: updateError,
    } = await supabase
      .from(ASSIGNMENT_TABLE)
      .update(assignmentPayload)
      .eq("id", existing.id)
      .select("id")
      .single();

    if (updateError) {
      console.error(
        "更新行事曆任務失敗：",
        updateError
      );
      throw updateError;
    }

    assignmentId = updated.id;
  } else {
    // 沒有 → 第一次建立
    const {
      data: created,
      error: createError,
    } = await supabase
      .from(ASSIGNMENT_TABLE)
      .insert([assignmentPayload])
      .select("id")
      .single();

    if (createError) {
      console.error(
        "建立行事曆任務失敗：",
        createError
      );
      throw createError;
    }

    assignmentId = created.id;
  }

  // 取得目前已指派老師
  const {
    data: existingMembers,
    error: memberQueryError,
  } = await supabase
    .from(MEMBER_TABLE)
    .select(`
      id,
      teacher_id,
      teacher_completed,
      admin_confirmed
    `)
    .eq(
      "assignment_id",
      assignmentId
    );

  if (memberQueryError) {
    console.error(
      "查詢行事曆任務成員失敗：",
      memberQueryError
    );
    throw memberQueryError;
  }

  const members =
    existingMembers || [];

  const existingByTeacher =
    new Map(
      members.map((member) => [
        member.teacher_id,
        member,
      ])
    );

  const desiredTeacherSet =
    new Set(cleanTeacherIds);

  // 找出新增加的老師
  const teacherIdsToAdd =
    cleanTeacherIds.filter(
      (teacherId) =>
        !existingByTeacher.has(teacherId)
    );

  if (teacherIdsToAdd.length > 0) {
    const newMembers =
      teacherIdsToAdd.map(
        (teacherId) => ({
          assignment_id: assignmentId,
          teacher_id: teacherId,
          teacher_completed: false,
          teacher_completed_at: null,
          admin_confirmed: false,
          admin_confirmed_at: null,
        })
      );

    const { error: addError } =
      await supabase
        .from(MEMBER_TABLE)
        .insert(newMembers);

    if (addError) {
      console.error(
        "新增行事曆任務老師失敗：",
        addError
      );
      throw addError;
    }
  }

  // 已取消指派，而且尚未完成的老師可以移除
  // 已經完成的老師保留，避免洗掉完成紀錄
  const memberIdsToRemove =
    members
      .filter(
        (member) =>
          !desiredTeacherSet.has(
            member.teacher_id
          ) &&
          member.teacher_completed !== true
      )
      .map((member) => member.id);

  if (memberIdsToRemove.length > 0) {
    const { error: removeError } =
      await supabase
        .from(MEMBER_TABLE)
        .delete()
        .in(
          "id",
          memberIdsToRemove
        );

    if (removeError) {
      console.error(
        "移除行事曆任務老師失敗：",
        removeError
      );
      throw removeError;
    }
  }

  return assignmentId;
}

/**
 * 當行事曆不再設定為「需要完成」，
 * 刪除它原本產生的老師任務。
 *
 * 手動建立的任務 calendar_event_id 為 null，
 * 不會被這裡刪除。
 */
export async function removeCalendarEventAssignment(
  calendarEventId
) {
  if (!calendarEventId) {
    throw new Error("缺少行事曆事件 ID");
  }

  const { error } = await supabase
    .from(ASSIGNMENT_TABLE)
    .delete()
    .eq(
      "calendar_event_id",
      calendarEventId
    );

  if (error) {
    console.error(
      "移除行事曆對應任務失敗：",
      error
    );
    throw error;
  }

  return true;
}