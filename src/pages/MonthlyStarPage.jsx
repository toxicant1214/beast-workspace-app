import { confirmDialog, Skeleton } from "../components/ui/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { jsPDF } from "jspdf";
import * as XLSX from "xlsx";
import "./monthly-star-preview.css";
import {
  deleteEntry,
  loadClassStudents,
  loadMonthContext,
  monthKey,
  requestRevision,
  saveEntry,
  saveTemplate,
  setMonthLocked,
  signedUrl,
  uploadToStar,
} from "../services/monthlyStarService";
import {
  DEFAULT_LAYOUT,
  certificateDateText,
  drawCertificate,
  prepareFonts,
  loadImage,
  mergeLayout,
  shrinkImageFile,
} from "../components/monthlyStar/starRender";

const COMMENT_LIMIT = 120;

function monthLabel(month) {
  const [y, m] = month.split("-").map(Number);
  return `${y} 年 ${m} 月`;
}

function shiftMonth(month, amount) {
  const [y, m] = month.split("-").map(Number);
  return monthKey(new Date(y, m - 1 + amount, 1));
}

function dateLabel(key) {
  if (!key) return "";
  const [, m, d] = key.split("-").map(Number);
  return `${m}/${d}`;
}

const btn = {
  height: "40px",
  padding: "0 14px",
  border: "1px solid #e1d8cd",
  borderRadius: "10px",
  background: "#fff",
  color: "#584432",
  font: "inherit",
  fontWeight: 700,
  cursor: "pointer",
};

const primaryBtn = { ...btn, border: "1px solid #956032", background: "#956032", color: "#fff" };

// ---------------------------------------------------------
// 獎狀縮圖／放大（跟下載的同一套畫法）
// ---------------------------------------------------------

const photoCache = new Map();
function loadPhoto(path) {
  if (!path) return Promise.resolve(null);
  if (!photoCache.has(path)) {
    photoCache.set(path, signedUrl(path).then(loadImage).catch(() => { photoCache.delete(path); return null; }));
  }
  return photoCache.get(path);
}

function CertImage({ entry, background, layout, dateText, onClick, className }) {
  const ref = useRef(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    setReady(false);
    (async () => {
      await prepareFonts([entry.student_name + (entry.comment || ""), dateText]).catch(() => {});
      const photo = await loadPhoto(entry.photo_path);
      if (!alive || !ref.current) return;
      drawCertificate(ref.current, { background, photo, layout, entry, dateText });
      setReady(true);
    })();
    return () => {
      alive = false;
    };
  }, [entry.id, entry.updated_at, entry.photo_path, entry.comment, entry.student_name, background, layout, dateText]);
  return (
    <div className={`msCert${ready ? " is-ready" : ""}${onClick ? " is-click" : ""} ${className || ""}`} onClick={onClick}>
      <canvas ref={ref} />
      {!ready ? <span className="msCert__load">獎狀產生中…</span> : null}
      {onClick && ready ? <span className="msCert__zoom">🔍 點開放大</span> : null}
    </div>
  );
}

function CertLightbox({ items, index, setIndex, background, layout, dateText, isAdmin, onEdit, onDownload, onRevise, onClose }) {
  const cur = items[index];
  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowLeft") setIndex((i) => Math.max(0, i - 1));
      if (e.key === "ArrowRight") setIndex((i) => Math.min(items.length - 1, i + 1));
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [items.length, onClose, setIndex]);
  if (!cur) return null;
  return (
    <div className="msBox" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <button type="button" className="msBox__arr" disabled={index === 0} onClick={() => setIndex(index - 1)} aria-label="上一張">‹</button>
      <div className="msBox__panel">
        <div className="msBox__bar">
          <b>{cur.className}・{cur.entry.student_name}</b>
          <span>{index + 1} / {items.length}<em>　← → 也能翻</em></span>
        </div>
        <CertImage key={cur.entry.id} entry={cur.entry} background={background} layout={layout} dateText={dateText} className="is-big" />
        <div className="msBox__acts">
          <button type="button" style={btn} onClick={() => onEdit(cur)}>修改</button>
          {isAdmin ? <button type="button" style={btn} onClick={() => onDownload(cur.entry)}>下載這張</button> : null}
          {isAdmin && cur.entry.review_status !== "needs_revision" ? (
            <button type="button" style={{ ...btn, color: "#c2410c" }} onClick={() => onRevise(cur)}>請老師修改</button>
          ) : null}
          <button type="button" style={{ ...btn, marginLeft: "auto" }} onClick={onClose}>關閉</button>
        </div>
      </div>
      <button type="button" className="msBox__arr" disabled={index === items.length - 1} onClick={() => setIndex(index + 1)} aria-label="下一張">›</button>
    </div>
  );
}

// ---------------------------------------------------------
// 獎狀預覽（可拖拉照片）
// ---------------------------------------------------------

function CertificatePreview({ background, photo, layout, entry, dateText, onMovePhoto, guides = false }) {
  const canvasRef = useRef(null);
  const infoRef = useRef(null);
  const dragRef = useRef(null);

  useEffect(() => {
    if (!canvasRef.current) return;
    const draw = () => {
      if (!canvasRef.current) return;
      infoRef.current = drawCertificate(canvasRef.current, { background, photo, layout, entry, dateText, guides });
    };
    draw();
    let cancelled = false;
    prepareFonts([entry?.student_name, entry?.comment, dateText]).then(() => {
      if (!cancelled) draw();
    });
    return () => {
      cancelled = true;
    };
  }, [background, photo, layout, entry, dateText, guides]);

  function toCanvasPoint(event) {
    const rect = canvasRef.current.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * canvasRef.current.width,
      y: ((event.clientY - rect.top) / rect.height) * canvasRef.current.height,
    };
  }

  function handleDown(event) {
    if (!onMovePhoto || !photo || !infoRef.current) return;
    const { W, H, frame } = infoRef.current;
    const p = toCanvasPoint(event);
    if (p.x < frame.x * W || p.x > (frame.x + frame.w) * W || p.y < frame.y * H || p.y > (frame.y + frame.h) * H) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { start: p, origin: { ...(entry.photo_transform || {}) } };
  }

  function handleMove(event) {
    if (!dragRef.current || !infoRef.current) return;
    const { W, H, frame } = infoRef.current;
    const p = toCanvasPoint(event);
    const dx = (p.x - dragRef.current.start.x) / (frame.w * W);
    const dy = (p.y - dragRef.current.start.y) / (frame.h * H);
    onMovePhoto({
      ...dragRef.current.origin,
      x: (Number(dragRef.current.origin.x) || 0) + dx,
      y: (Number(dragRef.current.origin.y) || 0) + dy,
    });
  }

  function handleUp() {
    dragRef.current = null;
  }

  return (
    <canvas
      ref={canvasRef}
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={handleUp}
      onPointerCancel={handleUp}
      style={{
        width: "100%",
        height: "auto",
        border: "1px solid #e9e3db",
        borderRadius: "10px",
        touchAction: onMovePhoto ? "none" : "auto",
        background: "#fff",
      }}
    />
  );
}

// ---------------------------------------------------------
// 老師填寫（也是主管修改用）
// ---------------------------------------------------------

function StarEditor({ month, classItem, entry, template, background, teacherId, onClose, onSaved, onDelete, readOnly, isAdmin }) {
  const [students, setStudents] = useState([]);
  const [studentId, setStudentId] = useState(entry?.student_id || "");
  const [comment, setComment] = useState(entry?.comment || "");
  const [transform, setTransform] = useState(entry?.photo_transform || { x: 0, y: 0, scale: 1 });
  const [photo, setPhoto] = useState(null);
  const [photoFile, setPhotoFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    loadClassStudents(classItem.id)
      .then((list) => {
        setStudents(list);
        if (!entry?.student_id && entry?.student_name) {
          const match = list.find((s) => s.name === entry.student_name);
          if (match) setStudentId(match.id);
        }
      })
      .catch((e) => setError(e.message));
  }, [classItem.id]);

  useEffect(() => {
    if (!entry?.photo_path) return;
    signedUrl(entry.photo_path)
      .then(loadImage)
      .then(setPhoto)
      .catch(() => {});
  }, [entry?.photo_path]);

  const student = students.find((s) => s.id === studentId);
  const studentName = student?.name || entry?.student_name || "";

  async function pickPhoto(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const blob = await shrinkImageFile(file);
      const url = URL.createObjectURL(blob);
      setPhoto(await loadImage(url));
      setPhotoFile(blob);
      setTransform({ x: 0, y: 0, scale: 1 });
    } catch {
      setError("照片讀取失敗，請換一張試試。");
    }
  }

  async function save() {
    if (!studentName) {
      setError("請先選學生。");
      return;
    }
    if (!photo) {
      setError("請上傳照片。");
      return;
    }
    if (!comment.trim()) {
      setError("請寫評語。");
      return;
    }

    try {
      setSaving(true);
      setError("");
      let photoPath = entry?.photo_path || null;
      if (photoFile) {
        photoPath = await uploadToStar(`photos/${month}`, photoFile);
      }
      const saved = await saveEntry({
        id: entry?.id || null,
        month,
        class_id: classItem.id,
        teacher_id: teacherId || entry?.teacher_id || null,
        student_id: student?.id || entry?.student_id || null,
        student_name: studentName,
        comment: comment.trim(),
        photo_path: photoPath,
        photo_transform: transform,
        markRevised: !isAdmin && entry?.review_status === "needs_revision",
      });
      onSaved(saved);
    } catch (e) {
      setError(`儲存失敗：${e.message}`);
    } finally {
      setSaving(false);
    }
  }

  const previewEntry = { student_name: studentName, comment, photo_transform: transform };

  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1000,
        background: "rgba(34, 23, 14, 0.4)",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        padding: "16px",
        overflowY: "auto",
      }}
    >
      <div
        onClick={(event) => event.stopPropagation()}
        style={{
          width: "min(720px, 100%)",
          background: "rgba(255,255,255,0.66)",
          borderRadius: "16px",
          padding: "18px",
          display: "grid",
          gap: "12px", boxShadow: "0 8px 24px rgba(162, 101, 47,0.08)" }}
      >
        <strong style={{ fontSize: "17px" }}>
          {classItem.class_name}｜{monthLabel(month)} 每月一星
        </strong>

        {entry?.review_status === "needs_revision" ? (
          <div
            style={{
              background: "#f8f3eb",
              border: "1px solid #f0c98a",
              borderRadius: "12px",
              padding: "10px 12px",
              fontSize: "14px",
              color: "#8a5a12",
              whiteSpace: "pre-wrap",
            }}
          >
            <b>主管請你修改：</b>
            {entry.review_note || "請再檢查一次"}
          </div>
        ) : null}

        <label style={{ display: "grid", gap: "6px", fontSize: "14px" }}>
          學生
          <select
            value={studentId}
            onChange={(event) => setStudentId(event.target.value)}
            style={{ height: "42px", padding: "0 10px", borderRadius: "10px", border: "1px solid #e4dcd2", font: "inherit", fontSize: "16px" }}
          >
            <option value="">請選擇</option>
            {students.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>

        <label style={{ display: "grid", gap: "6px", fontSize: "14px" }}>
          照片（拍照或從相簿選）
          <input type="file" accept="image/*" onChange={pickPhoto} />
        </label>

        <CertificatePreview
          background={background}
          photo={photo}
          layout={template?.layout}
          entry={previewEntry}
          dateText={certificateDateText(month)}
          onMovePhoto={photo ? setTransform : null}
        />

        {photo ? (
          <div style={{ display: "flex", alignItems: "center", gap: "10px", fontSize: "13px", color: "#6c6055" }}>
            照片放大
            <input
              type="range"
              min="1"
              max="3"
              step="0.02"
              value={transform.scale || 1}
              onChange={(event) => setTransform({ ...transform, scale: Number(event.target.value) })}
              style={{ flex: 1 }}
            />
            <button type="button" style={{ ...btn, height: "32px" }} onClick={() => setTransform({ x: 0, y: 0, scale: 1 })}>
              重設
            </button>
          </div>
        ) : null}
        {photo ? <span style={{ fontSize: "12px", color: "#998b7e" }}>在照片上用手指拖動，可以調整位置。</span> : null}

        <label style={{ display: "grid", gap: "6px", fontSize: "14px" }}>
          評語（{comment.length}／{COMMENT_LIMIT}）
          <textarea
            value={comment}
            maxLength={COMMENT_LIMIT}
            onChange={(event) => setComment(event.target.value)}
            rows={4}
            style={{ padding: "10px", borderRadius: "10px", border: "1px solid #e4dcd2", font: "inherit", fontSize: "16px", lineHeight: 1.6 }}
          />
        </label>

        {error ? <div style={{ color: "#b2453f", fontSize: "14px" }}>{error}</div> : null}

        <div style={{ display: "flex", gap: "8px", justifyContent: "flex-end" }}>
          {entry && onDelete ? (
            <button
              type="button"
              style={{ ...btn, marginRight: "auto", color: "#b2453f" }}
              onClick={() => onDelete(entry)}
            >
              刪除
            </button>
          ) : null}
          <button type="button" style={btn} onClick={onClose}>
            取消
          </button>
          {readOnly ? (
            <span style={{ alignSelf: "center", fontSize: "13px", color: "#b57a1f" }}>
              這個月已鎖定，只能看不能改
            </span>
          ) : (
            <button type="button" style={primaryBtn} onClick={save} disabled={saving}>
              {saving ? "儲存中…" : "送出"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------
// 版型設定（主管）
// ---------------------------------------------------------

const LAYOUT_FIELDS = [
  ["photo", "照片框", ["x", "y", "w", "h"]],
  ["name", "名字", ["x", "y", "size"]],
  ["comment", "評語框", ["x", "y", "w", "h", "size"]],
  ["date", "日期", ["x", "y", "size"]],
];
const FIELD_LABEL = { x: "左右", y: "上下", w: "寬", h: "高", size: "字級" };

function TemplateSettings({ template, background, onSaved }) {
  const [layout, setLayout] = useState(() => mergeLayout(template?.layout));
  const [bgImage, setBgImage] = useState(background);
  const [bgBlob, setBgBlob] = useState(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  function setField(group, key, value) {
    setLayout((current) => ({ ...current, [group]: { ...current[group], [key]: value } }));
  }

  async function pickBackground(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    setBgImage(await loadImage(url));
    setBgBlob(file);
  }

  async function save() {
    try {
      setSaving(true);
      setMessage("");
      let backgroundPath = template?.background_path || null;
      if (bgBlob) {
        const ext = (bgBlob.name || "").toLowerCase().endsWith(".png") ? "png" : "jpg";
        backgroundPath = await uploadToStar("templates", bgBlob, ext);
      }
      const saved = await saveTemplate({ id: template?.id, background_path: backgroundPath, layout });
      setMessage("✅ 已儲存");
      onSaved(saved);
    } catch (e) {
      setMessage(`儲存失敗：${e.message}`);
    } finally {
      setSaving(false);
    }
  }

  const bgHeight = bgImage?.naturalHeight || layout.height || 2480;

  const sample = {
    student_name: "王小明",
    comment: "這個月每天都準時完成作業，還會主動幫忙同學，是大家的好榜樣！",
    photo_transform: { x: 0, y: 0, scale: 1 },
  };

  return (
    <section style={{ display: "grid", gap: "14px" }}>
      <label style={{ display: "grid", gap: "6px", fontSize: "14px" }}>
        獎狀底圖（建議 PNG 或 JPG、300ppi）
        <input type="file" accept="image/png,image/jpeg" onChange={pickBackground} />
      </label>

      <CertificatePreview background={bgImage} photo={null} layout={layout} entry={sample} dateText="2026.12" guides />
      <span style={{ fontSize: "12px", color: "#998b7e" }}>
        紅色虛線是評語框（實際獎狀不會印出來），把它拉到跟米色框一樣大。評語會在框內留邊、上下置中，自動選放得下的最大字；「最大字級」是字很少時的上限，避免字太大。
      </span>

      <label style={{ display: "flex", alignItems: "center", gap: "10px", fontSize: "14px" }}>
        照片框形狀
        <select
          value={layout.photo.shape}
          onChange={(event) => setField("photo", "shape", event.target.value)}
          style={{ height: "36px", borderRadius: "8px", border: "1px solid #e4dcd2", font: "inherit" }}
        >
          <option value="circle">圓形</option>
          <option value="ellipse">橢圓</option>
          <option value="rounded">圓角方形</option>
          <option value="square">方形</option>
        </select>
      </label>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "12px" }}>
        {LAYOUT_FIELDS.map(([group, label, keys]) => (
          <div key={group} style={{ padding: "12px", border: "1px solid #f2e9db", borderRadius: "12px", display: "grid", gap: "6px" }}>
            <strong style={{ fontSize: "14px" }}>{label}</strong>
            {keys.map((key) =>
              key === "size" ? (
                // 字級用底圖的像素表示（跟舊產生器一樣），評語太長時會自動縮小
                <label key={key} style={{ display: "grid", gridTemplateColumns: "40px 1fr 64px", alignItems: "center", gap: "8px", fontSize: "13px" }}>
                  {group === "comment" ? "最大字級" : "字級"}
                  <input
                    type="range"
                    min="20"
                    max="400"
                    step="1"
                    value={Math.round(layout[group].size * bgHeight)}
                    onChange={(event) => setField(group, "size", Number(event.target.value) / bgHeight)}
                  />
                  <input
                    type="number"
                    min="10"
                    max="600"
                    value={Math.round(layout[group].size * bgHeight)}
                    onChange={(event) => {
                      const px = Number(event.target.value);
                      if (px > 0) setField(group, "size", px / bgHeight);
                    }}
                    style={{ width: "64px", height: "30px", border: "1px solid #e4dcd2", borderRadius: "6px", font: "inherit" }}
                  />
                </label>
              ) : (
                <label key={key} style={{ display: "grid", gridTemplateColumns: "40px 1fr", alignItems: "center", gap: "8px", fontSize: "13px" }}>
                  {FIELD_LABEL[key]}
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.002"
                    value={layout[group][key]}
                    onChange={(event) => setField(group, key, Number(event.target.value))}
                  />
                </label>
              )
            )}
            {layout[group].color !== undefined ? (
              <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px" }}>
                顏色
                <input type="color" value={layout[group].color} onChange={(event) => setField(group, "color", event.target.value)} />
              </label>
            ) : null}
          </div>
        ))}
      </div>

      <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
        <button type="button" style={primaryBtn} onClick={save} disabled={saving}>
          {saving ? "儲存中…" : "儲存版型"}
        </button>
        <button type="button" style={btn} onClick={() => setLayout(mergeLayout(DEFAULT_LAYOUT))}>
          還原預設位置
        </button>
        <span style={{ fontSize: "13px" }}>{message}</span>
      </div>
    </section>
  );
}

// ---------------------------------------------------------
// 主頁
// ---------------------------------------------------------

function MonthlyStarPage({ currentTeacher }) {
  const isAdmin = currentTeacher?.role === "admin";
  const [month, setMonth] = useState(() => monthKey());
  const [ctx, setCtx] = useState(null);
  const [background, setBackground] = useState(null);
  const [tab, setTab] = useState("month");
  const [editing, setEditing] = useState(null);
  const [revising, setRevising] = useState(null); // { entry, className, note }
  const [viewing, setViewing] = useState(null); // 放大看第幾張
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  async function reload() {
    try {
      setError("");
      const data = await loadMonthContext(month);
      setCtx(data);
    } catch (e) {
      setError(`讀取失敗：${e.message}`);
    }
  }

  useEffect(() => {
    setCtx(null);
    reload();
  }, [month]);

  useEffect(() => {
    const path = ctx?.template?.background_path;
    if (!path) {
      setBackground(null);
      return;
    }
    signedUrl(path)
      .then(loadImage)
      .then(setBackground)
      .catch(() => setBackground(null));
  }, [ctx?.template?.background_path]);

  const visibleClasses = useMemo(() => {
    if (!ctx) return [];
    if (isAdmin) return ctx.classes;
    return ctx.classes.filter((c) =>
      (ctx.teachersByClass[c.id] || []).some((t) => t.id === currentTeacher?.id)
    );
  }, [ctx, isAdmin, currentTeacher?.id]);

  const entryByClass = useMemo(
    () => Object.fromEntries((ctx?.entries || []).map((e) => [e.class_id, e])),
    [ctx]
  );

  const submittedCount = visibleClasses.filter((c) => entryByClass[c.id]).length;
  const viewItems = visibleClasses.filter((c) => entryByClass[c.id]).map((c) => ({ classItem: c, className: c.class_name, entry: entryByClass[c.id] }));
  function teacherIdFor(c) {
    const list = ctx?.teachersByClass?.[c.id] || [];
    return list.find((t) => t.id === currentTeacher?.id)?.id || list.find((t) => t.isPrimary)?.id || list[0]?.id || null;
  }

  async function sendRevision() {
    if (!revising?.note?.trim()) {
      setError("請寫要修改的地方。");
      return;
    }
    try {
      setBusy("revise");
      setError("");
      await requestRevision(revising.entry.id, revising.note.trim());
      setRevising(null);
      await reload();
    } catch (e) {
      setError(`送出失敗：${e.message}`);
    } finally {
      setBusy("");
    }
  }

  async function renderAll() {
    const items = visibleClasses.map((c) => entryByClass[c.id]).filter(Boolean);
    await prepareFonts([...items.map((e) => e.student_name + (e.comment || "")), certificateDateText(month)]);
    const canvases = [];
    for (const entry of items) {
      const photo = entry.photo_path ? await loadImage(await signedUrl(entry.photo_path)).catch(() => null) : null;
      const canvas = document.createElement("canvas");
      drawCertificate(canvas, { background, photo, layout: ctx.template?.layout, entry, dateText: certificateDateText(month) });
      canvases.push({ entry, canvas });
    }
    return canvases;
  }

  async function downloadPdf() {
    try {
      setBusy("pdf");
      const canvases = await renderAll();
      if (!canvases.length) {
        setError("這個月還沒有任何人交。");
        return;
      }
      const first = canvases[0].canvas;
      const landscape = first.width >= first.height;
      const pdf = new jsPDF({ orientation: landscape ? "landscape" : "portrait", unit: "mm", format: "a4" });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      canvases.forEach(({ canvas }, index) => {
        if (index > 0) pdf.addPage("a4", landscape ? "landscape" : "portrait");
        const ratio = Math.min(pageW / canvas.width, pageH / canvas.height);
        const w = canvas.width * ratio;
        const h = canvas.height * ratio;
        pdf.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", (pageW - w) / 2, (pageH - h) / 2, w, h);
      });
      pdf.save(`每月一星_${month}.pdf`);
    } catch (e) {
      setError(`產生 PDF 失敗：${e.message}`);
    } finally {
      setBusy("");
    }
  }

  async function downloadOne(entry) {
    await prepareFonts([entry.student_name, entry.comment, certificateDateText(month)]);
    const photo = entry.photo_path ? await loadImage(await signedUrl(entry.photo_path)).catch(() => null) : null;
    const canvas = document.createElement("canvas");
    drawCertificate(canvas, { background, photo, layout: ctx.template?.layout, entry, dateText: certificateDateText(month) });
    const link = document.createElement("a");
    link.download = `每月一星_${month}_${entry.student_name}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  }

  function exportExcel() {
    const rows = visibleClasses.map((c) => {
      const entry = entryByClass[c.id];
      return {
        月份: monthLabel(month),
        班級: c.class_name,
        老師: (ctx.teachersByClass[c.id] || []).map((t) => t.name).filter(Boolean).join("、"),
        學生: entry?.student_name || "",
        評語: entry?.comment || "",
        繳交時間: entry?.updated_at ? new Date(entry.updated_at).toLocaleString("zh-TW") : "未交",
      };
    });
    const sheet = XLSX.utils.json_to_sheet(rows);
    sheet["!cols"] = [{ wch: 12 }, { wch: 10 }, { wch: 14 }, { wch: 10 }, { wch: 60 }, { wch: 20 }];
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "每月一星");
    XLSX.writeFile(book, `每月一星_${month}.xlsx`);
  }

  async function toggleLock() {
    const next = !ctx.locked;
    const ok = (await confirmDialog(
      next
        ? `鎖定 ${monthLabel(month)}？鎖定後老師只能看，不能再修改。你自己還是可以改。`
        : `解除 ${monthLabel(month)} 的鎖定？老師就可以再修改。`
    ));
    if (!ok) return;
    try {
      await setMonthLocked(month, next);
      reload();
    } catch (e) {
      setError(`${next ? "鎖定" : "解除鎖定"}失敗：${e.message}`);
    }
  }

  async function removeEntry(entry) {
    if (!(await confirmDialog(`確定刪除 ${entry.student_name} 的每月一星？照片和評語會一起刪掉，無法復原。`, { danger: true }))) return;
    try {
      await deleteEntry(entry);
      setEditing(null);
      reload();
    } catch (e) {
      setError(`刪除失敗：${e.message}`);
    }
  }

  return (
    <main style={{ display: "grid", gap: "14px", maxWidth: "1100px" }}>
      <header>
        <h1 style={{ margin: 0 }}>每月一星</h1>
        <p style={{ margin: "4px 0 0", color: "#807164" }}>
          {isAdmin ? "老師各自上傳，你檢查後一鍵下載列印。" : "選一位這個月表現最棒的孩子，上傳照片、寫評語。"}
        </p>
      </header>

      {isAdmin ? (
        <div style={{ display: "flex", gap: "6px" }}>
          <button type="button" style={tab === "month" ? primaryBtn : btn} onClick={() => setTab("month")}>
            每月繳交
          </button>
          <button type="button" style={tab === "template" ? primaryBtn : btn} onClick={() => setTab("template")}>
            獎狀版型
          </button>
        </div>
      ) : null}

      {error ? <div style={{ color: "#b2453f" }}>{error}</div> : null}

      {!ctx ? (
        <Skeleton />
      ) : tab === "template" && isAdmin ? (
        <TemplateSettings
          key={ctx.template?.id || "new"}
          template={ctx.template}
          background={background}
          onSaved={() => reload()}
        />
      ) : (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <button type="button" style={btn} onClick={() => setMonth(shiftMonth(month, -1))}>
              ‹
            </button>
            <strong style={{ fontSize: "18px" }}>{monthLabel(month)}</strong>
            <button type="button" style={btn} onClick={() => setMonth(shiftMonth(month, 1))}>
              ›
            </button>
            <span style={{ color: "#807164", fontSize: "14px" }}>
              {ctx.deadline ? `繳交期限 ${dateLabel(ctx.deadline)}` : "行事曆沒有設定繳交日"}
              {isAdmin ? `｜已交 ${submittedCount}／${visibleClasses.length} 班` : ""}
            </span>
            {ctx.locked ? (
              <span
                style={{
                  padding: "2px 10px",
                  borderRadius: "999px",
                  background: "#fff1d6",
                  color: "#a06a12",
                  fontSize: "13px",
                  fontWeight: 700,
                }}
              >
                🔒 已鎖定
              </span>
            ) : null}
          </div>

          {isAdmin ? (
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              <button type="button" style={primaryBtn} onClick={downloadPdf} disabled={busy === "pdf"}>
                {busy === "pdf" ? "產生中…" : "下載全部（PDF 列印用）"}
              </button>
              <button type="button" style={btn} onClick={exportExcel}>
                匯出 Excel
              </button>
              <button type="button" style={btn} onClick={toggleLock}>
                {ctx.locked ? "🔓 解除鎖定" : "🔒 鎖定這個月"}
              </button>
            </div>
          ) : null}

          {visibleClasses.length === 0 ? (
            <p style={{ color: "#998b7e" }}>{isAdmin ? "這個月沒有班級。" : "你目前沒有負責的班級，請主管在班級管理設定班級老師。"}</p>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: "12px" }}>
              {visibleClasses.map((c) => {
                const entry = entryByClass[c.id];
                const needsRevision = entry?.review_status === "needs_revision";
                const teachers = (ctx.teachersByClass[c.id] || []).map((t) => t.name).filter(Boolean).join("、");
                const myTeacherId =
                  (ctx.teachersByClass[c.id] || []).find((t) => t.id === currentTeacher?.id)?.id ||
                  (ctx.teachersByClass[c.id] || []).find((t) => t.isPrimary)?.id ||
                  (ctx.teachersByClass[c.id] || [])[0]?.id ||
                  null;

                return (
                  <article
                    key={c.id}
                    style={{
                      padding: "14px",
                      border: `1px solid ${needsRevision ? "#f0b45a" : entry ? "#e7ddd0" : "#f0d49a"}`,
                      borderRadius: "14px",
                      background: needsRevision ? "#f8f3eb" : entry ? "#fbf8f4" : "#fbf8f4",
                      display: "grid",
                      gap: "8px",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", gap: "8px" }}>
                      <strong style={{ fontSize: "16px" }}>{c.class_name}</strong>
                      <span style={{ fontSize: "13px", color: needsRevision ? "#c2410c" : entry ? "#765233" : "#b57a1f", fontWeight: 700 }}>
                        {needsRevision ? "待修改" : entry?.review_status === "revised" ? "已修改" : entry ? "已交" : "未交"}
                      </span>
                    </div>
                    <span style={{ fontSize: "13px", color: "#807164" }}>{teachers || "未設定老師"}</span>
                    {entry ? (
                      <CertImage
                        entry={entry}
                        background={background}
                        layout={ctx.template?.layout}
                        dateText={certificateDateText(month)}
                        onClick={() => setViewing(viewItems.findIndex((x) => x.entry.id === entry.id))}
                      />
                    ) : (
                      <div className="msCert__empty">還沒交</div>
                    )}
                    {needsRevision ? (
                      <div style={{ fontSize: "13px", color: "#8a5a12", background: "#fff", borderRadius: "10px", padding: "6px 10px" }}>
                        修改說明：{entry.review_note}
                      </div>
                    ) : null}
                    <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                      {isAdmin || !ctx.locked || entry ? (
                        <button
                          type="button"
                          style={entry && !needsRevision ? btn : primaryBtn}
                          onClick={() => setEditing({ classItem: c, entry, teacherId: myTeacherId })}
                        >
                          {!isAdmin && ctx.locked && !needsRevision ? "查看" : entry ? "修改" : "填寫"}
                        </button>
                      ) : (
                        <span style={{ fontSize: "13px", color: "#a06a12" }}>這個月已鎖定</span>
                      )}
                      {entry && isAdmin ? (
                        <>
                          {!needsRevision ? (
                            <button
                              type="button"
                              style={{ ...btn, color: "#c2410c" }}
                              onClick={() => setRevising({ entry, className: c.class_name, note: "" })}
                            >
                              請老師修改
                            </button>
                          ) : null}
                          <button type="button" style={{ ...btn, color: "#b2453f" }} onClick={() => removeEntry(entry)}>
                            刪除
                          </button>
                        </>
                      ) : null}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {revising ? (
        <div
          onClick={() => setRevising(null)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 1000,
            background: "rgba(34, 23, 14, 0.4)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "16px",
          }}
        >
          <div
            onClick={(event) => event.stopPropagation()}
            style={{ width: "min(440px, 100%)", background: "rgba(255,255,255,0.66)", borderRadius: "16px", padding: "18px", display: "grid", gap: "10px", boxShadow: "0 8px 24px rgba(162, 101, 47,0.08)" }}
          >
            <strong style={{ fontSize: "17px" }}>請 {revising.className} 修改</strong>
            <span style={{ fontSize: "13px", color: "#807164" }}>老師會收到 LINE，打開就能看到你寫的說明。</span>
            <textarea
              rows={4}
              value={revising.note}
              onChange={(e) => setRevising({ ...revising, note: e.target.value })}
              placeholder="例如：照片太暗，換一張；評語再多寫一點孩子的具體表現"
              style={{ width: "100%", boxSizing: "border-box", padding: "10px", borderRadius: "10px", border: "1px solid #e4dcd2", font: "inherit", fontSize: "15px" }}
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
              <button type="button" style={btn} onClick={() => setRevising(null)}>取消</button>
              <button type="button" style={primaryBtn} onClick={sendRevision} disabled={busy === "revise"}>
                {busy === "revise" ? "傳送中…" : "送出並通知老師"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {viewing !== null && viewItems[viewing] ? (
        <CertLightbox
          items={viewItems}
          index={viewing}
          setIndex={setViewing}
          background={background}
          layout={ctx?.template?.layout}
          dateText={certificateDateText(month)}
          isAdmin={isAdmin}
          onClose={() => setViewing(null)}
          onEdit={(it) => {
            setViewing(null);
            setEditing({ classItem: it.classItem, entry: it.entry, teacherId: teacherIdFor(it.classItem) });
          }}
          onDownload={downloadOne}
          onRevise={(it) => {
            setViewing(null);
            setRevising({ entry: it.entry, className: it.className, note: "" });
          }}
        />
      ) : null}

      {editing ? (
        <StarEditor
          month={month}
          classItem={editing.classItem}
          entry={editing.entry}
          template={ctx?.template}
          background={background}
          teacherId={editing.teacherId}
          onDelete={isAdmin ? removeEntry : null}
          readOnly={!isAdmin && ctx?.locked && editing.entry?.review_status !== "needs_revision"}
          isAdmin={isAdmin}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      ) : null}
    </main>
  );
}

export default MonthlyStarPage;
