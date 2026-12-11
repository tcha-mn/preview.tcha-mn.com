import fs from 'node:fs';
import path from 'node:path';
import defaultBaseline from '../data/approved-classes-baseline.json' with { type: 'json' };

const TIME_PATTERN = /^\s*(1[012]|[1-9]):([0-5][0-9])\s*(am|pm)\s*$/i;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

export const DEFAULT_BASELINE_PATH = path.resolve(process.cwd(), 'src/data/approved-classes-baseline.json');

/**
 * Minimal explicit GROQ projection for build-time approval verification.
 * Intentionally excludes all private compensation, rental, minimum enrollment,
 * tutor notes, and board notes fields so confidential data never enters the build.
 */
export const APPROVAL_PROPOSALS_QUERY = `*[
  _type == "classProposal" &&
  (defined(current_approval) || count(approval_history) > 0)
] {
  _id,
  status,
  linked_class_id,
  current_approval {
    approval_id,
    linked_class_id,
    standard_tuition,
    early_registration_discount,
    no_early_registration_discount,
    instructional_minutes,
    meeting_count,
    meeting_duration_minutes
  },
  "approval_history": approval_history[] {
    approval_id,
    linked_class_id,
    standard_tuition,
    early_registration_discount,
    no_early_registration_discount,
    instructional_minutes,
    meeting_count,
    meeting_duration_minutes
  }
}`;

export interface VerifiableClass {
  _id: string;
  title: string;
  semester?: string | null;
  price: number;
  no_early_registration_discount?: boolean | null;
  early_registration_discount?: number | null;
  classTimes?: { start?: string | null; end?: string | null } | null;
  dates?: {
    frequency?: string | null;
    day_of_week?: string | null;
    custom_recurring?: string | null;
    start?: string | null;
    end?: string | null;
    breaks?: string[] | null;
  } | null;
  source_proposal_id?: string | null;
  approval_id?: string | null;
}

export interface ApprovalSnapshotPublicTerms {
  approval_id?: string | null;
  linked_class_id?: string | null;
  standard_tuition?: number | null;
  early_registration_discount?: number | null;
  no_early_registration_discount?: boolean | null;
  instructional_minutes?: number | null;
  meeting_count?: number | null;
  meeting_duration_minutes?: number | null;
}

export interface ApprovalProposalRecord {
  _id: string;
  status?: string | null;
  linked_class_id?: string | null;
  current_approval?: ApprovalSnapshotPublicTerms | null;
  approval_history?: ApprovalSnapshotPublicTerms[] | null;
}

export interface BaselineClassEntry {
  title: string;
  semester?: string | null;
  price: number;
  no_early_registration_discount: boolean;
  early_registration_discount: number;
  instructional_minutes: number | null;
  class_times?: { start?: string | null; end?: string | null } | null;
  dates_summary?: string | null;
  baselined_at: string;
}

export interface ApprovalBaselineConfig {
  schemaVersion: number;
  description?: string;
  generatedAt?: string | null;
  classes: Record<string, BaselineClassEntry>;
}

export type ApprovalGateMode = 'auto' | 'enforce' | 'off';

export interface ClassApprovalViolation {
  classId: string;
  title: string;
  semester?: string | null;
  reasons: string[];
}

export interface ApprovalGateResult {
  enabled: boolean;
  checkedCount: number;
  approvedByProposalCount: number;
  approvedByBaselineCount: number;
  violations: ClassApprovalViolation[];
}

export function parseTimeToMinutes(timeStr?: string | null): number | null {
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

export function calculateMeetingDurationMinutes(
  range?: { start?: string | null; end?: string | null } | null
): number | null {
  if (!range?.start || !range?.end) return null;
  const start = parseTimeToMinutes(range.start);
  const end = parseTimeToMinutes(range.end);
  if (start === null || end === null || end <= start) return null;
  return end - start;
}

function parseIsoDateUtc(dateStr: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return dt;
}

function formatIsoDateUtc(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function countMeetingsFromDateSeries(series?: VerifiableClass['dates']): number | null {
  if (!series) return null;
  if (series.frequency === 'custom' || series.custom_recurring) return null;
  if (series.frequency === 'once') {
    return series.start && parseIsoDateUtc(series.start) ? 1 : null;
  }

  if (!series.start || !series.end) return null;
  const start = parseIsoDateUtc(series.start);
  const end = parseIsoDateUtc(series.end);
  if (!start || !end || end < start) return null;

  if (series.frequency === 'weekly' || !series.frequency) {
    const targetDayIndex = series.day_of_week
      ? WEEKDAYS.indexOf(series.day_of_week as (typeof WEEKDAYS)[number])
      : start.getUTCDay();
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
    return count;
  }

  return null;
}

export function deriveInstructionalMinutes(cls: Pick<VerifiableClass, 'classTimes' | 'dates'>): {
  meetingDurationMinutes: number | null;
  meetingCount: number | null;
  instructionalMinutes: number | null;
} {
  const meetingDurationMinutes = calculateMeetingDurationMinutes(cls.classTimes);
  const meetingCount = countMeetingsFromDateSeries(cls.dates);
  const instructionalMinutes =
    meetingDurationMinutes !== null && meetingCount !== null && meetingDurationMinutes > 0 && meetingCount > 0
      ? meetingDurationMinutes * meetingCount
      : null;

  return { meetingDurationMinutes, meetingCount, instructionalMinutes };
}

function toCents(amount: number | null | undefined): number | null {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return null;
  return Math.round(amount * 100);
}

function formatMoney(amount: number | null | undefined): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return 'unset';
  return `$${amount.toFixed(2)}`;
}

export function normalizeClassDiscountTerms(
  cls: Pick<VerifiableClass, 'no_early_registration_discount' | 'early_registration_discount'>
): {
  noDiscount: boolean;
  discount: number;
} {
  const noDiscount = Boolean(cls.no_early_registration_discount);
  if (noDiscount) {
    return { noDiscount: true, discount: 0 };
  }
  const rawDiscount = cls.early_registration_discount;
  return {
    noDiscount: false,
    discount: typeof rawDiscount === 'number' && Number.isFinite(rawDiscount) ? rawDiscount : 10,
  };
}

export function parseApprovalGateMode(value?: string | null): ApprovalGateMode {
  const normalized = value?.trim().toLowerCase();
  if (!normalized || normalized === 'auto') return 'auto';
  if (normalized === 'enforce' || normalized === 'true' || normalized === '1' || normalized === 'on') {
    return 'enforce';
  }
  if (normalized === 'off' || normalized === 'false' || normalized === '0' || normalized === 'disabled') {
    return 'off';
  }
  throw new Error(`Invalid APPROVAL_GATE_MODE value "${value}". Expected "auto", "enforce", or "off".`);
}

function normalizeApprovalBaseline(parsed: Partial<ApprovalBaselineConfig>): ApprovalBaselineConfig {
  return {
    schemaVersion: parsed.schemaVersion ?? 1,
    description: parsed.description,
    generatedAt: parsed.generatedAt ?? null,
    classes: parsed.classes && typeof parsed.classes === 'object' ? parsed.classes : {},
  };
}

export function loadApprovalBaseline(baselinePath?: string): ApprovalBaselineConfig {
  if (!baselinePath) {
    return normalizeApprovalBaseline(defaultBaseline as Partial<ApprovalBaselineConfig>);
  }
  if (!fs.existsSync(baselinePath)) {
    return { schemaVersion: 1, generatedAt: null, classes: {} };
  }
  const parsed = JSON.parse(fs.readFileSync(baselinePath, 'utf8')) as Partial<ApprovalBaselineConfig>;
  return normalizeApprovalBaseline(parsed);
}

function comparePublicTerms(
  cls: VerifiableClass,
  expected: {
    price: number | null | undefined;
    no_early_registration_discount: boolean | null | undefined;
    early_registration_discount: number | null | undefined;
    instructional_minutes: number | null | undefined;
    meeting_duration_minutes?: number | null | undefined;
  },
  label: string
): string[] {
  const mismatches: string[] = [];

  const publishedPriceCents = toCents(cls.price);
  const expectedPriceCents = toCents(expected.price);
  if (publishedPriceCents === null || expectedPriceCents === null || publishedPriceCents !== expectedPriceCents) {
    mismatches.push(
      `${label} standard tuition mismatch (published ${formatMoney(cls.price)} vs expected ${formatMoney(expected.price)})`
    );
  }

  const publishedDiscount = normalizeClassDiscountTerms(cls);
  const expectedNoDiscount = Boolean(expected.no_early_registration_discount);
  const expectedDiscount = expectedNoDiscount
    ? 0
    : typeof expected.early_registration_discount === 'number' && Number.isFinite(expected.early_registration_discount)
      ? expected.early_registration_discount
      : 0;

  if (publishedDiscount.noDiscount !== expectedNoDiscount) {
    mismatches.push(
      `${label} early-registration flag mismatch (published no_early_registration_discount=${publishedDiscount.noDiscount} vs expected ${expectedNoDiscount})`
    );
  } else if (!publishedDiscount.noDiscount && toCents(publishedDiscount.discount) !== toCents(expectedDiscount)) {
    mismatches.push(
      `${label} early-registration discount mismatch (published ${formatMoney(publishedDiscount.discount)} vs expected ${formatMoney(expectedDiscount)})`
    );
  }

  const derived = deriveInstructionalMinutes(cls);
  if (typeof expected.instructional_minutes === 'number' && Number.isFinite(expected.instructional_minutes)) {
    if (derived.instructionalMinutes !== null) {
      if (derived.instructionalMinutes !== expected.instructional_minutes) {
        mismatches.push(
          `${label} instructional minutes mismatch (published ${derived.instructionalMinutes} min vs expected ${expected.instructional_minutes} min)`
        );
      }
    } else if (
      typeof expected.meeting_duration_minutes === 'number' &&
      Number.isFinite(expected.meeting_duration_minutes) &&
      derived.meetingDurationMinutes !== null &&
      derived.meetingDurationMinutes !== expected.meeting_duration_minutes
    ) {
      mismatches.push(
        `${label} meeting duration mismatch (published ${derived.meetingDurationMinutes} min vs expected ${expected.meeting_duration_minutes} min)`
      );
    }
  }

  return mismatches;
}

function collectCandidateSnapshots(
  cls: VerifiableClass,
  proposals: ApprovalProposalRecord[]
): ApprovalSnapshotPublicTerms[] {
  const candidates: ApprovalSnapshotPublicTerms[] = [];

  for (const proposal of proposals) {
    const snapshots = [
      ...(proposal.current_approval ? [proposal.current_approval] : []),
      ...(proposal.approval_history ?? []),
    ];

    const proposalMatchesClass =
      proposal.linked_class_id === cls._id ||
      (Boolean(cls.source_proposal_id) && proposal._id === cls.source_proposal_id);

    for (const snapshot of snapshots) {
      if (!snapshot) continue;
      if (proposalMatchesClass || snapshot.linked_class_id === cls._id) {
        candidates.push(snapshot);
      }
    }
  }

  if (cls.approval_id) {
    const exactApprovalIdMatches = candidates.filter((snapshot) => snapshot.approval_id === cls.approval_id);
    if (exactApprovalIdMatches.length > 0) {
      return exactApprovalIdMatches;
    }
  }

  return candidates;
}

export function verifyPublishedClasses(params: {
  classes: VerifiableClass[];
  proposals: ApprovalProposalRecord[];
  baseline: ApprovalBaselineConfig;
  mode?: ApprovalGateMode;
}): ApprovalGateResult {
  const mode = params.mode ?? 'auto';
  const hasAnyApprovedSnapshot = params.proposals.some(
    (proposal) => Boolean(proposal.current_approval) || (proposal.approval_history?.length ?? 0) > 0
  );
  const hasAnyBaseline = Object.keys(params.baseline.classes ?? {}).length > 0;
  const enabled = mode === 'enforce' || (mode === 'auto' && (hasAnyApprovedSnapshot || hasAnyBaseline));

  if (!enabled) {
    return {
      enabled: false,
      checkedCount: params.classes.length,
      approvedByProposalCount: 0,
      approvedByBaselineCount: 0,
      violations: [],
    };
  }

  let approvedByProposalCount = 0;
  let approvedByBaselineCount = 0;
  const violations: ClassApprovalViolation[] = [];
  const seenClassIds = new Set<string>();

  for (const cls of params.classes) {
    if (seenClassIds.has(cls._id)) continue;
    seenClassIds.add(cls._id);

    const candidateSnapshots = collectCandidateSnapshots(cls, params.proposals);
    const reasons: string[] = [];
    let matchedProposal = false;

    for (const snapshot of candidateSnapshots) {
      const label = snapshot.approval_id ? `approval ${snapshot.approval_id}` : 'approved proposal';
      const mismatches = comparePublicTerms(
        cls,
        {
          price: snapshot.standard_tuition,
          no_early_registration_discount: snapshot.no_early_registration_discount,
          early_registration_discount: snapshot.early_registration_discount,
          instructional_minutes: snapshot.instructional_minutes,
          meeting_duration_minutes: snapshot.meeting_duration_minutes,
        },
        label
      );
      if (mismatches.length === 0) {
        matchedProposal = true;
        break;
      }
      reasons.push(...mismatches);
    }

    if (matchedProposal) {
      approvedByProposalCount += 1;
      continue;
    }

    const baselineEntry = params.baseline.classes?.[cls._id];
    if (baselineEntry) {
      const baselineMismatches = comparePublicTerms(
        cls,
        {
          price: baselineEntry.price,
          no_early_registration_discount: baselineEntry.no_early_registration_discount,
          early_registration_discount: baselineEntry.early_registration_discount,
          instructional_minutes: baselineEntry.instructional_minutes,
        },
        'migration baseline'
      );
      if (baselineMismatches.length === 0) {
        approvedByBaselineCount += 1;
        continue;
      }
      reasons.push(...baselineMismatches);
    }

    if (reasons.length === 0) {
      reasons.push('no matching approved classProposal snapshot or migration baseline entry');
    }

    violations.push({
      classId: cls._id,
      title: cls.title,
      semester: cls.semester,
      reasons,
    });
  }

  return {
    enabled: true,
    checkedCount: seenClassIds.size,
    approvedByProposalCount,
    approvedByBaselineCount,
    violations,
  };
}

export function formatApprovalViolationsError(violations: ClassApprovalViolation[]): string {
  const lines = [
    `Build blocked by class approval verification gate (${violations.length} unapproved or modified published class${violations.length === 1 ? '' : 'es'}):`,
  ];

  for (const violation of violations) {
    const semesterTag = violation.semester ? ` [${violation.semester}]` : '';
    lines.push(`- ${violation.title}${semesterTag} (id: ${violation.classId}): ${violation.reasons.join('; ')}`);
  }

  lines.push(
    'Resolve by approving the updated terms in the tutor portal and publishing the linked catalog update, or refreshing the migration baseline for pre-portal classes.'
  );

  return lines.join('\n');
}

export function assertPublishedClassesApproved(params: {
  classes: VerifiableClass[];
  proposals: ApprovalProposalRecord[];
  baseline: ApprovalBaselineConfig;
  mode?: ApprovalGateMode;
}): ApprovalGateResult {
  const result = verifyPublishedClasses(params);
  if (result.violations.length > 0) {
    throw new Error(formatApprovalViolationsError(result.violations));
  }
  return result;
}
