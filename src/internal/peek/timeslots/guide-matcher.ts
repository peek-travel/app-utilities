/**
 * Pure guide-matching logic: resolves a caller-supplied guide identifier to a
 * resource-pool id. A guide may be referenced by resource-pool id (gateway
 * UUID), by the pool's legacy Mongo ObjectId, by backing account-user id, or by
 * name (directly or via an account user; matched case-insensitively and
 * trimmed). The resolved value is always the pool's UUID `id` — never the
 * legacyId — because the allocation mutation expects the UUID.
 */
import type { ResourcePool } from "../../../models/peek/resource-pool.js";

/**
 * Resolves a `guideId` to a resource-pool id using `guideResourcePools`
 * (resource pools already filtered to the guide category) and `accountUsers`.
 * Returns the matched pool id, or `null` when nothing matches.
 */
export function matchGuideToResourcePool(
  guideId: string,
  guideResourcePools: ResourcePool[],
  accountUsers: Array<{ id: string; name: string }>,
): string | null {
  // Direct resource-pool id match (gateway UUID).
  const directIdMatch = guideResourcePools.find((pool) => pool.id === guideId);
  if (directIdMatch) {
    return directIdMatch.id;
  }

  // Legacy Mongo ObjectId match (the id operators copy from the legacy UI).
  // Always return the UUID `id`, never the legacyId — see note below.
  const legacyIdMatch = guideResourcePools.find((pool) => pool.legacyId === guideId);
  if (legacyIdMatch) {
    return legacyIdMatch.id;
  }

  // Match by backing account-user id.
  const accountUserMatch = guideResourcePools.find(
    (pool) => pool.accountUser?.id === guideId,
  );
  if (accountUserMatch) {
    return accountUserMatch.id;
  }

  // Match by pool name — normalized (trimmed, case-insensitive) because pools
  // are named inconsistently ("Guide 1" vs "guide 1").
  const needle = guideId.trim().toLowerCase();
  const nameMatch = guideResourcePools.find(
    (pool) => pool.name.trim().toLowerCase() === needle,
  );
  if (nameMatch) {
    return nameMatch.id;
  }

  // Resolve via an account user, then match its pool by id or name.
  const matchedUser = accountUsers.find((user) => user.id === guideId);
  if (matchedUser) {
    const userIdMatch = guideResourcePools.find(
      (pool) => pool.accountUser?.id === matchedUser.id,
    );
    /* v8 ignore next 3 -- unreachable: the earlier account-user id match already
       returns when a pool's accountUser.id equals the guideId; kept for source parity. */
    if (userIdMatch) {
      return userIdMatch.id;
    }

    const userNeedle = matchedUser.name.trim().toLowerCase();
    const userNameMatch = guideResourcePools.find(
      (pool) => pool.name.trim().toLowerCase() === userNeedle,
    );
    if (userNameMatch) {
      return userNameMatch.id;
    }
  }

  return null;
}
