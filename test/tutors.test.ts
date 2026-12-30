import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { ParsedClass } from '../src/queries/Classes.ts';
import type { Semester } from '../src/queries/Semester.ts';
import {
  attachCurrentClasses,
  buildTutorSlug,
  collectAvailableClassTypes,
  getInitials,
  normalizeRawTutors,
  PRIVATE_LESSONS,
  sortClassTypes,
} from '../src/utils/tutors.ts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('sortClassTypes keeps only Choir, Dance, and Drama in predictable order', () => {
  assert.deepEqual(sortClassTypes(['Theatre', PRIVATE_LESSONS, 'Drama', 'Choir', 'Drama', 'Dance', 'Juggling']), [
    'Choir',
    'Dance',
    'Drama',
  ]);
  assert.deepEqual(sortClassTypes([PRIVATE_LESSONS, 'Theatre']), []);
  assert.deepEqual(sortClassTypes(null), []);
});

test('buildTutorSlug generates URL-safe unique slugs', () => {
  const used = new Set<string>();
  assert.equal(buildTutorSlug('Michelle Rose', 'id-1', used), 'michelle-rose');
  assert.equal(buildTutorSlug('Michelle Rose', 'abc12345', used), 'michelle-rose-abc123');
  assert.equal(buildTutorSlug('Renée O’Connor', 'id-2', used), 'renee-o-connor');
});

test('normalizeRawTutors excludes Private-Lessons-only and Theatre-only instructors', () => {
  const tutors = normalizeRawTutors([
    {
      _id: 'private-only',
      name: 'Cori Leik',
      class_types: [PRIVATE_LESSONS],
      bio: [],
    },
    {
      _id: 'theatre-only',
      name: 'Lydia Thoreen',
      class_types: ['Theatre'],
      bio: [],
    },
    {
      _id: 'group-and-private',
      name: 'Michelle Rose',
      class_types: ['Drama', PRIVATE_LESSONS, 'Choir', 'Theatre'],
      bio: null,
    },
    {
      _id: 'no-types',
      name: 'Roger Smith',
      class_types: null,
      bio: [],
    },
  ]);

  assert.deepEqual(
    tutors.map((t) => ({
      _id: t._id,
      slug: t.slug,
      class_types: t.class_types,
      offersPrivateLessons: t.offersPrivateLessons,
      bioLen: t.bio.length,
    })),
    [
      {
        _id: 'group-and-private',
        slug: 'michelle-rose',
        class_types: ['Choir', 'Drama'],
        offersPrivateLessons: true,
        bioLen: 0,
      },
    ]
  );
});

test('attachCurrentClasses maps visible classes, tracks open registration, and orders by age then title', () => {
  const tutors = normalizeRawTutors([
    { _id: 't1', name: 'Dylan Sauder', class_types: ['Choir'] },
    { _id: 't2', name: 'Kira Smith', class_types: ['Drama'] },
  ]);

  const semester = { name: 'Spring 2027', isPopup: false } as Semester;
  const popup = { name: 'Pop-up', isPopup: true } as Semester;

  const makeClass = (
    id: string,
    title: string,
    instructorId: string,
    ages: { min: number; max: number },
    isOpenForRegistration = false,
    registrationLink?: string
  ): ParsedClass =>
    ({
      _id: id,
      title,
      class_type: 'Choir',
      ages,
      grades: { min: '3rd', max: '6th' },
      moreInfoLink: `/choir/#class-${id}`,
      isOpenForRegistration,
      registrationLink,
      instructors: [{ _id: instructorId }],
    }) as ParsedClass;

  const enriched = attachCurrentClasses(tutors, [
    {
      semester,
      classes: [
        makeClass('c3', 'Concordia', 't1', { min: 13, max: 18 }, true, 'https://example.com/register/c3'),
        makeClass('c2', 'Music Makers', 't1', { min: 5, max: 8 }, true, 'https://example.com/register/c2'),
        makeClass('c1', 'Cantabile', 't1', { min: 8, max: 12 }, false, 'https://example.com/register/c1'),
        makeClass('c4', 'Open Without Link', 't2', { min: 10, max: 14 }, true, undefined),
      ],
    },
    {
      semester: popup,
      classes: [makeClass('c1', 'Cantabile', 't1', { min: 8, max: 12 }, false, 'https://example.com/register/c1')],
    },
  ]);

  assert.deepEqual(
    enriched[0].currentClasses.map((c) => ({ title: c.title, open: c.isOpenForRegistration })),
    [
      { title: 'Music Makers', open: true },
      { title: 'Cantabile', open: false },
      { title: 'Concordia', open: true },
    ]
  );
  assert.equal(enriched[0].hasOpenRegistration, true);
  assert.equal(enriched[0].openRegistrationCount, 2);

  assert.equal(enriched[1].hasOpenRegistration, false);
  assert.equal(enriched[1].openRegistrationCount, 0);
});

test('collectAvailableClassTypes returns sorted unique Choir, Dance, and Drama types', () => {
  const tutors = normalizeRawTutors([
    { _id: 't1', name: 'A', class_types: ['Theatre', 'Drama'] },
    { _id: 't2', name: 'B', class_types: ['Choir', PRIVATE_LESSONS] },
  ]);

  assert.deepEqual(collectAvailableClassTypes(tutors), ['Choir', 'Drama']);
});

test('getInitials extracts initials safely', () => {
  assert.equal(getInitials('Chelsea Claiser'), 'CC');
  assert.equal(getInitials('Madonna'), 'MA');
  assert.equal(getInitials('   '), '?');
});

test('Tutors query filters to active Choir/Dance/Drama instructors and excludes internal portal fields', () => {
  const querySource = fs.readFileSync(path.join(REPO_ROOT, 'src/queries/Tutors.ts'), 'utf8');
  assert.match(querySource, /active != false/);
  assert.match(querySource, /class_types\[@ in \$\{ALLOWED_TYPES_GROQ\}\]/);
  assert.doesNotMatch(querySource, /tcha_email|portal_phone|background_check_completed/);
});
