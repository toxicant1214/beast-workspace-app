// 每月一星獎狀繪製（canvas）。版面位置都用 0~1 的比例，換底圖尺寸也能用。

export const DEFAULT_LAYOUT = {
  width: 3508,
  height: 2480,
  photo: { x: 0.12, y: 0.3, w: 0.24, h: 0.34, shape: "circle", radius: 0.12 },
  name: { x: 0.62, y: 0.36, size: 0.06, color: "#2f3a33", align: "center" },
  comment: { x: 0.44, y: 0.45, w: 0.36, h: 0.25, size: 0.032, color: "#4a4a4a" },
  date: { x: 0.62, y: 0.82, size: 0.026, color: "#2f3a33", align: "center" },
};

export function mergeLayout(layout) {
  const base = JSON.parse(JSON.stringify(DEFAULT_LAYOUT));
  if (!layout) return base;
  for (const key of Object.keys(base)) {
    if (layout[key] && typeof layout[key] === "object") {
      base[key] = { ...base[key], ...layout[key] };
    } else if (layout[key] !== undefined) {
      base[key] = layout[key];
    }
  }
  return base;
}

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    if (!src) {
      resolve(null);
      return;
    }
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
}

function framePath(ctx, frame, W, H) {
  const x = frame.x * W;
  const y = frame.y * H;
  const w = frame.w * W;
  const h = frame.h * H;
  ctx.beginPath();
  if (frame.shape === "circle" || frame.shape === "ellipse") {
    ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  } else if (frame.shape === "rounded") {
    const r = Math.min(w, h) * (frame.radius ?? 0.12);
    ctx.roundRect(x, y, w, h, r);
  } else {
    ctx.rect(x, y, w, h);
  }
  return { x, y, w, h };
}

function wrapLines(ctx, text, maxWidth) {
  const lines = [];
  String(text || "")
    .split("\n")
    .forEach((paragraph) => {
      let line = "";
      for (const char of paragraph) {
        const test = line + char;
        if (ctx.measureText(test).width > maxWidth && line) {
          lines.push(line);
          line = char;
        } else {
          line = test;
        }
      }
      lines.push(line);
    });
  return lines;
}

const FONT = '"Iansui", "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif';

/**
 * 畫一張獎狀到 canvas
 * entry: { student_name, comment, photo_transform:{x,y,scale} }
 */
export function drawCertificate(canvas, { background, photo, layout, entry, dateText }) {
  const L = mergeLayout(layout);
  const W = background?.naturalWidth || L.width;
  const H = background?.naturalHeight || L.height;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);
  if (background) {
    ctx.drawImage(background, 0, 0, W, H);
  } else {
    ctx.strokeStyle = "#c9b27a";
    ctx.lineWidth = W * 0.01;
    ctx.strokeRect(W * 0.03, H * 0.04, W * 0.94, H * 0.92);
    ctx.fillStyle = "#c9a24a";
    ctx.font = `700 ${H * 0.09}px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("每月一星", W * 0.62, H * 0.2);
  }

  // 照片：先填滿框（cover），再套老師拖拉／縮放
  ctx.save();
  const frame = framePath(ctx, L.photo, W, H);
  ctx.clip();
  if (photo) {
    const t = entry?.photo_transform || {};
    const scale = Math.max(1, Number(t.scale) || 1);
    const cover = Math.max(frame.w / photo.naturalWidth, frame.h / photo.naturalHeight) * scale;
    const dw = photo.naturalWidth * cover;
    const dh = photo.naturalHeight * cover;
    const dx = frame.x + (frame.w - dw) / 2 + (Number(t.x) || 0) * frame.w;
    const dy = frame.y + (frame.h - dh) / 2 + (Number(t.y) || 0) * frame.h;
    ctx.drawImage(photo, dx, dy, dw, dh);
  } else {
    ctx.fillStyle = "#eeeeea";
    ctx.fillRect(frame.x, frame.y, frame.w, frame.h);
    ctx.fillStyle = "#a0a39d";
    ctx.font = `${H * 0.03}px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("照片", frame.x + frame.w / 2, frame.y + frame.h / 2);
  }
  ctx.restore();

  // 名字
  ctx.fillStyle = L.name.color;
  ctx.textAlign = L.name.align || "center";
  ctx.textBaseline = "middle";
  ctx.font = `700 ${L.name.size * H}px ${FONT}`;
  ctx.fillText(entry?.student_name || "", L.name.x * W, L.name.y * H);

  // 評語：放不下就自動縮小
  const box = { x: L.comment.x * W, y: L.comment.y * H, w: L.comment.w * W, h: L.comment.h * H };
  let size = L.comment.size * H;
  let lines = [];
  for (let i = 0; i < 30; i += 1) {
    ctx.font = `${size}px ${FONT}`;
    lines = wrapLines(ctx, entry?.comment || "", box.w);
    if (lines.length * size * 1.55 <= box.h || size < H * 0.012) break;
    size *= 0.92;
  }
  ctx.fillStyle = L.comment.color;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  lines.forEach((line, index) => {
    ctx.fillText(line, box.x, box.y + index * size * 1.55);
  });

  // 日期
  if (dateText) {
    ctx.fillStyle = L.date.color;
    ctx.textAlign = L.date.align || "center";
    ctx.textBaseline = "middle";
    ctx.font = `${L.date.size * H}px ${FONT}`;
    ctx.fillText(dateText, L.date.x * W, L.date.y * H);
  }

  return { W, H, frame: { x: L.photo.x, y: L.photo.y, w: L.photo.w, h: L.photo.h } };
}

/** 上傳前把照片縮小成 JPEG（最長邊 1600px） */
export async function shrinkImageFile(file, maxSide = 1600) {
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    const ratio = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.naturalWidth * ratio);
    canvas.height = Math.round(image.naturalHeight * ratio);
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
  } finally {
    URL.revokeObjectURL(url);
  }
}
