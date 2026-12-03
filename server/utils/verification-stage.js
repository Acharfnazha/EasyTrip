export const STAGES = {
  not_started: "Not Started",
  in_progress: "In Progress",
  processing: "Processing",
  identity_verified: "Identity Verified",
  manual_review: "Manual Review Required",
  info_required: "Additional Information Required",
  pending_business_approval: "Pending Business Approval",
  approved: "Approved",
  rejected: "Rejected",
};

export function verificationStage(idStatus, role, providerStatus) {
  const identity = {
    null: "not_started", unverified: "in_progress", processing: "processing", pending: "manual_review",
    info_required: "info_required", verified: "identity_verified", rejected: "rejected",
  }[idStatus ?? "null"] || "not_started";
  if (role !== "provider" || identity !== "identity_verified") return { key: identity, label: STAGES[identity] };
  if (providerStatus === "approved") return { key: "approved", label: STAGES.approved };
  if (providerStatus === "rejected") return { key: "rejected", label: "Business Application Rejected" };
  if (providerStatus === "info_required") return { key: "info_required", label: STAGES.info_required };
  if (providerStatus === "suspended") return { key: "rejected", label: "Business Account Suspended" };
  if (providerStatus === "pending") return { key: "pending_business_approval", label: STAGES.pending_business_approval };
  return { key: "identity_verified", label: STAGES.identity_verified };
}
