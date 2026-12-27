-- On a board where everyone plays for themselves a team is named after its player, and a rename never
-- reached it (lib/characterRename renameSoloTeams does now). Bring the ones left behind up to date:
-- only a team of one whose name is a name its character used to have, and only if the new one is free.
UPDATE "teams" t
SET "name" = a."rsn"
FROM "events" e, "event_participants" p
LEFT JOIN "clan_memberships" m ON m."id" = p."clan_member_id", "accounts" a
WHERE e."id" = t."event_id"
  AND e."team_placement" = 'solo'
  AND p."team_id" = t."id"
  AND a."id" = coalesce(p."account_id", m."account_id")
  AND lower(t."name") <> lower(a."rsn")
  AND position('"' || lower(t."name") || '"' in lower(coalesce(a."previous_rsns", ''))) > 0
  AND (SELECT count(*) FROM "event_participants" x WHERE x."team_id" = t."id") = 1
  AND NOT EXISTS (SELECT 1 FROM "teams" o WHERE o."event_id" = t."event_id" AND o."id" <> t."id" AND lower(o."name") = lower(a."rsn"));
