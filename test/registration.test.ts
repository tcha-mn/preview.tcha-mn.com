import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  filterRegistrableClasses,
  HAS_REGISTRATION_LINK_GROQ_FILTER,
  resolveRegistrationLink,
} from '../src/utils/registration.ts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('resolveRegistrationLink prefers connect_class_id and falls back to trimmed registration_link', () => {
  assert.equal(
    resolveRegistrationLink(12345, 'https://example.com/fallback'),
    'https://www.care.com/connect/tcha/series/12345'
  );
  assert.equal(resolveRegistrationLink(' 67890 ', undefined), 'https://www.care.com/connect/tcha/series/67890');
  assert.equal(
    resolveRegistrationLink(undefined, ' https://example.com/register '),
    'https://example.com/register'
  );
  assert.equal(resolveRegistrationLink(0, 'https://example.com/register'), 'https://example.com/register');
  assert.equal(resolveRegistrationLink('', 'https://example.com/register'), 'https://example.com/register');
});

test('resolveRegistrationLink returns undefined when neither class id nor link is set', () => {
  assert.equal(resolveRegistrationLink(undefined, undefined), undefined);
  assert.equal(resolveRegistrationLink(null, null), undefined);
  assert.equal(resolveRegistrationLink(0, ''), undefined);
  assert.equal(resolveRegistrationLink('   ', '   '), undefined);
});

test('filterRegistrableClasses excludes classes without a usable registration link', () => {
  const classes = [
    { _id: 'has-connect-id', registrationLink: resolveRegistrationLink(42, undefined) },
    { _id: 'has-direct-link', registrationLink: resolveRegistrationLink(undefined, 'https://example.com/class') },
    { _id: 'missing-both', registrationLink: resolveRegistrationLink(undefined, undefined) },
    { _id: 'blank-link', registrationLink: '   ' },
  ];

  const registrable = filterRegistrableClasses(classes);
  assert.deepEqual(
    registrable.map((c) => c._id),
    ['has-connect-id', 'has-direct-link']
  );
  for (const c of registrable) {
    assert.ok(c.registrationLink.length > 0);
  }
});

test('Registration query requires a registration link or class id in GROQ and runtime filtering', () => {
  const registrationSource = fs.readFileSync(path.join(REPO_ROOT, 'src/queries/Registration.ts'), 'utf8');
  assert.match(registrationSource, /HAS_REGISTRATION_LINK_GROQ_FILTER/);
  assert.match(registrationSource, /filterRegistrableClasses/);
  assert.match(HAS_REGISTRATION_LINK_GROQ_FILTER, /defined\(connect_class_id\)/);
  assert.match(HAS_REGISTRATION_LINK_GROQ_FILTER, /defined\(registration_link\)/);
});
