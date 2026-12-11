import { useEffect, useMemo, useRef, useState } from "react";
import { jsPDF } from "jspdf";
import { supabase } from "../../lib/supabase";
import "./camp-auto-split.css";

const GRADE_OPTIONS = [
  { value: "K", label: "幼兒園" },
  { value: "G1", label: "一年級" },
  { value: "G2", label: "二年級" },
  { value: "G3", label: "三年級" },
  { value: "G4", label: "四年級" },
  { value: "G5", label: "五年級" },
  { value: "G6", label: "六年級" },
  { value: "GRADUATED", label: "畢業生" },
  { value: "OTHER", label: "美語／班外" },
];

const GRADE_ORDER = GRADE_OPTIONS.reduce(
  (result, item, index) => ({ ...result, [item.value]: index }),
  {}
);


const A4_WIDTH = 1684;
const A4_HEIGHT = 1191;
const A4_HORIZONTAL_PADDING = 52;
const A4_TABLE_WIDTH =
  A4_WIDTH - A4_HORIZONTAL_PADDING * 2;


const FIXED_COLUMN_WIDTHS = {
  number: 48,
  grade: 68,
  chineseName: 104,
  englishName: 130,
};

const FIXED_COLUMNS_TOTAL =
  FIXED_COLUMN_WIDTHS.number +
  FIXED_COLUMN_WIDTHS.grade +
  FIXED_COLUMN_WIDTHS.chineseName +
  FIXED_COLUMN_WIDTHS.englishName;

function getGradeLabel(value) {
  return GRADE_OPTIONS.find((item) => item.value === value)?.label || value || "—";
}

function formatDate(dateString) {
  if (!dateString) return "—";
  const [year, month, day] = String(dateString).split("-");
  return `${year}/${month}/${day}`;
}

function formatShortDate(dateString) {
  if (!dateString) return "";
  const [, month, day] = String(dateString).split("-");
  return `${month}/${day}`;
}

function getWeekday(dateString) {
  if (!dateString) return "";
  const date = new Date(`${dateString}T00:00:00`);
  return ["日", "一", "二", "三", "四", "五", "六"][date.getDay()] || "";
}

function isWeekday(dateString) {
  if (!dateString) return false;
  const date = new Date(`${dateString}T00:00:00`);
  const weekday = date.getDay();
  return weekday >= 1 && weekday <= 5;
}

function normalizeType(value) {
  return String(value || "").trim().toUpperCase();
}

/** 美語點名：只看下午（全天、下午、只上美語）；只上上午的當天不列 */
function getEnglishMark(record) {
  if (!record) return "/";
  const status = normalizeType(record.attendance_status);
  if (status === "ABSENT") return "/";
  if (record.morning && !record.afternoon) return "/";
  if (status === "LEAVE") return "假";
  if (!record.morning && !record.afternoon) return "英";
  return "";
}

function getAttendanceMark(record, dayMeta) {
  if (!record) return "/";

  const status = normalizeType(
    record.attendance_status
  );

  if (status === "ABSENT") return "/";
  if (status === "LEAVE") return "假";

  const dayType =
    normalizeType(
      dayMeta?.day_type
    );

  if (
    status === "NORMAL" &&
    (
      dayType.includes("戶外教學") ||
      dayType.includes("戶外") ||
      dayType.includes("OUTDOOR") ||
      dayType.includes("FIELD")
    )
  ) {
    return "出";
  }

  const overnightMode =
    normalizeType(
      record.overnight_mode
    );

  if (
    overnightMode === "JOIN" ||
    overnightMode.includes("OVERNIGHT") ||
    overnightMode.includes("STAY")
  ) {
    return "兩天一夜";
  }

  const parts = [];

  if (record.morning) parts.push("上");
  if (record.afternoon) parts.push("下");
  if (record.meal) parts.push("餐");
  if (record.talent) parts.push("才");

  const isRegularFullDay =
    record.morning &&
    record.afternoon &&
    record.meal &&
    !record.talent;

  if (isRegularFullDay) return "";

  if (parts.length > 0) {
    return parts.join("+");
  }

  return "";
}

function isOutingDay(dayMeta) {
  const t = normalizeType(dayMeta?.day_type);
  return t === "FIELD_TRIP" || t === "OVERNIGHT" || t.includes("FIELD") || t.includes("戶外");
}
function outingLabel(dayMeta) {
  return normalizeType(dayMeta?.day_type) === "OVERNIGHT" ? "兩天一夜" : "戶外";
}
function stamp(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
}

function safeFileName(value) {
  return String(value || "點名表")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, "_");
}

function CampRollCallPanel({ camp, onBack }) {
  const previewRef = useRef(null);
  const previewViewportRef = useRef(null);

  const [previewScale, setPreviewScale] = useState(1);

  const [periods, setPeriods] = useState([]);
  const [selectedPeriodId, setSelectedPeriodId] = useState("");
  const [track, setTrack] = useState("CARE");
  const [syncedAt, setSyncedAt] = useState("");
  const [classes, setClasses] = useState([]);
  const [selectedClassId, setSelectedClassId] = useState("");
  const [students, setStudents] = useState([]);
  const [classAssignments, setClassAssignments] = useState([]);
  const [periodDates, setPeriodDates] = useState([]);
  const [dayMetaRows, setDayMetaRows] = useState([]);
  const [dailyRecords, setDailyRecords] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingPeriod, setIsLoadingPeriod] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const selectedPeriod = useMemo(
    () => periods.find((item) => item.id === selectedPeriodId) || null,
    [periods, selectedPeriodId]
  );

  const selectedClass = useMemo(
    () => classes.find((item) => item.id === selectedClassId) || null,
    [classes, selectedClassId]
  );

  useEffect(() => {
    loadInitialData();
  }, [camp.id]);

  useEffect(() => {
    if (!selectedPeriodId) {
      setClasses([]);
      setSelectedClassId("");
      setPeriodDates([]);
      setDayMetaRows([]);
      setDailyRecords([]);
      return;
    }

    loadPeriodData(selectedPeriodId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPeriodId, track]);


  useEffect(() => {
    const element =
      previewViewportRef.current;

    if (!element) return undefined;

    function updateScale() {
      const availableWidth =
        element.clientWidth;

      if (!availableWidth) return;

      setPreviewScale(
        Math.min(
          1,
          availableWidth /
            A4_WIDTH
        )
      );
    }

    updateScale();

    const observer =
      new ResizeObserver(
        updateScale
      );

    observer.observe(
      element
    );

    return () => {
      observer.disconnect();
    };
  }, [
    selectedPeriodId,
    selectedClassId,
    periodDates.length,
  ]);

  async function loadInitialData() {
    try {
      setIsLoading(true);
      setErrorMessage("");

      const [periodResult, studentResult] = await Promise.all([
        supabase
          .from("camp_periods")
          .select("id, camp_id, name, start_date, end_date, sort_order")
          .eq("camp_id", camp.id)
          .order("sort_order", { ascending: true })
          .order("start_date", { ascending: true }),

        supabase
          .from("camp_students")
          .select("id, camp_id, chinese_name, english_name, grade")
          .eq("camp_id", camp.id),
      ]);

      if (periodResult.error) throw periodResult.error;
      if (studentResult.error) throw studentResult.error;

      const nextPeriods = periodResult.data ?? [];
      setPeriods(nextPeriods);
      setStudents(studentResult.data ?? []);

      if (nextPeriods.length > 0) setSelectedPeriodId(nextPeriods[0].id);
      const sres = await supabase.from("camp_sheet_sync").select("last_synced_at").eq("camp_id", camp.id).maybeSingle();
      if (sres.data?.last_synced_at) setSyncedAt(sres.data.last_synced_at);
    } catch (error) {
      console.error("讀取點名表基本資料失敗：", error);
      setErrorMessage(`讀取點名表資料失敗：${error.message}`);
    } finally {
      setIsLoading(false);
    }
  }

  async function loadPeriodData(periodId) {
    try {
      setIsLoadingPeriod(true);
      setErrorMessage("");

      const [
        classResult,
        assignmentResult,
        periodDateResult,
        recordResult,
      ] = await Promise.all([
        supabase
          .from("camp_classes")
          .select("id, camp_id, period_id, name, sort_order")
          .eq("camp_id", camp.id)
          .eq("period_id", periodId)
          .eq("track", track)
          .order("sort_order", { ascending: true })
          .order("name", { ascending: true }),

        supabase
          .from("camp_class_students")
          .select("id, camp_id, period_id, class_id, student_id")
          .eq("camp_id", camp.id)
          .eq("period_id", periodId)
          .eq("track", track),

        supabase
          .from("camp_period_dates")
          .select("id, camp_date, day_type, note")
          .eq("camp_id", camp.id)
          .eq("period_id", periodId)
          .order("camp_date", { ascending: true }),

        supabase
          .from("camp_student_daily_records")
          .select(`
            id,
            camp_id,
            camp_date_id,
            student_id,
            attendance_status,
            morning,
            afternoon,
            meal,
            talent,
            overnight_mode,
            leave_type,
            is_late_registration,
            note,
            camp_dates (
              id,
              camp_date
            )
          `)
          .eq("camp_id", camp.id),
      ]);

      if (classResult.error) throw classResult.error;
      if (assignmentResult.error) throw assignmentResult.error;
      if (periodDateResult.error) throw periodDateResult.error;
      if (recordResult.error) throw recordResult.error;

      const nextClasses = classResult.data ?? [];

      const nextDayMetaRows =
        (periodDateResult.data ?? [])
          .filter((row) => row.camp_date)
          .filter((row) => isWeekday(row.camp_date));

      const nextPeriodDates =
        nextDayMetaRows.map(
          (row) => row.camp_date
        );

      const dateSet =
        new Set(nextPeriodDates);

      setClasses(nextClasses);
      setClassAssignments(assignmentResult.data ?? []);
      setPeriodDates(nextPeriodDates);
      setDayMetaRows(nextDayMetaRows);
      setDailyRecords(
        (recordResult.data ?? []).filter((row) => {
          const dateKey = row.camp_dates?.camp_date;
          return dateKey && dateSet.has(dateKey);
        })
      );

      setSelectedClassId((current) => {
        if (current && nextClasses.some((item) => item.id === current)) return current;
        return nextClasses[0]?.id || "";
      });
    } catch (error) {
      console.error("讀取梯次點名表資料失敗：", error);
      setErrorMessage(`讀取梯次點名表資料失敗：${error.message}`);
    } finally {
      setIsLoadingPeriod(false);
    }
  }

  const dayMetaByDate = useMemo(() => {
    const map = new Map();
    for (const row of dayMetaRows) map.set(row.camp_date, row);
    return map;
  }, [dayMetaRows]);

  const recordByStudentDate = useMemo(() => {
    const map = new Map();
    for (const row of dailyRecords) {
      const dateKey = row.camp_dates?.camp_date;
      if (dateKey) map.set(`${row.student_id}__${dateKey}`, row);
    }
    return map;
  }, [dailyRecords]);

  const sortStudents = (list) =>
    list.sort((a, b) => {
      const gradeDiff = (GRADE_ORDER[a.grade] ?? 999) - (GRADE_ORDER[b.grade] ?? 999);
      if (gradeDiff !== 0) return gradeDiff;
      return String(a.chinese_name || "").localeCompare(String(b.chinese_name || ""), "zh-Hant");
    });

  function studentsOfClass(classId) {
    const ids = new Set(classAssignments.filter((row) => row.class_id === classId).map((row) => row.student_id));
    return sortStudents(students.filter((student) => ids.has(student.id)));
  }

  const classCounts = useMemo(() => {
    const m = {};
    for (const row of classAssignments) m[row.class_id] = (m[row.class_id] || 0) + 1;
    return m;
  }, [classAssignments]);

  const classStudents = useMemo(
    () => (selectedClassId ? studentsOfClass(selectedClassId) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [students, classAssignments, selectedClassId]
  );

  const dateColumnWidth =
    useMemo(() => {
      const dateCount =
        Math.max(
          periodDates.length,
          1
        );

      return Math.floor(
        (
          A4_TABLE_WIDTH -
          FIXED_COLUMNS_TOTAL
        ) /
          dateCount
      );
    }, [
      periodDates.length,
    ]);

  // 不管幾個人都塞進一張 A4：依人數縮小行高與字
  const studentRowHeight = Math.max(14, Math.min(32, Math.floor(930 / Math.max(1, classStudents.length))));
  const bodyFontSize = Math.max(8, Math.min(13, Math.round(studentRowHeight * 0.44)));

  async function exportVectorPdf(allClasses = false) {
    const targets = allClasses
      ? classes.map((c) => ({ cls: c, list: studentsOfClass(c.id) })).filter((t) => t.list.length)
      : selectedClass
      ? [{ cls: selectedClass, list: classStudents }]
      : [];
    if (!selectedPeriod || !targets.length) {
      return;
    }

    try {
      setIsExporting(true);
      setErrorMessage("");

      const pdf = new jsPDF({
        orientation: "landscape",
        unit: "mm",
        format: "a4",
        compress: true,
      });

      const fontResponse = await fetch(
        "https://cdn.jsdelivr.net/gh/ButTaiwan/iansui@main/fonts/ttf/Iansui-Regular.ttf"
      );

      if (!fontResponse.ok) {
        throw new Error(`芫荽體載入失敗（${fontResponse.status}）`);
      }

      const fontBytes = new Uint8Array(await fontResponse.arrayBuffer());
      let binary = "";
      const chunkSize = 0x8000;

      for (let offset = 0; offset < fontBytes.length; offset += chunkSize) {
        binary += String.fromCharCode(
          ...fontBytes.subarray(
            offset,
            Math.min(offset + chunkSize, fontBytes.length)
          )
        );
      }

      pdf.addFileToVFS("Iansui-Regular.ttf", btoa(binary));
      pdf.addFont("Iansui-Regular.ttf", "Iansui", "normal");
      pdf.setFont("Iansui", "normal");

      const pageWidth = pdf.internal.pageSize.getWidth();
      const marginX = 8;
      const topY = 8;
      const contentWidth = pageWidth - marginX * 2;

      const fixedWidths = {
        number: 10,
        grade: 15,
        chineseName: 24,
        englishName: 30,
      };

      const fixedTotal =
        fixedWidths.number +
        fixedWidths.grade +
        fixedWidths.chineseName +
        fixedWidths.englishName;

      const dateWidth =
        (contentWidth - fixedTotal) /
        Math.max(periodDates.length, 1);

      const headerRowHeight = 10;
      const pageHeight = pdf.internal.pageSize.getHeight();

      function drawCell({
        x,
        y,
        width,
        height,
        textValue = "",
        fontSize = 7.2,
        bold = false,
        fill = null,
        textColor = [67, 63, 58],
      }) {
        if (fill) {
          pdf.setFillColor(...fill);
        }

        pdf.setDrawColor(162, 157, 149);
        pdf.setLineWidth(0.18);
        pdf.rect(x, y, width, height, fill ? "FD" : "S");

        pdf.setFont("Iansui", "normal");
        let size = fontSize;
        pdf.setFontSize(size);
        pdf.setTextColor(...textColor);

        const value = String(textValue ?? "");
        while (
          value &&
          pdf.getTextWidth(value) > width - 2 &&
          size > 5.2
        ) {
          size -= 0.25;
          pdf.setFontSize(size);
        }

        const lines = value.includes("\n")
          ? value.split("\n")
          : [value];
        const lineGap = size * 0.36;
        const totalHeight = (lines.length - 1) * lineGap;
        const centerY = y + height / 2 + size * 0.11;

        lines.forEach((line, index) => {
          const yy = centerY - totalHeight / 2 + index * lineGap;
          pdf.text(line, x + width / 2, yy, {
            align: "center",
            baseline: "middle",
          });
          if (bold && line) {
            pdf.text(line, x + width / 2 + 0.06, yy, {
              align: "center",
              baseline: "middle",
            });
          }
        });
      }

      targets.forEach(({ cls, list }, pageIndex) => {
        if (pageIndex > 0) pdf.addPage();
        // Header
        pdf.setTextColor(67, 63, 58);
        pdf.setFont("Iansui", "normal");
        pdf.setFontSize(20);
        pdf.text("倍思學院", marginX, topY + 7);

        pdf.setFontSize(7.5);
        pdf.setTextColor(135, 130, 122);
        pdf.text("BEAST ACADEMY", marginX, topY + 11.5);

        pdf.setFontSize(16);
        pdf.setTextColor(67, 63, 58);
        pdf.text(`${camp.name} 點名表`, pageWidth - marginX, topY + 6.5, {
          align: "right",
        });

        pdf.setFontSize(8);
        pdf.setTextColor(118, 113, 106);
        pdf.text(
          `${selectedPeriod.name}　｜　${cls.name}　｜　${list.length} 人`,
          pageWidth - marginX,
          topY + 11.5,
          { align: "right" }
        );

        pdf.setDrawColor(165, 174, 154);
        pdf.setLineWidth(0.7);
        pdf.line(marginX, topY + 17, pageWidth - marginX, topY + 17);

        const tableY = topY + 21;
        // 一張 A4 放得下：依人數算行高
        const rowHeight = Math.min(6.1, (pageHeight - tableY - headerRowHeight - 12) / Math.max(1, list.length));
        const fs = Math.max(4.6, Math.min(7.2, rowHeight * 1.25));
        const headerFill = [241, 239, 233];
        let x = marginX;

        const fixedHeaders = [
          ["編號", fixedWidths.number],
          ["年級", fixedWidths.grade],
          ["中文姓名", fixedWidths.chineseName],
          ["英文姓名", fixedWidths.englishName],
        ];

        fixedHeaders.forEach(([label, width]) => {
          drawCell({
            x,
            y: tableY,
            width,
            height: headerRowHeight,
            textValue: label,
            fontSize: 7,
            fill: headerFill,
          });
          x += width;
        });

        periodDates.forEach((dateKey) => {
          const meta = dayMetaByDate.get(dateKey);
          const out = isOutingDay(meta);
          drawCell({
            x,
            y: tableY,
            width: dateWidth,
            height: headerRowHeight,
            textValue: `${formatShortDate(dateKey)}
  （${getWeekday(dateKey)}）${out ? outingLabel(meta) : ""}`,
            fontSize: periodDates.length >= 14 ? 6.1 : 6.6,
            fill: out ? [226, 224, 216] : headerFill,
          });
          x += dateWidth;
        });

        list.forEach((student, index) => {
          const y = tableY + headerRowHeight + index * rowHeight;
          let cellX = marginX;

          const fixedCells = [
            [index + 1, fixedWidths.number, Math.min(7, fs), false],
            [getGradeLabel(student.grade), fixedWidths.grade, Math.min(7, fs), false],
            [student.chinese_name, fixedWidths.chineseName, Math.min(7.5, fs + 0.5), true],
            [student.english_name || "", fixedWidths.englishName, Math.min(7, fs), false],
          ];

          fixedCells.forEach(([value, width, fontSize, bold]) => {
            drawCell({
              x: cellX,
              y,
              width,
              height: rowHeight,
              textValue: value,
              fontSize,
              bold,
            });
            cellX += width;
          });

          periodDates.forEach((dateKey) => {
            const record = recordByStudentDate.get(`${student.id}__${dateKey}`);
            const dayMeta = dayMetaByDate.get(dateKey);
            const mark = track === "ENGLISH" ? getEnglishMark(record) : getAttendanceMark(record, dayMeta);

            drawCell({
              x: cellX,
              y,
              width: dateWidth,
              height: rowHeight,
              textValue: mark,
              fill: isOutingDay(dayMeta) ? [238, 236, 230] : null,
              fontSize: Math.min(
                mark === "兩天一夜" ? 5.5 : periodDates.length >= 14 ? 6.1 : 6.6,
                fs
              ),
              textColor:
                mark === "/" ? [168, 163, 155] : [67, 63, 58],
              bold: mark !== "/",
            });
            cellX += dateWidth;
          });
        });

        const tableBottom =
          tableY + headerRowHeight + list.length * rowHeight;

        pdf.setFont("Iansui", "normal");
        pdf.setFontSize(7);
        pdf.setTextColor(118, 113, 106);
        pdf.text(
          "空白＝一般整日　／＝未報名　假＝請假　出＝戶外教學　其餘顯示實際報名內容",
          marginX,
          tableBottom + 5
        );
        pdf.text(
          `${formatDate(selectedPeriod.start_date)} — ${formatDate(selectedPeriod.end_date)}　｜　列印 ${stamp(new Date().toISOString())}${syncedAt ? `　｜　試算表同步 ${stamp(syncedAt)}` : ""}`,
          pageWidth - marginX,
          tableBottom + 5,
          { align: "right" }
        );
      });

      pdf.save(
        safeFileName(
          `${camp.name}_${selectedPeriod.name}_${allClasses ? "全部班級" : targets[0].cls.name}_${track === "ENGLISH" ? "美語" : "安親"}點名表.pdf`
        )
      );
    } catch (error) {
      console.error("匯出營隊點名表 PDF 失敗：", error);
      setErrorMessage(
        `匯出 PDF 失敗：${error?.message || "請稍後再試"}`
      );
    } finally {
      setIsExporting(false);
    }
  }

  if (isLoading) {
    return (
      <div className="campPage">
        <div className="campEmptyState">正在讀取點名表資料……</div>
      </div>
    );
  }

  return (
    <div className="campPage">
      <button type="button" className="campBackButton" onClick={onBack}>
        ← 返回營隊資料夾
      </button>

      <header className="campPage__header" style={{ marginTop: "24px", alignItems: "flex-end" }}>
        <div>
          <p className="campEyebrow">ROLL CALL</p>
          <h1>點名表</h1>
          <p className="campPage__summary">一張圖為一個活動梯次 × 一個班級。</p>
          <div className="cas-seg" style={{ marginTop: "10px" }}>
            {[["CARE", "安親點名"], ["ENGLISH", "美語點名"]].map(([k, l]) => (
              <button key={k} type="button" className={track === k ? "is-on" : ""} onClick={() => setTrack(k)}>
                {l}
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
          <button
            type="button"
            className="campSecondaryButton"
            onClick={() => exportVectorPdf(true)}
            disabled={isExporting || !selectedPeriod || !classAssignments.length}
          >
            全部班級一起下載
          </button>
          <button
            type="button"
            className="campPrimaryButton"
            onClick={() => exportVectorPdf(false)}
            disabled={isExporting || !selectedPeriod || !selectedClass || classStudents.length === 0}
          >
            {isExporting ? "產生 PDF 中…" : selectedClass ? `下載 ${selectedClass.name} 班` : "下載列印 PDF"}
          </button>
        </div>
      </header>

      <section className="rc-pick">
        {periods.length > 1 && (
          <select className="rc-period" value={selectedPeriodId} onChange={(event) => setSelectedPeriodId(event.target.value)}>
            {periods.map((period) => (
              <option key={period.id} value={period.id}>
                {period.name}　{formatDate(period.start_date)}～{formatDate(period.end_date)}
              </option>
            ))}
          </select>
        )}
        <div className="rc-classes">
          <span className="rc-label">選班級</span>
          {classes.length === 0 ? (
            <span className="rc-none">{isLoadingPeriod ? "讀取中…" : "這一梯尚未建立班級"}</span>
          ) : (
            classes.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`rc-class${c.id === selectedClassId ? " is-on" : ""}`}
                onClick={() => setSelectedClassId(c.id)}
              >
                <strong>{/^[A-Za-z0-9]{1,2}$/.test(c.name) ? `${c.name} 班` : c.name}</strong>
                <small>{classCounts[c.id] || 0} 人</small>
              </button>
            ))
          )}
        </div>
      </section>

      {errorMessage && (
        <div className="campMessage campMessage--error">
          {errorMessage}
        </div>
      )}


      {!selectedClass ? (
        <div className="campEmptyState">
          <strong>這一梯尚未建立班級</strong>
          <p>請先到「營隊編班」{track === "ENGLISH" ? "的「美語分班」" : ""}建立班級並完成分班。</p>
        </div>
      ) : classStudents.length === 0 ? (
        <div className="campEmptyState"><strong>這個班級目前沒有學生</strong></div>
      ) : (
        <div
          ref={previewViewportRef}
          style={{
            width: "100%",
            height: `${A4_HEIGHT * previewScale}px`,
            overflow: "hidden",
            paddingBottom: "12px",
            boxSizing: "content-box",
          }}
        >
          <div
            style={{
              width: `${A4_WIDTH}px`,
              height: `${A4_HEIGHT}px`,
              transform: `scale(${previewScale})`,
              transformOrigin: "top left",
            }}
          >
            <div
              ref={previewRef}
              style={{
                width: `${A4_WIDTH}px`,
                height: `${A4_HEIGHT}px`,
                boxSizing: "border-box",
                padding: `38px ${A4_HORIZONTAL_PADDING}px 30px`,
                background: "#ffffff",
                color: "#3d3a36",
                fontFamily: '"Iansui", "芫荽", cursive',
                border: "1px solid #ddd6cc",
                display: "flex",
                flexDirection: "column",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: "32px",
                  alignItems: "flex-end",
                  marginBottom: "14px",
                  flexShrink: 0,
                }}
              >
                <div>
                  <div
                    style={{
                      fontSize: "31px",
                      fontWeight: 700,
                      letterSpacing: "0.06em",
                      marginBottom: "2px",
                    }}
                  >
                    倍思學院
                  </div>

                  <div
                    style={{
                      fontSize: "12px",
                      letterSpacing: "0.22em",
                      opacity: 0.58,
                    }}
                  >
                    BEAST ACADEMY
                  </div>
                </div>

                <div
                  style={{
                    textAlign: "right",
                    whiteSpace: "nowrap",
                  }}
                >
                  <div
                    style={{
                      fontSize: "25px",
                      fontWeight: 700,
                      marginBottom: "3px",
                    }}
                  >
                    {camp.name} 點名表
                  </div>

                  <div
                    style={{
                      fontSize: "13px",
                      opacity: 0.68,
                    }}
                  >
                    {selectedPeriod.name}
                    {"　｜　"}
                    {selectedClass.name}
                    {"　｜　"}
                    {classStudents.length} 人
                  </div>
                </div>
              </div>

              <div
                style={{
                  height: "4px",
                  borderRadius: "999px",
                  background: "#b8ad9c",
                  opacity: 0.78,
                  marginBottom: "14px",
                  flexShrink: 0,
                }}
              />

              <table
                className="rc-paper"
                style={{
                  width: `${A4_TABLE_WIDTH}px`,
                  borderCollapse: "collapse",
                  tableLayout: "fixed",
                  background: "#fff",
                  fontSize: "13px",
                  flexShrink: 0,
                }}
              >
                <colgroup>
                  <col style={{ width: `${FIXED_COLUMN_WIDTHS.number}px` }} />
                  <col style={{ width: `${FIXED_COLUMN_WIDTHS.grade}px` }} />
                  <col style={{ width: `${FIXED_COLUMN_WIDTHS.chineseName}px` }} />
                  <col style={{ width: `${FIXED_COLUMN_WIDTHS.englishName}px` }} />

                  {periodDates.map((dateKey) => (
                    <col
                      key={`col-${dateKey}`}
                      style={{
                        width: `${dateColumnWidth}px`,
                      }}
                    />
                  ))}
                </colgroup>

                <thead>
                  <tr>
                    <th style={headerCellStyle()}>編號</th>
                    <th style={headerCellStyle()}>年級</th>
                    <th style={headerCellStyle()}>中文姓名</th>
                    <th style={headerCellStyle()}>英文姓名</th>

                    {periodDates.map((dateKey) => {
                      const dayMeta =
                        dayMetaByDate.get(dateKey);

                      return (
                        <th
                          key={dateKey}
                          style={{ ...headerCellStyle(), ...(isOutingDay(dayMeta) ? { background: "#e2e0d8" } : {}) }}
                        >
                          <div
                            style={{
                              fontSize:
                                periodDates.length >= 14
                                  ? "11px"
                                  : "12px",
                              letterSpacing: "0.04em",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {formatShortDate(dateKey)}
                          </div>

                          <div
                            style={{
                              fontSize:
                                periodDates.length >= 14
                                  ? "9px"
                                  : "10px",
                              opacity: 0.62,
                              marginTop: "2px",
                              whiteSpace: "nowrap",
                            }}
                          >
                            （{getWeekday(dateKey)}）
                            {isOutingDay(dayMeta) ? outingLabel(dayMeta) : dayMeta?.title ? ` ${dayMeta.title}` : ""}
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>

                <tbody>
                  {classStudents.map((student, index) => (
                    <tr key={student.id}>
                      <td
                        style={{
                          ...bodyCellStyle,
                          height: `${studentRowHeight}px`,
                          fontSize: `${bodyFontSize}px`,
                        }}
                      >
                        {index + 1}
                      </td>

                      <td
                        style={{
                          ...bodyCellStyle,
                          height: `${studentRowHeight}px`,
                          fontSize: `${bodyFontSize}px`,
                        }}
                      >
                        {getGradeLabel(student.grade)}
                      </td>

                      <td
                        style={{
                          ...bodyCellStyle,
                          height: `${studentRowHeight}px`,
                          fontSize: `${bodyFontSize}px`,
                          fontWeight: 700,
                        }}
                      >
                        {student.chinese_name}
                      </td>

                      <td
                        style={{
                          ...bodyCellStyle,
                          height: `${studentRowHeight}px`,
                          fontSize: `${bodyFontSize}px`,
                        }}
                      >
                        {student.english_name || ""}
                      </td>


                      {periodDates.map((dateKey) => {
                        const record =
                          recordByStudentDate.get(
                            `${student.id}__${dateKey}`
                          );

                        const dayMeta =
                          dayMetaByDate.get(dateKey);

                        const mark =
                          track === "ENGLISH"
                            ? getEnglishMark(record)
                            : getAttendanceMark(
                                record,
                                dayMeta
                              );

                        return (
                          <td
                            key={dateKey}
                            style={{
                              ...bodyCellStyle,
                              height: `${studentRowHeight}px`,
                              background: isOutingDay(dayMeta) ? "#eeece6" : undefined,
                              fontWeight:
                                mark === "/"
                                  ? 400
                                  : 700,
                              color:
                                mark === "/"
                                  ? "#aaa49b"
                                  : "#3d3a36",
                              whiteSpace: "nowrap",
                              fontSize: `${Math.min(mark === "兩天一夜" || mark.length >= 5 ? 10 : 12, bodyFontSize)}px`,
                            }}
                          >
                            {mark}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: "18px",
                  marginTop: "auto",
                  paddingTop: "12px",
                  fontSize: "11px",
                  opacity: 0.68,
                  flexShrink: 0,
                  whiteSpace: "nowrap",
                }}
              >
                <div>
                  空白＝一般整日　／＝未報名　假＝請假　出＝戶外教學　其餘顯示實際報名內容
                </div>

                <div>
                  {formatDate(selectedPeriod.start_date)}
                  {" — "}
                  {formatDate(selectedPeriod.end_date)}
                  {"　｜　列印 "}{stamp(new Date().toISOString())}
                  {syncedAt ? `　｜　試算表同步 ${stamp(syncedAt)}` : ""}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function headerCellStyle() {
  return {
    border: "1px solid #a8a196",
    padding: "7px 3px",
    textAlign: "center",
    verticalAlign: "middle",
    background: "#f1efe9",
    fontWeight: 700,
    lineHeight: 1.2,
    whiteSpace: "nowrap",
    overflow: "hidden",
  };
}

const bodyCellStyle = {
  border: "1px solid #b5afa6",
  padding: "4px 3px",
  textAlign: "center",
  verticalAlign: "middle",
  lineHeight: 1.15,
  whiteSpace: "nowrap",
  overflow: "hidden",
};

export default CampRollCallPanel;