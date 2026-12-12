import {
  useEffect,
  useMemo,
  useState,
} from "react";

import PickupRulesPanel from "../components/pickup/PickupRulesPanel";
import PickupClosuresPanel from "../components/pickup/PickupClosuresPanel";
import PickupStaffPanel from "../components/pickup/PickupStaffPanel";
import PickupStudentRulesPanel from "../components/pickup/PickupStudentRulesPanel";
import MonthlyPickupPanel from "../components/pickup/MonthlyPickupPanel";
import TodayPickupPanel from "../components/pickup/TodayPickupPanel";
import { usePagePermission } from "../hooks/usePagePermission";
import "../App.css";


const PICKUP_TABS = [
  {
    key: "today",
    label: "接車查詢",
    description: "查看指定日期各學校的接車時間、學生名單與負責老師",
    group: "daily",
  },
  {
    key: "monthly",
    label: "月接車表",
    description: "查看每月各校學生的接車安排與列印點名表",
    editOnly: true,
    group: "daily",
  },
  {
    key: "studentRules",
    label: "學生接送設定",
    description: "設定學生每週固定接送日與單日臨時例外",
    editOnly: true,
    group: "daily",
  },
  {
    key: "rules",
    label: "接車規則",
    description: "設定各學校與年級群組的固定放學時間",
    adminOnly: true,
    group: "settings",
  },
  {
    key: "staff",
    label: "接車老師",
    description: "設定各學校與時段的學期固定接車老師",
    adminOnly: true,
    group: "settings",
  },
  {
    key: "exceptions",
    label: "停接安排",
    description: "管理全體停接與指定學校停接日期",
    editOnly: true,
    group: "settings",
  },
];


function getLocalDateKey(
  date = new Date()
) {
  const year =
    date.getFullYear();

  const month =
    String(
      date.getMonth() + 1
    ).padStart(
      2,
      "0"
    );

  const day =
    String(
      date.getDate()
    ).padStart(
      2,
      "0"
    );

  return `${year}-${month}-${day}`;
}


function shiftDateKey(
  dateKey,
  amount
) {
  const [
    year,
    month,
    day,
  ] = dateKey
    .split("-")
    .map(Number);

  const date =
    new Date(
      year,
      month - 1,
      day,
      12,
      0,
      0
    );

  date.setDate(
    date.getDate() +
      amount
  );

  return getLocalDateKey(
    date
  );
}


function formatDisplayDate(
  dateKey
) {
  if (!dateKey) {
    return "";
  }

  const [
    year,
    month,
    day,
  ] = dateKey
    .split("-")
    .map(Number);

  return `${year}/${String(
    month
  ).padStart(
    2,
    "0"
  )}/${String(
    day
  ).padStart(
    2,
    "0"
  )}`;
}


function PickupPage({
  currentTeacher,
}) {
  const [
    activeTab,
    setActiveTab,
  ] = useState("today");

  const [
    selectedDate,
    setSelectedDate,
  ] = useState(
    () =>
      getLocalDateKey()
  );

  const [isNarrow, setIsNarrow] = useState(
    () => typeof window !== "undefined" && window.innerWidth < 760
  );

  useEffect(() => {
    function handleResize() {
      setIsNarrow(window.innerWidth < 760);
    }
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);


  const {
    canEdit,
    isViewOnly,
    isAdmin,
  } = usePagePermission(
    currentTeacher,
    "pickup"
  );


  const visibleTabs =
    useMemo(() => {
      return PICKUP_TABS.filter(
        (tab) => {
          if (isViewOnly) {
            return true;
          }

          if (
            tab.adminOnly
          ) {
            return isAdmin;
          }

          if (
            tab.editOnly
          ) {
            return canEdit;
          }

          return true;
        }
      );
    }, [
      canEdit,
      isAdmin,
    ]);


  const dailyTabs =
    useMemo(() => {
      return visibleTabs.filter(
        (tab) =>
          tab.group ===
          "daily"
      );
    }, [
      visibleTabs,
    ]);


  const settingTabs =
    useMemo(() => {
      return visibleTabs.filter(
        (tab) =>
          tab.group ===
          "settings"
      );
    }, [
      visibleTabs,
    ]);


  useEffect(() => {
    const canAccessActiveTab =
      visibleTabs.some(
        (tab) =>
          tab.key ===
          activeTab
      );


    if (
      !canAccessActiveTab
    ) {
      setActiveTab(
        "today"
      );
    }
  }, [
    visibleTabs,
    activeTab,
  ]);


  const currentTab =
    visibleTabs.find(
      (tab) =>
        tab.key ===
        activeTab
    ) ||
    visibleTabs[0];


  function goPreviousDay() {
    setSelectedDate(
      (current) =>
        shiftDateKey(
          current,
          -1
        )
    );
  }


  function goNextDay() {
    setSelectedDate(
      (current) =>
        shiftDateKey(
          current,
          1
        )
    );
  }


  function goToday() {
    setSelectedDate(
      getLocalDateKey()
    );
  }


  function renderTabButton(
    tab
  ) {
    const isActive =
      activeTab ===
      tab.key;


    return (
      <button
        key={
          tab.key
        }
        type="button"
        onClick={() =>
          setActiveTab(
            tab.key
          )
        }
        style={{
          minHeight: "48px",
          padding:
            "11px 18px",
          border:
            isActive
              ? "1px solid #aa9c8f"
              : "1px solid #e3dad0",
          borderRadius:
            "13px",
          background:
            isActive
              ? "#f8f2e8"
              : "#ffffff",
          color:
            isActive
              ? "#765232"
              : "#695d52",
          fontFamily:
            "inherit",
          fontSize:
            "15px",
          fontWeight:
            700,
          letterSpacing:
            "0.02em",
          cursor:
            "pointer",
          transition:
            "all 0.18s ease",
          boxShadow:
            isActive
              ? "0 5px 14px rgba(118, 104, 92, 0.07)"
              : "none",
          whiteSpace:
            "nowrap",
        }}
      >
        {
          tab.label
        }
      </button>
    );
  }


  function renderTabContent() {
    if (
      activeTab ===
      "today"
    ) {
      return (
        <TodayPickupPanel
          selectedDate={
            selectedDate
          }
        />
      );
    }


    if (
      activeTab ===
        "monthly" &&
      (canEdit || isViewOnly)
    ) {
      return (
        <MonthlyPickupPanel />
      );
    }


    if (
      activeTab ===
        "studentRules" &&
      (canEdit || isViewOnly)
    ) {
      return (
        <PickupStudentRulesPanel
          readOnly={isViewOnly}
        />
      );
    }


    if (
      activeTab ===
        "rules" &&
      (isAdmin || isViewOnly)
    ) {
      return (
        <PickupRulesPanel
          readOnly={isViewOnly}
        />
      );
    }


    if (
      activeTab ===
        "staff" &&
      (isAdmin || isViewOnly)
    ) {
      return (
        <PickupStaffPanel
          readOnly={isViewOnly}
        />
      );
    }


    if (
      activeTab ===
        "exceptions" &&
      (canEdit || isViewOnly)
    ) {
      return (
        <PickupClosuresPanel
          readOnly={isViewOnly}
        />
      );
    }


    return (
      <TodayPickupPanel
        selectedDate={
          selectedDate
        }
      />
    );
  }


  // 手機：只看「今天接誰」，設定頁留給電腦
  if (isNarrow) {
    const isToday = selectedDate === getLocalDateKey();
    const [y, m, d] = selectedDate.split("-").map(Number);
    const weekdayText = ["日", "一", "二", "三", "四", "五", "六"][
      new Date(y, m - 1, d, 12).getDay()
    ];
    const navStyle = {
      height: "40px",
      minWidth: "40px",
      padding: "0 12px",
      border: "1px solid #e4dcd2",
      borderRadius: "12px",
      background: "rgba(255,255,255,0.66)",
      color: "#5f4936",
      font: "inherit",
      fontSize: "15px",
      cursor: "pointer", boxShadow: "0 8px 24px rgba(162, 101, 47,0.08)" };

    return (
      <div className="pickupPage" style={{ display: "grid", gap: "12px" }}>
        <h1 style={{ margin: "4px 0 0" }}>接送</h1>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "8px",
          }}
        >
          <button type="button" onClick={goPreviousDay} style={navStyle} aria-label="前一天">
            ‹
          </button>
          <div style={{ textAlign: "center" }}>
            <strong style={{ display: "block", fontSize: "18px", color: "#4c3a2a" }}>
              {m}/{d}（{weekdayText}）
            </strong>
            {isToday ? (
              <span style={{ fontSize: "12px", color: "#2f8a4c" }}>今天</span>
            ) : (
              <button
                type="button"
                onClick={goToday}
                style={{
                  border: "none",
                  background: "none",
                  color: "#b57c4a",
                  font: "inherit",
                  fontSize: "12px",
                  cursor: "pointer",
                  padding: 0,
                }}
              >
                回到今天
              </button>
            )}
          </div>
          <button type="button" onClick={goNextDay} style={navStyle} aria-label="後一天">
            ›
          </button>
        </div>

        <TodayPickupPanel
          selectedDate={selectedDate}
          mobile
          currentTeacher={currentTeacher}
        />
      </div>
    );
  }

  return (
    <div className="pickupPage">
      <header className="pickupPageHeader">
        <div>
          <p className="eyebrow">
            PICKUP MANAGEMENT
          </p>


          <h1>
            接送管理
          </h1>


          <p className="summary">
            {isViewOnly
              ? "查看指定日期各學校的接車時間與負責老師。"
              : isAdmin
              ? "管理每日接車、學生特殊接送、固定接車規則與相關人員安排。"
              : "查看每日與每月接車安排，並管理學生特殊接送與停接資料。"}
          </p>
        </div>
      </header>


      <section
        aria-label="接送管理功能"
        style={{
          marginTop:
            "24px",
          padding:
            "20px 22px",
          border:
            "1px solid #e7e0d7",
          borderRadius:
            "18px",
          background:
            "#fcfaf6",
        }}
      >
        <div
          style={{
            display:
              "grid",
            gridTemplateColumns:
              settingTabs.length > 0
                ? "minmax(0, 1.2fr) minmax(0, 0.8fr)"
                : "1fr",
            gap:
              "28px",
            alignItems:
              "start",
          }}
        >
          <div>
            <div
              style={{
                display:
                  "flex",
                alignItems:
                  "center",
                gap:
                  "9px",
                marginBottom:
                  "11px",
              }}
            >
              <span
                style={{
                  width:
                    "7px",
                  height:
                    "7px",
                  borderRadius:
                    "999px",
                  background:
                    "#a99d92",
                }}
              />

              <span
                style={{
                  fontSize:
                    "12px",
                  fontWeight:
                    700,
                  letterSpacing:
                    "0.14em",
                  color:
                    "#938375",
                }}
              >
                日常作業
              </span>
            </div>


            <div
              style={{
                display:
                  "flex",
                flexWrap:
                  "wrap",
                gap:
                  "10px",
              }}
            >
              {dailyTabs.map(
                renderTabButton
              )}
            </div>
          </div>


          {settingTabs.length >
            0 && (
            <div
              style={{
                paddingLeft:
                  "26px",
                borderLeft:
                  "1px solid #e6ded4",
              }}
            >
              <div
                style={{
                  display:
                    "flex",
                  alignItems:
                    "center",
                  gap:
                    "9px",
                  marginBottom:
                    "11px",
                }}
              >
                <span
                  style={{
                    width:
                      "7px",
                    height:
                      "7px",
                    borderRadius:
                      "999px",
                    background:
                      "#c8b8a4",
                  }}
                />

                <span
                  style={{
                    fontSize:
                      "12px",
                    fontWeight:
                      700,
                    letterSpacing:
                      "0.14em",
                    color:
                      "#938375",
                  }}
                >
                  管理設定
                </span>
              </div>


              <div
                style={{
                  display:
                    "flex",
                  flexWrap:
                    "wrap",
                  gap:
                    "10px",
                }}
              >
                {settingTabs.map(
                  renderTabButton
                )}
              </div>
            </div>
          )}
        </div>
      </section>


      <div
        className="pickupCurrentSection"
        style={{
          marginTop:
            "22px",
        }}
      >
        <div>
          <p className="eyebrow">
            CURRENT SECTION
          </p>

          <h2>
            {
              currentTab?.label
            }
          </h2>

          <p
            style={{
              margin:
                "6px 0 0",
              color:
                "#8f7e70",
              fontSize:
                "14px",
              lineHeight:
                1.6,
            }}
          >
            {
              currentTab?.description
            }
          </p>
        </div>


        {activeTab ===
          "today" && (
          <div className="pickupDateNavigator">
            <button
              type="button"
              className="pickupDateNavigator__arrow"
              onClick={
                goPreviousDay
              }
            >
              ← 前一天
            </button>


            <label className="pickupDateNavigator__picker">
              <span>
                查詢日期
              </span>

              <input
                type="date"
                value={
                  selectedDate
                }
                onChange={(
                  event
                ) =>
                  setSelectedDate(
                    event.target
                      .value
                  )
                }
              />
            </label>


            <button
              type="button"
              className="pickupDateNavigator__today"
              onClick={
                goToday
              }
            >
              今天
            </button>


            <button
              type="button"
              className="pickupDateNavigator__arrow"
              onClick={
                goNextDay
              }
            >
              後一天 →
            </button>
          </div>
        )}
      </div>


      {activeTab ===
        "today" && (
        <div className="pickupSelectedDate">
          目前查看：
          <strong>
            {formatDisplayDate(
              selectedDate
            )}
          </strong>
        </div>
      )}


      {renderTabContent()}
    </div>
  );
}


export default PickupPage;