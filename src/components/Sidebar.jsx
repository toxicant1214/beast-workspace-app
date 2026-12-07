import { useEffect, useRef, useState } from "react";

const OPEN_GROUPS_KEY = "sidebarOpenGroups";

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
      <div className="brand"><img src="/beast-logo.png" alt="倍思學院 Beast Academy" /></div>
      <h2>倍思學院 WORKSPACE</h2>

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
                  {page}
                </button>
              ))}
            </div>
          );
        })}
      </nav>
    </aside>
  );
}

export default Sidebar;
