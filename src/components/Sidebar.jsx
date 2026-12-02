import { useEffect, useRef } from "react";

function Sidebar({ pages, activePage, setActivePage }) {
  const navRef = useRef(null);

  // 手機版選單是橫向捲動：讓目前頁面的按鈕捲到看得到的位置
  useEffect(() => {
    const active = navRef.current?.querySelector("button.active");
    if (active && window.innerWidth <= 760) {
      active.scrollIntoView({ block: "nearest", inline: "center" });
    }
  }, [activePage]);

  return (
    <aside className="sidebar">
      <div className="brand">W.</div>
      <h2>WORKSPACE</h2>

      <nav ref={navRef}>
        {pages.map((page) => (
          <button
            key={page}
            type="button"
            className={activePage === page ? "active" : ""}
            onClick={() => setActivePage(page)}
          >
            {page}
          </button>
        ))}
      </nav>
    </aside>
  );
}

export default Sidebar;
