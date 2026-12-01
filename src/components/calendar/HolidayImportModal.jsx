import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";

// 台灣政府行政機關辦公日曆（人事行政總處公告）整理成的 JSON，每年一檔
const HOLIDAY_SOURCE = (year) =>
  `https://cdn.jsdelivr.net/gh/ruyut/TaiwanCalendar/data/${year}.json`;

const WEEKDAY_LABELS = ["日", "一", "二", "三", "四", "五", "六"];

function toIsoDate(yyyymmdd) {
  return `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
}

function getWeekday(isoDate) {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(y, m - 1, d).getDay();
}

function HolidayImportModal({
  semesterId,
  semesterStartDate,
  semesterEndDate,
  existingDates,
  onClose,
  onImported,
}) {
  const [items, setItems] = useState([]);
  const [selected, setSelected] = useState(() => new Set());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    loadHolidays();
  }, []);

  async function loadHolidays() {
    try {
      setLoading(true);
      setErrorMessage("");

      const startYear = Number(semesterStartDate.slice(0, 4));
      const endYear = Number(semesterEndDate.slice(0, 4));
      const years = [];
      for (let y = startYear; y <= endYear; y += 1) years.push(y);

      const results = await Promise.all(
        years.map(async (year) => {
          const response = await fetch(HOLIDAY_SOURCE(year));
          if (!response.ok) {
            throw new Error(`${year} 年的政府行事曆還沒公告或讀取失敗`);
          }
          return response.json();
        })
      );

      const holidays = results
        .flat()
        .filter((day) => day.isHoliday && day.description)
        .map((day) => {
          const date = toIsoDate(day.date);
          return {
            date,
            title: day.description,
            weekday: getWeekday(date),
            exists: existingDates.has(date),
          };
        })
        .filter(
          (day) => day.date >= semesterStartDate && day.date <= semesterEndDate
        );

      setItems(holidays);
      // 預設勾選：還沒設定過、且是平日的假日（週末本來就不上班上課）
      setSelected(
        new Set(
          holidays
            .filter((day) => !day.exists && day.weekday >= 1 && day.weekday <= 5)
            .map((day) => day.date)
        )
      );
    } catch (error) {
      console.error("讀取國定假日失敗：", error);
      setErrorMessage(`讀取國定假日失敗：${error.message}`);
    } finally {
      setLoading(false);
    }
  }

  function toggle(date) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });
  }

  async function handleImport() {
    const payload = items
      .filter((day) => selected.has(day.date) && !day.exists)
      .map((day) => ({
        semester_id: semesterId,
        override_date: day.date,
        override_type: "HOLIDAY",
        title: day.title,
        notes: "從政府辦公日曆匯入",
        updated_at: new Date().toISOString(),
      }));

    if (payload.length === 0) {
      setErrorMessage("沒有勾選要匯入的日期。");
      return;
    }

    try {
      setSaving(true);
      setErrorMessage("");
      const { error } = await supabase
        .from("calendar_day_overrides")
        .insert(payload);
      if (error) throw error;
      await onImported(payload.length);
    } catch (error) {
      console.error("匯入國定假日失敗：", error);
      setErrorMessage(`匯入失敗：${error.message}`);
      setSaving(false);
    }
  }

  return (
    <div
      className="calendar-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <section
        className="calendar-modal calendar-modal--small"
        role="dialog"
        aria-modal="true"
        aria-labelledby="holiday-import-title"
      >
        <header className="calendar-modal__header">
          <div>
            <p className="semester-card-kicker">NATIONAL HOLIDAYS</p>
            <h2 id="holiday-import-title">匯入國定假日</h2>
          </div>
          <button
            type="button"
            className="calendar-modal__close"
            onClick={onClose}
            disabled={saving}
            aria-label="關閉"
          >
            ×
          </button>
        </header>

        <p className="calendar-muted holiday-import__hint">
          資料來源：政府行政機關辦公日曆。只列出這個學期內的日子。
          匯入後會標成「國定假日」：才藝班不排課，晨報也會當作休假日。
          教室那天有開的話，請取消勾選。
        </p>

        {errorMessage && (
          <div className="calendar-message calendar-message--error">
            {errorMessage}
          </div>
        )}

        {loading ? (
          <p className="calendar-muted">正在讀取國定假日…</p>
        ) : items.length === 0 ? (
          <p className="calendar-muted">這個學期內沒有國定假日。</p>
        ) : (
          <div className="holiday-import__list">
            {items.map((day) => (
              <label
                key={day.date}
                className={`holiday-import__item ${
                  day.exists ? "holiday-import__item--exists" : ""
                }`}
              >
                <input
                  type="checkbox"
                  checked={day.exists || selected.has(day.date)}
                  disabled={day.exists || saving}
                  onChange={() => toggle(day.date)}
                />
                <span className="holiday-import__date">
                  {day.date.replaceAll("-", "/")}（{WEEKDAY_LABELS[day.weekday]}）
                </span>
                <span className="holiday-import__title">{day.title}</span>
                {day.exists && (
                  <em className="holiday-import__badge">已設定</em>
                )}
                {!day.exists && (day.weekday === 0 || day.weekday === 6) && (
                  <em className="holiday-import__badge">週末</em>
                )}
              </label>
            ))}
          </div>
        )}

        <div className="holiday-import__footer">
          <button
            type="button"
            className="calendar-text-button"
            onClick={onClose}
            disabled={saving}
          >
            取消
          </button>
          <button
            type="button"
            className="calendar-primary-button"
            onClick={handleImport}
            disabled={loading || saving || selected.size === 0}
          >
            {saving ? "匯入中…" : `匯入 ${[...selected].filter((d) => !existingDates.has(d)).length} 天`}
          </button>
        </div>
      </section>
    </div>
  );
}

export default HolidayImportModal;
