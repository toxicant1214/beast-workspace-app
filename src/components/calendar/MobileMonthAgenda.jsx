import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";

// 手機版行事曆：只能看。一天一列，只列有行程或放假的日子。

const WEEKDAY_TEXT = ["日", "一", "二", "三", "四", "五", "六"];

const CATEGORY_META = {
  SCHOOL: { label: "學校事務", color: "#b57c4a" },
  ADMIN: { label: "行政事務", color: "#8a7766" },
  ACADEMIC: { label: "學科事務", color: "#ad703a" },
  CLASSROOM: { label: "教室活動", color: "#d08a3c" },
  SOCIAL: { label: "臉書發文", color: "#8b6bb8" },
};

const OVERRIDE_META = {
  HOLIDAY: { label: "放假", color: "#c0504d", bg: "#fbeceb" },
  CLASSROOM_CLOSED: { label: "停課", color: "#c0504d", bg: "#fbeceb" },
  SPECIAL_WORKDAY: { label: "補上班", color: "#8c7a6b", bg: "#f8f3eb" },
};

function toKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseKey(key) {
  return key ? new Date(`${key}T12:00:00`) : null;
}

function shortDate(key) {
  const date = parseKey(key);
  return date ? `${date.getMonth() + 1}/${date.getDate()}` : "";
}

// 不綁學期：依月份直接查，跨學期也能一直往前／往後翻
function MobileMonthAgenda() {
  const todayKey = toKey(new Date());

  const [month, setMonth] = useState(() => todayKey.slice(0, 7));
  const [range, setRange] = useState({ min: "", max: "" });
  const [events, setEvents] = useState([]);
  const [overrides, setOverrides] = useState([]);
  const [schoolNames, setSchoolNames] = useState({});
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [openKey, setOpenKey] = useState("");
  const todayRef = useRef(null);

  const [year, monthNumber] = month.split("-").map(Number);
  const monthStartKey = `${month}-01`;
  const monthEndKey = toKey(new Date(year, monthNumber, 0, 12));

  // 可以翻的範圍：所有學期的最早～最晚月份
  useEffect(() => {
    supabase
      .from("calendar_semesters")
      .select("start_date, end_date")
      .then(({ data }) => {
        const rows = data || [];
        if (!rows.length) return;
        setRange({
          min: rows.map((row) => row.start_date).sort()[0].slice(0, 7),
          max: rows.map((row) => row.end_date).sort().slice(-1)[0].slice(0, 7),
        });
      });
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        setLoading(true);
        setErrorMessage("");

        const [eventResult, overrideResult, schoolResult] = await Promise.all([
          supabase
            .from("calendar_school_events")
            .select(
              "id, start_date, end_date, title, category, notes, school_id, applies_to_all_schools"
            )
            .lte("start_date", monthEndKey)
            .order("start_date", { ascending: true }),
          supabase
            .from("calendar_day_overrides")
            .select("id, override_date, override_type, title, notes")
            .gte("override_date", monthStartKey)
            .lte("override_date", monthEndKey),
          supabase.from("calendar_schools").select("id, name"),
        ]);

        if (eventResult.error) throw eventResult.error;
        if (overrideResult.error) throw overrideResult.error;
        if (schoolResult.error) throw schoolResult.error;
        if (cancelled) return;

        setEvents(
          (eventResult.data || []).filter(
            (item) => (item.end_date || item.start_date) >= monthStartKey
          )
        );
        setOverrides(overrideResult.data || []);
        setSchoolNames(
          Object.fromEntries(
            (schoolResult.data || []).map((school) => [school.id, school.name])
          )
        );
      } catch (error) {
        if (!cancelled) {
          setErrorMessage(`讀取行事曆失敗：${error.message || error}`);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [monthStartKey, monthEndKey]);

  const minMonth = range.min;
  const maxMonth = range.max;

  function shiftMonth(amount) {
    const next = new Date(year, monthNumber - 1 + amount, 1, 12);
    const key = toKey(next).slice(0, 7);
    if (minMonth && key < minMonth) return;
    if (maxMonth && key > maxMonth) return;
    setMonth(key);
    setOpenKey("");
  }

  const days = useMemo(() => {
    const map = new Map();

    function ensure(key) {
      if (!map.has(key)) map.set(key, { key, events: [], overrides: [] });
      return map.get(key);
    }

    overrides.forEach((item) => {
      if (item.override_date >= monthStartKey && item.override_date <= monthEndKey) {
        ensure(item.override_date).overrides.push(item);
      }
    });

    events.forEach((item) => {
      const start = item.start_date;
      const end = item.end_date || item.start_date;
      if (end < monthStartKey || start > monthEndKey) return;
      // 跨天的事項列在開始那天（若從上個月開始，就列在本月 1 號）
      const showKey = start < monthStartKey ? monthStartKey : start;
      ensure(showKey).events.push(item);
    });

    // 放假日已經用紅字顯示，同名的事項就不重複列
    map.forEach((day) => {
      const offTitles = new Set(day.overrides.map((item) => item.title).filter(Boolean));
      day.events = day.events.filter((item) => !offTitles.has(item.title));
    });

    return Array.from(map.values()).sort((a, b) => a.key.localeCompare(b.key));
  }, [events, overrides, monthStartKey, monthEndKey]);

  // 本月：捲到今天（或今天之後最近的一天）
  useEffect(() => {
    if (loading || !todayRef.current) return;
    todayRef.current.scrollIntoView({ block: "center" });
  }, [loading, month]);

  const anchorKey = days.find((day) => day.key >= todayKey)?.key || "";

  const navButton = (disabled) => ({
    width: "40px",
    height: "40px",
    border: "1px solid #e4dcd2",
    borderRadius: "12px",
    background: "rgba(255,255,255,0.66)",
    color: disabled ? "#d8cdbf" : "#5f4936",
    fontSize: "20px",
    cursor: disabled ? "default" : "pointer", boxShadow: "0 8px 24px rgba(162, 101, 47,0.08)" });

  const prevDisabled = Boolean(minMonth && month <= minMonth);
  const nextDisabled = Boolean(maxMonth && month >= maxMonth);

  return (
    <section style={{ display: "grid", gap: "12px" }}>
      <div
        style={{
          position: "sticky",
          top: "57px",
          zIndex: 5,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "8px 0",
          background: "rgba(251, 248, 243, 0.97)",
        }}
      >
        <button
          type="button"
          onClick={() => shiftMonth(-1)}
          disabled={prevDisabled}
          style={navButton(prevDisabled)}
          aria-label="上個月"
        >
          ‹
        </button>
        <strong style={{ fontSize: "18px", color: "#4c3a2a" }}>
          {year} 年 {monthNumber} 月
        </strong>
        <button
          type="button"
          onClick={() => shiftMonth(1)}
          disabled={nextDisabled}
          style={navButton(nextDisabled)}
          aria-label="下個月"
        >
          ›
        </button>
      </div>

      {errorMessage ? (
        <div style={{ color: "#b2554d", fontSize: "13px" }}>{errorMessage}</div>
      ) : null}

      {loading ? (
        <div style={{ padding: "32px 0", textAlign: "center", color: "#998b7e" }}>
          讀取中…
        </div>
      ) : days.length === 0 ? (
        <div
          style={{
            padding: "32px 16px",
            textAlign: "center",
            color: "#998b7e",
            border: "1px dashed #e3dbd0",
            borderRadius: "14px",
          }}
        >
          這個月沒有行程
        </div>
      ) : (
        days.map((day) => {
          const date = parseKey(day.key);
          const isToday = day.key === todayKey;
          const isPast = day.key < todayKey;
          const isOpen = openKey === day.key;
          const off = day.overrides.find((item) => OVERRIDE_META[item.override_type]);
          const offMeta = off ? OVERRIDE_META[off.override_type] : null;
          const hasDetail =
            day.events.some((item) => item.notes || item.category === "SCHOOL" || item.end_date) ||
            day.overrides.some((item) => item.notes);

          return (
            <div
              key={day.key}
              ref={day.key === anchorKey ? todayRef : undefined}
              onClick={() => hasDetail && setOpenKey(isOpen ? "" : day.key)}
              style={{
                display: "grid",
                gridTemplateColumns: "54px 1fr",
                gap: "12px",
                padding: "12px 14px",
                border: `1px solid ${isToday ? "#d5bd9d" : "#e9e3db"}`,
                borderRadius: "14px",
                background: offMeta ? offMeta.bg : "#fff",
                opacity: isPast && !isToday ? 0.6 : 1,
                cursor: hasDetail ? "pointer" : "default",
              }}
            >
              <div style={{ textAlign: "center", color: offMeta ? offMeta.color : "#4c3a2a" }}>
                <div style={{ fontSize: "22px", fontWeight: 800, lineHeight: 1.1 }}>
                  {date.getDate()}
                </div>
                <div style={{ fontSize: "12px" }}>週{WEEKDAY_TEXT[date.getDay()]}</div>
                {isToday ? (
                  <div style={{ marginTop: "2px", fontSize: "11px", color: "#2f8a4c", fontWeight: 700 }}>
                    今天
                  </div>
                ) : null}
              </div>

              <div style={{ display: "grid", gap: "6px", minWidth: 0 }}>
                {day.overrides.map((item) => {
                  const meta = OVERRIDE_META[item.override_type] || {
                    label: item.override_type,
                    color: "#8c7a6b",
                  };
                  return (
                    <div key={item.id} style={{ fontSize: "15px", fontWeight: 700, color: meta.color }}>
                      {meta.label}
                      {item.title ? `｜${item.title}` : ""}
                      {isOpen && item.notes ? (
                        <div style={{ marginTop: "4px", fontSize: "13px", fontWeight: 400, color: "#6c6055" }}>
                          {item.notes}
                        </div>
                      ) : null}
                    </div>
                  );
                })}

                {day.events.map((item) => {
                  const meta = CATEGORY_META[item.category] || { label: "", color: "#9c8e82" };
                  const end = item.end_date && item.end_date !== item.start_date ? item.end_date : "";
                  const school =
                    item.category === "SCHOOL"
                      ? item.applies_to_all_schools
                        ? "全部學校"
                        : schoolNames[item.school_id] || ""
                      : "";

                  return (
                    <div key={item.id} style={{ display: "flex", gap: "8px", alignItems: "flex-start" }}>
                      <span
                        style={{
                          flex: "0 0 auto",
                          width: "8px",
                          height: "8px",
                          marginTop: "7px",
                          borderRadius: "50%",
                          background: meta.color,
                        }}
                      />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: "15px", color: "#4c3a2a", lineHeight: 1.45, wordBreak: "break-word" }}>
                          {item.title || "行事項目"}
                          {end ? (
                            <span style={{ marginLeft: "6px", fontSize: "12px", color: "#998b7e" }}>
                              {shortDate(item.start_date)}～{shortDate(end)}
                            </span>
                          ) : null}
                        </div>
                        {isOpen ? (
                          <div style={{ marginTop: "2px", fontSize: "12px", color: "#807164", lineHeight: 1.6 }}>
                            {[meta.label, school].filter(Boolean).join("・")}
                            {item.notes ? (
                              <div style={{ whiteSpace: "pre-wrap", color: "#6c6055" }}>{item.notes}</div>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })
      )}
    </section>
  );
}

export default MobileMonthAgenda;
