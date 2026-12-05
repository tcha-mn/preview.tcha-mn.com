import type { DateTime } from 'luxon';
import PDFDocument from 'pdfkit';
import type { ClassType } from '~/queries/ClassType';

export interface ScheduleSemester {
  name: string;
  dates: {
    start: DateTime;
    end: DateTime;
    breaks?: DateTime[];
  };
}

export interface ScheduleClass {
  title: string;
  class_type: ClassType;
  instructors: Array<{ name: string }>;
  classTimes?: { start?: string; end?: string };
  grades: { min?: string; max?: string };
  dates: {
    start: DateTime;
    end: DateTime;
    breaks?: DateTime[];
  };
  moreInfoLink?: string;
}

export type GradeBand = 'prek' | 'earlyElem' | 'upperElem' | 'secondary';

export interface ScheduledClassItem extends ScheduleClass {
  startMin: number;
  endMin: number;
  band: GradeBand;
  footnoteMarker?: string;
  customDateLabel?: string;
}

export interface ScheduleBlockRow {
  type: 'block';
  startMin: number;
  endMin: number;
  maxEndMin: number;
  label: string;
  classes: ScheduledClassItem[];
  grid: Partial<Record<ClassType, Array<ScheduledClassItem | null>>>;
}

export interface ScheduleBreakRow {
  type: 'break';
  startMin: number;
  endMin: number;
  label: string;
  title: string;
}

export type ScheduleRow = ScheduleBlockRow | ScheduleBreakRow;

export interface ScheduleModel {
  semester: ScheduleSemester;
  categories: ClassType[];
  colCounts: Partial<Record<ClassType, number>>;
  rows: ScheduleRow[];
  footnotes: string[];
  latestEndMin: number;
}

const CATEGORY_ORDER: ClassType[] = ['Dance', 'Choir', 'Drama', 'Juggling'];

export const CATEGORY_LABELS: Record<ClassType, string> = {
  Dance: 'Dance Classes',
  Choir: 'Music Classes & Choirs',
  Drama: 'Drama & Theatre Classes',
  Juggling: 'Juggling Classes',
};

export const GRADE_BAND_META: Record<GradeBand, { label: string; bg: string }> = {
  prek: { label: 'PreK-1st grade', bg: '#FCE5CD' },
  earlyElem: { label: 'Early Elementary', bg: '#D9EAD3' },
  upperElem: { label: 'Upper Elementary', bg: '#D9D2E9' },
  secondary: { label: 'Middle/High School', bg: '#C9DAF8' },
};

const COLORS = {
  headerBg: '#D9D9D9',
  breakBg: '#D9D9D9',
  border: '#333333',
  text: '#111111',
  muted: '#333333',
  bands: GRADE_BAND_META,
};

const GRADE_ORDER: Record<string, number> = {
  'pre-k': -1,
  prek: -1,
  k: 0,
  '1st': 1,
  '2nd': 2,
  '3rd': 3,
  '4th': 4,
  '5th': 5,
  '6th': 6,
  '7th': 7,
  '8th': 8,
  '9th': 9,
  '10th': 10,
  '11th': 11,
  '12th': 12,
};

function gradeNum(grade?: string): number {
  if (!grade) return 0;
  const key = grade.trim().toLowerCase();
  if (key in GRADE_ORDER) return GRADE_ORDER[key];
  const parsed = Number.parseInt(key, 10);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function classifyGradeBand(grades?: { min?: string; max?: string }): GradeBand {
  const minG = gradeNum(grades?.min);
  const maxG = gradeNum(grades?.max);
  if (minG >= 7) return 'secondary';
  if (maxG <= 1) return 'prek';
  if (maxG <= 3) return 'earlyElem';
  return 'upperElem';
}

export function parseTimeToMinutes(str?: string): number | null {
  if (!str) return null;
  const match = str.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i);
  if (!match) return null;
  let hours = Number.parseInt(match[1], 10);
  const minutes = match[2] ? Number.parseInt(match[2], 10) : 0;
  const meridiem = match[3].toLowerCase();
  if (meridiem === 'pm' && hours !== 12) hours += 12;
  if (meridiem === 'am' && hours === 12) hours = 0;
  return hours * 60 + minutes;
}

function formatTimeCompact(minutes: number, includeMeridiem = true): string {
  const h24 = Math.floor(minutes / 60);
  const min = minutes % 60;
  const meridiem = h24 >= 12 ? 'pm' : 'am';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const minStr = min === 0 ? '' : `:${String(min).padStart(2, '0')}`;
  return `${h12}${minStr}${includeMeridiem ? meridiem : ''}`;
}

export function formatTimeWithMinutes(minutes: number, includeMeridiem = false): string {
  const h24 = Math.floor(minutes / 60);
  const min = minutes % 60;
  const meridiem = h24 >= 12 ? 'pm' : 'am';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(min).padStart(2, '0')}${includeMeridiem ? meridiem : ''}`;
}

function formatTimeRangeCompact(startMin: number, endMin: number): string {
  return `${formatTimeCompact(startMin, false)}-${formatTimeCompact(endMin, true)}`;
}

export function formatDateShort(date: DateTime, includeYear = false): string {
  return date.toFormat(includeYear ? 'LLL d, yyyy' : 'LLL d');
}

export function formatClassDetail(cls: ScheduledClassItem, row: ScheduleBlockRow): string {
  const gradesText = cls.grades.min && cls.grades.max ? `${cls.grades.min}-${cls.grades.max}` : '';
  const isNonStandardTime = cls.startMin !== row.startMin || cls.endMin !== row.endMin;
  const timePrefix = isNonStandardTime
    ? `${formatTimeWithMinutes(cls.startMin)}-${formatTimeWithMinutes(cls.endMin)}, `
    : '';
  return `${timePrefix}${gradesText}`;
}

function weeksInclusive(start: DateTime, end: DateTime, breaks: DateTime[] = []): number {
  const startDay = start.startOf('day');
  const endDay = end.startOf('day');
  const diffDays = endDay.diff(startDay, 'days').days;
  const totalWeeks = Math.round(diffDays / 7) + 1;
  const uniqueBreaksInRange = new Set(
    breaks
      .map((b) => b.startOf('day'))
      .filter((b) => b >= startDay && b <= endDay)
      .map((b) => b.toISODate())
  );
  return Math.max(1, totalWeeks - uniqueBreaksInRange.size);
}

export function buildScheduleModel(semester: ScheduleSemester, rawClasses: ScheduleClass[]): ScheduleModel {
  const classes: ScheduledClassItem[] = [];
  for (const cls of rawClasses) {
    const startMin = parseTimeToMinutes(cls.classTimes?.start);
    const endMin = parseTimeToMinutes(cls.classTimes?.end);
    if (startMin === null || endMin === null) continue;
    classes.push({
      ...cls,
      startMin,
      endMin,
      band: classifyGradeBand(cls.grades),
    });
  }

  const categories = CATEGORY_ORDER.filter((cat) => classes.some((c) => c.class_type === cat));
  const startTimes = [...new Set(classes.map((c) => c.startMin))].sort((a, b) => a - b);

  const blocks: ScheduleBlockRow[] = startTimes.map((startMin, idx) => {
    const blockClasses = classes.filter((c) => c.startMin === startMin);
    const maxEndMin = Math.max(...blockClasses.map((c) => c.endMin));
    const nextStartMin = idx < startTimes.length - 1 ? startTimes[idx + 1] : null;
    let stdEndMin = Math.min(startMin + 60, maxEndMin);
    if (nextStartMin !== null && nextStartMin < stdEndMin) {
      stdEndMin = nextStartMin;
    }
    return {
      type: 'block',
      startMin,
      endMin: stdEndMin,
      maxEndMin,
      label: formatTimeRangeCompact(startMin, stdEndMin),
      classes: blockClasses,
      grid: {},
    };
  });

  const colCounts: Partial<Record<ClassType, number>> = {};
  for (const cat of categories) {
    let maxConcurrent = 1;
    for (const block of blocks) {
      const count = block.classes.filter((c) => c.class_type === cat).length;
      if (count > maxConcurrent) maxConcurrent = count;
    }
    colCounts[cat] = maxConcurrent;
  }

  // Assign each class to a sub-column within its category, preferring instructor column affinity
  const instructorCol: Record<string, number> = {};
  for (const block of blocks) {
    for (const cat of categories) {
      const slots: Array<ScheduledClassItem | null> = new Array(colCounts[cat] ?? 1).fill(null);
      const catClasses = block.classes
        .filter((c) => c.class_type === cat)
        .sort((a, b) => {
          const aInst = a.instructors[0]?.name ?? '';
          const bInst = b.instructors[0]?.name ?? '';
          const aPref = instructorCol[`${cat}:${aInst}`] ?? 99;
          const bPref = instructorCol[`${cat}:${bInst}`] ?? 99;
          if (aPref !== bPref) return aPref - bPref;
          return gradeNum(a.grades?.min) - gradeNum(b.grades?.min);
        });

      const unplaced: ScheduledClassItem[] = [];
      for (const cls of catClasses) {
        const inst = cls.instructors[0]?.name ?? '';
        const pref = instructorCol[`${cat}:${inst}`];
        if (pref !== undefined && slots[pref] === null) {
          slots[pref] = cls;
        } else {
          unplaced.push(cls);
        }
      }

      for (const cls of unplaced) {
        const emptyIdx = slots.indexOf(null);
        if (emptyIdx !== -1) {
          slots[emptyIdx] = cls;
          const inst = cls.instructors[0]?.name ?? '';
          if (inst && instructorCol[`${cat}:${inst}`] === undefined) {
            instructorCol[`${cat}:${inst}`] = emptyIdx;
          }
        }
      }

      block.grid[cat] = slots;
    }
  }

  // Insert break rows between blocks where no class runs across the gap
  const rows: ScheduleRow[] = [];
  for (let i = 0; i < blocks.length; i++) {
    rows.push(blocks[i]);
    if (i < blocks.length - 1) {
      const gapStart = blocks[i].maxEndMin;
      const gapEnd = blocks[i + 1].startMin;
      if (gapEnd > gapStart) {
        const isLunch = gapStart >= 11 * 60 + 45 && gapStart <= 13 * 60;
        rows.push({
          type: 'break',
          startMin: gapStart,
          endMin: gapEnd,
          label: `${formatTimeCompact(gapStart, false)}-${formatTimeCompact(gapEnd, false)}`,
          title: isLunch ? 'Lunch Break' : 'Break',
        });
      }
    }
  }

  // Footnotes for classes whose dates differ from the semester dates (group identical ranges)
  const footnoteGroups = new Map<string, { start: DateTime; end: DateTime; classes: ScheduledClassItem[] }>();
  for (const cls of classes) {
    const differs =
      !cls.dates.start.hasSame(semester.dates.start, 'day') || !cls.dates.end.hasSame(semester.dates.end, 'day');
    if (differs) {
      const key = `${cls.dates.start.toISODate()}|${cls.dates.end.toISODate()}`;
      const existing = footnoteGroups.get(key);
      if (existing) {
        existing.classes.push(cls);
      } else {
        footnoteGroups.set(key, { start: cls.dates.start, end: cls.dates.end, classes: [cls] });
      }
    }
  }

  const footnotes: string[] = [];
  for (const group of footnoteGroups.values()) {
    const shortRange = group.start.hasSame(group.end, 'day')
      ? formatDateShort(group.start)
      : `${formatDateShort(group.start)}–${formatDateShort(group.end)}`;
    for (const cls of group.classes) {
      cls.customDateLabel = shortRange;
    }
    const groupBreaks = [...(semester.dates.breaks ?? []), ...group.classes.flatMap((cls) => cls.dates.breaks ?? [])];
    const weeks = weeksInclusive(group.start, group.end, groupBreaks);
    const prefix = group.classes.length === 1 ? `${group.classes[0].title}: ` : 'Short session: ';
    const range = group.start.hasSame(group.end, 'day') ? shortRange : `${shortRange} (${weeks} weeks)`;
    footnotes.push(`• ${prefix}${range}`);
  }

  const latestEndMin = classes.length > 0 ? Math.max(...classes.map((c) => c.endMin)) : 16 * 60;

  return {
    semester,
    categories,
    colCounts,
    rows,
    footnotes,
    latestEndMin,
  };
}

function drawCellBox(doc: PDFKit.PDFDocument, x: number, y: number, w: number, h: number): void {
  doc.save().lineWidth(0.75).strokeColor(COLORS.border).rect(x, y, w, h).stroke().restore();
}

export function renderBlockSchedulePdf(model: ScheduleModel): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'LETTER',
      layout: 'landscape',
      margin: 0,
      info: {
        Title: `${model.semester.name} Class Schedule — Twin Cities Homeschoolers for the Arts`,
        Author: 'Twin Cities Homeschoolers for the Arts',
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageW = 792;
    const pageH = 612;
    const marginX = 28;
    const marginTop = 22;
    const marginBottom = 24;
    const tableW = pageW - marginX * 2;

    // Title
    doc
      .font('Helvetica-Bold')
      .fontSize(16)
      .fillColor(COLORS.text)
      .text('Twin Cities Homeschoolers for the Arts', marginX, marginTop, {
        width: tableW,
        align: 'center',
      });

    const tableTop = marginTop + 26;
    const timeColW = 92;
    const totalSubCols = Math.max(
      1,
      model.categories.reduce((sum, cat) => sum + (model.colCounts[cat] ?? 1), 0)
    );
    const subColW = (tableW - timeColW) / totalSubCols;

    const headerH = 22;
    const breakH = 17;
    const closingH = 17;
    const footerH = 82;
    const numBlocks = Math.max(1, model.rows.filter((r) => r.type === 'block').length);
    const numBreaks = model.rows.filter((r) => r.type === 'break').length;
    const availableForBlocks = pageH - tableTop - marginBottom - headerH - numBreaks * breakH - closingH - footerH;
    const blockH = Math.min(62, Math.max(36, Math.floor(availableForBlocks / numBlocks)));

    let y = tableTop;

    // --- HEADER ROW ---
    doc.save().rect(marginX, y, tableW, headerH).fill(COLORS.headerBg).restore();
    drawCellBox(doc, marginX, y, timeColW, headerH);
    doc
      .font('Helvetica-Bold')
      .fontSize(10.5)
      .fillColor(COLORS.text)
      .text(model.semester.name, marginX + 4, y + 6, { width: timeColW - 8, align: 'center' });

    let x = marginX + timeColW;
    for (const cat of model.categories) {
      const catW = (model.colCounts[cat] ?? 1) * subColW;
      drawCellBox(doc, x, y, catW, headerH);
      doc
        .font('Helvetica-Bold')
        .fontSize(10.5)
        .fillColor(COLORS.text)
        .text(CATEGORY_LABELS[cat] ?? cat, x + 4, y + 6, { width: catW - 8, align: 'center' });
      x += catW;
    }
    y += headerH;

    // --- BODY ROWS ---
    for (const row of model.rows) {
      if (row.type === 'break') {
        doc.save().rect(marginX, y, tableW, breakH).fill(COLORS.breakBg).restore();
        drawCellBox(doc, marginX, y, tableW, breakH);

        doc
          .font('Helvetica-Bold')
          .fontSize(9)
          .fillColor(COLORS.text)
          .text(row.label, marginX + 4, y + 4, { width: timeColW - 8, align: 'center' });

        doc
          .font('Helvetica-BoldOblique')
          .fontSize(9)
          .fillColor(COLORS.text)
          .text(row.title, marginX + timeColW + 6, y + 4, { width: tableW - timeColW - 12, align: 'left' });

        y += breakH;
      } else {
        drawCellBox(doc, marginX, y, timeColW, blockH);
        doc
          .font('Helvetica')
          .fontSize(9.5)
          .fillColor(COLORS.text)
          .text(row.label, marginX + 4, y + blockH - 16, { width: timeColW - 8, align: 'center' });

        let cx = marginX + timeColW;
        for (const cat of model.categories) {
          const slots = row.grid[cat] ?? [];
          for (const cls of slots) {
            if (cls) {
              const bandBg = COLORS.bands[cls.band]?.bg ?? '#FFFFFF';
              doc.save().rect(cx, y, subColW, blockH).fill(bandBg).restore();
            }
            drawCellBox(doc, cx, y, subColW, blockH);

            if (cls) {
              const padX = 5;
              const innerW = subColW - padX * 2;
              const titleText = cls.title;
              const instructorText = cls.instructors.length > 0 ? cls.instructors.map((i) => i.name).join(', ') : 'TBA';
              const detailText = formatClassDetail(cls, row);

              doc.font('Helvetica-Bold').fontSize(9);
              const titleH = doc.heightOfString(titleText, { width: innerW, align: 'center' });
              const isCompactBadge = Boolean(cls.customDateLabel) && titleH > 14;
              const instH = isCompactBadge ? 9.5 : 10;
              const detailH = isCompactBadge ? 9.5 : 10;
              const badgeH = cls.customDateLabel ? (isCompactBadge ? 11 : 12) : 0;
              const gap = cls.customDateLabel ? (isCompactBadge ? 1.5 : 3) : titleH > 14 ? 3 : 6;
              const totalTextH = titleH + gap + instH + gap + detailH + (cls.customDateLabel ? gap + badgeH : 0);
              const startY = y + Math.max(2.5, (blockH - totalTextH) / 2);

              doc
                .font('Helvetica-Bold')
                .fontSize(9)
                .fillColor(COLORS.text)
                .text(titleText, cx + padX, startY, { width: innerW, align: 'center' });

              doc
                .font('Helvetica-Oblique')
                .fontSize(8.5)
                .fillColor(COLORS.muted)
                .text(instructorText, cx + padX, startY + titleH + gap, { width: innerW, align: 'center' });

              doc
                .font('Helvetica')
                .fontSize(8.5)
                .fillColor(COLORS.text)
                .text(detailText, cx + padX, startY + titleH + gap + instH + gap, {
                  width: innerW,
                  align: 'center',
                });

              if (cls.customDateLabel) {
                doc.font('Helvetica-Bold').fontSize(7.5);
                const labelW = Math.min(innerW, doc.widthOfString(cls.customDateLabel) + 10);
                const pillX = cx + (subColW - labelW) / 2;
                const pillY = startY + titleH + gap + instH + gap + detailH + gap;
                doc.save().roundedRect(pillX, pillY, labelW, badgeH, 5).fillAndStroke('#FFFFFF', '#666666').restore();
                doc
                  .font('Helvetica-Bold')
                  .fontSize(7.5)
                  .fillColor(COLORS.text)
                  .text(cls.customDateLabel, pillX, pillY + 2, { width: labelW, align: 'center' });
              }
            }
            cx += subColW;
          }
        }
        y += blockH;
      }
    }

    // --- CLOSING NOTE ROW ---
    doc.save().rect(marginX, y, tableW, closingH).fill(COLORS.breakBg).restore();
    drawCellBox(doc, marginX, y, tableW, closingH);
    doc
      .font('Helvetica-Bold')
      .fontSize(9)
      .fillColor(COLORS.text)
      .text(`Out of the Building by ${formatTimeWithMinutes(model.latestEndMin, true)}`, marginX + 8, y + 4, {
        width: tableW - 16,
        align: 'left',
      });
    y += closingH;

    // --- FOOTER ROW (KEY, DATES, FOOTNOTES) ---
    drawCellBox(doc, marginX, y, tableW, footerH);
    drawCellBox(doc, marginX, y, timeColW, footerH);

    // KEY column
    const keyX = marginX + timeColW;
    const keyColW = Math.max(115, subColW);
    const keyRows = [
      { label: 'KEY', bg: '#FFFFFF', align: 'center' as const },
      { label: COLORS.bands.prek.label, bg: COLORS.bands.prek.bg, align: 'left' as const },
      { label: COLORS.bands.earlyElem.label, bg: COLORS.bands.earlyElem.bg, align: 'left' as const },
      { label: COLORS.bands.upperElem.label, bg: COLORS.bands.upperElem.bg, align: 'left' as const },
      { label: COLORS.bands.secondary.label, bg: COLORS.bands.secondary.bg, align: 'left' as const },
    ];
    const keyRowH = footerH / keyRows.length;
    keyRows.forEach((kr, idx) => {
      const ky = y + idx * keyRowH;
      doc.save().rect(keyX, ky, keyColW, keyRowH).fill(kr.bg).restore();
      drawCellBox(doc, keyX, ky, keyColW, keyRowH);
      doc
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .fillColor(COLORS.text)
        .text(kr.label, keyX + 5, ky + 4, { width: keyColW - 10, align: kr.align });
    });

    // Semester Dates column
    const datesX = keyX + keyColW;
    const datesColW = Math.max(130, subColW);
    drawCellBox(doc, datesX, y, datesColW, footerH);
    const semDates = model.semester.dates;
    const dateRangeStr = `${formatDateShort(semDates.start)}–${formatDateShort(semDates.end, true)}`;
    const breaks = semDates.breaks ?? [];
    const breaksStr = breaks.length > 0 ? `No class: ${breaks.map((d) => formatDateShort(d)).join(', ')}` : '';

    doc
      .font('Helvetica-Bold')
      .fontSize(9)
      .fillColor(COLORS.text)
      .text(`${model.semester.name} Dates`, datesX + 5, y + 10, { width: datesColW - 10, align: 'center' });
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor(COLORS.text)
      .text(dateRangeStr, datesX + 5, y + 26, { width: datesColW - 10, align: 'center' });
    if (breaksStr) {
      doc
        .font('Helvetica-Oblique')
        .fontSize(8.5)
        .fillColor(COLORS.muted)
        .text(breaksStr, datesX + 5, y + 44, { width: datesColW - 10, align: 'center' });
    }

    // Footnotes column
    const notesX = datesX + datesColW;
    const notesW = marginX + tableW - notesX;
    if (notesW > 20) {
      drawCellBox(doc, notesX, y, notesW, footerH);
      if (model.footnotes.length > 0) {
        doc
          .font('Helvetica')
          .fontSize(8.5)
          .fillColor(COLORS.text)
          .text(model.footnotes.join('\n'), notesX + 8, y + 10, { width: notesW - 16, align: 'left' });
      }
    }

    doc.end();
  });
}

export async function generateBlockSchedulePdf(semester: ScheduleSemester, classes: ScheduleClass[]): Promise<Buffer> {
  const model = buildScheduleModel(semester, classes);
  return renderBlockSchedulePdf(model);
}
