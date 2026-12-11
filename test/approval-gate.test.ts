import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  APPROVAL_PROPOSALS_QUERY,
  assertPublishedClassesApproved,
  deriveInstructionalMinutes,
  loadApprovalBaseline,
  verifyPublishedClasses,
  type ApprovalBaselineConfig,
  type ApprovalProposalRecord,
  type VerifiableClass,
} from '../src/queries/approvalGate.ts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeClass(overrides: Partial<VerifiableClass> = {}): VerifiableClass {
  return {
    _id: 'class-music-explorers',
    title: 'Music Explorers',
    semester: 'Fall 2026',
    price: 175,
    no_early_registration_discount: false,
    early_registration_discount: 10,
    classTimes: { start: '10:00am', end: '10:45am' },
    dates: {
      frequency: 'weekly',
      day_of_week: 'Wednesday',
      start: '2026-08-26',
      end: '2026-12-02',
      breaks: ['2026-11-25'],
    },
    source_proposal_id: 'proposal-music-explorers',
    approval_id: 'appr-v1',
    ...overrides,
  };
}

function makeApprovedProposal(overrides: Partial<ApprovalProposalRecord> = {}): ApprovalProposalRecord {
  return {
    _id: 'proposal-music-explorers',
    status: 'approved',
    linked_class_id: 'class-music-explorers',
    current_approval: {
      approval_id: 'appr-v1',
      linked_class_id: 'class-music-explorers',
      standard_tuition: 175,
      early_registration_discount: 10,
      no_early_registration_discount: false,
      instructional_minutes: 630,
      meeting_count: 14,
      meeting_duration_minutes: 45,
    },
    approval_history: [],
    ...overrides,
  };
}

const EMPTY_BASELINE: ApprovalBaselineConfig = {
  schemaVersion: 1,
  generatedAt: null,
  classes: {},
};

test('deriveInstructionalMinutes matches plan schedule examples (630 min and 840 min)', () => {
  const fortyFiveMin = deriveInstructionalMinutes(makeClass());
  assert.equal(fortyFiveMin.meetingCount, 14);
  assert.equal(fortyFiveMin.meetingDurationMinutes, 45);
  assert.equal(fortyFiveMin.instructionalMinutes, 630);

  const sixtyMin = deriveInstructionalMinutes(
    makeClass({
      classTimes: { start: '1:00pm', end: '2:00pm' },
    })
  );
  assert.equal(sixtyMin.meetingCount, 14);
  assert.equal(sixtyMin.meetingDurationMinutes, 60);
  assert.equal(sixtyMin.instructionalMinutes, 840);
});

test('blocks an unapproved Studio-created class with clear ID and title in the error', () => {
  const unapprovedStudioClass = makeClass({
    _id: 'class-studio-unapproved',
    title: 'Direct Studio Workshop',
    source_proposal_id: null,
    approval_id: null,
  });

  assert.throws(
    () =>
      assertPublishedClassesApproved({
        classes: [unapprovedStudioClass],
        proposals: [makeApprovedProposal()],
        baseline: EMPTY_BASELINE,
        mode: 'auto',
      }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /class-studio-unapproved/);
      assert.match(error.message, /Direct Studio Workshop/);
      assert.match(error.message, /no matching approved classProposal/i);
      return true;
    }
  );
});

test('allows previously approved published version while an amendment is pending approval', () => {
  const publishedClass = makeClass({
    price: 175,
    approval_id: 'appr-v1',
  });

  // Amendment in progress: proposal returned to waiting_on_tcha with prior approval preserved in approval_history
  const pendingAmendmentProposal: ApprovalProposalRecord = {
    _id: 'proposal-music-explorers',
    status: 'waiting_on_tcha',
    linked_class_id: 'class-music-explorers',
    current_approval: null,
    approval_history: [
      {
        approval_id: 'appr-v1',
        linked_class_id: 'class-music-explorers',
        standard_tuition: 175,
        early_registration_discount: 10,
        no_early_registration_discount: false,
        instructional_minutes: 630,
        meeting_count: 14,
        meeting_duration_minutes: 45,
      },
    ],
  };

  const result = assertPublishedClassesApproved({
    classes: [publishedClass],
    proposals: [pendingAmendmentProposal],
    baseline: EMPTY_BASELINE,
    mode: 'auto',
  });

  assert.equal(result.enabled, true);
  assert.equal(result.approvedByProposalCount, 1);
  assert.equal(result.violations.length, 0);
});

test('blocks a directly edited published price, discount, or schedule without matching approval', () => {
  const proposal = makeApprovedProposal();

  // Direct price edit in Studio
  const editedPriceClass = makeClass({ price: 195 });
  assert.throws(
    () =>
      assertPublishedClassesApproved({
        classes: [editedPriceClass],
        proposals: [proposal],
        baseline: EMPTY_BASELINE,
        mode: 'auto',
      }),
    /standard tuition mismatch.*\$195\.00.*\$175\.00/i
  );

  // Direct early-registration flag toggle in Studio
  const editedDiscountFlagClass = makeClass({ no_early_registration_discount: true, early_registration_discount: 0 });
  assert.throws(
    () =>
      assertPublishedClassesApproved({
        classes: [editedDiscountFlagClass],
        proposals: [proposal],
        baseline: EMPTY_BASELINE,
        mode: 'auto',
      }),
    /early-registration flag mismatch/i
  );

  // Direct schedule duration edit in Studio
  const editedScheduleClass = makeClass({ classTimes: { start: '10:00am', end: '11:00am' } });
  assert.throws(
    () =>
      assertPublishedClassesApproved({
        classes: [editedScheduleClass],
        proposals: [proposal],
        baseline: EMPTY_BASELINE,
        mode: 'auto',
      }),
    /instructional minutes mismatch.*840 min.*630 min/i
  );
});

test('allows an existing catalog baseline entry when terms match and blocks if edited', () => {
  const legacyClass = makeClass({
    _id: 'class-legacy-choir',
    title: 'Cantabile Choir',
    price: 210,
    no_early_registration_discount: true,
    early_registration_discount: 0,
    classTimes: { start: '1:00pm', end: '2:00pm' },
    source_proposal_id: null,
    approval_id: null,
  });

  const baseline: ApprovalBaselineConfig = {
    schemaVersion: 1,
    generatedAt: '2026-12-06T00:00:00.000Z',
    classes: {
      'class-legacy-choir': {
        title: 'Cantabile Choir',
        semester: 'Fall 2026',
        price: 210,
        no_early_registration_discount: true,
        early_registration_discount: 0,
        instructional_minutes: 840,
        baselined_at: '2026-12-06T00:00:00.000Z',
      },
    },
  };

  const ok = assertPublishedClassesApproved({
    classes: [legacyClass],
    proposals: [],
    baseline,
    mode: 'auto',
  });
  assert.equal(ok.enabled, true);
  assert.equal(ok.approvedByBaselineCount, 1);
  assert.equal(ok.violations.length, 0);

  // Editing the baselined class's price without a new board approval must fail
  assert.throws(
    () =>
      assertPublishedClassesApproved({
        classes: [{ ...legacyClass, price: 225 }],
        proposals: [],
        baseline,
        mode: 'auto',
      }),
    /migration baseline standard tuition mismatch/i
  );
});

test('auto mode stays inactive before cutover and enforce mode always checks', () => {
  const cls = makeClass({ source_proposal_id: null, approval_id: null });

  const autoBeforeCutover = verifyPublishedClasses({
    classes: [cls],
    proposals: [],
    baseline: EMPTY_BASELINE,
    mode: 'auto',
  });
  assert.equal(autoBeforeCutover.enabled, false);
  assert.equal(autoBeforeCutover.violations.length, 0);

  const forced = verifyPublishedClasses({
    classes: [cls],
    proposals: [],
    baseline: EMPTY_BASELINE,
    mode: 'enforce',
  });
  assert.equal(forced.enabled, true);
  assert.equal(forced.violations.length, 1);
});

test('keeps private proposal fields and Sanity credentials out of queries and client scripts', () => {
  const forbiddenPrivateFields = [
    'private_board_notes',
    'per_student_rate',
    'stipend_base',
    'stipend_bonus_threshold',
    'stipend_bonus_rate',
    'rental_hourly_rate_per_student',
    'rental_charge_per_student',
    'minimum_enrollment',
    'tutor_note',
    'tutor_feedback',
    'owner_email',
    'approved_by_email',
    'decline_reason',
  ];

  for (const field of forbiddenPrivateFields) {
    assert.equal(
      APPROVAL_PROPOSALS_QUERY.includes(field),
      false,
      `APPROVAL_PROPOSALS_QUERY must not project private field "${field}"`
    );
  }

  // Verify Classes.ts strips approval_id and source_proposal_id from ParsedClass
  const classesSource = fs.readFileSync(path.join(REPO_ROOT, 'src/queries/Classes.ts'), 'utf8');
  assert.match(classesSource, /source_proposal_id:\s*_sourceProposalId/);
  assert.match(classesSource, /approval_id:\s*_approvalId/);

  // Verify no browser-side scripts import sanity:client or reference SANITY_API_TOKEN
  const clientScriptsDir = path.join(REPO_ROOT, 'src/scripts');
  for (const entry of fs.readdirSync(clientScriptsDir)) {
    const content = fs.readFileSync(path.join(clientScriptsDir, entry), 'utf8');
    assert.equal(content.includes('sanity:client'), false, `${entry} must not import sanity:client`);
    assert.equal(content.includes('SANITY_API_TOKEN'), false, `${entry} must not reference SANITY_API_TOKEN`);
  }

  // Verify SanityImage.astro never passes SANITY.token into rendered HTML/props
  const sanityImageSource = fs.readFileSync(path.join(REPO_ROOT, 'src/components/common/SanityImage.astro'), 'utf8');
  assert.equal(sanityImageSource.includes('SANITY.token'), false);
  assert.equal(sanityImageSource.includes('SANITY_API_TOKEN'), false);
});

test('loadApprovalBaseline returns the bundled baseline entries by default', () => {
  const baseline = loadApprovalBaseline();
  const baselineOnDisk = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'src/data/approved-classes-baseline.json'), 'utf8')
  ) as ApprovalBaselineConfig;

  assert.equal(baseline.schemaVersion, baselineOnDisk.schemaVersion);
  assert.equal(Object.keys(baseline.classes).length, Object.keys(baselineOnDisk.classes).length);
  assert.ok(Object.keys(baseline.classes).length > 0);
});
