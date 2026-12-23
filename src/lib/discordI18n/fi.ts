import type { PartialDiscordDict } from './en';

// Suomi — Finnish.
//
// Komentojen nimet pysyvät englanniksi: suomalainenkin kirjoittaa yhä `/bingo board`, ja käännetty
// komennon nimi on komento, jota kukaan ei löydä. Sama koskee "Powered by Anvil" -merkintää. Kaikki
// muu — selitys, järjestys, miksi — on suomeksi.

const fi: PartialDiscordDict = {
  common: {
    noTeams: '_Ei vielä joukkueita._',
    moreOnSite: '+{n} lisää sivustolla',
    more: '+{n} lisää',
    synced: 'Synkronoitu {when}',
    bonusLegend:
      '⚡ tehtäväbonus — ansaitaan taulun kokonaispisteiden päälle, joten se lasketaan pisteisiin mutta ei prosenttiin.',
    visitingClansOne: '🤝 {names} on vieraileva klaani — tämä taulu on jaettu.',
    visitingClansMany: '🤝 {names} ovat vierailevia klaaneja — tämä taulu on jaettu.',
    visitingPlayersOne: '🤝 1 pelaaja vierailee toisesta klaanista.',
    visitingPlayersMany: '🤝 Vierailevia pelaajia muista klaaneista: {n}.',
    phaseRunning: 'käynnissä',
    phaseUpcoming: 'ei alkanut',
    phaseEnded: 'päättynyt',
    phaseDraft: 'luonnos',
    contextVisitingTeamsOne: 'klaanien välinen · 1 vieraileva joukkue',
    contextVisitingTeamsMany: 'klaanien välinen · vierailevia joukkueita: {n}',
    contextVisitingPlayersOne: '1 vieraileva pelaaja',
    contextVisitingPlayersMany: 'vierailevia pelaajia: {n}',
    shareButton: 'Jaa kanavalle',
    sharedBy: '-# Jakoi {who}',
    fieldFormat: 'Muoto',
    fieldTeams: 'Joukkueet',
    fieldPlayers: 'Pelaajat',
    fieldTilesDone: 'Ruutuja tehty',
    fieldTeamScore: 'Joukkueen pisteet',
    fieldYourTiles: 'Sinun ruutusi',
    fieldAccounts: 'Tilit',
    fieldRank: 'Sijoitus',
    fieldRoster: 'Kokoonpano',
    fieldScore: 'Pisteet',
  },

  stats: {
    rank: 'Sija {rank}/{total} klaanissa {clan}',
  },

  board: {
    starts: 'Alkaa {when}.',
    ends: 'Päättyy {when}.',
    finished: 'Tämä taulu on päättynyt.',
    notScheduled: 'Ei vielä aikataulutettu.',
    hidden: 'Ruudut ovat yhä piilossa — taulu avautuu, kun staff paljastaa sen.',
  },

  leaderboard: { title: '🏆 {event} — tilanne' },

  rules: {
    title: '📜 {event} — näin se toimii',
    houseTitle: '📌 {clan} — talon säännöt',
    houseContinues: '**Säännöt jatkuvat** — lue ne kaikki osoitteessa',
    houseFull: 'Kaikki säännöt:',
    houseTrimmed: '-# Lyhennetty, jotta mahtuu Discordiin — pyydä staffilta koko säännöstö.',

    scoringPoints:
      '• **Pisteytys** — jokainen ruutu on omien pisteidensä arvoinen; joukkueen pisteet ovat sen suorittamien summa.',
    scoringTiles: '• **Pisteytys** — piste per ruutu; joukkueen pisteet ovat se, montako se on suorittanut.',
    modeBattleship:
      '• **Laivanupotus** — jokainen joukkue piilottaa laivastonsa laudan alle. Kun joukkueesi suorittaa valitsemansa ruudun, ammutaan kyseiseen ruutuun jokaisen kilpailijan laudalla.',
    modeBattleshipEvery:
      '• **Laivanupotus** — jokainen joukkue piilottaa laivastonsa laudan alle. Minkä tahansa ruudun suorittaminen ampuu kyseiseen ruutuun jokaisen kilpailijan laudalla.',
    modeBattleshipPoints: '• **Osumat** — laivaan osuminen tuo {hit} pistettä, ja sen upottaminen {sink} lisää.',
    modeBattleshipEnd: '• **Aikainen loppu** — tapahtuma päättyy heti, kun vain yksi laivasto on enää pinnalla.',
    modeTerritory:
      '• **Aluesota** — jokainen kartan alue on haaste. Paras tulos pitää alueen, ja jokainen pitämäsi alue tuo pisteitä joka tunti.',
    modeTerritoryAdjacent: '• **Hyökkäys** — voit valloittaa vain alueita, jotka rajoittuvat jo pitämiisi alueisiin.',
    modeTerritoryArea: '• **Alueryhmät** — kun pidät hallussasi kaikki alueryhmän alueet, saat {n} tunnissa.',
    modeElimination:
      '• **Karsinta** — jokainen kierros kestää {hours} tuntia ja avaa omat ruutunsa. Vain tässä kierroksessa kertyvät pisteet lasketaan, ja heikoimmat joukkueet putoavat kierroksen päättyessä.',
    modeEliminationJoin:
      '• **Pudonnut** — pelaat edelleen: liityt yhteen heikoimmista joukkueista, jotka ovat vielä mukana.',
    modeEliminationDraft: '• **Pudonnut** — pelaat edelleen: mukana olevat kapteenit valitsevat sinut joukkueisiinsa.',
    modeEliminationOut: '• **Pudonnut** — joukkueesi istuu loput pelit sivussa, mutta säilyttää sijoituksensa.',
    modeSnakes:
      '• **Oikotiet ja kallot** — jokainen tien askel on ruutu. Suorita ruutu, jolla seisot, ja noppa heittää sinua eteenpäin. Oikotiet vievät eteenpäin, kallot palauttavat taaksepäin.',
    modeSnakesFinish: '• **Voitto** — ensimmäinen maaliin ylittävä joukkue voittaa.',
    tileRace:
      '• **Ruutukisa** — taulu on järjestetty rata. Etenette sitä pitkin; kauimmainen ruutunne on sijoituksenne.',
    raceEase:
      '• **Helpottuu ajan myötä** — {hours} tunnin välein alusta lukien seuraava askel saa helpomman vaihtoehdon. Kumpi tahansa versio suorittaa ruudun.',
    raceLifelines:
      '• **Oljenkorret** — {n} per joukkue koko kisan ajaksi. Käyttäkää yksi ruutuun, johon olette jumissa, niin sen helpompi vaihtoehto aukeaa. Näette sen vasta käytön jälkeen.',
    raceLifelinesWait:
      ' Oljenkorsi toimii ruutuun, kun se on ollut teille auki {hours} tuntia.',
    revealScheduled:
      '• **Paljastukset** — ruudut avautuvat staffin asettaman aikataulun mukaan. Ruutu, jota et vielä näe, ei yksinkertaisesti ole auennut.',
    revealIntervalOne: '• **Paljastukset** — yksi ruutu arvotaan {order} {minutes} minuutin välein.',
    revealIntervalMany: '• **Paljastukset** — {n} ruutua arvotaan {order} {minutes} minuutin välein.',
    revealOrderRandom: 'satunnaisesti',
    revealOrderBoard: 'taulun järjestyksessä',
    revealBounty:
      '• **Palkkio** — tasan yksi ruutu on auki kerrallaan. Ensimmäisenä sen suorittava joukkue sulkee sen, ja seuraava arvotaan.',
    revealRotating:
      '• **Kierto** — {n} ruutua on auki yhtä aikaa; vanhimmat vanhenevat uusien tullessa. Suorita ne, kun ne ovat auki.',
    revealAll: '• **Paljastukset** — koko taulu on auki alusta asti.',
    notRevealed:
      '• **Ei vielä paljastettu** — staff avaa taulun, kun tapahtuma alkaa. Kukaan ei näe ruutuja sitä ennen.',
    lockout: '• **Lukitus** — ensimmäisenä ruudun suorittava joukkue vie sen. Kukaan muu ei voi enää pisteyttää sitä.',
    firstBonus: '• **Ensimmäisen bonus** — ruudun ensimmäisenä suorittava joukkue saa {amount} lisäpistettä.',
    pieceSets:
      '• **Sarjat** — sarjaruudussa jokainen osa tuo omat pisteensä heti kun joukkue saa sen valmiiksi, ja sarjabonus maksetaan, kun koko sarja on valmis.',
    tierBonus:
      '• **Tasobonus** — suorita jokainen tason ruutu saadaksesi lisäpisteitä: {list}. Tulee laudan päälle, kuten tehtävä.',
    decay:
      '• **Lasku** — ruutu on täydet pisteet auetessaan ja liukuu {pct} prosenttiin {hours} tunnissa. Nopeat suoritukset tuottavat enemmän.',
    growth:
      '• **Kasvu** — ruutu alkaa täydestä arvosta ja nousee {pct} prosenttiin {hours} tunnissa. Odottaminen tuottaa enemmän.',
    missions:
      '• **Tehtävät** — lisätavoitteita, jotka paljastetaan kesken tapahtuman, {when}. Kukaan ei näe tehtävää ennen sen julkistusta.',
    missionWhenInterval: '{minutes} minuutin välein',
    missionWhenScheduled: 'aikataulun mukaan',
    missionWhenManual: 'kun staff pudottaa ne',
    missionBonusNote:
      '-# Tehtäväpisteet ovat **bonus** — ne lisätään pisteisiisi mutta ei koskaan taulun kokonaissummaan, joten taulu ei voi pidentyä kesken tapahtuman.',
    missionAnnouncedCount: 'Julkistettu tähän mennessä: {announced}/{total}.',
    startProofStrict:
      '• **Aloituskuva** — jokainen pelaaja toimittaa yhden kuvakaappauksen aloituksen jälkeen, paikassa joka arvotaan aloitushetkellä. Kunnes toimitat omasi, lähetyksesi hylätään.',
    startProofFlag:
      '• **Aloituskuva** — jokainen pelaaja toimittaa yhden kuvakaappauksen aloituksen jälkeen, paikassa joka arvotaan aloitushetkellä. Kunnes toimitat omasi, kaikki lähettämäsi merkitään tarkistettavaksi.',
    startProofSession:
      '-# Kirjaudu ensin ulos ja takaisin sisään — hiscores tallentuu vain uloskirjautuessa, joten kuvasi täytyy ottaa {minutes} minuutin sisällä tuoreesta sisäänkirjautumisesta.',
    teamChoice: '• **Joukkueet** — valitset joukkueesi ilmoittautuessasi; staff hyväksyy sen.',
    captainInvites: '• **Joukkueet** — kapteenit jakavat itse kutsulinkkejä omalle puolelleen.',
    entryFee: '• **Osallistumismaksu** — {amount} per ilmoittautuminen.',
    prizePool: '• **Palkintopotti** — {amount} ja kasvaa jokaisella hyväksytyllä ilmoittautumisella.',

    trackingHeading: '**Näin saat suorituksen kirjatuksi**',
    trackingPlugin: '• **Anvil-lisäosalla** — se lähettää puolestasi. Ei muuta tekemistä kuin pelaaminen.',
    trackingHiscoresAll:
      '• **Ei lisäosaa?** Jokainen ruutu tässä luetaan **virallisesta hiscoresista**, joten ne eivät vaadi minkäänlaista klienttiä — mutta hiscores tallentuu vain kun **kirjaudut ulos**, ja päivittyy tasatunnein. Pelaa → kirjaudu ulos → odota tasatuntia.',
    trackingHiscoresSome:
      '• **Ei lisäosaa?** {n} näistä ruuduista luetaan **virallisesta hiscoresista**, joten ne eivät vaadi minkäänlaista klienttiä — mutta hiscores tallentuu vain kun **kirjaudut ulos**, ja päivittyy tasatunnein. Pelaa → kirjaudu ulos → odota tasatuntia.',
    trackingProofAll:
      '• **Dropit, tapot ja aikarajoitetut tehtävät** vaativat todisteen — tässä jokainen ruutu. Lisäosa arkistoi sen automaattisesti; ilman sitä lataat kuvakaappauksen itse {where}.',
    trackingProofSome:
      '• **Dropit, tapot ja aikarajoitetut tehtävät** vaativat todisteen — näistä {n}. Lisäosa arkistoi sen automaattisesti; ilman sitä lataat kuvakaappauksen itse {where}.',
    trackingWhereUrl: 'tapahtuman taululla olevasta ruudusta: {url}',
    trackingWhereNoUrl: 'tapahtuman taululla olevasta ruudusta',
    trackingKeepShot:
      '-# Ota joka tapauksessa itse kuvakaappaus kaikesta isosta — se ei maksa mitään ja ratkaisee jokaisen kiistan.',
  },

  me: {
    title: '👤 {who} — {event}',
    notEnteredTitle: '🔍 Et ole tällä taululla',
    notEntered: 'Et ole ilmoittautunut tapahtumaan **{event}**.',
    notEnteredWhere: 'Ilmoittautuminen ja profiilisi löytyvät osoitteesta {url}.',
    onTeam: 'Olet joukkueessa **{team}**.',
    onTeamRanked: 'Olet joukkueessa **{team}** — {place}/{total}.',
    noTeamYet: 'Olet ilmoittautunut, mutta et ole vielä joukkueessa.',
    finishedHiddenOne: 'Olet suorittanut 1 ruudun — nimet näkyvät, kun taulu paljastetaan.',
    finishedHiddenMany: 'Olet suorittanut {n} ruutua — nimet näkyvät, kun taulu paljastetaan.',
    finishedHeading: '**Suorittamasi ruudut**',
    nothingYet: 'Sinulle ei ole vielä kirjattu yhtään ruutua.',
    notEnteredOther: '{who} ei ole ilmoittautunut tapahtumaan **{event}**.',
    onTeamOther: '{who} on joukkueessa **{team}**.',
    onTeamRankedOther: '{who} on joukkueessa **{team}** — {place}/{total}.',
    noTeamYetOther: '{who} on ilmoittautunut, mutta ei ole vielä joukkueessa.',
    finishedHiddenOneOther: '{who} on suorittanut 1 ruudun — nimet näkyvät, kun taulu paljastetaan.',
    finishedHiddenManyOther: '{who} on suorittanut {n} ruutua — nimet näkyvät, kun taulu paljastetaan.',
    finishedHeadingOther: '**Ruudut jotka {who} suoritti**',
    nothingYetOther: '{who} ei ole vielä saanut kirjatuksi yhtään ruutua.',
  },

  team: {
    noTeamsTitle: '🔍 Ei vielä joukkueita',
    noTeamsBody: 'Tapahtumassa **{event}** ei ole vielä joukkueita.',
    noMatchTitle: '🔍 Ei tällaista joukkuetta',
    noMatch: 'Mikään joukkue tapahtumassa **{event}** ei vastaa hakua "{needle}".',
    noneOfYours: 'Et ole joukkueessa — kirjoita nimi hakeaksesi.',
    teamsList: '**Joukkueet:** {names}',
    standing: '{place}/{total} — {score}{bonus} · {pct}% taulusta.',
    bonusSuffix: ' (⚡+{n} tehtäväbonus)',
    visitingWholeTeam: '🤝 Vieraileva klaani: {names}',
    visitingSomeOne: '🤝 1 vieraileva pelaaja: {names}',
    visitingSomeMany: '🤝 Vierailevia pelaajia ({n}): {names}',
    recentHeading: '**Viimeisimmät ruudut**',
    hiddenBoard: 'Tapahtuman **{event}** ruutuja ei ole vielä paljastettu — joukkuekortit avautuvat, kun taulu avautuu.',
  },

  apply: {
    title: '📝 {event} — näin pääset mukaan',
    drafted: '**Olet mukana** — sinut on jo draftattu joukkueeseen. Ei muuta tehtävää kuin pelata.',
    approved: '**Olet ilmoittautunut ja hyväksytty.** Sinut sijoitetaan joukkueeseen ennen tapahtuman alkua.',
    pending: '**Ilmoittautumisesi on sisällä** ja odottaa staffin hyväksyntää. Ei muuta tehtävää.',
    open: '**Ilmoittautuminen on auki.**',
    notOpenYet: '**Ilmoittautuminen ei ole vielä auennut.**',
    eventStarted: '**Tapahtuma on alkanut**, joten ilmoittautuminen on suljettu. Kysy staffilta, mahtuuko vielä mukaan.',
    closed: '**Ilmoittautuminen on suljettu.**',
    closesIn: 'Se sulkeutuu {when}.',
    opensIn: 'Se aukeaa {when}.',
    fee: 'Osallistuminen maksaa {amount} — staff kertoo, minne lähetät sen.',
    feePerAccount: 'Osallistuminen maksaa {amount} per tili — staff kertoo, minne lähetät sen.',
    feeSplit: '{member} klaanin jäsenille, {guest} vieraille',
    signUpAt: '**Ilmoittaudu:** {url}',
    noAccountUrl:
      '-# Anvil ei vielä tunne tiliäsi. Yhdistä RSN:si ensin osoitteessa {url}/profile — ilmoittautumiset kiinnittyvät tiliin, eivät Discord-nimeen.',
    noAccountNoUrl:
      '-# Anvil ei vielä tunne tiliäsi. Yhdistä RSN:si ensin profiilisivullasi — ilmoittautumiset kiinnittyvät tiliin, eivät Discord-nimeen.',
  },

  next: {
    title: '⏭️ {event} — mitä seuraavaksi',
    eventStarts: '🚩 Tapahtuma alkaa',
    eventEnds: '🏁 Tapahtuma päättyy',
    nextTile: '🎲 Seuraava ruutu arvotaan',
    nextMission: '⚡ Seuraava tehtävä',
    signupsClose: '📝 Ilmoittautuminen sulkeutuu',
    nothingEnded: 'Kellossa ei ole enää mitään — tämä taulu on päättynyt.',
    nothingScheduled: 'Mitään ei ole aikataulutettu. Staff pudottaa seuraavan, kun pudottaa.',
    hiddenMissionsOne: '-# 1 tehtävä on vielä tulossa, julkistetaan kun staff pudottaa sen.',
    hiddenMissionsMany: '-# Tehtäviä on vielä tulossa: {n}, julkistetaan kun staff pudottaa ne.',
  },

  help: {
    title: '🔨 Tämän Anvil voi kertoa sinulle',
    privateNote:
      '-# Vastaukset näkyvät vain sinulle. Käytä vastauksen alla olevaa **{share}**-painiketta lähettääksesi sen kanavalle.',
    subs: {
      board: 'Taulu joka on juuri nyt käynnissä',
      leaderboard: 'Joukkueiden tilanne',
      rules: 'Näin taulu toimii — pisteytys, paljastukset, todisteet ja klaanin talon säännöt',
      apply: 'Näin pääset mukaan — ilmoittautuminen, maksu ja oma tilanteesi',
      next: 'Mitä on tulossa — seuraava paljastus, tehtävä tai määräaika',
      me: 'Joukkueesi, ruutusi, sijoituksesi',
      help: 'Mitä Anvil voi kertoa täällä',
      team: 'Joukkueen kortti — pisteet, kokoonpano, viimeisimmät ruudut',
    },
    command: 'Anvil — tarkista klaanin taulu',
    optionTeamName: 'Joukkueen nimi (jätä tyhjäksi omalle joukkueellesi)',
  },

  errors: {
    dm: 'Aja tämä klaanisi Discord-palvelimella — taulukomennon täytyy tietää, mikä klaani kysyy.',
    wrongGuild:
      'Tämä botti on yhdistetty eri palvelimeen kuin klaanin **{clan}** Anvil. Pyydä adminia tarkistamaan palvelimen tunnus Integrations-kohdasta.',
    unknownCommand: 'Anvil ei vastaa komentoon {command} — kokeile {suggestion}.',
    unknownSub: 'Tuntematon komento. Kokeile {list}.',
    noBoards: 'Klaanilla **{clan}** ei ole vielä tauluja.',
    noBoardsStaff: 'Staff voi tehdä sellaisen osoitteessa {url}/admin/events/new.',
    failed: 'Anvil törmäsi virheeseen. Admin voi tarkistaa sivuston lokit.',
    unsupported: 'Tätä vuorovaikutustyyppiä ei vielä tueta.',
    shareExpired: 'Tuo vastaus on liian vanha jaettavaksi — aja komento uudelleen.',
  },

  commands: {
    sotw: 'Skill of the Week — livetilanne',
    botw: 'Boss of the Week — livetilanne',
    eff: 'Tehokkuus (pelatut tunnit/bossitunnit) — tulostaulu ja oma sijoituksesi',
    coffer: 'Klaanikirstu — saldo, lahjoittajat ja staffin lisäys/poisto',
    clog: 'Collection log — jäsenen määrä ja klaanin parhaat keräilijät',
    luck: 'Droppionni — klaanin kuivin ja onnekkain, tai jäsenen',
    setup: 'Lue asennusopas — yleiskatsaus tai yksi vaihe, linkin kanssa',
  },

  multi: {
    liveTitle: '📋 Aktiiviset taulut',
    liveIntro: '{n} taulua on aktiivisena juuri nyt.',
    standingsTitle: '🏆 Aktiiviset tilanteet',
    standingsIntro: 'Tilanne {n} aktiivisen taulun kesken.',
    teamsOne: '1 joukkue',
    teamsMany: '{n} joukkuetta',
    leader: 'johdossa {team} ({score})',
  },

  weekly: {
    sotwTitle: '📈 {title}',
    botwTitle: '⚔️ {title}',
    sotwEmpty: 'Klaanissa {clan} ei ole Skill of the Week -kisaa käynnissä juuri nyt.',
    botwEmpty: 'Klaanissa {clan} ei ole Boss of the Week -kisaa käynnissä juuri nyt.',
    ends: 'Päättyy {when}.',
    noEntries: 'Kukaan ei ole vielä ilmoittautunut.',
    you: 'Sinä: {place}/{total}.',
    youNone: 'Et ole ilmoittautunut — liity mukaan lisäosassa tai sivustolla.',
    fieldMetric: 'Mittari',
    fieldEntries: 'Ilmoittautuneita',
  },

  eff: {
    title: '⚡ Tehokkuus — {metric}',
    empty: 'Ei vielä tehokkuusdataa — jäsenet tarvitsevat ensin tilastojen päivityksen.',
    you: 'Sinä: #{rank}/{total}.',
    fieldRanked: 'Sijoitettuja',
  },

  coffer: {
    title: '💰 {clan} — kirstu',
    none: 'Ei vielä kirstua — {clan} ei ole kirjannut yhtään gp-siirtoa.',
    available: 'Käytettävissä',
    reserved: 'Varattu',
    pending: 'Odottaa',
    donorsHeading: '**Suurimmat lahjoittajat**',
    recentHeading: '**Viimeisimmät siirrot**',
    needAccount:
      'Yhdistä Anvil-tilisi sivustolla ensin — kirstun muutokset on sidottu sivuston kirjautumiseesi, ei Discord-nimeesi.',
    notStaff: 'Vain rahastonhoitajat, adminit ja omistajat voivat siirtää kirstua.',
    badAmount: 'Anna lisättävä tai poistettava summa, esim. `5m` tai `2500000`.',
    outOfRange: 'Summa on sallitun alueen ulkopuolella.',
    added: '✅ Lisättiin {amount} kirstuun — {available} käytettävissä nyt.',
    removed: '✅ Poistettiin {amount} kirstusta — {available} käytettävissä nyt.',
  },

  clog: {
    title: '📖 {who} — collection log',
    notSynced: '{who} ei ole vielä synkronoinut collection logia — synkronoi se Anvil-lisäosasta.',
    rankLine: '#{rank}/{total} keräilijästä klaanissa {clan}.',
    topHeading: '**Parhaat keräilijät**',
    slots: 'Slots',
    collectors: 'Keräilijät',
  },

  luck: {
    boardsTitle: '🍀 {clan} — onni',
    memberTitle: '🍀 {who} — onni',
    dryHeading: '**Kuivin**',
    spoonedHeading: '**Onnekkain**',
    emptyBoards: 'Ei vielä onnidataa — jäsenten täytyy synkronoida collection loginsa.',
    notSynced: '{who} ei ole vielä synkronoinut collection logia.',
    totalLine: 'Yhteensä: {net} yli {items} seuratun dropin.',
    fromLogs: '{n} synkronoidusta lokista.',
  },

  guide: {
    notFound: 'Minulla ei ole sen nimistä opasta.',
    stepsHeading: '**Vaiheet**',
    stepsField: 'Vaiheet',
    stepTitle: 'Vaihe {n}/{total} — {title}',
    noSuchStep: 'Tässä oppaassa on {total} vaihetta — valitse numero väliltä 1–{total}.',
    readFull: '📖 Lue koko opas: {url}',
    openStep: '🔗 Avaa tämä vaihe sivustolla: {url}',
    jumpHint: '-# Hyppää vaiheeseen: `/setup topic:{topic} step:1`',
  },
};

export default fi;
