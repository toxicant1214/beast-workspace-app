import GlobalSearch from "./components/GlobalSearch";
import FortuneGate from "./components/home/FortuneGate";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import Sidebar from "./components/Sidebar";

import DashboardPage from "./pages/DashboardPage";
import TaskPage from "./pages/TaskPage";
import StudentPage from "./pages/StudentPage";
import TeacherPage from "./pages/TeacherPage";
import LeaveManagementPage from "./pages/LeaveManagementPage";
import MyLeavePage from "./pages/MyLeavePage";
import TeacherAssignmentPage from "./pages/TeacherAssignmentPage";
import InquiryPage from "./pages/InquiryPage";
import ClassPage from "./pages/ClassPage";
import CoursePage from "./pages/CoursePage";
import CampPage from "./pages/CampPage";
import CalendarPage from "./pages/CalendarPage";
import PickupPage from "./pages/PickupPage";
import MonthlyStarPage from "./pages/MonthlyStarPage";
import DinnerPage from "./pages/DinnerPage";
import TeacherSnackToday from "./components/snack/TeacherSnackToday";
import TeacherSnackMobile from "./components/snack/TeacherSnackMobile";
import LeaveDayMobile from "./components/leave/LeaveDayMobile";
import SnackManagementPage from "./pages/SnackManagementPage";
import ViewerManagementPage from "./pages/ViewerManagementPage";
import ScoreManagementPage from "./pages/ScoreManagementPage";
import CleaningPage from "./pages/CleaningPage";
import LineReminderPage from "./pages/LineReminderPage";
import FinancePage from "./pages/FinancePage";
import BusFeePage from "./pages/BusFeePage";
import TeacherEvaluationPage from "./pages/TeacherEvaluationPage";
import SelfReviewPage from "./pages/SelfReviewPage";
import LoginPage from "./pages/LoginPage";
import TeacherDashboard from "./pages/TeacherDashboard";
import AnnouncementPublicPage from "./pages/AnnouncementPublicPage";

import { supabase } from "./lib/supabase";
import { linkInquiryStudent } from "./services/inquiryService";

import {
  hasPagePermission,
  canEditPage,
} from "./services/permissionService";

import {
  getTeacherPermissions,
} from "./services/teacherPermissionService";

import "./App.css";


// 左側選單分組（順序即顯示順序）
const PAGE_GROUPS = [
  "日常",
  "學生與班級",
  "課程與活動",
  "老師",
  "設定",
];

const PAGE_OPTIONS = [
  // ── 日常 ──
  {
    label: "首頁",
    key: "dashboard",
    // 沒設定過的老師預設開啟
    defaultOn: true,
    group: "日常",
  },
  {
    label: "任務中心",
    key: "personal_tasks",
    adminOnly: true,
    group: "日常",
  },
  {
    label: "行事曆",
    key: "calendar",
    group: "日常",
  },

  // ── 學生與班級 ──
  {
    label: "學生資料",
    key: "students",
    group: "學生與班級",
  },
  {
    // 有家長電話：預設只有主管看得到，老師要在權限設定另外開
    label: "問班紀錄",
    key: "inquiries",
    group: "學生與班級",
  },
  {
    label: "班級管理",
    key: "classes",
    editOnly: true,
    group: "學生與班級",
  },
  {
    label: "接送管理",
    key: "pickup",
    group: "學生與班級",
  },
  {
    label: "點心管理",
    key: "snack_management",
    adminOnly: true,
    group: "學生與班級",
  },
  {
    label: "月點心表",
    key: "snack_monthly",
    teacherOnly: true,
    group: "學生與班級",
  },
  {
    label: "點心選擇",
    key: "snack_preferences",
    teacherOnly: true,
    group: "學生與班級",
  },
  {
    // 老師手機點名字訂晚餐；權限可關閉，預設開啟
    label: "晚餐訂餐",
    key: "dinner",
    editOnly: true,
    defaultOn: true,
    group: "學生與班級",
  },
  {
    // 權限設定裡可關閉；沒設定過的老師預設開啟
    label: "每月一星",
    key: "monthly_star",
    editOnly: true,
    defaultOn: true,
    group: "學生與班級",
  },
  {
    // 暫時用不到：從選單隱藏，程式與資料保留
    label: "學生成績",
    key: "student_scores",
    hidden: true,
    group: "學生與班級",
  },

  // ── 課程與活動 ──
  {
    label: "課程管理",
    key: "courses",
    editOnly: true,
    group: "課程與活動",
  },
  {
    label: "營隊管理",
    key: "camps",
    group: "課程與活動",
  },

  // ── 老師 ──
  {
    label: "老師管理",
    key: "teachers",
    adminOnly: true,
    group: "老師",
  },
  {
    label: "老師任務",
    key: "teacher_assignments",
    group: "老師",
  },
  {
    // 主管看完整功能；老師要在「老師管理 → 權限」開放，進來只看得到請假流程
    label: "休假管理",
    key: "leave_management",
    editOnly: true,
    group: "老師",
  },
  {
    label: "清潔分配",
    key: "cleaning",
    group: "老師",
  },
  {
    label: "教師考核",
    key: "teacher_evaluation",
    adminOnly: true,
    group: "老師",
  },
  {
    // 教師工作自評：預設不開放，主管在「老師管理 → 權限」逐一開「教師自評」的編輯
    label: "教師自評",
    key: "self_review",
    editOnly: true,
    group: "老師",
  },

  // ── 設定 ──
  {
    label: "LINE 提醒",
    key: "line_reminders",
    adminOnly: true,
    group: "設定",
  },
  {
    label: "檢視帳號管理",
    key: "viewer_management",
    adminOnly: true,
    group: "設定",
  },
  {
    label: "遊覽車費用",
    key: "bus_fee",
    adminOnly: true,
    group: "設定",
  },
  {
    // 暫時用不到：從選單隱藏，程式與資料保留
    label: "營運財務",
    key: "finance",
    adminOnly: true,
    hidden: true,
    group: "設定",
  },
];


function isTeacherInviteUrl() {
  const url =
    new URL(
      window.location.href
    );

  return (
    url.searchParams.get(
      "setup"
    ) === "teacher"
  );
}


function clearInviteUrl() {
  const url =
    new URL(
      window.location.href
    );

  url.searchParams.delete(
    "setup"
  );

  url.hash = "";

  window.history.replaceState(
    {},
    document.title,
    `${url.pathname}${url.search}`
  );
}


function buildPermissionObject(
  permissionRows
) {
  const result = {};

  for (
    const row
    of permissionRows
  ) {
    const level =
      row.permission_level ||
      "hidden";

    result[row.module_key] = {
      level,

      view:
        level === "view" ||
        level === "edit",

      edit:
        level === "edit",

      create:
        level === "edit",

      update:
        level === "edit",

      delete:
        level === "edit",

      data_scope:
        row.data_scope ||
        "own",
    };
  }

  return result;
}


function buildViewerPermissionObject(
  permissionRows
) {
  const result = {};

  for (
    const row
    of permissionRows
  ) {
    if (!row.can_view) {
      continue;
    }

    result[row.module_key] = {
      level: "view",
      view: true,
      edit: false,
      create: false,
      update: false,
      delete: false,
      data_scope: "all",
    };
    // 營隊美語分班：只開營隊管理的「營隊編班」，只能改美語分班
    if (row.module_key === "camp_english") {
      result.camps = { ...result[row.module_key], englishOnly: true };
    }
  }

  return result;
}


function getPublicAnnouncementToken() {
  const pathname =
    window.location.pathname;

  const match =
    pathname.match(
      /^\/announcement\/([^/]+)\/?$/
    );

  if (!match) {
    return "";
  }

  return decodeURIComponent(
    match[1]
  );
}


function Workspace() {
  const publicAnnouncementToken =
    getPublicAnnouncementToken();

  // 重新整理時留在原本的頁面（同一個分頁有效；重新打開 App 才回首頁）
  const [
    activePage,
    setActivePage,
  ] = useState(() => {
    try {
      return window.sessionStorage.getItem("activePage") || "首頁";
    } catch {
      return "首頁";
    }
  });

  useEffect(() => {
    try {
      window.sessionStorage.setItem("activePage", activePage);
    } catch {
      // 記不住就算了
    }
  }, [activePage]);

  // 問班紀錄 → 新增學生並編班 → 回到原本那筆問班紀錄
  const [enrollDraft, setEnrollDraft] = useState(null);
  const [inquiryToOpen, setInquiryToOpen] = useState(null);
  const clearInquiryToOpen = useCallback(() => setInquiryToOpen(null), []);

  // 中途自己切到別頁，就當作取消，之後進學生資料不會再跳出來
  useEffect(() => {
    if (activePage !== "學生資料") setEnrollDraft(null);
  }, [activePage]);

  function startEnroll({ openStudentId, ...draft }) {
    if (openStudentId) sessionStorage.setItem("openStudentId", openStudentId);
    else setEnrollDraft(draft);
    setActivePage("學生資料");
  }

  async function finishEnroll(student) {
    const { inquiryId, childId } = enrollDraft;
    if (student) {
      try {
        await linkInquiryStudent(inquiryId, childId, student.id);
      } catch (error) {
        window.alert(`學生已建立，但問班紀錄沒有標記成功：${error.message}`);
      }
    }
    setEnrollDraft(null);
    setInquiryToOpen(inquiryId);
    setActivePage("問班紀錄");
  }

  const [
    session,
    setSession,
  ] = useState(null);

  const [
    checkingSession,
    setCheckingSession,
  ] = useState(true);

  const [
    isSettingInvitePassword,
    setIsSettingInvitePassword,
  ] = useState(
    isTeacherInviteUrl
  );

  const [
    currentTeacher,
    setCurrentTeacher,
  ] = useState(null);

  const [
    loadingCurrentTeacher,
    setLoadingCurrentTeacher,
  ] = useState(false);

  const [
    currentTeacherError,
    setCurrentTeacherError,
  ] = useState("");

  const [
    isSigningOut,
    setIsSigningOut,
  ] = useState(false);

  const [
    signOutError,
    setSignOutError,
  ] = useState("");


  const pages =
    useMemo(() => {
      return PAGE_OPTIONS
        .filter((page) => !page.hidden)
        .filter((page) => {
          if (
            currentTeacher?.role ===
            "admin"
          ) {
            return !page.teacherOnly;
          }

          if (
            currentTeacher?.role ===
            "viewer"
          ) {
            return Boolean(
              currentTeacher
                ?.permissions
                ?.[page.key]
                ?.view
            );
          }

          if (
            page.adminOnly
          ) {
            return false;
          }

          // 手機版：老師都能看自己的接車（只能看，不能登記）
          if (
            page.key === "pickup" &&
            typeof window !== "undefined" &&
            window.innerWidth < 760
          ) {
            return true;
          }

          if (
            page.defaultOn &&
            !currentTeacher
              ?.permissions
              ?.[page.key]
          ) {
            return true;
          }

          if (
            page.editOnly
          ) {
            return canEditPage(
              currentTeacher,
              page.key
            );
          }

          return hasPagePermission(
            currentTeacher,
            page.key
          );
        })
        .map(
          (page) =>
            page.label
        );
    }, [currentTeacher]);


  const [isNarrowScreen, setIsNarrowScreen] = useState(
    () => typeof window !== "undefined" && window.innerWidth < 760
  );

  useEffect(() => {
    function handleResize() {
      setIsNarrowScreen(window.innerWidth < 760);
    }
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  // 手機版老師選單統一只放這幾頁（不管多開了哪些權限；多的功能在電腦版用）
  // 休假管理不放：請假在電腦填，LINE 連結仍可直接打開
  const MOBILE_TEACHER_PAGES = [
    "首頁",
    "接送管理",
    "行事曆",
    "晚餐訂餐",
    "點心選擇",
    "每月一星",
    "老師任務",
    "清潔分配",
    "遊覽車費用", // 只有總校主管（檢視帳號）會有
  ];

  // 依分組整理選單；沒有任何可看項目的組會整組隱藏
  const pageGroups =
    useMemo(
      () =>
        PAGE_GROUPS.map((group) => ({
          title: group,
          pages: PAGE_OPTIONS.filter(
            (page) =>
              page.group === group &&
              pages.includes(page.label) &&
              !(
                isNarrowScreen &&
                currentTeacher?.role !== "admin" &&
                !MOBILE_TEACHER_PAGES.includes(page.label)
              )
          ).map((page) => page.label),
        })).filter((group) => group.pages.length > 0),
      [pages, isNarrowScreen, currentTeacher?.role]
    );

  // 手機版老師：若停在選單沒有的頁面（例如電腦版才有的頁），換到選單第一頁
  // 例外：從 LINE 連結打開的休假管理（網址帶 ?leave=）
  useEffect(() => {
    if (!isNarrowScreen || !currentTeacher || currentTeacher.role === "admin") return;
    const visible = pageGroups.flatMap((group) => group.pages);
    if (!visible.length || visible.includes(activePage)) return;
    if (activePage === "休假管理" && window.location.search.includes("leave=")) return;
    setActivePage(visible[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNarrowScreen, currentTeacher?.role, pageGroups]);


  useEffect(() => {
    let isMounted = true;


    async function loadSession() {
      const {
        data: {
          session:
            currentSession,
        },
        error,
      } =
        await supabase.auth
          .getSession();


      if (error) {
        console.error(
          "讀取登入狀態失敗：",
          error
        );
      }


      if (isMounted) {
        setSession(
          currentSession
        );

        setCheckingSession(
          false
        );
      }
    }


    loadSession();


    const {
      data: {
        subscription,
      },
    } =
      supabase.auth
        .onAuthStateChange(
          (
            _event,
            nextSession
          ) => {
            setSession(
              nextSession
            );

            setCheckingSession(
              false
            );


            if (
              isTeacherInviteUrl()
            ) {
              setIsSettingInvitePassword(
                true
              );
            }


            if (!nextSession) {
              setActivePage(
                "首頁"
              );

              setCurrentTeacher(
                null
              );

              setCurrentTeacherError(
                ""
              );
            }
          }
        );


    return () => {
      isMounted = false;

      subscription.unsubscribe();
    };
  }, []);


  useEffect(() => {
    if (
      !session?.user?.id ||
      isSettingInvitePassword
    ) {
      setCurrentTeacher(
        null
      );

      return;
    }


    let isMounted = true;


    async function loadCurrentTeacher() {
      try {
        setLoadingCurrentTeacher(
          true
        );

        setCurrentTeacherError(
          ""
        );


        const {
          data: teacherData,
          error: teacherError,
        } =
          await supabase
            .from("teachers")
            .select(
              `
              id,
              chinese_name,
              english_name,
              email,
              role,
              status,
              auth_user_id,
              line_user_id
              `
            )
            .eq(
              "auth_user_id",
              session.user.id
            )
            .maybeSingle();


        if (teacherError) {
          throw teacherError;
        }


        if (!isMounted) {
          return;
        }


        if (teacherData) {
          if (
            teacherData.status !==
            "active"
          ) {
            setCurrentTeacher(
              null
            );

            setCurrentTeacherError(
              "這個老師帳號目前已停用，請聯絡管理員。"
            );

            return;
          }


          if (
            teacherData.role ===
            "admin"
          ) {
            setCurrentTeacher({
              ...teacherData,
              permissions: {},
            });

            return;
          }


          const permissionRows =
            await getTeacherPermissions(
              teacherData.id
            );


          if (!isMounted) {
            return;
          }


          const permissions =
            buildPermissionObject(
              permissionRows
            );


          setCurrentTeacher({
            ...teacherData,
            permissions,
          });

          return;
        }


        /*
         * 找不到 teacher 時，再辨識 viewer。
         * viewer 與 teachers 完全分離。
         */
        const {
          data: viewerData,
          error: viewerError,
        } =
          await supabase
            .from(
              "workspace_viewers"
            )
            .select(
              `
              id,
              auth_user_id,
              display_name,
              username,
              email,
              is_active
              `
            )
            .eq(
              "auth_user_id",
              session.user.id
            )
            .maybeSingle();


        if (viewerError) {
          throw viewerError;
        }


        if (!isMounted) {
          return;
        }


        if (!viewerData) {
          setCurrentTeacher(
            null
          );

          setCurrentTeacherError(
            "找不到這個登入帳號對應的 Workspace 使用者資料。"
          );

          return;
        }


        if (
          viewerData.is_active !==
          true
        ) {
          setCurrentTeacher(
            null
          );

          setCurrentTeacherError(
            "這個檢視帳號目前已停用，請聯絡管理員。"
          );

          return;
        }


        const {
          data: viewerPermissionRows,
          error:
            viewerPermissionError,
        } =
          await supabase
            .from(
              "workspace_viewer_permissions"
            )
            .select(
              `
              module_key,
              can_view
              `
            )
            .eq(
              "viewer_id",
              viewerData.id
            )
            .eq(
              "can_view",
              true
            );


        if (
          viewerPermissionError
        ) {
          throw viewerPermissionError;
        }


        if (!isMounted) {
          return;
        }


        const viewerPermissions =
          buildViewerPermissionObject(
            viewerPermissionRows || []
          );


        setCurrentTeacher({
          ...viewerData,
          role: "viewer",
          status: "active",
          permissions:
            viewerPermissions,
        });
      } catch (error) {
        console.error(
          "讀取登入者資料失敗：",
          error
        );


        if (isMounted) {
          setCurrentTeacher(
            null
          );

          setCurrentTeacherError(
            "登入者資料或權限讀取失敗。"
          );
        }
      } finally {
        if (isMounted) {
          setLoadingCurrentTeacher(
            false
          );
        }
      }
    }


    loadCurrentTeacher();


    return () => {
      isMounted = false;
    };
  }, [
    session,
    isSettingInvitePassword,
  ]);


  useEffect(() => {
    if (
      !currentTeacher
    ) {
      return;
    }


    if (
      currentTeacher.role ===
      "admin"
    ) {
      return;
    }


    if (
      pages.length === 0
    ) {
      return;
    }


    if (
      !pages.includes(
        activePage
      )
    ) {
      setActivePage(
        pages[0]
      );
    }
  }, [
    currentTeacher,
    pages,
    activePage,
  ]);


  // 從 LINE 點「打開查看」進來（網址帶 ?leave=請假id）：直接打開請假頁（只跳一次）
  const leaveJumpedRef = useRef(false);
  useEffect(() => {
    if (!currentTeacher || !pages.length) return;
    if (leaveJumpedRef.current) return;

    let leaveId = null;
    try {
      leaveId = new URL(window.location.href).searchParams.get("leave");
    } catch {
      leaveId = null;
    }
    if (!leaveId) return;

    leaveJumpedRef.current = true;
    if (pages.includes("休假管理")) setActivePage("休假管理");
  }, [currentTeacher, pages]);

  // 跳過請假頁之後切到別頁 → 把網址上的 ?leave= 拿掉，閒置或重新整理才不會又跳回請假
  useEffect(() => {
    if (!leaveJumpedRef.current || activePage === "休假管理") return;
    try {
      const url = new URL(window.location.href);
      if (!url.searchParams.has("leave")) return;
      url.searchParams.delete("leave");
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    } catch {
      // 無法改網址就算了
    }
  }, [activePage]);


  // 從點心通知連結進來（網址帶 ?page=snack）：直接打開點心頁
  useEffect(() => {
    if (!currentTeacher || !pages.length) return;

    let pageParam = null;
    try {
      pageParam = new URL(window.location.href).searchParams.get("page");
    } catch {
      pageParam = null;
    }
    if (pageParam !== "snack" && pageParam !== "star" && pageParam !== "dinner" && pageParam !== "bus") return;

    if (pageParam === "bus") {
      if (pages.includes("遊覽車費用")) setActivePage("遊覽車費用");
    } else if (pageParam === "dinner") {
      if (pages.includes("晚餐訂餐")) setActivePage("晚餐訂餐");
    } else if (pageParam === "star") {
      if (pages.includes("每月一星")) setActivePage("每月一星");
    } else if (pages.includes("點心管理")) setActivePage("點心管理");
    else if (pages.includes("月點心表")) setActivePage("月點心表");

    // 用過就把 ?page= 拿掉，之後直接打開網站才會回到首頁
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("page");
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    } catch {
      // 無法改網址就算了
    }
  }, [currentTeacher, pages]);

  // 記住的頁面這個帳號看不到（例如換帳號登入）→ 回首頁
  useEffect(() => {
    if (!currentTeacher || !pages.length) return;
    if (window.location.search.includes("leave=")) return;
    if (activePage !== "首頁" && !pages.includes(activePage)) setActivePage("首頁");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTeacher, pages]);


  async function handleSignOut() {
    try {
      setIsSigningOut(
        true
      );

      setSignOutError(
        ""
      );


      const {
        error,
      } =
        await supabase.auth
          .signOut();


      if (error) {
        throw error;
      }
    } catch (error) {
      console.error(
        "登出失敗：",
        error
      );

      setSignOutError(
        "登出失敗，請稍後再試。"
      );
    } finally {
      setIsSigningOut(
        false
      );
    }
  }


  function handlePasswordSet() {
    clearInviteUrl();

    setIsSettingInvitePassword(
      false
    );
  }


  function getRoleLabel(
    role
  ) {
    if (
      role === "admin"
    ) {
      return "管理員";
    }

    if (
      role === "teacher"
    ) {
      return "老師";
    }

    if (
      role === "viewer"
    ) {
      return "檢視帳號";
    }

    return "使用者";
  }


  function getDisplayName() {
    if (
      loadingCurrentTeacher
    ) {
      return "讀取中…";
    }

    if (
      currentTeacher?.chinese_name
    ) {
      return (
        currentTeacher.chinese_name
      );
    }

    if (
      currentTeacher?.english_name
    ) {
      return (
        currentTeacher.english_name
      );
    }

    if (
      currentTeacher?.display_name
    ) {
      return (
        currentTeacher.display_name
      );
    }

    return (
      session?.user?.email ||
      "使用者"
    );
  }


  function renderPage() {
    if (
      activePage ===
      "首頁"
    ) {
      if (
        currentTeacher?.role ===
        "teacher"
      ) {
        return (
          <TeacherDashboard
            currentTeacher={
              currentTeacher
            }
            onNavigate={setActivePage}
          />
        );
      }

      return (
        <DashboardPage
          currentTeacher={
            currentTeacher
          }
          onNavigate={setActivePage}
        />
      );
    }


    if (
      activePage ===
      "任務中心"
    ) {
      return (
        <TaskPage />
      );
    }


    if (
      activePage ===
      "學生資料"
    ) {
      return (
        <StudentPage
          currentTeacher={
            currentTeacher
          }
          draft={enrollDraft}
          onDraftDone={finishEnroll}
        />
      );
    }


    if (
      activePage ===
      "老師管理"
    ) {
      return (
        <TeacherPage />
      );
    }


    if (
      activePage ===
      "休假管理"
    ) {
      // 老師：只看自己的請假與代班
      if (
        currentTeacher?.role !==
        "admin"
      ) {
        return (
          <MyLeavePage />
        );
      }

      if (window.innerWidth < 760) {
        return <LeaveDayMobile />;
      }

      return (
        <LeaveManagementPage />
      );
    }


    if (
      activePage ===
      "檢視帳號管理"
    ) {
      return (
        <ViewerManagementPage />
      );
    }


    if (
      activePage ===
      "老師任務"
    ) {
      return (
        <TeacherAssignmentPage
          currentTeacher={
            currentTeacher
          }
        />
      );
    }


    if (
      activePage ===
      "班級管理"
    ) {
      return (
        <ClassPage
          currentTeacher={
            currentTeacher
          }
        />
      );
    }


    if (
      activePage ===
      "課程管理"
    ) {
      return (
        <CoursePage
          currentTeacher={
            currentTeacher
          }
        />
      );
    }


    if (
      activePage ===
      "營隊管理"
    ) {
      return (
        <CampPage
          currentTeacher={
            currentTeacher
          }
        />
      );
    }


    if (
      activePage ===
      "行事曆"
    ) {
      return (
        <CalendarPage
          currentTeacher={
            currentTeacher
          }
        />
      );
    }


    if (
      activePage ===
      "接送管理"
    ) {
      return (
        <PickupPage
          currentTeacher={
            currentTeacher
          }
        />
      );
    }


    if (activePage === "晚餐訂餐") {
      return <DinnerPage currentTeacher={currentTeacher} />;
    }

    if (activePage === "每月一星") {
      return <MonthlyStarPage currentTeacher={currentTeacher} />;
    }

    if (
      activePage ===
      "點心管理"
    ) {
      return (
        <SnackManagementPage
          readOnly={
            currentTeacher?.role ===
            "viewer"
          }
        />
      );
    }


    if (
      activePage ===
      "月點心表"
    ) {
      return (
        window.innerWidth < 760 ? (
          <TeacherSnackToday currentTeacher={currentTeacher} />
        ) : (
          <SnackManagementPage
            teacherMode="MONTHLY"
          />
        )
      );
    }


    if (
      activePage ===
      "點心選擇"
    ) {
      return (
        window.innerWidth < 760 ? (
          <TeacherSnackMobile
            currentTeacher={currentTeacher}
            renderPreferences={() => (
              <SnackManagementPage teacherMode="PREFERENCES" />
            )}
          />
        ) : (
          <SnackManagementPage
            teacherMode="PREFERENCES"
          />
        )
      );
    }


    if (
      activePage ===
      "學生成績"
    ) {
      return (
        <ScoreManagementPage
          currentTeacher={
            currentTeacher
          }
        />
      );
    }


    if (
      activePage ===
      "清潔分配"
    ) {
      return (
        <CleaningPage
          currentTeacher={
            currentTeacher
          }
        />
      );
    }


    if (
      activePage ===
      "LINE 提醒"
    ) {
      return (
        <LineReminderPage />
      );
    }


    if (activePage === "教師自評") {
      return <SelfReviewPage currentTeacher={currentTeacher} />;
    }

    if (
      activePage ===
      "教師考核"
    ) {
      return (
        <TeacherEvaluationPage
          currentTeacher={
            currentTeacher
          }
        />
      );
    }


    if (activePage === "問班紀錄") {
      return (
        <InquiryPage
          currentTeacher={currentTeacher}
          openId={inquiryToOpen}
          onOpened={clearInquiryToOpen}
          onEnroll={startEnroll}
        />
      );
    }

    if (activePage === "遊覽車費用") {
      if (currentTeacher?.role === "admin") return <BusFeePage />;
      if (currentTeacher?.role === "viewer" && currentTeacher?.permissions?.bus_fee?.view) return <BusFeePage viewer />;
      return null;
    }

    if (
      activePage ===
      "營運財務"
    ) {
      return (
        <FinancePage />
      );
    }


    return (
      <DashboardPage
        currentTeacher={
          currentTeacher
        }
      />
    );
  }


  if (publicAnnouncementToken) {
    return (
      <AnnouncementPublicPage
        token={
          publicAnnouncementToken
        }
      />
    );
  }


  if (
    checkingSession
  ) {
    return (
      <main className="workspace-auth-loading">
        <p>
          正在確認登入狀態…
        </p>
      </main>
    );
  }


  if (
    isSettingInvitePassword
  ) {
    if (!session) {
      return (
        <main className="workspace-auth-loading">
          <p>
            邀請連結無效或已過期，請聯絡管理員重新寄送邀請。
          </p>
        </main>
      );
    }


    return (
      <LoginPage
        mode="set-password"
        onPasswordSet={
          handlePasswordSet
        }
      />
    );
  }


  if (!session) {
    return (
      <LoginPage />
    );
  }


  if (
    loadingCurrentTeacher &&
    !currentTeacher
  ) {
    return (
      <main className="workspace-auth-loading">
        <p>
          正在讀取登入者資料…
        </p>
      </main>
    );
  }


  if (
    !currentTeacher
  ) {
    return (
      <main className="workspace-auth-loading">
        <p>
          {currentTeacherError ||
            "無法讀取登入者資料。"}
        </p>

        <button
          type="button"
          onClick={
            handleSignOut
          }
          disabled={
            isSigningOut
          }
        >
          {isSigningOut
            ? "登出中…"
            : "返回登入"}
        </button>
      </main>
    );
  }


  return (
    <div className="workspace">
      {currentTeacher ? <FortuneGate key={currentTeacher.id} teacher={currentTeacher} /> : null}
      <Sidebar
        pages={pages}
        groups={pageGroups}
        activePage={
          activePage
        }
        setActivePage={
          setActivePage
        }
      />


      <main className="main">
        <header className="workspace-topbar">
          <div className="workspace-logo">
            <img src="/beast-logo.png" alt="" />
            <span>倍思學院</span>
          </div>
          <div className="workspace-user">
            <GlobalSearch
              pages={pageGroups.flatMap((group) => group.pages)}
              isAdmin={currentTeacher?.role === "admin"}
              onGo={setActivePage}
            />
            <div className="workspace-user__text">
              <span className="workspace-user__name">
                {
                  getDisplayName()
                }
              </span>


              <span className="workspace-user__role">
                {getRoleLabel(
                  currentTeacher?.role
                )}
              </span>
            </div>


            <button
              type="button"
              className="workspace-signout"
              onClick={
                handleSignOut
              }
              disabled={
                isSigningOut
              }
            >
              {isSigningOut
                ? "登出中…"
                : "登出"}
            </button>
          </div>


          {signOutError && (
            <p className="workspace-signout-error">
              {
                signOutError
              }
            </p>
          )}
        </header>


        {renderPage()}
      </main>
    </div>
  );
}


export default Workspace;