/**
 * Outreach (docs/outreach.md; docs/ai-staff.md → "Outreach"): cold email to business prospects,
 * sent only on the owner's Y. PILOT: offered only to the companies in OUTREACH_PILOT_COMPANY_IDS,
 * and off for each of them until its owner switches it on.
 *
 * This file registers the role with nothing attached yet. The tools, approval kinds and sweeps
 * arrive with Tasks 30 to 34.
 */
import { emptyRole, type StaffRoleModule } from "@/server/services/staff/types";
import { prospectorActiveFor } from "./settings";

export const prospectorRole: StaffRoleModule = { ...emptyRole("prospector"), activeFor: prospectorActiveFor };
