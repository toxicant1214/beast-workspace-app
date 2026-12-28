"""遊覽車請款 Excel：照原本手打的月表格式（一週三列：日期／車趟／金額），有框線、自動換行。"""
import io
from datetime import date, timedelta

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side

THIN = Side(style="thin", color="999999")
BOX = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
HEAD_FILL = PatternFill("solid", fgColor="FCE9D2")
DATE_FILL = PatternFill("solid", fgColor="F7F3EC")
OFF_FILL = PatternFill("solid", fgColor="EEEEEE")
FONT = "微軟正黑體"
PERIODS = ["中午", "下午"]


def _md(key):
    return f"{int(key[5:7])}/{int(key[8:10])}"


def _trips_text(trips):
    parts = []
    for p in PERIODS:
        lst = [t for t in trips if (t.get("period") or "下午") == p]
        if not lst:
            continue
        by = []
        for t in lst:
            r = next((x for x in by if x[0] == t.get("route")), None)
            if r:
                r[1].append(t.get("vehicle") or "")
            else:
                by.append([t.get("route") or "", [t.get("vehicle") or ""]])
        parts.append("\n".join(f"{r}：{'＋'.join(v)}" for r, v in by))
    return "\n－\n".join(parts)


def build(month, days, taxis, prices):
    y, m = int(month[:4]), int(month[5:7])
    roc = (y if m >= 8 else y - 1) - 1911

    wb = Workbook()
    ws = wb.active
    ws.title = f"{roc}學年度{m}月"
    ws.sheet_view.showGridLines = False
    for col, w in zip("ABCDEFGH", [24, 24, 24, 24, 24, 14, 3, 22]):
        ws.column_dimensions[col].width = w

    def cell(r, c, v, size=12, bold=False, wrap=False, align="left", valign="center", fill=None, border=True, fmt=None, color=None):
        x = ws.cell(row=r, column=c, value=v)
        x.font = Font(name=FONT, size=size, bold=bold, color=color)
        x.alignment = Alignment(horizontal=align, vertical=valign, wrap_text=wrap)
        if border:
            x.border = BOX
        if fill:
            x.fill = fill
        if fmt:
            x.number_format = fmt
        return x

    # 標題
    ws.merge_cells("A1:F1")
    cell(1, 1, f"倍思   {roc}學年度 {m}月請款", size=18, bold=True, fill=HEAD_FILL)
    for c in range(2, 7):
        cell(1, c, None, fill=HEAD_FILL)
    ws.row_dimensions[1].height = 32
    for i, w in enumerate(["週一", "週二", "週三", "週四", "週五", "小計"]):
        cell(2, i + 1, w, size=13, bold=True, align="center", fill=HEAD_FILL)
    ws.row_dimensions[2].height = 24

    # 右邊：車型價格
    price_text = "安親-a校-b校-安親\n\n" + "\n".join(f"{k}：{v}" for k, v in prices.items())
    cell(1, 8, price_text, size=12, wrap=True, valign="top")
    ws.merge_cells(start_row=1, start_column=8, end_row=8, end_column=8)

    # 依週排
    weeks = []
    for d in sorted(days, key=lambda x: x["key"]):
        dt = date.fromisoformat(d["key"])
        monday = dt - timedelta(days=dt.weekday())
        if not weeks or weeks[-1][0] != monday:
            weeks.append((monday, [None] * 5))
        weeks[-1][1][min(4, dt.weekday())] = d

    row = 3
    sums = []
    for _, cells in weeks:
        r_date, r_trip, r_amt = row, row + 1, row + 2
        max_lines = 1
        for i, d in enumerate(cells):
            c = i + 1
            if not d:
                for rr in (r_date, r_trip, r_amt):
                    cell(rr, c, None)
                continue
            label = _md(d["key"])
            if d.get("note"):
                label += f"（{d['note']}）"
            cell(r_date, c, label, size=12, bold=True, fill=DATE_FILL)
            if d.get("off"):
                cell(r_trip, c, d["off"], size=12, align="center", fill=OFF_FILL, color="888888")
                cell(r_amt, c, None, fill=OFF_FILL)
            else:
                text = _trips_text(d.get("trips") or [])
                max_lines = max(max_lines, text.count("\n") + 1)
                cell(r_trip, c, text, size=10, wrap=True, valign="top")
                cell(r_amt, c, int(d.get("amount") or 0), size=14, align="right", fmt="#,##0")
        cell(r_date, 6, None, fill=DATE_FILL)
        cell(r_trip, 6, None)
        cell(r_amt, 6, f"=SUM(A{r_amt}:E{r_amt})", size=14, bold=True, align="right", fmt="#,##0")
        sums.append(f"F{r_amt}")
        ws.row_dimensions[r_date].height = 20
        ws.row_dimensions[r_trip].height = max(30, 15 * max_lines + 6)
        ws.row_dimensions[r_amt].height = 24
        row += 3

    # 總額與計程車費
    row += 1
    total_row = row
    cell(row, 5, f"{y}/{m:02d} 總額", size=14, bold=True, align="right", fill=HEAD_FILL)
    cell(row, 6, "=" + ("+".join(sums) if sums else "0"), size=14, bold=True, align="right", fill=HEAD_FILL, fmt="#,##0")
    ws.row_dimensions[row].height = 26
    for t in taxis:
        row += 1
        cell(row, 5, f"{_md(t['day'])} {t.get('reason') or '計程車'}", size=12, align="right")
        cell(row, 6, -int(t.get("amount") or 0), size=12, align="right", fmt="#,##0;[Red]-#,##0", color="C0392B")
    if taxis:
        row += 1
        cell(row, 5, "本月請款", size=15, bold=True, align="right", fill=HEAD_FILL)
        cell(row, 6, f"=SUM(F{total_row}:F{row - 1})", size=15, bold=True, align="right", fill=HEAD_FILL, fmt="#,##0")
        ws.row_dimensions[row].height = 28

    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue(), f"{roc}學年度{m}月_遊覽車請款.xlsx"
