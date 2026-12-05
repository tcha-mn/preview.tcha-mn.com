import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DateTime } from 'luxon';
import {
  buildScheduleModel,
  classifyGradeBand,
  generateBlockSchedulePdf,
  parseTimeToMinutes,
  type ScheduleClass,
  type ScheduleSemester,
} from '../src/utils/blockSchedulePdf.ts';

const d = (iso: string) => DateTime.fromISO(iso, { zone: 'America/Chicago' });

function makeSemester(overrides?: Partial<ScheduleSemester>): ScheduleSemester {
  return {
    name: 'Fall 2026',
    dates: {
      start: d('2026-08-26'),
      end: d('2026-12-02'),
      breaks: [d('2026-11-25')],
    },
    ...overrides,
  };
}

function makeClass(overrides: Partial<ScheduleClass> & Pick<ScheduleClass, 'title' | 'class_type'>): ScheduleClass {
  return {
    instructors: [{ name: 'Instructor A' }],
    classTimes: { start: '9:00am', end: '10:00am' },
    grades: { min: '3rd', max: '6th' },
    dates: {
      start: d('2026-08-26'),
      end: d('2026-12-02'),
    },
    ...overrides,
  };
}

test('parseTimeToMinutes parses 12-hour times accurately', () => {
  assert.equal(parseTimeToMinutes('9:00am'), 540);
  assert.equal(parseTimeToMinutes('12:00pm'), 720);
  assert.equal(parseTimeToMinutes('12:30pm'), 750);
  assert.equal(parseTimeToMinutes('4:00pm'), 960);
  assert.equal(parseTimeToMinutes('12:00am'), 0);
  assert.equal(parseTimeToMinutes('invalid'), null);
});

test('classifyGradeBand maps grade ranges to expected bands', () => {
  assert.equal(classifyGradeBand({ min: 'Pre-K', max: '1st' }), 'prek');
  assert.equal(classifyGradeBand({ min: 'K', max: '2nd' }), 'earlyElem');
  assert.equal(classifyGradeBand({ min: '2nd', max: '6th' }), 'upperElem');
  assert.equal(classifyGradeBand({ min: '7th', max: '12th' }), 'secondary');
});

test('buildScheduleModel inserts breaks only for true gaps and avoids false breaks on mixed end times', () => {
  const semester = makeSemester();
  const classes: ScheduleClass[] = [
    makeClass({ title: 'Morning', class_type: 'Choir', classTimes: { start: '10:00am', end: '11:00am' } }),
    makeClass({ title: 'Midday', class_type: 'Dance', classTimes: { start: '11:15am', end: '12:15pm' } }),
    makeClass({ title: 'Lunch After', class_type: 'Choir', classTimes: { start: '12:30pm', end: '1:30pm' } }),
    makeClass({ title: 'Short Ensemble 1', class_type: 'Choir', classTimes: { start: '1:45pm', end: '2:30pm' } }),
    makeClass({ title: 'Short Ensemble 2', class_type: 'Choir', classTimes: { start: '1:45pm', end: '2:30pm' } }),
    makeClass({ title: 'Full Hour Dance', class_type: 'Dance', classTimes: { start: '1:45pm', end: '2:45pm' } }),
    makeClass({ title: 'Late Choir', class_type: 'Choir', classTimes: { start: '2:45pm', end: '4:00pm' } }),
  ];

  const model = buildScheduleModel(semester, classes);
  const breaks = model.rows.filter((r) => r.type === 'break');
  assert.deepEqual(
    breaks.map((b) => ({ label: b.label, title: b.title })),
    [
      { label: '11-11:15', title: 'Break' },
      { label: '12:15-12:30', title: 'Lunch Break' },
      { label: '1:30-1:45', title: 'Break' },
    ]
  );
  assert.equal(model.latestEndMin, 16 * 60);
});

test('buildScheduleModel groups identical custom date ranges onto a shared footnote marker', () => {
  const semester = makeSemester({
    name: 'Spring 2027',
    dates: { start: d('2027-01-20'), end: d('2027-04-28'), breaks: [d('2027-03-24')] },
  });
  const session1Dates = { start: d('2027-01-20'), end: d('2027-02-24') };
  const session2Dates = { start: d('2027-03-03'), end: d('2027-04-28') };
  const classes: ScheduleClass[] = [
    makeClass({
      title: 'Mini 1',
      class_type: 'Drama',
      classTimes: { start: '9:00am', end: '10:00am' },
      dates: session1Dates,
    }),
    makeClass({
      title: 'Mini 2',
      class_type: 'Drama',
      classTimes: { start: '10:00am', end: '11:00am' },
      dates: session1Dates,
    }),
    makeClass({
      title: 'Mini 3',
      class_type: 'Drama',
      classTimes: { start: '9:00am', end: '10:00am' },
      dates: session2Dates,
    }),
    makeClass({
      title: 'Full Semester Choir',
      class_type: 'Choir',
      classTimes: { start: '10:00am', end: '11:00am' },
      dates: { start: d('2027-01-20'), end: d('2027-04-28') },
    }),
  ];

  const model = buildScheduleModel(semester, classes);
  assert.deepEqual(model.footnotes, ['• Short session: Jan 20–Feb 24 (6 weeks)', '• Mini 3: Mar 3–Apr 28 (8 weeks)']);
  const dramaClasses = model.rows
    .filter((r) => r.type === 'block')
    .flatMap((r) => r.grid.Drama ?? [])
    .filter((c) => c !== null);
  assert.deepEqual(
    dramaClasses.map((c) => c.customDateLabel),
    ['Jan 20–Feb 24', 'Mar 3–Apr 28', 'Jan 20–Feb 24']
  );
});

test('generateBlockSchedulePdf renders a valid PDF buffer', async () => {
  const semester = makeSemester();
  const classes: ScheduleClass[] = [
    makeClass({
      title: 'Music Explorers',
      class_type: 'Choir',
      instructors: [{ name: 'Dylan Sauder' }],
      classTimes: { start: '9:00am', end: '9:45am' },
      grades: { min: 'K', max: '1st' },
    }),
    makeClass({
      title: 'Music Theory',
      class_type: 'Choir',
      instructors: [{ name: 'Sarah Phillips' }],
      classTimes: { start: '1:45pm', end: '2:45pm' },
      grades: { min: '7th', max: '12th' },
      dates: { start: d('2026-08-26'), end: d('2026-09-30') },
    }),
  ];

  const pdf = await generateBlockSchedulePdf(semester, classes);
  assert.ok(Buffer.isBuffer(pdf));
  assert.ok(pdf.length > 1000);
  assert.equal(pdf.subarray(0, 5).toString('ascii'), '%PDF-');
});
