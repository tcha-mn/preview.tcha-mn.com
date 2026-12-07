#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const SANITY_PROJECT_ID = process.env.SANITY_PROJECT_ID || 'fzxx7ejh';
const SANITY_DATASET = process.env.SANITY_DATASET || 'production';
const SANITY_API_VERSION = process.env.SANITY_API_VERSION || '2024-05-07';
const SANITY_API_TOKEN = process.env.SANITY_API_TOKEN?.trim();

const BASELINE_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../src/data/approved-classes-baseline.json'
);

const PUBLISHED_CLASSES_QUERY = `*[
  _type == "class" &&
  is_cancelled != true
] | order(semester->name asc, title asc, _id asc) {
  _id,
  title,
  "semester": semester->name,
  price,
  no_early_registration_discount,
  early_registration_discount,
  "classTimes": class_times,
  "dates": coalesce(dates, semester->.dates)
}`;

const TIME_PATTERN = /^\s*(1[012]|[1-9]):([0-5][0-9])\s*(am|pm)\s*$/i;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function parseArgs(argv) {
  const options = { write: false };
  for (const arg of argv) {
    if (arg === '--write') {
      options.write = true;
      continue;
    }
    if (arg === '--dry-run') {
      options.write = false;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}. Supported flags: --dry-run, --write`);
  }
  return options;
}

function parseTimeToMinutes(timeStr) {
  if (!timeStr) return null;
  const match = timeStr.match(TIME_PATTERN);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const meridiem = match[3].toLowerCase();
  if (meridiem === 'am') {
    if (hours === 12) hours = 0;
  } else if (hours !== 12) {
    hours += 12;
  }
  return hours * 60 + minutes;
}

function parseIsoDateUtc(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return dt;
}

function formatIsoDateUtc(dt) {
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function deriveInstructionalMinutes(cls) {
  const startMin = parseTimeToMinutes(cls.classTimes?.start);
  const endMin = parseTimeToMinutes(cls.classTimes?.end);
  const duration = startMin !== null && endMin !== null && endMin > startMin ? endMin - startMin : null;
  if (duration === null) return null;

  const series = cls.dates;
  if (!series || series.frequency === 'custom' || series.custom_recurring) return null;
  if (series.frequency === 'once') {
    return series.start && parseIsoDateUtc(series.start) ? duration : null;
  }
  if (!series.start || !series.end) return null;
  const start = parseIsoDateUtc(series.start);
  const end = parseIsoDateUtc(series.end);
  if (!start || !end || end < start) return null;

  if (series.frequency === 'weekly' || !series.frequency) {
    const targetDayIndex = series.day_of_week ? WEEKDAYS.indexOf(series.day_of_week) : start.getUTCDay();
    if (targetDayIndex < 0) return null;
    const breakSet = new Set((series.breaks ?? []).filter(Boolean));
    let count = 0;
    const cursor = new Date(start.getTime());
    while (cursor <= end) {
      if (cursor.getUTCDay() === targetDayIndex && !breakSet.has(formatIsoDateUtc(cursor))) {
        count += 1;
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return count > 0 ? count * duration : null;
  }

  return null;
}

async function fetchPublishedClasses() {
  const url = new URL(`https://${SANITY_PROJECT_ID}.api.sanity.io/v${SANITY_API_VERSION}/data/query/${SANITY_DATASET}`);
  url.searchParams.set('query', PUBLISHED_CLASSES_QUERY);
  url.searchParams.set('perspective', 'published');

  const response = await fetch(url, {
    headers: SANITY_API_TOKEN ? { Authorization: `Bearer ${SANITY_API_TOKEN}` } : undefined,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const details =
      payload?.error?.description || payload?.error || payload?.message || `${response.status} ${response.statusText}`;
    throw new Error(`Sanity query failed: ${details}`);
  }
  if (!Array.isArray(payload?.result)) {
    throw new TypeError('Sanity query returned an unexpected result.');
  }
  return payload.result;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const classes = await fetchPublishedClasses();
  const generatedAt = new Date().toISOString();

  const entries = {};
  for (const cls of classes) {
    const noDiscount = Boolean(cls.no_early_registration_discount);
    const discount = noDiscount
      ? 0
      : typeof cls.early_registration_discount === 'number' && Number.isFinite(cls.early_registration_discount)
        ? cls.early_registration_discount
        : 10;

    entries[cls._id] = {
      title: cls.title,
      semester: cls.semester ?? null,
      price: cls.price,
      no_early_registration_discount: noDiscount,
      early_registration_discount: discount,
      instructional_minutes: deriveInstructionalMinutes(cls),
      class_times: cls.classTimes ? { start: cls.classTimes.start ?? null, end: cls.classTimes.end ?? null } : null,
      dates_summary: cls.dates?.start && cls.dates?.end ? `${cls.dates.start}..${cls.dates.end}` : null,
      baselined_at: generatedAt,
    };
  }

  const output = {
    schemaVersion: 1,
    description:
      'Explicit migration baseline of pre-portal published classes. Refresh with `npm run baseline:classes -- --write` without fabricating board approvals.',
    generatedAt,
    classes: entries,
  };

  console.log(
    `Inventoried ${classes.length} published class${classes.length === 1 ? '' : 'es'} from ${SANITY_PROJECT_ID}/${SANITY_DATASET}.`
  );

  if (!options.write) {
    console.log('Dry run complete. Re-run with --write to update src/data/approved-classes-baseline.json.');
    return;
  }

  fs.mkdirSync(path.dirname(BASELINE_PATH), { recursive: true });
  fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
  console.log(`Wrote migration baseline to ${BASELINE_PATH}.`);
}

await main();
