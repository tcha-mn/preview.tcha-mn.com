import { sanityClient } from 'sanity:client';
import {
  APPROVAL_PROPOSALS_QUERY,
  assertPublishedClassesApproved,
  loadApprovalBaseline,
  parseApprovalGateMode,
  type ApprovalProposalRecord,
  type VerifiableClass,
} from './approvalGate';

let cachedProposalsPromise: Promise<ApprovalProposalRecord[]> | null = null;

function fetchApprovedProposalSnapshots(): Promise<ApprovalProposalRecord[]> {
  if (!cachedProposalsPromise) {
    cachedProposalsPromise = sanityClient.fetch<ApprovalProposalRecord[]>(APPROVAL_PROPOSALS_QUERY);
  }
  return cachedProposalsPromise;
}

export async function enforcePublishedClassApprovalGate(classes: VerifiableClass[]): Promise<void> {
  if (classes.length === 0) return;

  const mode = parseApprovalGateMode(process.env.APPROVAL_GATE_MODE);
  if (mode === 'off') return;

  const [proposals, baseline] = await Promise.all([
    fetchApprovedProposalSnapshots(),
    Promise.resolve(loadApprovalBaseline()),
  ]);

  assertPublishedClassesApproved({
    classes,
    proposals,
    baseline,
    mode,
  });
}
