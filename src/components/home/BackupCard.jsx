import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { HomeCard } from "./HomeParts";
import { toast } from "../ui/ui";

// 主管首頁：資料備份狀態＋下載（備份由排程每天凌晨 3 點自動做）
export default function BackupCard() {
  const [files, setFiles] = useState(null);

  useEffect(() => {
    supabase.storage
      .from("db-backups")
      .list("", { limit: 40, sortBy: { column: "name", order: "desc" } })
      .then(({ data, error }) => {
        if (error) throw error;
        setFiles((data || []).filter((f) => f.name.endsWith(".json.gz")));
      })
      .catch((e) => {
        console.error("讀取備份失敗：", e);
        setFiles([]);
      });
  }, []);

  async function download(name) {
    const { data, error } = await supabase.storage.from("db-backups").createSignedUrl(name, 120, { download: `倍思系統備份-${name}` });
    if (error) return toast(`下載失敗：${error.message}`, "error");
    window.location.href = data.signedUrl;
  }

  if (files === null) return null;
  const latest = files[0];
  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const yesterday = new Date(d.getTime() - 86400000);
  const yKey = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, "0")}-${String(yesterday.getDate()).padStart(2, "0")}`;
  const fresh = latest && (latest.name.startsWith(today) || latest.name.startsWith(yKey));

  return (
    <HomeCard title="🔒 資料備份">
      {latest ? (
        <div className="homeBackup">
          <span>
            {fresh ? "✅" : "⚠️"} 最新備份 {latest.name.slice(5, 10).replace("-", "/")}
            <small>　共 {files.length} 份，保留 30 天</small>
          </span>
          <button type="button" onClick={() => download(latest.name)}>下載</button>
        </div>
      ) : (
        <p className="homeBackup__none">還沒有備份，系統會在幾分鐘內做第一份。</p>
      )}
    </HomeCard>
  );
}
