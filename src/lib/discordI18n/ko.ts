import type { PartialDiscordDict } from './en';

// 한국어 — Korean.
//
// 명령어 이름 자체는 영어로 둡니다: 한국어로 읽는 사람도 입력하는 것은 `/bingo board`이고,
// 번역된 명령어 이름은 아무도 찾을 수 없는 명령어가 됩니다. "Powered by Anvil"도 마찬가지입니다.
// 그 밖의 모든 것 —— 설명, 순서, 이유 —— 은 한국어입니다.

const ko: PartialDiscordDict = {
  common: {
    noTeams: '_아직 팀이 없습니다._',
    moreOnSite: '사이트에 {n}개 더',
    more: '{n}개 더',
    synced: '동기화: {when}',
    bonusLegend: '⚡ 미션 보너스 —— 보드 총점 위에 얹혀 얻는 점수라, 점수에는 들어가지만 진행률에는 들어가지 않습니다.',
    visitingClansOne: '🤝 {names}은(는) 방문 클랜입니다 —— 이 보드는 공유되고 있습니다.',
    visitingClansMany: '🤝 {names}은(는) 방문 클랜입니다 —— 이 보드는 공유되고 있습니다.',
    visitingPlayersOne: '🤝 다른 클랜에서 1명이 방문 중입니다.',
    visitingPlayersMany: '🤝 다른 클랜에서 {n}명이 방문 중입니다.',
    phaseRunning: '진행 중',
    phaseUpcoming: '시작 전',
    phaseEnded: '종료됨',
    phaseDraft: '초안',
    contextVisitingTeamsOne: '클랜 간 · 방문 팀 1',
    contextVisitingTeamsMany: '클랜 간 · 방문 팀 {n}',
    contextVisitingPlayersOne: '방문 플레이어 1명',
    contextVisitingPlayersMany: '방문 플레이어 {n}명',
    shareButton: '채널에 공유',
    sharedBy: '-# {who} 님이 공유',
    fieldFormat: '형식',
    fieldTeams: '팀',
    fieldPlayers: '플레이어',
    fieldTilesDone: '완료한 칸',
    fieldTeamScore: '팀 점수',
    fieldYourTiles: '내 칸',
    fieldAccounts: '계정',
    fieldRank: '순위',
    fieldRoster: '명단',
    fieldScore: '점수',
  },

  stats: {
    rank: '{clan}에서 {total}명 중 {rank}위',
  },

  board: {
    starts: '{when} 시작합니다.',
    ends: '{when} 종료됩니다.',
    finished: '이 보드는 끝났습니다.',
    notScheduled: '아직 일정이 없습니다.',
    hidden: '칸이 아직 숨겨져 있습니다 —— 운영진이 공개하면 보드가 열립니다.',
  },

  leaderboard: { title: '🏆 {event} —— 순위' },

  rules: {
    title: '📜 {event} —— 진행 방식',
    houseTitle: '📌 {clan} —— 클랜 규칙',
    houseContinues: '**규칙은 이어집니다** —— 전문은 여기에서',
    houseFull: '규칙 전문:',
    houseTrimmed: '-# Discord에 맞추어 줄였습니다 —— 전체 규칙은 운영진에게 요청하세요.',

    scoringPoints: '• **점수** —— 각 칸은 자기 점수를 가지며, 팀 점수는 완료한 칸들의 합입니다.',
    scoringTiles: '• **점수** —— 칸당 1점이고, 팀 점수는 완료한 칸의 개수입니다.',
    modeBattleship: '• **배틀십** —— 각 팀은 보드 아래에 함대를 숨깁니다. 팀이 고른 칸을 완료하면, 모든 라이벌의 보드에서 그 칸을 향해 사격이 이루어집니다.',
    modeBattleshipEvery: '• **배틀십** —— 각 팀은 보드 아래에 함대를 숨깁니다. 어떤 칸을 완료하든, 모든 라이벌의 보드에서 그 칸을 향해 사격이 이루어집니다.',
    modeBattleshipPoints: '• **명중** —— 함선을 맞히면 {hit}점이 더해지고, 침몰시키면 {sink}점이 추가로 더해집니다.',
    modeBattleshipEnd: '• **조기 종료** —— 떠 있는 함대가 하나만 남는 순간 이벤트가 끝납니다.',
    modeTerritory: '• **영토 전쟁** —— 지도의 모든 지역이 도전 과제입니다. 가장 좋은 결과가 지역을 차지하며, 차지한 지역마다 매시간 점수를 얻습니다.',
    modeTerritoryAdjacent: '• **공격** —— 이미 차지한 지역에 인접한 지역만 가져갈 수 있습니다.',
    modeTerritoryArea: '• **구역** —— 한 구역의 모든 지역을 차지하면 매시간 {n}이 더해집니다.',
    modeElimination: '• **탈락전** —— 각 라운드는 {hours}시간 동안 진행되며 자체 칸을 엽니다. 이 라운드에서 얻은 점수만 계산되고, 라운드가 끝나면 최하위 팀이 탈락합니다.',
    modeEliminationJoin: '• **탈락** —— 계속 플레이합니다: 아직 남아 있는 최하위 팀 중 한 곳에 합류합니다.',
    modeEliminationDraft: '• **탈락** —— 계속 플레이합니다: 아직 남은 주장들이 자기 팀으로 여러분을 뽑습니다.',
    modeEliminationOut: '• **탈락** —— 팀은 나머지 경기를 쉬지만, 순위는 그대로 유지됩니다.',
    modeSnakes: '• **지름길과 해골** —— 길의 한 걸음 한 걸음이 칸입니다. 서 있는 칸을 완료하면 주사위가 여러분을 굴립니다. 지름길은 앞으로 보내고, 해골은 뒤로 밀어냅니다.',
    modeSnakesFinish: '• **승리** —— 결승선을 가장 먼저 통과한 팀이 이깁니다.',
    tileRace: '• **칸 레이스** —— 보드는 순서가 정해진 코스입니다. 그 위를 나아가며, 가장 멀리 간 칸이 여러분의 위치입니다.',
    raceEase:
      '• **시간이 지나면 쉬워짐** —— 시작 후 {hours}시간마다 다음 단계에 더 쉬운 선택지가 생깁니다. 어느 쪽을 끝내도 칸은 완료됩니다.',
    raceLifelines:
      '• **찬스** —— 레이스 전체에서 팀당 {n}개. 막힌 칸에 하나를 쓰면 그 칸의 더 쉬운 선택지가 열립니다. 무엇인지는 쓴 뒤에만 볼 수 있습니다.',
    raceLifelinesWait:
      ' 찬스는 칸이 여러분 팀에 열린 지 {hours}시간이 지나야 쓸 수 있습니다.',
    revealScheduled: '• **공개** —— 칸은 운영진이 정한 일정에 따라 열립니다. 아직 안 보이는 칸은 그저 아직 열리지 않은 것입니다.',
    revealIntervalOne: '• **공개** —— {minutes}분마다 {order} 1칸이 뽑힙니다.',
    revealIntervalMany: '• **공개** —— {minutes}분마다 {order} {n}칸이 뽑힙니다.',
    revealOrderRandom: '무작위로',
    revealOrderBoard: '보드 순서대로',
    revealBounty: '• **현상금** —— 한 번에 정확히 한 칸만 열립니다. 먼저 끝낸 팀이 그 칸을 닫고, 곧바로 다음 칸이 뽑힙니다.',
    revealRotating: '• **순환** —— {n}칸이 동시에 열려 있고, 새로 뽑힐 때마다 가장 오래된 칸이 만료됩니다. 열려 있는 동안 끝내세요.',
    revealAll: '• **공개** —— 보드 전체가 처음부터 열려 있습니다.',
    notRevealed: '• **아직 공개 전** —— 이벤트가 시작될 때 운영진이 보드를 엽니다. 그전에는 아무도 칸을 볼 수 없습니다.',
    lockout: '• **선점** —— 칸을 먼저 끝낸 팀이 가져갑니다. 그 뒤로는 누구도 그 칸으로 득점할 수 없습니다.',
    firstBonus: '• **선착 보너스** —— 그 칸을 처음 끝낸 팀은 {amount}점을 더 받습니다.',
    pieceSets:
      '• **세트** —— 세트 칸은 팀이 각 조각을 끝낼 때마다 그 조각의 점수가 들어오고, 세트 전체를 끝내면 세트 보너스가 들어옵니다.',
    tierBonus:
      '• **등급 보너스** —— 한 등급의 칸을 모두 끝내면 추가 점수: {list}. 미션처럼 보드와 별도로 더해집니다.',
    decay: '• **가치 감소** —— 칸은 열릴 때 만점이고 {hours}시간에 걸쳐 {pct}%까지 내려갑니다. 빨리 끝낼수록 점수가 큽니다.',
    growth: '• **가치 상승** —— 칸은 만점에서 시작해 {hours}시간에 걸쳐 {pct}%까지 올라갑니다. 기다릴수록 점수가 큽니다.',
    missions: '• **미션** —— 이벤트 도중에 공개되는 추가 목표, {when}. 공지 전에는 아무도 보지 못합니다.',
    missionWhenInterval: '{minutes}분마다',
    missionWhenScheduled: '예정표에 따라',
    missionWhenManual: '운영진이 떨어뜨릴 때',
    missionBonusNote:
      '-# 미션 점수는 **보너스**입니다 —— 내 점수에는 더해지지만 보드 총점에는 결코 더해지지 않으므로, 보드가 도중에 길어지는 일은 없습니다.',
    missionAnnouncedCount: '지금까지 {total}개 중 {announced}개 공지됨.',
    startProofStrict:
      '• **시작 인증샷** —— 모든 플레이어는 개시 이후에 스크린샷 한 장을 제출합니다. 장소는 개시 순간에 추첨됩니다. 제출하기 전까지 여러분이 올리는 것은 모두 거부됩니다.',
    startProofFlag:
      '• **시작 인증샷** —— 모든 플레이어는 개시 이후에 스크린샷 한 장을 제출합니다. 장소는 개시 순간에 추첨됩니다. 제출하기 전까지 여러분이 올리는 것은 모두 확인 대기로 표시됩니다.',
    startProofSession:
      '-# 먼저 로그아웃했다가 다시 접속하세요 —— 하이스코어는 로그아웃할 때만 저장되므로, 새로 접속한 뒤 {minutes}분 안에 찍어야 합니다.',
    teamChoice: '• **팀** —— 신청할 때 직접 팀을 고르고, 운영진이 승인합니다.',
    captainInvites: '• **팀** —— 주장이 자기 팀의 초대 링크를 직접 나눠 줍니다.',
    entryFee: '• **참가비** —— 신청 1건당 {amount}.',
    prizePool: '• **상금 풀** —— {amount}, 승인된 신청마다 늘어납니다.',

    trackingHeading: '**어떻게 인정되는가**',
    trackingPlugin: '• **Anvil 플러그인이 있으면** —— 대신 제출해 줍니다. 플레이 말고는 할 일이 없습니다.',
    trackingHiscoresAll:
      '• **플러그인이 없다면?** 여기 모든 칸은 **공식 하이스코어**를 읽으므로 클라이언트가 전혀 필요 없습니다 —— 다만 하이스코어는 **로그아웃할 때만** 저장되고 정시에 갱신됩니다. 플레이 → 로그아웃 → 정시까지 대기.',
    trackingHiscoresSome:
      '• **플러그인이 없다면?** 이 중 {n}칸은 **공식 하이스코어**를 읽으므로 클라이언트가 전혀 필요 없습니다 —— 다만 하이스코어는 **로그아웃할 때만** 저장되고 정시에 갱신됩니다. 플레이 → 로그아웃 → 정시까지 대기.',
    trackingProofAll:
      '• **드롭, 처치, 시간제한 과제**에는 증빙이 필요합니다 —— 여기서는 모든 칸이 그렇습니다. 플러그인이 자동으로 보관해 주며, 없다면 {where} 직접 스크린샷을 올리면 됩니다.',
    trackingProofSome:
      '• **드롭, 처치, 시간제한 과제**에는 증빙이 필요합니다 —— 이 중 {n}칸입니다. 플러그인이 자동으로 보관해 주며, 없다면 {where} 직접 스크린샷을 올리면 됩니다.',
    trackingWhereUrl: '이벤트 보드({url} )의 칸에서',
    trackingWhereNoUrl: '이벤트 보드의 칸에서',
    trackingKeepShot: '-# 어느 쪽이든 큰 건은 스스로 스크린샷을 남겨 두세요 —— 비용은 없고, 어떤 다툼이든 정리해 줍니다.',
  },

  me: {
    title: '👤 {who} —— {event}',
    notEnteredTitle: '🔍 이 보드에 없습니다',
    notEntered: '**{event}**에 신청되어 있지 않습니다.',
    notEnteredWhere: '신청과 프로필은 {url} 에 있습니다.',
    onTeam: '**{team}** 소속입니다.',
    onTeamRanked: '**{team}** 소속 —— {total}팀 중 {place}.',
    noTeamYet: '신청은 되어 있지만 아직 팀이 없습니다.',
    finishedHiddenOne: '1칸을 끝냈습니다 —— 이름은 보드가 공개되면 표시됩니다.',
    finishedHiddenMany: '{n}칸을 끝냈습니다 —— 이름은 보드가 공개되면 표시됩니다.',
    finishedHeading: '**내가 끝낸 칸**',
    nothingYet: '아직 인정된 칸이 없습니다.',
    notEnteredOther: '{who} 님은 **{event}**에 신청되어 있지 않습니다.',
    onTeamOther: '{who} 님은 **{team}** 소속입니다.',
    onTeamRankedOther: '{who} 님은 **{team}** 소속 —— {total}팀 중 {place}.',
    noTeamYetOther: '{who} 님은 신청은 되어 있지만 아직 팀이 없습니다.',
    finishedHiddenOneOther: '{who} 님은 1칸을 끝냈습니다 —— 이름은 보드가 공개되면 표시됩니다.',
    finishedHiddenManyOther: '{who} 님은 {n}칸을 끝냈습니다 —— 이름은 보드가 공개되면 표시됩니다.',
    finishedHeadingOther: '**{who} 님이 끝낸 칸**',
    nothingYetOther: '{who} 님에게 아직 인정된 칸이 없습니다.',
  },

  team: {
    noTeamsTitle: '🔍 아직 팀이 없습니다',
    noTeamsBody: '**{event}**에는 아직 팀이 없습니다.',
    noMatchTitle: '🔍 그런 팀이 없습니다',
    noMatch: '**{event}**에 "{needle}"와(과) 맞는 팀이 없습니다.',
    noneOfYours: '어느 팀에도 속해 있지 않습니다 —— 팀 이름을 지정해 조회하세요.',
    teamsList: '**팀:** {names}',
    standing: '{total}팀 중 {place} —— {score}{bonus} · 보드의 {pct}%.',
    bonusSuffix: ' (⚡+{n} 미션 보너스)',
    visitingWholeTeam: '🤝 방문 클랜: {names}',
    visitingSomeOne: '🤝 방문 플레이어 1명: {names}',
    visitingSomeMany: '🤝 방문 플레이어 {n}명: {names}',
    recentHeading: '**최근 칸**',
    hiddenBoard: '**{event}**의 칸은 아직 공개되지 않았습니다 —— 팀 카드는 보드가 열릴 때 함께 열립니다.',
  },

  apply: {
    title: '📝 {event} —— 참가 방법',
    drafted: '**이미 참가 중입니다** —— 드래프트로 팀에 들어가 있습니다. 남은 건 플레이뿐입니다.',
    approved: '**신청되어 승인되었습니다.** 이벤트 시작 전에 팀에 배정됩니다.',
    pending: '**신청이 접수되어** 운영진 승인을 기다리는 중입니다. 더 하실 일은 없습니다.',
    open: '**신청을 받고 있습니다.**',
    notOpenYet: '**아직 신청이 열리지 않았습니다.**',
    eventStarted: '**이벤트가 이미 시작되어** 신청이 마감되었습니다. 자리가 남았는지 운영진에게 물어보세요.',
    closed: '**신청이 마감되었습니다.**',
    closesIn: '{when} 마감됩니다.',
    opensIn: '{when} 열립니다.',
    fee: '참가비는 {amount}입니다 —— 어디로 보낼지는 운영진이 알려 줍니다.',
    feePerAccount: '참가비는 계정당 {amount}입니다 —— 어디로 보낼지는 운영진이 알려 줍니다.',
    feeSplit: '클랜원 {member}, 게스트 {guest}',
    signUpAt: '**신청하기:** {url}',
    noAccountUrl:
      '-# Anvil이 아직 당신의 계정을 모릅니다. 먼저 {url}/profile 에서 RSN을 연결하세요 —— 신청은 Discord 이름이 아니라 계정에 붙습니다.',
    noAccountNoUrl:
      '-# Anvil이 아직 당신의 계정을 모릅니다. 먼저 프로필 페이지에서 RSN을 연결하세요 —— 신청은 Discord 이름이 아니라 계정에 붙습니다.',
  },

  next: {
    title: '⏭️ {event} —— 다음 순서',
    eventStarts: '🚩 이벤트 시작',
    eventEnds: '🏁 이벤트 종료',
    nextTile: '🎲 다음 칸 추첨',
    nextMission: '⚡ 다음 미션',
    signupsClose: '📝 신청 마감',
    nothingEnded: '시계에 남은 것이 없습니다 —— 이 보드는 끝났습니다.',
    nothingScheduled: '예정된 것이 없습니다. 운영진이 다음을 떨어뜨릴 때가 그때입니다.',
    hiddenMissionsOne: '-# 미션이 1개 남았습니다. 운영진이 떨어뜨릴 때 공지됩니다.',
    hiddenMissionsMany: '-# 미션이 {n}개 남았습니다. 운영진이 떨어뜨릴 때 공지됩니다.',
  },

  help: {
    title: '🔨 Anvil이 알려 줄 수 있는 것',
    privateNote: '-# 답변은 당신에게만 보입니다. 답변 아래의 **{share}** 버튼을 누르면 채널에 올릴 수 있습니다.',
    subs: {
      board: '지금 진행 중인 보드',
      leaderboard: '팀 순위',
      rules: '이 보드가 어떻게 굴러가는지 —— 점수, 공개, 증빙, 그리고 클랜 규칙',
      apply: '참가 방법 —— 신청, 참가비, 그리고 내 상태',
      next: '앞으로 올 것 —— 다음 공개, 미션, 마감',
      me: '내 팀, 내 칸, 내 순위',
      help: '여기서 Anvil이 알려 줄 수 있는 것',
      team: '팀 카드 —— 점수, 명단, 최근 칸',
    },
    command: 'Anvil —— 클랜 보드 확인',
    optionTeamName: '팀 이름 (비워 두면 내 팀)',
  },

  errors: {
    dm: '클랜의 Discord 서버에서 실행하세요 —— 보드 명령은 어느 클랜이 묻는지 알아야 합니다.',
    wrongGuild:
      '이 봇은 **{clan}**의 Anvil과 다른 서버에 연결되어 있습니다. 관리자에게 Integrations의 서버 ID를 확인해 달라고 하세요.',
    unknownCommand: 'Anvil은 {command}에 응답하지 않습니다 —— {suggestion}을(를) 써 보세요.',
    unknownSub: '알 수 없는 명령입니다. {list}을(를) 써 보세요.',
    noBoards: '**{clan}**에는 아직 보드가 없습니다.',
    noBoardsStaff: '운영진은 {url}/admin/events/new 에서 만들 수 있습니다.',
    failed: 'Anvil이 답하는 중 오류를 만났습니다. 관리자가 사이트 로그를 확인할 수 있습니다.',
    unsupported: '그 상호작용 유형은 아직 지원하지 않습니다.',
    shareExpired: '그 답변은 너무 오래되어 공유할 수 없습니다 —— 명령을 다시 실행하세요.',
  },

  commands: {
    sotw: '이번 주 스킬 —— 실시간 순위',
    botw: '이번 주 보스 —— 실시간 순위',
    eff: '효율(플레이 시간/보스 시간) 순위표와 내 위치',
    coffer: '클랜 금고 —— 잔액, 기부자, 운영진의 추가/차감',
    clog: '컬렉션 로그 —— 멤버의 수집 수와 클랜 최고 수집가',
    luck: '드롭 운 —— 클랜에서 가장 안 풀린 사람과 가장 잘 풀린 사람, 또는 개인',
    setup: '설정 가이드 읽기 —— 개요나 한 단계, 링크 포함',
  },

  multi: {
    liveTitle: '📋 진행 중인 보드',
    liveIntro: '지금 {n}개의 보드가 진행 중입니다.',
    standingsTitle: '🏆 실시간 순위',
    standingsIntro: '진행 중인 {n}개 보드의 통합 순위.',
    teamsOne: '팀 1개',
    teamsMany: '팀 {n}개',
    leader: '{team}이(가) 선두 ({score})',
  },

  weekly: {
    sotwTitle: '📈 {title}',
    botwTitle: '⚔️ {title}',
    sotwEmpty: '지금 {clan}에서 진행 중인 이번 주 스킬이 없습니다.',
    botwEmpty: '지금 {clan}에서 진행 중인 이번 주 보스가 없습니다.',
    ends: '{when} 종료됩니다.',
    noEntries: '아직 아무도 참가하지 않았습니다.',
    you: '당신: {total}명 중 {place}.',
    youNone: '참가하지 않았습니다 —— 플러그인이나 사이트에서 참가하세요.',
    fieldMetric: '항목',
    fieldEntries: '참가자',
  },

  eff: {
    title: '⚡ 효율 —— {metric}',
    empty: '아직 효율 데이터가 없습니다 —— 멤버는 먼저 통계 수집이 필요합니다.',
    you: '당신: {total}명 중 #{rank}.',
    fieldRanked: '순위 등재',
  },

  coffer: {
    title: '💰 {clan} —— 금고',
    none: '아직 금고가 없습니다 —— {clan}은(는) gp 이동을 기록하지 않았습니다.',
    available: '사용 가능',
    reserved: '예약됨',
    pending: '대기 중',
    donorsHeading: '**최고 기부자**',
    recentHeading: '**최근 이동**',
    needAccount:
      '먼저 사이트에서 Anvil 계정을 연결하세요 —— 금고 변경은 Discord 이름이 아니라 사이트 로그인에 묶입니다.',
    notStaff: '금고를 움직일 수 있는 건 회계, 관리자, 소유자뿐입니다.',
    badAmount: '추가하거나 차감할 금액을 지정하세요. 예: `5m` 또는 `2500000`.',
    outOfRange: '그 금액은 범위를 벗어났습니다.',
    added: '✅ 금고에 {amount} 추가 —— 현재 {available} 사용 가능.',
    removed: '✅ 금고에서 {amount} 차감 —— 현재 {available} 사용 가능.',
  },

  clog: {
    title: '📖 {who} —— 컬렉션 로그',
    notSynced: '{who} 님은 아직 컬렉션 로그를 동기화하지 않았습니다 —— Anvil 플러그인에서 동기화하세요.',
    rankLine: '{clan}의 수집가 {total}명 중 #{rank}.',
    topHeading: '**최고 수집가**',
    slots: '슬롯',
    collectors: '수집가',
  },

  luck: {
    boardsTitle: '🍀 {clan} —— 운',
    memberTitle: '🍀 {who} —— 운',
    dryHeading: '**가장 안 풀린**',
    spoonedHeading: '**가장 잘 풀린**',
    emptyBoards: '아직 운 데이터가 없습니다 —— 멤버는 컬렉션 로그를 동기화해야 합니다.',
    notSynced: '{who} 님은 아직 컬렉션 로그를 동기화하지 않았습니다.',
    totalLine: '전체: 추적 드롭 {items}개에서 {net}.',
    fromLogs: '동기화된 로그 {n}개 기준.',
  },

  guide: {
    notFound: '그런 이름의 가이드가 없습니다.',
    stepsHeading: '**단계**',
    stepsField: '단계',
    stepTitle: '{n}/{total}단계 —— {title}',
    noSuchStep: '이 가이드는 {total}단계입니다 —— 1부터 {total}까지 중에서 번호를 고르세요.',
    readFull: '📖 전체 가이드 읽기: {url}',
    openStep: '🔗 이 단계를 사이트에서 열기: {url}',
    jumpHint: '-# 특정 단계로 이동: `/setup topic:{topic} step:1`',
  },
};

export default ko;
