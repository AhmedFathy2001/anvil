import { WIKI_ASSET_PREFIX } from '@/lib/assetUrls';

// The icon each in-game clan rank wears. A clan picks its titles from the game's own list, so every
// title below has a drawing on the wiki ("Clan icon - Captain.png"), served through our image proxy.

const TITLES =
  'Achiever,Adamant,Adept,Administrator,Admiral,Adventurer,Air,Anchor,Apothecary,Archer,Armadylean,Artillery,Artisan,Asgarnian,Assassin,Assistant,Astral,Athlete,Attacker,Bandit,Bandosian,Barbarian,Battlemage,Beast,Berserker,Blisterwood,Blood,Blue,Bob,Body,Brassican,Brawler,Brigadier,Brigand,Bronze,Bruiser,Bulwark,Burglar,Burnt,Cadet,Captain,Carry,Champion,Chaos,Cleric,Collector,Colonel,Commander,Competitor,Completionist,Constructor,Cook,Coordinator,Corporal,Cosmic,Councillor,Crafter,Crew,Crusader,Cutpurse,Death,Defender,Defiler,Deputy owner,Destroyer,Diamond,Diseased,Doctor,Dogsbody,Dragon,Dragonstone,Druid,Duellist,Earth,Elite,Emerald,Enforcer,Epic,Executive,Expert,Explorer,Farmer,Feeder,Fighter,Fire,Firemaker,Firestarter,Fisher,Fletcher,Forager,Fremennik,Gamer,Gatherer,General,Gnome Child,Gnome Elder,Goblin,Gold,Goon,Green,Grey,Guardian,Guest,Guthixian,Harpoon,Healer,Hellcat,Helper,Herbologist,Hero,Hoarder,Holy,Hunter,Ignitor,Illusionist,Imp,Infantry,Inquisitor,Iron,Jade,Justiciar,Kandarin,Karamjan,Kharidian,Kitten,Knight,Labourer,Law,Leader,Learner,Legacy,Legend,Legionnaire,Lieutenant,Looter,Lumberjack,Magic,Magician,Major,Maple,Marshal,Master,Maxed,Mediator,Medic,Mentor,Merchant,Mind,Miner,Minion,Misthalinian,Mithril,Moderator,Monarch,Morytanian,Mystic,Myth,Natural,Nature,Necromancer,Ninja,Noble,Novice,Nurse,Oak,Officer,Onyx,Opal,Oracle,Orange,Owner,Page,Paladin,Pawn,Pilgrim,Pine,Pink,Prefect,Priest,Private,Prodigy,Proselyte,Prospector,Protector,Pure,Purple,Pyromancer,Quester,Racer,Raider,Ranger,Record-chaser,Recruit,Recruiter,Red,Red Topaz,Rogue,Ruby,Rune,Runecrafter,Sage,Sapphire,Saradominist,Saviour,Scavenger,Scholar,Scourge,Scout,Scribe,Seer,Senator,Sentry,Serenist,Sergeant,Shaman,Sheriff,Short Green Guy,Skiller,Skulled,Slayer,Smiter,Smith,Smuggler,Sniper,Soul,Specialist,Speed-Runner,Spellcaster,Squire,Staff,Steel,Strider,Striker,Summoner,Superior,Supervisor,Teacher,Templar,Therapist,Thief,Tirannian,Trialist,Trickster,TzKal,TzTok,Unholy,Vagrant,Vanguard,Walker,Wanderer,Warden,Warlock,Warrior,Water,Wild,Willow,Wily,Wintumber,Witch,Wizard,Worker,Wrath,Xerician,Yellow,Yew,Zamorakian,Zarosian,Zealot,Zenyte'.split(
    ',',
  );

const key = (rank: string | null | undefined) => (rank ?? '').trim().toLowerCase().replace(/[\s_-]+/g, ' ');
const BY_KEY = new Map(TITLES.map((t) => [key(t), t]));

/** The wiki file of a rank title's icon as the roster holds it ("Deputy_Owner", "tzkal"), or null. */
export function clanRankIconFile(rank: string | null | undefined): string | null {
  const t = BY_KEY.get(key(rank));
  return t ? `Clan_icon_-_${t.replace(/ /g, '_')}.png` : null;
}

/** The same icon as an address the page can show. */
export function clanRankIcon(rank: string | null | undefined): string | null {
  const file = clanRankIconFile(rank);
  return file ? `${WIKI_ASSET_PREFIX}${file}` : null;
}

/** The title as the game writes it, else the roster's own words with a capital. */
export function clanRankTitle(rank: string): string {
  const words = rank.trim().replace(/[\s_]+/g, ' ');
  return BY_KEY.get(key(rank)) ?? words.charAt(0).toUpperCase() + words.slice(1);
}
