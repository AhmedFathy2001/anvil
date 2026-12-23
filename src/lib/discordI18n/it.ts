import type { PartialDiscordDict } from './en';

// Italiano — Italian.
//
// I nomi dei comandi restano in inglese: chi legge in italiano digita comunque `/bingo board`, e un
// nome di comando tradotto è un comando che nessuno trova. Lo stesso vale per “Powered by Anvil”.
// Tutto il resto — la spiegazione, l’ordine, il perché — è in italiano.

const it: PartialDiscordDict = {
  common: {
    noTeams: '_Ancora nessuna squadra._',
    moreOnSite: '+{n} altre sul sito',
    more: '+{n} altre',
    synced: 'Sincronizzato {when}',
    bonusLegend:
      '⚡ bonus missione — guadagnato sopra al totale del tabellone, quindi conta nel punteggio ma non nella percentuale.',
    visitingClansOne: '🤝 {names} è un clan in visita — questo tabellone è condiviso.',
    visitingClansMany: '🤝 {names} sono clan in visita — questo tabellone è condiviso.',
    visitingPlayersOne: '🤝 1 giocatore è in visita da un altro clan.',
    visitingPlayersMany: '🤝 {n} giocatori sono in visita da altri clan.',
    phaseRunning: 'in corso',
    phaseUpcoming: 'non iniziato',
    phaseEnded: 'concluso',
    phaseDraft: 'bozza',
    contextVisitingTeamsOne: 'tra clan · 1 squadra in visita',
    contextVisitingTeamsMany: 'tra clan · {n} squadre in visita',
    contextVisitingPlayersOne: '1 giocatore in visita',
    contextVisitingPlayersMany: '{n} giocatori in visita',
    shareButton: 'Condividi nel canale',
    sharedBy: '-# Condiviso da {who}',
    fieldFormat: 'Formato',
    fieldTeams: 'Squadre',
    fieldPlayers: 'Giocatori',
    fieldTilesDone: 'Caselle fatte',
    fieldTeamScore: 'Punteggio squadra',
    fieldYourTiles: 'Le tue caselle',
    fieldAccounts: 'Account',
    fieldRank: 'Posizione',
    fieldRoster: 'Rosa',
    fieldScore: 'Punteggio',
  },

  stats: {
    rank: '#{rank} di {total} in {clan}',
  },

  board: {
    starts: 'Inizia {when}.',
    ends: 'Finisce {when}.',
    finished: 'Questo tabellone è finito.',
    notScheduled: 'Non ancora programmato.',
    hidden: 'Le caselle sono ancora nascoste — il tabellone si apre quando lo staff lo svela.',
  },

  leaderboard: { title: '🏆 {event} — classifica' },

  rules: {
    title: '📜 {event} — come funziona',
    houseTitle: '📌 {clan} — regole della casa',
    houseContinues: '**Le regole proseguono** — leggile tutte su',
    houseFull: 'Regole complete:',
    houseTrimmed: '-# Accorciate per stare in Discord — chiedi allo staff il regolamento completo.',

    scoringPoints:
      '• **Punteggio** — ogni casella vale i propri punti; il punteggio di una squadra è la somma di ciò che ha completato.',
    scoringTiles: '• **Punteggio** — un punto per casella; il punteggio di una squadra è quante ne ha completate.',
    modeBattleship:
      '• **Battaglia navale** — ogni squadra nasconde una flotta sotto il tabellone. Completando una casella scelta dalla vostra squadra, si spara su quella casella nel tabellone di ogni avversario.',
    modeBattleshipEvery:
      '• **Battaglia navale** — ogni squadra nasconde una flotta sotto il tabellone. Completando una qualsiasi casella si spara su quella casella nel tabellone di ogni avversario.',
    modeBattleshipPoints:
      '• **Colpi** — colpire una nave aggiunge {hit} al punteggio, e affondarla ne aggiunge altri {sink}.',
    modeBattleshipEnd: '• **Fine anticipata** — l’evento termina appena resta una sola flotta a galla.',
    modeTerritory:
      '• **Guerra dei territori** — ogni regione della mappa è una sfida. Il risultato migliore tiene la regione, e ogni regione che tenete fa guadagnare punti ogni ora.',
    modeTerritoryAdjacent: '• **Attacco** — potete conquistare solo regioni confinanti con quelle che già tenete.',
    modeTerritoryArea: '• **Zone** — tenere tutte le regioni di una zona aggiunge {n} all’ora.',
    modeElimination:
      '• **Eliminazione** — ogni round dura {hours} ore e apre le proprie caselle. Conta solo quello che segnate in questo round, e le squadre più basse escono alla sua fine.',
    modeEliminationJoin:
      '• **Eliminati** — continuate a giocare: vi unite a una delle squadre più basse ancora in gara.',
    modeEliminationDraft:
      '• **Eliminati** — continuate a giocare: i capitani ancora in gara vi scelgono per le loro squadre.',
    modeEliminationOut: '• **Eliminati** — la vostra squadra resta fuori dal resto, ma mantiene il suo piazzamento.',
    modeSnakes:
      '• **Scorciatoie e teschi** — ogni passo del percorso è una casella. Completate quella su cui siete e il dado vi fa avanzare. Le scorciatoie vi fanno avanzare, i teschi vi fanno tornare indietro.',
    modeSnakesFinish: '• **Vittoria** — vince la prima squadra che taglia il traguardo.',
    tileRace:
      '• **Corsa a caselle** — il tabellone è un percorso ordinato. Avanzate lungo di esso; la casella più lontana è la vostra posizione.',
    raceEase:
      '• **Più facile col tempo** — ogni {hours} ore dall’inizio, il passo successivo riceve un’opzione più facile. Una qualsiasi delle due versioni completa la casella.',
    raceLifelines:
      '• **Aiuti** — {n} per squadra per tutta la corsa. Usatene uno su una casella su cui siete bloccati per aprire la sua opzione più facile. Vedete qual è solo dopo averlo usato.',
    raceLifelinesWait:
      ' Un aiuto funziona su una casella quando è aperta per voi da {hours} ore.',
    revealScheduled:
      '• **Aperture** — le caselle si aprono secondo un calendario deciso dallo staff. Una casella che non vedi ancora semplicemente non si è aperta.',
    revealIntervalOne: '• **Aperture** — una casella viene estratta {order} ogni {minutes} minuti.',
    revealIntervalMany: '• **Aperture** — {n} caselle vengono estratte {order} ogni {minutes} minuti.',
    revealOrderRandom: 'a caso',
    revealOrderBoard: 'nell’ordine del tabellone',
    revealBounty:
      '• **Taglia** — è aperta esattamente una casella per volta. La prima squadra che la completa la chiude, e viene estratta la successiva.',
    revealRotating:
      '• **Rotazione** — {n} caselle restano aperte insieme; le più vecchie scadono man mano che ne escono di nuove. Completatele finché sono lì.',
    revealAll: '• **Aperture** — tutto il tabellone è aperto fin dall’inizio.',
    notRevealed:
      '• **Non ancora svelato** — lo staff apre il tabellone all’inizio dell’evento. Prima nessuno vede le caselle.',
    lockout: '• **Esclusiva** — la prima squadra che completa una casella se la prende. Nessun altro può più segnarla.',
    firstBonus: '• **Bonus primo arrivato** — la prima squadra su una casella guadagna {amount} punti extra.',
    pieceSets:
      '• **Set** — in una casella set ogni pezzo vale i suoi punti appena la squadra lo completa, e il bonus del set arriva quando l’intero set è fatto.',
    tierBonus:
      '• **Bonus di livello** — completa tutte le caselle di un livello per punti extra: {list}. Si aggiunge al tabellone, come una missione.',
    decay:
      '• **Calo** — una casella vale punti pieni quando si apre e scende al {pct}% nell’arco di {hours} ore. Chiudere presto rende di più.',
    growth:
      '• **Crescita** — una casella parte dal valore pieno e sale al {pct}% nell’arco di {hours} ore. Aspettare rende di più.',
    missions:
      '• **Missioni** — obiettivi extra svelati a evento in corso, {when}. Nessuno ne vede una prima che sia annunciata.',
    missionWhenInterval: 'ogni {minutes} minuti',
    missionWhenScheduled: 'secondo un calendario',
    missionWhenManual: 'quando le lancia lo staff',
    missionBonusNote:
      '-# I punti missione sono un **bonus** — si aggiungono al tuo punteggio ma mai al totale del tabellone, quindi il tabellone non può allungarsi a evento in corso.',
    missionAnnouncedCount: '{announced} su {total} annunciate finora.',
    startProofStrict:
      '• **Scatto di partenza** — ogni giocatore consegna uno screenshot dopo l’avvio, in un luogo estratto nel momento della partenza. Finché non consegni il tuo, tutto ciò che invii viene rifiutato.',
    startProofFlag:
      '• **Scatto di partenza** — ogni giocatore consegna uno screenshot dopo l’avvio, in un luogo estratto nel momento della partenza. Finché non consegni il tuo, tutto ciò che invii viene segnalato per revisione.',
    startProofSession:
      '-# Prima disconnettiti e riconnettiti — gli hiscores si salvano solo al logout, quindi il tuo scatto deve stare entro {minutes} minuti da un accesso fresco.',
    teamChoice: '• **Squadre** — scegli la tua squadra quando ti iscrivi; lo staff la approva.',
    captainInvites: '• **Squadre** — i capitani distribuiscono da soli i link d’invito per la propria parte.',
    entryFee: '• **Quota d’iscrizione** — {amount} per iscrizione.',
    prizePool: '• **Montepremi** — {amount} e in crescita a ogni iscrizione approvata.',

    trackingHeading: '**Come ti viene accreditato**',
    trackingPlugin: '• **Con il plugin Anvil** — invia al posto tuo. Non c’è altro da fare che giocare.',
    trackingHiscoresAll:
      '• **Niente plugin?** Ogni casella qui legge dagli **hiscores ufficiali**, quindi non serve alcun client — ma gli hiscores si salvano solo quando **ti disconnetti**, e si aggiornano allo scoccare dell’ora. Gioca → disconnettiti → aspetta l’ora.',
    trackingHiscoresSome:
      '• **Niente plugin?** {n} di queste caselle leggono dagli **hiscores ufficiali**, quindi non serve alcun client — ma gli hiscores si salvano solo quando **ti disconnetti**, e si aggiornano allo scoccare dell’ora. Gioca → disconnettiti → aspetta l’ora.',
    trackingProofAll:
      '• **Drop, kill e prove a tempo** richiedono una prova — qui ogni singola casella. Il plugin la archivia da solo; senza, carichi tu stesso uno screenshot {where}.',
    trackingProofSome:
      '• **Drop, kill e prove a tempo** richiedono una prova — {n} di queste. Il plugin la archivia da solo; senza, carichi tu stesso uno screenshot {where}.',
    trackingWhereUrl: 'dalla casella sul tabellone dell’evento: {url}',
    trackingWhereNoUrl: 'dalla casella sul tabellone dell’evento',
    trackingKeepShot:
      '-# Tieniti comunque uno screenshot tuo di tutto ciò che conta — non costa nulla e chiude qualsiasi discussione.',
  },

  me: {
    title: '👤 {who} — {event}',
    notEnteredTitle: '🔍 Non sei su questo tabellone',
    notEntered: 'Non sei iscritto a **{event}**.',
    notEnteredWhere: 'Iscrizioni e profilo stanno su {url}.',
    onTeam: 'Sei in **{team}**.',
    onTeamRanked: 'Sei in **{team}** — {place} su {total}.',
    noTeamYet: 'Sei iscritto ma non sei ancora in una squadra.',
    finishedHiddenOne: 'Hai completato 1 casella — i nomi compaiono quando il tabellone viene svelato.',
    finishedHiddenMany: 'Hai completato {n} caselle — i nomi compaiono quando il tabellone viene svelato.',
    finishedHeading: '**Caselle che hai completato**',
    nothingYet: 'Non ti è ancora stata accreditata nessuna casella.',
    notEnteredOther: '{who} non è iscritto a **{event}**.',
    onTeamOther: '{who} è in **{team}**.',
    onTeamRankedOther: '{who} è in **{team}** — {place} su {total}.',
    noTeamYetOther: '{who} è iscritto ma non è ancora in una squadra.',
    finishedHiddenOneOther: '{who} ha completato 1 casella — i nomi compaiono quando il tabellone viene svelato.',
    finishedHiddenManyOther: '{who} ha completato {n} caselle — i nomi compaiono quando il tabellone viene svelato.',
    finishedHeadingOther: '**Caselle che {who} ha completato**',
    nothingYetOther: 'A {who} non è ancora stata accreditata nessuna casella.',
  },

  team: {
    noTeamsTitle: '🔍 Ancora nessuna squadra',
    noTeamsBody: '**{event}** non ha ancora squadre.',
    noMatchTitle: '🔍 Nessuna squadra così',
    noMatch: 'Nessuna squadra di **{event}** corrisponde a "{needle}".',
    noneOfYours: 'Non sei in una squadra — indicane una per consultarla.',
    teamsList: '**Squadre:** {names}',
    standing: '{place} su {total} — {score}{bonus} · {pct}% del tabellone.',
    bonusSuffix: ' (⚡+{n} bonus missione)',
    visitingWholeTeam: '🤝 Un clan in visita: {names}',
    visitingSomeOne: '🤝 1 giocatore in visita: {names}',
    visitingSomeMany: '🤝 {n} giocatori in visita: {names}',
    recentHeading: '**Ultime caselle**',
    hiddenBoard: 'Le caselle di **{event}** non sono ancora svelate — le schede squadra si aprono con il tabellone.',
  },

  apply: {
    title: '📝 {event} — come entrare',
    drafted: '**Ci sei** — già scelto al draft in una squadra. Non resta che giocare.',
    approved: '**Sei iscritto e approvato.** Verrai messo in una squadra prima che l’evento inizi.',
    pending: '**La tua iscrizione è arrivata** e aspetta l’approvazione dello staff. Non serve altro.',
    open: '**Le iscrizioni sono aperte.**',
    notOpenYet: '**Le iscrizioni non sono ancora aperte.**',
    eventStarted: '**L’evento è iniziato**, quindi le iscrizioni sono chiuse. Chiedi allo staff se c’è ancora posto.',
    closed: '**Le iscrizioni sono chiuse.**',
    closesIn: 'Chiudono {when}.',
    opensIn: 'Aprono {when}.',
    fee: 'L’iscrizione costa {amount} — lo staff ti dirà dove mandarli.',
    feePerAccount: 'L’iscrizione costa {amount} per account — lo staff ti dirà dove mandarli.',
    feeSplit: '{member} per i membri del clan, {guest} per gli ospiti',
    signUpAt: '**Iscriviti:** {url}',
    noAccountUrl:
      '-# Anvil non conosce ancora il tuo account. Collega prima il tuo RSN su {url}/profile — le iscrizioni si attaccano a un account, non a un nome Discord.',
    noAccountNoUrl:
      '-# Anvil non conosce ancora il tuo account. Collega prima il tuo RSN sulla tua pagina profilo — le iscrizioni si attaccano a un account, non a un nome Discord.',
  },

  next: {
    title: '⏭️ {event} — cosa arriva ora',
    eventStarts: '🚩 Inizio evento',
    eventEnds: '🏁 Fine evento',
    nextTile: '🎲 Prossima casella estratta',
    nextMission: '⚡ Prossima missione',
    signupsClose: '📝 Chiusura iscrizioni',
    nothingEnded: 'Niente più sull’orologio — questo tabellone è finito.',
    nothingScheduled: 'Niente in programma. Lo staff lancia la prossima cosa quando la lancia.',
    hiddenMissionsOne: '-# Manca ancora 1 missione, annunciata quando la lancia lo staff.',
    hiddenMissionsMany: '-# Mancano ancora {n} missioni, annunciate quando le lancia lo staff.',
  },

  help: {
    title: '🔨 Cosa può dirti Anvil',
    privateNote:
      '-# Le risposte le vedi solo tu. Usa il pulsante **{share}** sotto una risposta per pubblicarla nel canale.',
    subs: {
      board: 'Il tabellone in corso proprio adesso',
      leaderboard: 'Classifica delle squadre',
      rules: 'Come funziona il tabellone — punteggio, aperture, prove, più le regole della casa',
      apply: 'Come entrare — iscrizioni, quota, e a che punto sei',
      next: 'Cosa arriva — la prossima apertura, missione o scadenza',
      me: 'La tua squadra, le tue caselle, la tua posizione',
      help: 'Cosa può dirti Anvil qui dentro',
      team: 'La scheda di una squadra — punteggio, rosa, ultime caselle',
    },
    command: 'Anvil — guarda il tabellone del clan',
    optionTeamName: 'Nome squadra (lascia vuoto per la tua)',
  },

  errors: {
    dm: 'Lanciala nel server Discord del tuo clan — un comando sul tabellone deve sapere quale clan sta chiedendo.',
    wrongGuild:
      'Questo bot è collegato a un server diverso dall’Anvil di **{clan}**. Chiedi a un admin di controllare l’ID del server sotto Integrations.',
    unknownCommand: 'Anvil non risponde a {command} — prova {suggestion}.',
    unknownSub: 'Comando sconosciuto. Prova {list}.',
    noBoards: '**{clan}** non ha ancora tabelloni.',
    noBoardsStaff: 'Lo staff può crearne uno su {url}/admin/events/new.',
    failed: 'Anvil ha incontrato un errore nel rispondere. Un admin può controllare i log del sito.',
    unsupported: 'Quel tipo di interazione non è ancora supportato.',
    shareExpired: 'Quella risposta è troppo vecchia per essere condivisa — rilancia il comando.',
  },

  commands: {
    sotw: 'Skill of the Week — classifica in diretta',
    botw: 'Boss of the Week — classifica in diretta',
    eff: 'Classifica di efficienza (ore giocate/ore boss) e la tua posizione',
    coffer: 'La cassa del clan — saldo, donatori e aggiunte/rimozioni dello staff',
    clog: 'Registro di collezione — il conteggio di un membro e i top collezionisti del clan',
    luck: 'Fortuna ai drop — i più sfortunati e fortunati del clan, o di un membro',
    setup: 'Leggi una guida di configurazione — la panoramica o un passo, con link',
  },

  multi: {
    liveTitle: '📋 Tabelloni in diretta',
    liveIntro: '{n} tabelloni sono in diretta proprio ora.',
    standingsTitle: '🏆 Classifiche in diretta',
    standingsIntro: 'Classifica su {n} tabelloni in diretta.',
    teamsOne: '1 squadra',
    teamsMany: '{n} squadre',
    leader: 'guidata da {team} ({score})',
  },

  weekly: {
    sotwTitle: '📈 {title}',
    botwTitle: '⚔️ {title}',
    sotwEmpty: 'In {clan} non è in corso nessuno Skill of the Week al momento.',
    botwEmpty: 'In {clan} non è in corso nessun Boss of the Week al momento.',
    ends: 'Finisce {when}.',
    noEntries: 'Ancora nessun partecipante.',
    you: 'Tu: {place} su {total}.',
    youNone: 'Non partecipi — unisciti dal plugin o sul sito.',
    fieldMetric: 'Metrica',
    fieldEntries: 'Iscritti',
  },

  eff: {
    title: '⚡ Efficienza — {metric}',
    empty: 'Ancora nessun dato di efficienza — prima serve una scansione delle statistiche dei membri.',
    you: 'Tu: #{rank} su {total}.',
    fieldRanked: 'In classifica',
  },

  coffer: {
    title: '💰 {clan} — cassa',
    none: 'Ancora nessuna cassa — {clan} non ha registrato movimenti di gp.',
    available: 'Disponibile',
    reserved: 'Riservato',
    pending: 'In sospeso',
    donorsHeading: '**Migliori donatori**',
    recentHeading: '**Ultimi movimenti**',
    needAccount:
      'Collega prima il tuo account Anvil sul sito — le modifiche alla cassa sono legate al tuo accesso al sito, non al tuo nome Discord.',
    notStaff: 'Solo tesorieri, admin e owner possono muovere la cassa.',
    badAmount: 'Indica un importo da aggiungere o togliere, es. `5m` o `2500000`.',
    outOfRange: 'Quell’importo è fuori intervallo.',
    added: '✅ Aggiunti {amount} alla cassa — ora {available} disponibili.',
    removed: '✅ Tolti {amount} dalla cassa — ora {available} disponibili.',
  },

  clog: {
    title: '📖 {who} — registro di collezione',
    notSynced: '{who} non ha ancora sincronizzato un registro di collezione — sincronizzalo dal plugin Anvil.',
    rankLine: '#{rank} su {total} collezionisti in {clan}.',
    topHeading: '**Migliori collezionisti**',
    slots: 'Slot',
    collectors: 'Collezionisti',
  },

  luck: {
    boardsTitle: '🍀 {clan} — fortuna',
    memberTitle: '🍀 {who} — fortuna',
    dryHeading: '**I più sfortunati**',
    spoonedHeading: '**I più fortunati**',
    emptyBoards: 'Ancora nessun dato sulla fortuna — i membri devono sincronizzare i loro registri di collezione.',
    notSynced: '{who} non ha ancora sincronizzato un registro di collezione.',
    totalLine: 'In totale: {net} su {items} drop tracciati.',
    fromLogs: 'Da {n} registri sincronizzati.',
  },

  guide: {
    notFound: 'Non ho una guida con quel nome.',
    stepsHeading: '**Passi**',
    stepsField: 'Passi',
    stepTitle: 'Passo {n}/{total} — {title}',
    noSuchStep: 'Questa guida ha {total} passi — scegli un numero da 1 a {total}.',
    readFull: '📖 Leggi la guida completa: {url}',
    openStep: '🔗 Apri questo passo sul sito: {url}',
    jumpHint: '-# Vai a un passo: `/setup topic:{topic} step:1`',
  },
};

export default it;
