"use server";

import { revalidatePath } from "next/cache";
import { requireActiveProfile } from "@/lib/auth/profile";
import { createClient } from "@/lib/supabase/server";
import { UUID_PATTERN } from "@/lib/format";
import { isOperationalRole } from "@/lib/permissions/staff";
import { NOT_PERMITTED_MESSAGE } from "@/lib/team/assignment-errors";
import {
  interpretClaim,
  interpretRelease,
  isOwnedModule,
  OWNED_MODULE_TABLES,
  type OwnerAfter,
  type OwnershipResult,
} from "./result";

/**
 * Phase 5D "Assign to me" and "Release" for jobs, candidates, applications, staff requests and enquiries.
 *
 * Runs with the caller's own session: row-level security and the Phase 5B/5C triggers decide (a Recruiter
 * may only set the owner to themselves or nobody, the Phase 5B application claim rule, a published vacancy
 * must keep an owner). No service role, nothing widened. See ./result.ts for the compare-and-set reasoning.
 */

const NOT_FOUND: OwnershipResult = { ok: false, error: "This record could not be found.", stale: true };

type Supabase = Awaited<ReturnType<typeof createClient>>;

// The five tables share id/owner_id/archived_at; the generated client types each table separately, so the
// query is typed against one of them. The table name itself comes from the fixed allow-list above.
function table(supabase: Supabase, module: keyof typeof OWNED_MODULE_TABLES) {
  return supabase.from(OWNED_MODULE_TABLES[module] as "candidates");
}

async function readOwner(supabase: Supabase, module: keyof typeof OWNED_MODULE_TABLES, id: string): Promise<OwnerAfter> {
  const { data, error } = await table(supabase, module)
    .select("owner_id")
    .eq("id", id)
    .is("archived_at", null)
    .maybeSingle();
  if (error || !data) return null;
  return { ownerId: data.owner_id };
}

function refreshEverywhere() {
  // Ownership changes what the Dashboard, the lists, Team workload, documents and notes show.
  revalidatePath("/", "layout");
}

export async function claimRecordAction(module: unknown, id: unknown): Promise<OwnershipResult> {
  const profile = await requireActiveProfile();
  if (!isOwnedModule(module) || typeof id !== "string" || !UUID_PATTERN.test(id)) return NOT_FOUND;
  if (!isOperationalRole(profile.role)) return { ok: false, error: NOT_PERMITTED_MESSAGE, stale: false };

  const supabase = await createClient();
  const { data, error } = await table(supabase, module)
    .update({ owner_id: profile.id })
    .eq("id", id)
    .is("owner_id", null)
    .is("archived_at", null)
    .select("id");

  if (error) console.error("claimRecordAction failed:", module, error.code);
  const matched = data?.length ?? 0;
  const after = !error && matched === 0 ? await readOwner(supabase, module, id) : null;
  const result = interpretClaim(module, profile.id, error, matched, after);
  if (result.ok || result.stale) refreshEverywhere();
  return result;
}

export async function releaseRecordAction(module: unknown, id: unknown): Promise<OwnershipResult> {
  const profile = await requireActiveProfile();
  if (!isOwnedModule(module) || typeof id !== "string" || !UUID_PATTERN.test(id)) return NOT_FOUND;
  if (!isOperationalRole(profile.role)) return { ok: false, error: NOT_PERMITTED_MESSAGE, stale: false };

  const supabase = await createClient();
  const { data, error } = await table(supabase, module)
    .update({ owner_id: null })
    .eq("id", id)
    .eq("owner_id", profile.id)
    .is("archived_at", null)
    .select("id");

  if (error) console.error("releaseRecordAction failed:", module, error.code);
  const matched = data?.length ?? 0;
  const after = !error && matched === 0 ? await readOwner(supabase, module, id) : null;
  const result = interpretRelease(module, profile.id, error, matched, after);
  if (result.ok || result.stale) refreshEverywhere();
  return result;
}
