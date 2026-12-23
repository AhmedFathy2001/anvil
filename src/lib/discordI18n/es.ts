import type { PartialDiscordDict } from './en';

// Español — Spanish.
//
// Los nombres de los comandos se quedan en inglés: quien lee en español escribe igualmente
// `/bingo board`, y un nombre de comando traducido es un comando que nadie encuentra. Lo mismo vale
// para «Powered by Anvil». Todo lo demás — la explicación, el orden, el porqué — va en español.

const es: PartialDiscordDict = {
  common: {
    noTeams: '_Aún no hay equipos._',
    moreOnSite: '+{n} más en la web',
    more: '+{n} más',
    synced: 'Sincronizado {when}',
    bonusLegend:
      '⚡ bonus de misión — se gana por encima del total del tablero, así que cuenta para la puntuación pero no para el porcentaje.',
    visitingClansOne: '🤝 {names} es un clan invitado — este tablero es compartido.',
    visitingClansMany: '🤝 {names} son clanes invitados — este tablero es compartido.',
    visitingPlayersOne: '🤝 1 jugador está de visita desde otro clan.',
    visitingPlayersMany: '🤝 {n} jugadores están de visita desde otros clanes.',
    phaseRunning: 'en curso',
    phaseUpcoming: 'sin empezar',
    phaseEnded: 'terminado',
    phaseDraft: 'borrador',
    contextVisitingTeamsOne: 'entre clanes · 1 equipo invitado',
    contextVisitingTeamsMany: 'entre clanes · {n} equipos invitados',
    contextVisitingPlayersOne: '1 jugador invitado',
    contextVisitingPlayersMany: '{n} jugadores invitados',
    shareButton: 'Compartir en el canal',
    sharedBy: '-# Compartido por {who}',
    fieldFormat: 'Formato',
    fieldTeams: 'Equipos',
    fieldPlayers: 'Jugadores',
    fieldTilesDone: 'Casillas hechas',
    fieldTeamScore: 'Puntos del equipo',
    fieldYourTiles: 'Tus casillas',
    fieldAccounts: 'Cuentas',
    fieldRank: 'Puesto',
    fieldRoster: 'Plantilla',
    fieldScore: 'Puntos',
  },

  stats: {
    rank: '#{rank} de {total} en {clan}',
  },

  board: {
    starts: 'Empieza {when}.',
    ends: 'Termina {when}.',
    finished: 'Este tablero ha terminado.',
    notScheduled: 'Aún sin programar.',
    hidden: 'Las casillas siguen ocultas — el tablero se abre cuando el staff lo revela.',
  },

  leaderboard: { title: '🏆 {event} — clasificación' },

  rules: {
    title: '📜 {event} — cómo funciona',
    houseTitle: '📌 {clan} — normas del clan',
    houseContinues: '**Las normas continúan** — léelas todas en',
    houseFull: 'Normas completas:',
    houseTrimmed: '-# Recortadas para caber en Discord — pide al staff el reglamento completo.',

    scoringPoints:
      '• **Puntuación** — cada casilla vale sus propios puntos; la puntuación de un equipo es la suma de lo que ha completado.',
    scoringTiles: '• **Puntuación** — un punto por casilla; la puntuación de un equipo es cuántas ha completado.',
    modeBattleship:
      '• **Batalla naval** — cada equipo esconde una flota bajo el tablero. Al completar una casilla que vuestro equipo haya elegido, se dispara a esa casilla en el tablero de cada rival.',
    modeBattleshipEvery:
      '• **Batalla naval** — cada equipo esconde una flota bajo el tablero. Al completar cualquier casilla, se dispara a esa casilla en el tablero de cada rival.',
    modeBattleshipPoints:
      '• **Aciertos** — acertar a un barco suma {hit} a vuestra puntuación, y hundirlo suma {sink} más.',
    modeBattleshipEnd: '• **Final anticipado** — el evento termina en cuanto solo quede una flota a flote.',
    modeTerritory:
      '• **Guerra de territorios** — cada región del mapa es un desafío. El mejor resultado se queda con la región, y cada una que tengáis da puntos cada hora.',
    modeTerritoryAdjacent: '• **Ataque** — solo podéis tomar regiones junto a las que ya tenéis.',
    modeTerritoryArea: '• **Zonas** — tener todas las regiones de una zona suma {n} por hora.',
    modeElimination:
      '• **Eliminación** — cada ronda dura {hours} horas y abre sus propias casillas. Solo cuenta lo que puntuáis en esta ronda, y los equipos más bajos quedan fuera al terminar.',
    modeEliminationJoin:
      '• **Eliminados** — seguís jugando: os unís a uno de los equipos más bajos que sigan en juego.',
    modeEliminationDraft:
      '• **Eliminados** — seguís jugando: los capitanes que siguen en juego os eligen para sus equipos.',
    modeEliminationOut: '• **Eliminados** — vuestro equipo queda fuera del resto, pero conserva su puesto.',
    modeSnakes:
      '• **Atajos y calaveras** — cada paso del camino es una casilla. Completa la que pisas y el dado os mueve. Los atajos os adelantan, las calaveras os hacen retroceder.',
    modeSnakesFinish: '• **Victoria** — gana el primer equipo que cruce la meta.',
    tileRace:
      '• **Carrera de casillas** — el tablero es un recorrido ordenado. Avanzáis por él; vuestra casilla más lejana es vuestra posición.',
    raceEase:
      '• **Más fácil con el tiempo** — cada {hours} h desde el inicio, el siguiente paso recibe una opción más fácil. Cualquiera de las dos versiones completa la casilla.',
    raceLifelines:
      '• **Comodines** — {n} por equipo para toda la carrera. Gastad uno en una casilla en la que estéis atascados para abrir su opción más fácil. Solo veis cuál es después de gastarlo.',
    raceLifelinesWait:
      ' Un comodín funciona en una casilla cuando lleva {hours} h abierta para vosotros.',
    revealScheduled:
      '• **Aperturas** — las casillas se abren según un calendario fijado por el staff. Una casilla que aún no ves simplemente no se ha abierto.',
    revealIntervalOne: '• **Aperturas** — se sortea una casilla {order} cada {minutes} minutos.',
    revealIntervalMany: '• **Aperturas** — se sortean {n} casillas {order} cada {minutes} minutos.',
    revealOrderRandom: 'al azar',
    revealOrderBoard: 'en orden de tablero',
    revealBounty:
      '• **Recompensa** — hay exactamente una casilla abierta a la vez. El primer equipo que la completa la cierra, y se sortea la siguiente.',
    revealRotating:
      '• **Rotación** — {n} casillas permanecen abiertas a la vez; las más antiguas caducan según salen otras nuevas. Completadlas mientras están.',
    revealAll: '• **Aperturas** — todo el tablero está abierto desde el principio.',
    notRevealed:
      '• **Aún sin revelar** — el staff abre el tablero cuando arranca el evento. Antes nadie ve las casillas.',
    lockout: '• **Bloqueo** — el primer equipo que completa una casilla se la lleva. Nadie más puede puntuarla después.',
    firstBonus: '• **Bonus de primero** — el primer equipo en una casilla gana {amount} puntos extra.',
    pieceSets:
      '• **Conjuntos** — en una casilla de conjunto, cada pieza da sus propios puntos en cuanto tu equipo la completa, y el bonus de conjunto se paga cuando el conjunto entero está hecho.',
    tierBonus:
      '• **Bonus por nivel** — completa todas las casillas de un nivel para ganar puntos extra: {list}. Se suma aparte del tablero, como una misión.',
    decay:
      '• **Caída** — una casilla vale puntos completos al abrirse y baja al {pct}% en {hours} h. Completarla pronto da más.',
    growth:
      '• **Subida** — una casilla parte de su valor completo y sube al {pct}% en {hours} h. Esperar da más.',
    missions:
      '• **Misiones** — objetivos extra revelados durante el evento, {when}. Nadie ve una antes de que se anuncie.',
    missionWhenInterval: 'cada {minutes} minutos',
    missionWhenScheduled: 'según un calendario',
    missionWhenManual: 'cuando el staff las suelta',
    missionBonusNote:
      '-# Los puntos de misión son un **bonus** — se suman a tu puntuación pero nunca al total del tablero, así que el tablero no puede alargarse a mitad del evento.',
    missionAnnouncedCount: '{announced} de {total} anunciadas hasta ahora.',
    startProofStrict:
      '• **Foto de salida** — cada jugador entrega una captura tras el arranque, en un lugar sorteado en el momento de la salida. Hasta que entregues la tuya, se rechaza todo lo que envíes.',
    startProofFlag:
      '• **Foto de salida** — cada jugador entrega una captura tras el arranque, en un lugar sorteado en el momento de la salida. Hasta que entregues la tuya, todo lo que envíes queda marcado para revisión.',
    startProofSession:
      '-# Cierra sesión y vuelve a entrar primero — los hiscores solo se guardan al desconectar, así que tu foto debe estar dentro de los {minutes} minutos posteriores a un inicio de sesión fresco.',
    teamChoice: '• **Equipos** — eliges tu equipo al inscribirte; el staff lo aprueba.',
    captainInvites: '• **Equipos** — los capitanes reparten ellos mismos enlaces de invitación para su lado.',
    entryFee: '• **Cuota de inscripción** — {amount} por inscripción.',
    prizePool: '• **Bote** — {amount} y subiendo con cada inscripción aprobada.',

    trackingHeading: '**Cómo se te acredita**',
    trackingPlugin: '• **Con el plugin de Anvil** — envía por ti. No hay nada que hacer salvo jugar.',
    trackingHiscoresAll:
      '• **¿Sin plugin?** Cada casilla de aquí lee de los **hiscores oficiales**, así que no necesitan cliente alguno — pero los hiscores solo se guardan cuando **cierras sesión**, y se refrescan en punto. Juega → cierra sesión → espera a la hora.',
    trackingHiscoresSome:
      '• **¿Sin plugin?** {n} de estas casillas leen de los **hiscores oficiales**, así que no necesitan cliente alguno — pero los hiscores solo se guardan cuando **cierras sesión**, y se refrescan en punto. Juega → cierra sesión → espera a la hora.',
    trackingProofAll:
      '• **Drops, kills y retos cronometrados** necesitan prueba — aquí todas las casillas. El plugin la archiva solo; sin él, subes tú mismo una captura {where}.',
    trackingProofSome:
      '• **Drops, kills y retos cronometrados** necesitan prueba — {n} de estas. El plugin la archiva solo; sin él, subes tú mismo una captura {where}.',
    trackingWhereUrl: 'desde la casilla en el tablero del evento: {url}',
    trackingWhereNoUrl: 'desde la casilla en el tablero del evento',
    trackingKeepShot:
      '-# Guarda igualmente tu propia captura de todo lo importante — no cuesta nada y zanja cualquier discusión.',
  },

  me: {
    title: '👤 {who} — {event}',
    notEnteredTitle: '🔍 No estás en este tablero',
    notEntered: 'No estás inscrito en **{event}**.',
    notEnteredWhere: 'Las inscripciones y tu perfil están en {url}.',
    onTeam: 'Estás en **{team}**.',
    onTeamRanked: 'Estás en **{team}** — {place} de {total}.',
    noTeamYet: 'Estás inscrito pero todavía no tienes equipo.',
    finishedHiddenOne: 'Has completado 1 casilla — los nombres aparecen cuando se revele el tablero.',
    finishedHiddenMany: 'Has completado {n} casillas — los nombres aparecen cuando se revele el tablero.',
    finishedHeading: '**Casillas que has completado**',
    nothingYet: 'Todavía no se te ha acreditado ninguna casilla.',
    notEnteredOther: '{who} no está inscrito en **{event}**.',
    onTeamOther: '{who} está en **{team}**.',
    onTeamRankedOther: '{who} está en **{team}** — {place} de {total}.',
    noTeamYetOther: '{who} está inscrito pero todavía no tiene equipo.',
    finishedHiddenOneOther: '{who} ha completado 1 casilla — los nombres aparecen cuando se revele el tablero.',
    finishedHiddenManyOther: '{who} ha completado {n} casillas — los nombres aparecen cuando se revele el tablero.',
    finishedHeadingOther: '**Casillas que ha completado {who}**',
    nothingYetOther: 'Todavía no se ha acreditado ninguna casilla a {who}.',
  },

  team: {
    noTeamsTitle: '🔍 Aún no hay equipos',
    noTeamsBody: '**{event}** todavía no tiene equipos.',
    noMatchTitle: '🔍 No existe ese equipo',
    noMatch: 'Ningún equipo de **{event}** coincide con «{needle}».',
    noneOfYours: 'No estás en ningún equipo — nombra uno para consultarlo.',
    teamsList: '**Equipos:** {names}',
    standing: '{place} de {total} — {score}{bonus} · {pct}% del tablero.',
    bonusSuffix: ' (⚡+{n} de bonus de misión)',
    visitingWholeTeam: '🤝 Un clan invitado: {names}',
    visitingSomeOne: '🤝 1 jugador invitado: {names}',
    visitingSomeMany: '🤝 {n} jugadores invitados: {names}',
    recentHeading: '**Últimas casillas**',
    hiddenBoard: 'Las casillas de **{event}** aún no están reveladas — las fichas de equipo se abren con el tablero.',
  },

  apply: {
    title: '📝 {event} — cómo entrar',
    drafted: '**Estás dentro** — ya elegido en el draft para un equipo. Solo queda jugar.',
    approved: '**Estás inscrito y aprobado.** Te colocarán en un equipo antes de que empiece el evento.',
    pending: '**Tu inscripción está dentro** y espera a que el staff la apruebe. Nada más que hacer.',
    open: '**Las inscripciones están abiertas.**',
    notOpenYet: '**Las inscripciones aún no han abierto.**',
    eventStarted: '**El evento ya ha empezado**, así que las inscripciones están cerradas. Pregunta al staff si aún queda sitio.',
    closed: '**Las inscripciones están cerradas.**',
    closesIn: 'Cierran {when}.',
    opensIn: 'Abren {when}.',
    fee: 'La entrada cuesta {amount} — el staff te dirá dónde enviarlo.',
    feePerAccount: 'La entrada cuesta {amount} por cuenta — el staff te dirá dónde enviarlo.',
    feeSplit: '{member} para miembros del clan, {guest} para invitados',
    signUpAt: '**Inscríbete:** {url}',
    noAccountUrl:
      '-# Anvil aún no conoce tu cuenta. Vincula primero tu RSN en {url}/profile — las inscripciones cuelgan de una cuenta, no de un nombre de Discord.',
    noAccountNoUrl:
      '-# Anvil aún no conoce tu cuenta. Vincula primero tu RSN en tu página de perfil — las inscripciones cuelgan de una cuenta, no de un nombre de Discord.',
  },

  next: {
    title: '⏭️ {event} — qué viene ahora',
    eventStarts: '🚩 Empieza el evento',
    eventEnds: '🏁 Termina el evento',
    nextTile: '🎲 Próxima casilla sorteada',
    nextMission: '⚡ Próxima misión',
    signupsClose: '📝 Cierran las inscripciones',
    nothingEnded: 'Nada más en el reloj — este tablero ha terminado.',
    nothingScheduled: 'Nada programado. El staff suelta lo siguiente cuando lo suelta.',
    hiddenMissionsOne: '-# Queda 1 misión por venir, se anunciará cuando el staff la suelte.',
    hiddenMissionsMany: '-# Quedan {n} misiones por venir, se anunciarán cuando el staff las suelte.',
  },

  help: {
    title: '🔨 Esto es lo que Anvil puede contarte',
    privateNote:
      '-# Las respuestas solo las ves tú. Usa el botón **{share}** bajo una respuesta para publicarla en el canal.',
    subs: {
      board: 'El tablero que está en marcha ahora mismo',
      leaderboard: 'Clasificación de equipos',
      rules: 'Cómo funciona el tablero — puntuación, aperturas, pruebas y las normas del clan',
      apply: 'Cómo entrar — inscripciones, la cuota y cómo estás tú',
      next: 'Qué viene — la próxima apertura, misión o fecha límite',
      me: 'Tu equipo, tus casillas, tu puesto',
      help: 'Lo que Anvil puede contarte aquí dentro',
      team: 'La ficha de un equipo — puntos, plantilla, últimas casillas',
    },
    command: 'Anvil — consulta el tablero del clan',
    optionTeamName: 'Nombre del equipo (déjalo vacío para el tuyo)',
  },

  errors: {
    dm: 'Ejecútalo en el servidor de Discord de tu clan — un comando de tablero necesita saber qué clan pregunta.',
    wrongGuild:
      'Este bot está conectado a un servidor distinto al Anvil de **{clan}**. Pide a un admin que revise el ID del servidor en Integrations.',
    unknownCommand: 'Anvil no responde a {command} — prueba {suggestion}.',
    unknownSub: 'Comando desconocido. Prueba {list}.',
    noBoards: '**{clan}** todavía no tiene tableros.',
    noBoardsStaff: 'El staff puede crear uno en {url}/admin/events/new.',
    failed: 'Anvil se topó con un error al responder. Un admin puede revisar los logs del sitio.',
    unsupported: 'Ese tipo de interacción todavía no está soportado.',
    shareExpired: 'Esa respuesta es demasiado antigua para compartirla — vuelve a lanzar el comando.',
  },

  commands: {
    sotw: 'Skill of the Week — clasificación en vivo',
    botw: 'Boss of the Week — clasificación en vivo',
    eff: 'Clasificación de eficiencia (horas jugadas/horas de jefes) y tu puesto',
    coffer: 'El cofre del clan — saldo, donantes y el staff añade/quita',
    clog: 'Collection log — el recuento de un miembro y los mejores del clan',
    luck: 'Suerte en drops — los más secos y afortunados del clan, o de un miembro',
    setup: 'Lee una guía de configuración — el resumen o un paso, con enlace',
  },

  multi: {
    liveTitle: '📋 Tableros en vivo',
    liveIntro: 'Ahora mismo hay {n} tableros en marcha.',
    standingsTitle: '🏆 Clasificación en vivo',
    standingsIntro: 'Clasificación de {n} tableros en marcha.',
    teamsOne: '1 equipo',
    teamsMany: '{n} equipos',
    leader: 'liderado por {team} ({score})',
  },

  weekly: {
    sotwTitle: '📈 {title}',
    botwTitle: '⚔️ {title}',
    sotwEmpty: 'No hay ningún Skill of the Week en marcha en {clan} ahora mismo.',
    botwEmpty: 'No hay ningún Boss of the Week en marcha en {clan} ahora mismo.',
    ends: 'Termina {when}.',
    noEntries: 'Todavía no se ha inscrito nadie.',
    you: 'Tú: {place} de {total}.',
    youNone: 'No estás inscrito — únete desde el plugin o en la web.',
    fieldMetric: 'Métrica',
    fieldEntries: 'Inscritos',
  },

  eff: {
    title: '⚡ Eficiencia — {metric}',
    empty: 'Aún no hay datos de eficiencia — los miembros necesitan primero un barrido de estadísticas.',
    you: 'Tú: #{rank} de {total}.',
    fieldRanked: 'En el ranking',
  },

  coffer: {
    title: '💰 {clan} — cofre',
    none: 'No hay cofre todavía — {clan} no ha registrado movimientos de gp.',
    available: 'Disponible',
    reserved: 'Reservado',
    pending: 'Pendiente',
    donorsHeading: '**Mayores donantes**',
    recentHeading: '**Movimientos recientes**',
    needAccount:
      'Vincula primero tu cuenta de Anvil en la web — los cambios del cofre van ligados a tu inicio de sesión en la web, no a tu nombre de Discord.',
    notStaff: 'Solo tesoreros, admins y propietarios pueden mover el cofre.',
    badAmount: 'Indica una cantidad para añadir o quitar, p. ej. `5m` o `2500000`.',
    outOfRange: 'Esa cantidad está fuera de rango.',
    added: '✅ Añadido {amount} al cofre — {available} disponible ahora.',
    removed: '✅ Retirado {amount} del cofre — {available} disponible ahora.',
  },

  clog: {
    title: '📖 {who} — collection log',
    notSynced: '{who} todavía no ha sincronizado un collection log — sincronízalo desde el plugin de Anvil.',
    rankLine: '#{rank} de {total} coleccionistas en {clan}.',
    topHeading: '**Mejores coleccionistas**',
    slots: 'Ranuras',
    collectors: 'Coleccionistas',
  },

  luck: {
    boardsTitle: '🍀 {clan} — suerte',
    memberTitle: '🍀 {who} — suerte',
    dryHeading: '**Los más secos**',
    spoonedHeading: '**Los más afortunados**',
    emptyBoards: 'Aún no hay datos de suerte — los miembros tienen que sincronizar sus collection logs.',
    notSynced: '{who} todavía no ha sincronizado un collection log.',
    totalLine: 'En total: {net} en {items} drops registrados.',
    fromLogs: 'De {n} logs sincronizados.',
  },

  guide: {
    notFound: 'No tengo ninguna guía con ese nombre.',
    stepsHeading: '**Pasos**',
    stepsField: 'Pasos',
    stepTitle: 'Paso {n}/{total} — {title}',
    noSuchStep: 'Esta guía tiene {total} pasos — elige un número del 1 al {total}.',
    readFull: '📖 Lee la guía completa: {url}',
    openStep: '🔗 Abre este paso en la web: {url}',
    jumpHint: '-# Salta a un paso: `/setup topic:{topic} step:1`',
  },
};

export default es;
