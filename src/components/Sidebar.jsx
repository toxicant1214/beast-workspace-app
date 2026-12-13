import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./ui/ui";

const OPEN_GROUPS_KEY = "sidebarOpenGroups";

// 黏土圖示的顏色：依分組上色（沒有分組就照順序輪）
const GROUP_TONES = { 日常: "orange", 學生與班級: "green", 課程與活動: "blue", 老師: "pink", 設定: "purple" };
const TONE_ORDER = ["orange", "green", "blue", "pink", "purple", "mint"];

function toneOf(sections, page) {
  const index = sections.findIndex((section) => section.pages.includes(page));
  if (index < 0) return "blue";
  return GROUP_TONES[sections[index].title] || TONE_ORDER[index % TONE_ORDER.length];
}

function readOpenGroups() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(OPEN_GROUPS_KEY));
    return Array.isArray(saved) ? saved : null;
  } catch {
    return null;
  }
}

function Sidebar({ pages, groups, activePage, setActivePage }) {
  const navRef = useRef(null);

  const sections =
    groups && groups.length > 0
      ? groups
      : [{ title: "", pages }];

  // 項目不多（例如老師帳號）就不收合，直接全部列出
  const collapsible =
    sections.length > 1 &&
    sections.reduce((sum, section) => sum + section.pages.length, 0) > 7;

  const activeGroup =
    sections.find((section) => section.pages.includes(activePage))?.title ||
    "";

  const [openGroups, setOpenGroups] = useState(
    () => readOpenGroups() || (activeGroup ? [activeGroup] : [])
  );

  // 換到別組的頁面時，自動打開那一組
  useEffect(() => {
    if (!activeGroup) return;
    setOpenGroups((current) =>
      current.includes(activeGroup) ? current : [...current, activeGroup]
    );
  }, [activeGroup]);

  useEffect(() => {
    try {
      window.localStorage.setItem(OPEN_GROUPS_KEY, JSON.stringify(openGroups));
    } catch {
      // 無法記住就算了
    }
  }, [openGroups]);

  // 手機版選單是橫向捲動：讓目前頁面的按鈕捲到看得到的位置
  useEffect(() => {
    const active = navRef.current?.querySelector("button.active");
    if (active && window.innerWidth <= 760) {
      active.scrollIntoView({ block: "nearest", inline: "center" });
    }
  }, [activePage]);

  function toggleGroup(title) {
    setOpenGroups((current) =>
      current.includes(title)
        ? current.filter((item) => item !== title)
        : [...current, title]
    );
  }

  return (
    <aside className="sidebar">
      <div className="sidebarBrand">
        <div className="brand"><img src="/beast-logo.png" alt="倍思學院 Beast Academy" /></div>
        <h2 className="sidebarBrand__title">
          <small>倍思學院</small>
          <strong>Workspace</strong>
        </h2>
      </div>

      <nav ref={navRef}>
        {sections.map((section) => {
          const isOpen =
            !collapsible || openGroups.includes(section.title);

          return (
            <div
              className={`sidebar-group${isOpen ? "" : " is-collapsed"}`}
              key={section.title || "all"}
            >
              {section.title ? (
                collapsible ? (
                  <button
                    type="button"
                    className="sidebar-group__toggle"
                    onClick={() => toggleGroup(section.title)}
                    aria-expanded={isOpen}
                  >
                    <span>{section.title}</span>
                    <span className="sidebar-group__arrow">
                      {isOpen ? "▾" : "▸"}
                    </span>
                  </button>
                ) : (
                  <span className="sidebar-group__title">{section.title}</span>
                )
              ) : null}

              {section.pages.map((page) => (
                <button
                  key={page}
                  type="button"
                  className={`sidebar-group__item${
                    activePage === page ? " active" : ""
                  }`}
                  onClick={() => setActivePage(page)}
                >
                  <span className="clayIcon" data-tone={toneOf(sections, page)}>
                    <Icon name={page} size={17} />
                  </span>
                  <span>{page}</span>
                </button>
              ))}
            </div>
          );
        })}
      </nav>

      <MobileTabBar sections={sections} activePage={activePage} setActivePage={setActivePage} />
    </aside>
  );
}

// 手機底部選單：常用 4 頁＋更多
const TAB_PREFS = [["首頁"], ["行事曆"], ["點心選擇", "點心管理"], ["晚餐訂餐"]];

function MobileTabBar({ sections, activePage, setActivePage }) {
  const [moreOpen, setMoreOpen] = useState(false);
  const all = sections.flatMap((section) => section.pages);
  const tabs = [];
  TAB_PREFS.forEach((choices) => {
    const hit = choices.find((page) => all.includes(page));
    if (hit) tabs.push(hit);
  });
  all.forEach((page) => {
    if (tabs.length < 4 && !tabs.includes(page)) tabs.push(page);
  });
  const inMore = !tabs.includes(activePage);
  const barRef = useRef(null);
  const [ind, setInd] = useState(null);

  // 選中的底色滑到目前這一格
  useLayoutEffect(() => {
    const place = () => {
      const el = barRef.current?.querySelector(".ui-tabbar__item.is-active");
      if (el) setInd({ left: el.offsetLeft, width: el.offsetWidth });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [activePage, moreOpen, tabs.length]);

  function go(page) {
    setActivePage(page);
    setMoreOpen(false);
  }

  const short = (page) => (page === "點心選擇" || page === "點心管理" ? "點心" : page === "晚餐訂餐" ? "晚餐" : page);

  return createPortal(
    <>
      <div className="ui-tabbar" role="navigation" aria-label="主選單" ref={barRef}>
        {ind ? <span className="ui-tabbar__ind" style={{ left: ind.left, width: ind.width }} aria-hidden="true" /> : null}
        {tabs.map((page) => (
          <button
            key={page}
            type="button"
            className={`ui-tabbar__item${activePage === page && !moreOpen ? " is-active" : ""}`}
            onClick={() => go(page)}
          >
            <span className="ui-tabbar__pill clayIcon" data-tone={toneOf(sections, page)}>
              <Icon name={page} size={21} />
            </span>
            {short(page)}
          </button>
        ))}
        {all.length > tabs.length ? (
          <button
            type="button"
            className={`ui-tabbar__item${inMore || moreOpen ? " is-active" : ""}`}
            onClick={() => setMoreOpen((v) => !v)}
            aria-expanded={moreOpen}
          >
            <span className="ui-tabbar__pill clayIcon" data-tone="gray">
              <Icon name="more" size={22} stroke={3} />
            </span>
            {inMore && !moreOpen ? short(activePage) : "更多"}
          </button>
        ) : null}
      </div>

      {moreOpen ? (
        <div className="ui-more" onClick={() => setMoreOpen(false)}>
          <div className="ui-more__sheet" onClick={(e) => e.stopPropagation()}>
            <div className="ui-more__grab" />
            {sections.map((section) => {
              const pages = section.pages.filter((page) => !tabs.includes(page));
              if (!pages.length) return null;
              return (
                <div key={section.title || "all"}>
                  {section.title ? <div className="ui-more__group">{section.title}</div> : null}
                  <div className="ui-more__grid">
                    {pages.map((page) => (
                      <button
                        key={page}
                        type="button"
                        className={`ui-more__item${activePage === page ? " is-active" : ""}`}
                        onClick={() => go(page)}
                      >
                        <span className="clayIcon" data-tone={toneOf(sections, page)}>
                          <Icon name={page} size={22} />
                        </span>
                        {page}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </>,
    document.body
  );
}

export default Sidebar;
