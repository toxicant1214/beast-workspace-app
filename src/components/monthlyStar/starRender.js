// 每月一星獎狀繪製（canvas）。版面位置都用 0~1 的比例，換底圖尺寸也能用。

// 預設位置對應「每月一星」獎狀底圖（A4 橫式）
export const DEFAULT_LAYOUT = {
  width: 3508,
  height: 2480,
  photo: { x: 0.0694, y: 0.297, w: 0.172, h: 0.2426, shape: "circle", radius: 0.12 },
  name: { x: 0.666, y: 0.433, size: 0.046, color: "#1f3563", align: "center" },
  comment: { x: 0.309, y: 0.499, w: 0.628, h: 0.217, size: 0.04, color: "#3a3a3a" },
  date: { x: 0.428, y: 0.777, size: 0.043, color: "#1f3563", align: "center" },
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

const NO_LINE_START = new Set("，。、！？；：」』）》〉…,.!?;:)".split(""));

function wrapLines(ctx, text, maxWidth) {
  const lines = [];
  String(text || "")
    .split("\n")
    .forEach((paragraph) => {
      let line = "";
      for (const char of paragraph) {
        const test = line + char;
        // 標點不放行首：寧可讓這一行稍微超出一點點
        if (ctx.measureText(test).width > maxWidth && line && !NO_LINE_START.has(char)) {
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
 * 芫荽字型是網路字型，只會下載用到的字。畫圖前先把要用的字載好，
 * 不然 canvas 會先用系統字型畫。
 */
export async function prepareFonts(texts) {
  if (typeof document === "undefined" || !document.fonts?.load) return;
  const sample = (texts || []).filter(Boolean).join("") || "每月一星";
  try {
    await Promise.all([
      document.fonts.load(`40px "Iansui"`, sample),
      document.fonts.load(`700 40px "Iansui"`, sample),
    ]);
  } catch {
    // 載不到就用備用字型
  }
}

export function certificateDateText(month) {
  const [y, m] = String(month).split("-");
  return `${y}.${m}`;
}

/**
 * 畫一張獎狀到 canvas
 * entry: { student_name, comment, photo_transform:{x,y,scale} }
 */
export function drawCertificate(canvas, { background, photo, layout, entry, dateText, guides = false }) {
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

  // 評語：在框內留邊距，找「放得下的最大字」（不超過設定的最大字級），整段上下置中
  const box = { x: L.comment.x * W, y: L.comment.y * H, w: L.comment.w * W, h: L.comment.h * H };
  // 左右、上下各留邊，避免字貼到框
  const padX = box.w * 0.06;
  const padY = box.h * 0.12;
  const inner = { x: box.x + padX, y: box.y + padY, w: box.w - padX * 2, h: box.h - padY * 2 };
  const LINE_HEIGHT = 1.5;
  const maxSize = L.comment.size * H;
  const minSize = H * 0.012;

  const fits = (fontSize) => {
    ctx.font = `${fontSize}px ${FONT}`;
    const wrapped = wrapLines(ctx, entry?.comment || "", inner.w * 0.97);
    const widest = Math.max(0, ...wrapped.map((line) => ctx.measureText(line).width));
    return {
      ok: wrapped.length * fontSize * LINE_HEIGHT <= inner.h && widest <= inner.w,
      lines: wrapped,
    };
  };

  let size = minSize;
  let lines = fits(minSize).lines;
  let low = minSize;
  let high = maxSize;
  if (fits(maxSize).ok) {
    size = maxSize;
    lines = fits(maxSize).lines;
  } else {
    for (let i = 0; i < 18; i += 1) {
      const mid = (low + high) / 2;
      const result = fits(mid);
      if (result.ok) {
        low = mid;
        size = mid;
        lines = result.lines;
      } else {
        high = mid;
      }
    }
  }

  ctx.font = `${size}px ${FONT}`;
  ctx.fillStyle = L.comment.color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const blockHeight = lines.length * size * LINE_HEIGHT;
  const firstY = inner.y + (inner.h - blockHeight) / 2 + (size * LINE_HEIGHT) / 2;
  lines.forEach((line, index) => {
    ctx.fillText(line, inner.x + inner.w / 2, firstY + index * size * LINE_HEIGHT);
  });

  // 日期
  if (dateText) {
    ctx.fillStyle = L.date.color;
    ctx.textAlign = L.date.align || "center";
    ctx.textBaseline = "middle";
    ctx.font = `${L.date.size * H}px ${FONT}`;
    ctx.fillText(dateText, L.date.x * W, L.date.y * H);
  }

  // 版型設定時畫出評語框範圍（紅色虛線），實際獎狀不會出現
  if (guides) {
    ctx.save();
    ctx.setLineDash([W * 0.008, W * 0.005]);
    ctx.lineWidth = Math.max(2, W * 0.0015);
    ctx.strokeStyle = "#e0453a";
    ctx.strokeRect(box.x, box.y, box.w, box.h);
    ctx.restore();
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
