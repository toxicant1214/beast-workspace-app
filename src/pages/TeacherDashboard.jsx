import { useEffect, useState } from "react";
import MyCleaningCard from "../components/cleaning/MyCleaningCard";
import FortuneCard from "../components/home/FortuneCard";
import MyMakeupConfirm from "../components/home/MyMakeupConfirm";
import TodayTimeline from "../components/home/TodayTimeline";
import { loadCleaningDays } from "../services/cleaningDayService";
import { fortuneEnabledFor } from "../data/fortunes";
import {
  loadMySubstitutes,
  loadMyTasks,
  loadTodayMakeups,
  loadUpcoming,
  localDateKey,
} from "../services/homeService";
import { getShortName, loadPickupDay, staffIncludes } from "../components/pickup/pickupDay";
import {
  EmptyLine,
  HomeCard,
  HomeHeader,
  UpcomingList,
} from "../components/home/HomeParts";

function formatDeadline(deadline) {
  if (!deadline) return "";
  const date = new Date(deadline);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

// 老師首頁：今天要做什麼
function TeacherDashboard({ currentTeacher, onNavigate }) {
  const todayKey = localDateKey();
  const [pickup, setPickup] = useState(null);
  const [tasks, setTasks] = useState(null);
  const [subs, setSubs] = useState(null);
  const [upcoming, setUpcoming] = useState(null);
  const [makeups, setMakeups] = useState(null);
  const [cleaning, setCleaning] = useState(null);

  const name = currentTeacher?.chinese_name || currentTeacher?.english_name || "老師";
  const shortName = getShortName(currentTeacher?.chinese_name);

  useEffect(() => {
    if (!currentTeacher?.id) return;

    loadPickupDay(todayKey)
      .then((data) =>
        setPickup({
          ...data,
          groups: data.groups.filter((g) => staffIncludes(g.teacherNames, shortName)),
        })
      )
      .catch((e) => {
        console.error("首頁接車：", e);
        setPickup({ groups: [], offReason: "" });
      });
    loadCleaningDays(todayKey, 1)
      .then((map) => setCleaning((map.get(todayKey) || []).filter((t) => t.teacherId === currentTeacher.id)))
      .catch(() => setCleaning([]));
    loadTodayMakeups(todayKey, currentTeacher.id).then(setMakeups).catch((e) => {
      console.error("首頁補課：", e);
      setMakeups([]);
    });
    loadMyTasks(currentTeacher.id).then(setTasks).catch((e) => {
      console.error("首頁任務：", e);
      setTasks([]);
    });
    loadMySubstitutes(currentTeacher.id, todayKey).then(setSubs).catch((e) => {
      console.error("首頁代班：", e);
      setSubs([]);
    });
    loadUpcoming(todayKey).then(setUpcoming).catch(() => setUpcoming([]));
  }, [currentTeacher?.id, todayKey, shortName]);

  const go = (page) => () => onNavigate?.(page);

  const timelineItems = [
    ...(pickup?.groups || []).map((g) => ({ time: g.pickupTime, title: `接 ${g.school}`, sub: `${g.count} 人`, kind: "pickup", onClick: go("接送管理") })),
    ...(subs || []).map((s) => ({ time: (s.time || "").slice(0, 5), title: `代班：${s.title}`, sub: s.forName ? `代 ${s.forName}` : "", kind: "sub" })),
    ...(makeups || []).map((m) => ({ time: m.time, title: `${m.student} 補課`, kind: "makeup" })),
    ...(tasks || [])
      .filter((t) => t.deadline && localDateKey(new Date(t.deadline)) === todayKey)
      .map((t) => {
        const d = new Date(t.deadline);
        return { time: `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`, title: `截止：${t.title}`, kind: "task" };
      }),
    ...(cleaning && cleaning.length
      ? [{ time: "END", title: `清潔：${cleaning.map((c) => c.itemName).join("、")}`, kind: "clean" }]
      : []),
  ];
  const timelineAllDay = [
    ...(pickup?.offReason ? [{ title: `今天沒有接車（${pickup.offReason}）`, kind: "off" }] : []),
  ].concat((upcoming || []).filter((u) => u.date === todayKey).map((u) => ({ title: u.title, kind: u.isOff ? "off" : "event" })));
  const nowIso = new Date().toISOString();

  return (
    <div className="homePage">
      <HomeHeader
        name={name}
        scene
        mood={{
          role: "teacher",
          ready: !!tasks && !!pickup && !!makeups,
          overdue: (tasks || []).filter((t) => t.deadline && t.deadline < nowIso).length,
          nextPickup: (() => {
            const d = new Date();
            const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
            const g = (pickup?.groups || []).find((x) => x.pickupTime >= hm);
            return g ? { time: g.pickupTime, school: g.school } : null;
          })(),
          makeups: makeups?.length || 0,
          allClear: !!tasks && tasks.length === 0,
        }}
      />
      {fortuneEnabledFor(currentTeacher) ? <FortuneCard personId={currentTeacher.id} dateKey={todayKey} /> : null}
      {currentTeacher?.id ? <MyMakeupConfirm teacherId={currentTeacher.id} /> : null}

      <TodayTimeline
        title="我的今天"
        items={timelineItems}
        allDay={timelineAllDay}
        loading={!pickup || !makeups || !tasks}
        emptyText="今天沒有排定時間的事"
      />

      <div className="homeGrid">
        <div className="homeCol">

          {subs && subs.length ? (
            <HomeCard title="我今天的代班" action="請假流程" onAction={go("休假管理")}>
              <div className="homeList">
                {subs.map((item) => (
                  <div key={item.id} className="homeList__row">
                    <strong className="homeList__time">{item.time || "—"}</strong>
                    <span className="homeList__main">
                      {item.title}
                      <small>{item.forName ? `代 ${item.forName}` : ""}</small>
                    </span>
                  </div>
                ))}
              </div>
            </HomeCard>
          ) : null}

          <HomeCard title="今天的清潔" action="清潔分配" onAction={go("清潔分配")}>
            <MyCleaningCard teacherId={currentTeacher?.id} showTitle={false} />
          </HomeCard>

          <HomeCard title="我的任務" action="老師任務" onAction={go("老師任務")}>
            {!tasks ? (
              <EmptyLine>讀取中…</EmptyLine>
            ) : tasks.length === 0 ? (
              <EmptyLine>目前沒有未完成的任務</EmptyLine>
            ) : (
              <div className="homeList">
                {tasks.map((task) => {
                  const overdue = task.deadline && task.deadline < nowIso;
                  return (
                    <div key={task.id} className="homeList__row">
                      <span className="homeList__main">{task.title}</span>
                      <span className={`homeList__end${overdue ? " is-alert" : ""}`}>
                        {task.deadline ? `${overdue ? "已逾期 " : "截止 "}${formatDeadline(task.deadline)}` : ""}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </HomeCard>
        </div>

        <div className="homeCol">
          <HomeCard title="接下來 7 天" action="行事曆" onAction={go("行事曆")}>
            <UpcomingList items={upcoming} todayKey={todayKey} />
          </HomeCard>
        </div>
      </div>
    </div>
  );
}

export default TeacherDashboard;
