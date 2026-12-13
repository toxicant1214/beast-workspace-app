import { useEffect, useState } from "react";
import { getDashboardEnrollmentStats } from "../services/dashboardService";
import {
  loadAdminPending,
  loadSemesterMovement,
  loadTodayLeaves,
  loadTodayMakeups,
  loadUpcoming,
  localDateKey,
} from "../services/homeService";
import { loadPickupDay } from "../components/pickup/pickupDay";
import { loadSnackDayTotal } from "../services/snackDayService";
import {
  EmptyLine,
  HomeCard,
  HomeHeader,
  StatTile,
  UpcomingList,
} from "../components/home/HomeParts";
import FortuneCard from "../components/home/FortuneCard";
import MakeupImportStatus from "../components/MakeupImportStatus";
import BackupCard from "../components/home/BackupCard";
import TodayTimeline from "../components/home/TodayTimeline";
import { loadCleaningDays } from "../services/cleaningDayService";
import { fortuneEnabledFor } from "../data/fortunes";

// 主管首頁：今天要做什麼
function DashboardPage({ currentTeacher, onNavigate }) {
  const todayKey = localDateKey();
  const [pending, setPending] = useState(null);
  const [leaves, setLeaves] = useState(null);
  const [pickup, setPickup] = useState(null);
  const [upcoming, setUpcoming] = useState(null);
  const [stats, setStats] = useState(null);
  const [snack, setSnack] = useState(null);
  const [movement, setMovement] = useState(null);
  const [makeups, setMakeups] = useState(null);
  const [cleaning, setCleaning] = useState(null);

  const name =
    currentTeacher?.display_name ||
    currentTeacher?.chinese_name ||
    currentTeacher?.english_name ||
    "主任";

  useEffect(() => {
    loadAdminPending().then(setPending).catch((e) => console.error("首頁待處理：", e));
    loadTodayLeaves(todayKey).then(setLeaves).catch((e) => {
      console.error("首頁請假：", e);
      setLeaves([]);
    });
    loadPickupDay(todayKey).then(setPickup).catch((e) => {
      console.error("首頁接車：", e);
      setPickup({ groups: [], offReason: "" });
    });
    loadUpcoming(todayKey).then(setUpcoming).catch((e) => {
      console.error("首頁行事曆：", e);
      setUpcoming([]);
    });
    getDashboardEnrollmentStats().then(setStats).catch(() => {});
    loadSemesterMovement(todayKey).then(setMovement).catch((e) => {
      console.error("首頁進退班：", e);
      setMovement({ semester: null, joined: [], left: [] });
    });
    loadCleaningDays(todayKey, 1)
      .then((map) => setCleaning(map.get(todayKey) || []))
      .catch(() => setCleaning([]));
    loadTodayMakeups(todayKey).then(setMakeups).catch((e) => {
      console.error("首頁補課：", e);
      setMakeups([]);
    });
    loadSnackDayTotal(todayKey).then(setSnack).catch((e) => {
      console.error("首頁點心：", e);
      setSnack({ total: null, offReason: "讀取失敗" });
    });
  }, [todayKey]);

  const go = (page) => () => onNavigate?.(page);

  const timelineItems = [
    ...(pickup?.groups || []).map((g) => ({
      time: g.pickupTime,
      title: g.school,
      sub: `${g.count} 人・${g.teacherNames.join("、") || "未指派"}`,
      kind: "pickup",
      onClick: go("接送管理"),
    })),
    ...(makeups || []).map((m) => ({ time: m.time, title: `${m.student} 補課`, sub: m.teacher, kind: "makeup", onClick: go("課程管理") })),
    ...(cleaning && cleaning.length
      ? [
          {
            time: "END",
            title: `全校清潔 ${cleaning.length} 區`,
            sub: cleaning.map((c) => `${c.itemName}・${c.teacherName || "未排"}`).join("、"),
            kind: "clean",
            onClick: go("清潔分配"),
          },
        ]
      : []),
  ];
  const timelineAllDay = [
    ...(pickup?.offReason ? [{ title: `今天沒有接車（${pickup.offReason}）`, kind: "off" }] : []),
    ...(leaves || []).map((l) => ({ title: `${l.teacherName} ${l.leaveType || "請假"}`, kind: "leave" })),
    ...(upcoming || []).filter((u) => u.date === todayKey).map((u) => ({ title: u.title, kind: u.isOff ? "off" : "event" })),
  ];


  return (
    <div className="homePage">
      {/* 小怪獸：先只給主管看，確認後再開給老師 */}
      <HomeHeader
        name={name}
        scene
        mood={{
          role: "admin",
          ready: !!pending && !!makeups,
          overdue: pending?.overdue || 0,
          waiting: (pending?.waitingConfirm || 0) + (pending?.leaveToApprove || 0),
          makeups: makeups?.length || 0,
          allClear: !!pending && !pending.overdue && !pending.waitingConfirm && !pending.leaveToApprove && !pending.todos,
        }}
      />

      {/* 今日運勢：先只給主管看，確認後再開給老師 */}
      {fortuneEnabledFor(currentTeacher) ? (
        <FortuneCard personId={currentTeacher.id} dateKey={todayKey} />
      ) : null}

      <MakeupImportStatus limit={1} upcomingOnly onOpen={go("課程管理")} />

      <div className="homeStats">
        <StatTile label="老師回報待確認" value={pending?.waitingConfirm} tone="warn" onClick={go("老師任務")} />
        <StatTile label="請假待確認" value={pending?.leaveToApprove} tone="warn" onClick={go("休假管理")} />
        <StatTile label="逾期任務" value={pending?.overdue} tone="alert" onClick={go("老師任務")} />
        <StatTile label="我的待辦" value={pending?.todos} onClick={go("任務中心")} />
      </div>

      <TodayTimeline
        title="今天全校時間軸"
        items={timelineItems}
        allDay={timelineAllDay}
        loading={!pickup || !makeups}
        emptyText="今天沒有接車和補課"
      />

      <div className="homeGrid">
        <div className="homeCol">
          <HomeCard title="今天請假與代班" action="休假管理" onAction={go("休假管理")}>
            {!leaves ? (
              <EmptyLine>讀取中…</EmptyLine>
            ) : leaves.length === 0 ? (
              <EmptyLine>今天沒有老師請假</EmptyLine>
            ) : (
              <div className="homeList">
                {leaves.map((leave) => (
                  <div key={leave.id} className="homeList__row">
                    <span className="homeList__main">
                      {leave.teacherName}
                      <small>{leave.leaveType}</small>
                    </span>
                    <span className="homeList__end homeList__subs">
                      {leave.substitutes.length ? (
                        <span className="homeList__subsLine">
                          <span className="homeList__subsLabel">代：</span>
                          <span className="homeList__subsNames">
                            {leave.substitutes.map((name, i) => (
                              <span key={`${name}-${i}`}>
                                {name}
                                {i < leave.substitutes.length - 1 ? "、" : ""}
                              </span>
                            ))}
                          </span>
                        </span>
                      ) : (
                        "—"
                      )}
                      {leave.uncovered ? <em>{leave.uncovered} 格沒排代理</em> : null}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </HomeCard>

        </div>

        <div className="homeCol">
          <HomeCard title="今天點心" action="點心管理" onAction={go("點心管理")}>
            {!snack ? (
              <EmptyLine>讀取中…</EmptyLine>
            ) : snack.total === null ? (
              <EmptyLine>今天沒有點心（{snack.offReason}）</EmptyLine>
            ) : (
              <div className="homeMini">
                <span>
                  共 <b>{snack.total}</b> 份
                </span>
              </div>
            )}
          </HomeCard>

          <HomeCard title="接下來 7 天" action="行事曆" onAction={go("行事曆")}>
            <UpcomingList items={upcoming} todayKey={todayKey} />
          </HomeCard>

          <BackupCard />

          <HomeCard title="在籍人數">
            <div className="homeMini">
              <span>
                安親 <b>{stats?.afterSchoolCount ?? "—"}</b>
              </span>
              <span>
                美語 <b>{stats?.englishCount ?? "—"}</b>
              </span>
              <span>
                才藝 <b>{stats?.talentCount ?? "—"}</b>
              </span>
            </div>
          </HomeCard>

          <HomeCard
            title={movement?.semester ? `本學期進退班　${movement.semester.name.replace(/行事曆$/, "")}` : "本學期進退班"}
            action="學生資料"
            onAction={go("學生資料")}
          >
            {!movement ? (
              <EmptyLine>讀取中…</EmptyLine>
            ) : !movement.semester ? (
              <EmptyLine>還沒有設定學期（行事曆）</EmptyLine>
            ) : (
              <div className="homeMove">
                {[
                  ["進班", movement.joined, "is-in"],
                  ["退班", movement.left, "is-out"],
                ].map(([label, list, tone]) => (
                  <div key={label} className={`homeMove__col ${tone}`}>
                    <div className="homeMove__head">
                      {label} <b>{list.length}</b> 人
                    </div>
                    {list.length === 0 ? (
                      <small className="homeMove__none">目前沒有</small>
                    ) : (
                      <ul>
                        {list.map((s, i) => (
                          <li key={`${s.name}-${i}`}>
                            <span>{s.name}<small>{s.grade}</small></span>
                            <time>{Number(s.date.slice(5, 7))}/{Number(s.date.slice(8, 10))}</time>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            )}
          </HomeCard>
        </div>
      </div>
    </div>
  );
}

export default DashboardPage;
