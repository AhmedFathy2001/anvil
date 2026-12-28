-- A clan can no longer hide itself from outsiders: the "Members only" choice is gone. Clans Anvil staff
-- hid, and the hidden hosts behind goals boards, friends events and the tile lab, keep their value.
UPDATE "clans" SET "visibility" = 'public' WHERE "kind" = 'clan' AND "visibility" <> 'public' AND NOT "platform_hidden";
