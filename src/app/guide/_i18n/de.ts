import type { PartialGuideDict } from './en';

// Deutsch — German.
//
// Gleiche Konvention wie in allen anderen Sprachdateien hier: alles, was der Leser in Anvil,
// RuneLite und OBS tatsächlich AUF DEM BILDSCHIRM SIEHT, bleibt auf Englisch — Menüs in RuneLite
// und OBS, die Chatzeilen des Plugins selbst, und Anvils eigene Admin-Beschriftungen, die englisch
// sind, bis auch jene Oberfläche übersetzt wird. Ein übersetztes „Tracked drop detected“ ist eine
// Zeile, die niemand wiederfindet. Discords eigene Beschriftungen (Menüs, Einstellungen,
// Berechtigungen) folgen dagegen Discords offizieller deutscher Übersetzung — dem, was ein auf
// Deutsch gestelltes Discord anzeigt; wo Discord nicht übersetzt ist, blieben sie englisch. Alles
// andere — die Erklärung, die Reihenfolge, das Warum — ist deutsch.

const de: PartialGuideDict = {
  common: {
    contents: 'Inhalt',
    step: 'Schritt',
    optional: 'optional',
    minRead: '{n} Min. Lesezeit',
    copyLink: 'Link zu diesem Abschnitt kopieren',
    linkCopied: 'Link kopiert',
    language: 'Sprache',
    partialNotice:
      'Diese Anleitung ist nur teilweise ins {language} übersetzt. Was noch nicht übersetzt ist, erscheint auf Englisch.',
    backToGuides: 'Alle Anleitungen',
    unreviewedNotice:
      'Diese Übersetzung ins {language} wurde noch von keinem Muttersprachler gegengelesen. Wenn sich ein Satz falsch liest, ist [die englische Seite]({englishHref}) das Original — und [uns Bescheid zu geben](/feedback) ist das, was ihn korrigiert.',
    support: {
      lead: 'Hängst du fest oder sieht etwas falsch aus?',
      link: 'Frag im Anvil-Support-Discord',
    },
    legalPaid: 'Fragen zu Geld: [Rückerstattungen](/legal/refunds) und [Nutzungsbedingungen](/legal/terms).',
    legalPrivacy: 'So gehen wir mit deinen Daten um: [Datenschutzerklärung](/legal/privacy).',
    aboutLine: 'Wer steckt hinter Anvil? Lies [Über uns](/about).',
  },

  index: {
    metaTitle: 'Hilfe — Anvil',
    metaDescription:
      'Der Einstieg in Anvil: das RuneLite-Plugin für Spieler, ein Event für das Clan-Team durchführen, und einen Gastclan ausrichten.',
    title: 'Hilfe',
    dek: 'Alles, was du zum Einstieg brauchst, geschrieben für genau die Anvil-Version, die hier läuft.',
    groups: {
      playing: 'Spielen',
      running: 'Ein Event durchführen',
      clan: 'Den Clan führen',
      streamers: 'Streamer',
    },
    anvilTab: 'Anvil nutzen',
    ingame: {
      title: 'Spiel-Guides',
      dek: 'Raids, Bosse, Skilling und Geldverdienen aus der Anvil-Bibliothek — dieselben Guides, die das Plugin im Spiel zeigt und der Bot in Discord postet.',
      browse: 'Alle Guides ansehen',
      language: 'Diese Guides sind nicht übersetzt: Sie erscheinen so, wie sie geschrieben wurden, egal in welcher Sprache diese Seite ist.',
      empty: 'Die Anvil-Bibliothek hat noch keine veröffentlichten Guides. Schau bald wieder vorbei.',
      placeholder: 'Spiel-Guides durchsuchen — probier "zulrah", "raids" oder "money"',
      readTime: '{n} Min. Lesezeit',
      metaTitle: 'OSRS-Spiel-Guides — Anvil',
      metaDescription: 'Guides zu Raids, Bossing, Skilling und Geldverdienen aus der Anvil-Bibliothek — auf der Website, im Spiel über das RuneLite-Plugin und in Discord.',
    },
    search: {
      placeholder: 'Anleitungen durchsuchen — probier "Webhook", "Felder" oder "Drops werden nicht angezeigt"',
      results: '{n} Anleitungen',
      empty: 'Nichts gefunden. Probier ein schlichteres Wort — "Felder", "Auszahlung", "Bot" — oder sieh die Liste unten durch.',
      clear: 'Suche zurücksetzen',
    },
    cards: {
      tiles: {
        eyebrow: 'Für Spieler',
        title: 'Feldregeln und Grenzen',
        blurb: 'Was ein Feld von dir braucht, bevor du loslegst (eine Spieleinstellung, das Plugin, ein synchronisiertes Log, ein Hiscores-Rang), und was es nicht erfassen kann.',
        minutes: '~4 Min.',
      },
      discord: {
        eyebrow: 'Für alle, die den Server betreuen',
        title: 'Anvil in Discord',
        blurb: 'Eine Einladung, dann die Kanäle für jeden Feed, Rollen, Slash-Befehle und was zu prüfen ist, wenn es stockt.',
        minutes: '~5 Min.',
      },
      switching: {
        eyebrow: 'Umstieg auf Anvil',
        title: 'Umstieg von anderen Plugins und Trackern',
        blurb:
          'Anvil postet deine Drops auf Discord und führt eure Wochenwettbewerbe durch. Fünf Schritte für die Leitung, zwei für Spieler.',
        minutes: '~3 Min.',
      },
      clan: {
        eyebrow: 'Für alle, die einen gründen',
        title: 'Clan gründen',
        blurb: 'Zwei Namen und eine Adresse, und er ist online. Dann Discord, deine Mitgliederliste und das erste Board.',
        minutes: '~4 Min., kostenlos',
      },
      plugin: {
        eyebrow: 'Für Spieler',
        title: 'RuneLite-Plugin einrichten',
        blurb:
          'Plugin installieren, über sein Seitenpanel anmelden, und deine Drops von ihm einreichen lassen. Deckt auch Discord-Benachrichtigungen und die Spielersuche ab.',
        minutes: '~3 Min. Einrichtung',
      },
      board: {
        eyebrow: 'Für Board-Bauer',
        title: 'Ein Board bauen, das sich selbst verfolgt',
        blurb:
          'Was jede Feldart tatsächlich sehen kann, Massenpflege per Tabelle, und die Fehler, die sauber importieren und dann nie auslösen.',
        minutes: '~8 Min.',
      },
      captain: {
        eyebrow: 'Für Kapitäne',
        title: 'Kapitänsanleitung',
        blurb:
          'Den Pool lesen, bevor die Uhr läuft, der Drafttag selbst, und die Teile der Teamführung, die erst danach beginnen.',
        minutes: '~6 Min.',
      },
      formats: {
        eyebrow: 'Für das Clan-Team',
        title: 'Formate, und wie Felder aufgehen',
        blurb:
          'Sieben Boardformen, fünf Arten, wie Felder spielbar werden, und die drei Modifikatoren, die den Wert einer Erledigung bestimmen.',
        minutes: '~5 Min.',
      },
      fees: {
        eyebrow: 'Für Kassenwarte',
        title: 'Gebühren und Auszahlungen',
        blurb:
          'Eine Teilnahmegebühr erheben, sie einsammeln, die zweite Unterschrift, die sie abschließt, und aus einem Topf bezahlte Platzierungen machen.',
        minutes: '~5 Min.',
      },
      coffer: {
        eyebrow: 'Für Kassenwarte',
        title: 'Die Clankasse',
        blurb:
          'Ein Topf für das Gold des Clans: was hineinkommt, die drei Wege, auf denen er Preise auszahlt, und wer ihn bewegen darf.',
        minutes: '~5 Min.',
      },
      moderator: {
        eyebrow: 'Für Moderatoren',
        title: 'Im Dienst',
        blurb:
          'Die Warteschlange, das Prüfen von Nachweisen und Accounts, die Mitgliederliste ehrlich halten, und die Ermessensfragen, die bei einem Menschen landen.',
        minutes: '~5 Min.',
      },
      admin: {
        eyebrow: 'Für das Clan-Team',
        title: 'So führst du dein erstes Event durch',
        blurb:
          'Discord, Mitgliederliste, Boards, Felder, Teams und Draft, Start — und was du tust, wenn das Event vorbei ist.',
        minutes: 'ein Abend, einmalig',
      },
      clanVsClan: {
        eyebrow: 'Für Ausrichter',
        title: 'Einen Gastclan ausrichten',
        blurb:
          'Clan gegen Clan, ohne einen einzigen RSN von Hand einzusammeln: ein Einladungslink pro Team, und ein Platz, mit dem deren eigener Moderator die eigene Hälfte führt.',
        minutes: '~5 Min. pro Team',
      },
      commands: {
        eyebrow: 'Für alle Mitglieder',
        title: 'Slash-Befehle',
        blurb:
          'Jeder Befehl, auf den der Bot in Discord antwortet, was jede Option tut, durchgespielte Beispiele, und was du prüfst, wenn einer nicht auftaucht.',
        minutes: '~6 Min.',
      },
      creators: {
        eyebrow: 'Für Streamer',
        title: 'Events für deine Zuschauer veranstalten',
        blurb:
          'Kein Clan nötig. Erstelle einen Space, teile einen Link, wähle, wer mitmachen darf (Follower, Subs, Discord-Rollen) und zeig das Board im Stream.',
        minutes: '~6 Min.',
      },
      joiningStream: {
        eyebrow: 'Für Zuschauer',
        title: 'Beim Event eines Streamers mitmachen',
        blurb:
          'Link aus einem Stream bekommen? Anmelden, Charakter hinzufügen, Join drücken. Was du bei Events nur für Follower oder Subs tun musst.',
        minutes: '~2 Min.',
      },
      streamingClans: {
        eyebrow: 'Für Clans, die streamen',
        title: 'Streaming für Clans',
        blurb:
          'Lass deine Zuschauer bei einem Event mitspielen, ohne dem Clan beizutreten. Streaming einschalten, dann ein Event für Zuschauer öffnen.',
        minutes: '~2 Min.',
      },
      people: {
        eyebrow: 'Für das Clan-Team',
        title: 'Deine Leute: Mitgliederliste, Gäste und wer beitreten darf',
        blurb:
          'Woher Mitglieder kommen, was die Filter im Roster-Reiter bedeuten, Beitrittsanfragen und Needs review, die drei Einstellungen unter Who can join, und jemanden entfernen oder sperren.',
        minutes: '~6 Min.',
      },
      ranksPoints: {
        eyebrow: 'Für Eigentümer und Admins',
        title: 'Ranks & points: Rollen, Rang-Aufstiege und Clanpunkte',
        blurb: 'Vergib Discord- und Anvil-Rollen anhand der Spielränge, lege fest, was jeder Rang braucht, und sieh, wer ihn verdient hat. Außerdem verwaltest du Clanpunkte und Drop-Aufteilungen.',
        minutes: '~5 min',
      },
      staffRoles: {
        eyebrow: 'Für Eigentümer und Admins',
        title: 'Teamrollen: wer was darf',
        blurb:
          'Eigentümer, Admin, Kassenwart und Moderator: was jede Rolle erreicht, wie du jemanden zum Moderator machst, wer welche Rolle vergeben darf, und Aufgaben für ein einzelnes Event.',
        minutes: '~6 Min.',
      },
      supporter: {
        eyebrow: 'Für Spieler',
        title: 'Anvil Supporter: Stufen und Vorteile',
        blurb:
          'Supporter, Champion und Patron: Namensfarben, der Stern, Profilbilder, die Vitrine, Freundes-Events und Clan-Boosts, wie die Abrechnung läuft und was passiert, wenn du aufhörst.',
        minutes: '~6 Min.',
      },
      sidePanel: {
        eyebrow: 'Für Spieler',
        title: 'Das Seitenpanel, Tab für Tab',
        blurb:
          'Clan, Feed, You, Lookup und das Zahnrad: was jeder Tab zeigt, Event-Chat, GZ- und Sad-Reaktionen, und die Einstellungen, die den Feed und die Supporter-Farben in dein Spiel bringen.',
        minutes: '~6 Min.',
      },
      clanBoosts: {
        eyebrow: 'Für Supporter und das Clan-Team',
        title: 'Einen Clan boosten',
        blurb:
          'Einen Boost setzen und verschieben, die drei Stufen und was jede freischaltet, die Namensfarben des Clans, geschenkte Boosts, und Booster-Zeichen und Abzeichen.',
        minutes: '~5 Min.',
      },
      profile: {
        eyebrow: 'Für Spieler',
        title: 'Dein Profil, Wrapped und Vergleich',
        blurb: 'Dein Profil, die öffentliche Seite jedes Charakters und deine Personenseite, wer sie sehen kann, monatliche und Event-Wrapped-Karten sowie der Vergleich zweier Charaktere.',
        minutes: '~4 Min.',
      },
      settings: {
        eyebrow: 'Für Spieler',
        title: 'Einstellungen, Seite für Seite',
        blurb: 'Discord-Posts und Screenshot-Datenschutz, der Chat-Feed im Spiel, Geräte, deine eigenen Webhooks, wer deine Charaktere sieht, jeder einzelne Charakter und Besitzansprüche.',
        minutes: '~6 Min.',
      },
      challenges: {
        eyebrow: 'Für Spieler',
        title: 'Challenges und Friends-Events',
        blurb: 'Fordere einen Spieler zu einem Drop-, Kill- oder XP-Rennen heraus und richte ein privates Board für deine Freunde hinter einem Einladungslink ein.',
        minutes: '~4 Min.',
      },
      clanHall: {
        eyebrow: 'Für Spieler und Clans',
        title: 'Clans, Events und Ranglisten finden',
        blurb: 'Die Clan Hall, der Vergleich zweier Clans, die wöchentliche Rangliste, die öffentliche Event-Liste und Seiten für Ingame-Clans, die nicht auf Anvil sind.',
        minutes: '~3 Min.',
      },
      guideLibrary: {
        eyebrow: 'Für Spieler und Clan-Staff',
        title: 'Ingame-Guides',
        blurb: 'Die Guide-Bibliothek nach Level durchstöbern, einen neuen Guide oder eine Änderung vorschlagen und die eigenen Kopien deines Clans pflegen.',
        minutes: '~3 Min.',
      },
      weekly: {
        eyebrow: 'Für Clan-Staff und Spieler',
        title: 'Skill und Boss der Woche',
        blurb: 'Einen wöchentlichen Wettbewerb planen, wiederholen und rotieren lassen, Startlinien, Preise, vorzeitiges Beenden und was Spieler sehen.',
        minutes: '~4 Min.',
      },
      teamComps: {
        "eyebrow": "Für Clan-Staff und Spieler",
        "title": "Team-Wettbewerbe",
        "blurb": "Fertigkeits- und Boss-Wettbewerbe als Teams oder Clan gegen Clan: einrichten, Clans einladen, wie Summen und Durchschnitte funktionieren und was Spieler sehen.",
        "minutes": "~4 Min."
      },
      clanEvents: {
        eyebrow: 'Für Clan-Staff',
        title: 'Clan-Events und der Terminplan',
        blurb: 'Massen, Raid-Abende und Treffen: wöchentliche Wiederholungen, „Ich bin dabei“ und Anmeldungen, Discord-Erinnerungen, Auszahlungen, Umfragen und das Finden von Lücken im Terminplan.',
        minutes: '~4 Min.',
      },
      luckRecords: {
        eyebrow: 'Für Spieler',
        title: 'Drop-Chancen, Glück und Rekorde',
        blurb:
          'Was die Chance auf einem Drop-Feld bedeutet, wie das Glück berechnet wird und wo dein bester Tag, deine beste Woche, dein bester Monat und dein bestes Jahr erscheinen.',
        minutes: '~3 Min.',
      },
      clips: {
        eyebrow: 'Für Spieler',
        title: 'Clips mit OBS',
        blurb: 'Speichere ein kurzes Video deiner Pets, Drops und anderer Momente aus OBS mit Anvil Reel und poste es auf Discord. OBS einrichten, auf mehreren Clients spielen und Source Record installieren.',
        minutes: '~4 Min.',
      },
    },
  },

  switching: {
    metaTitle: 'Umstieg von anderen Plugins und Trackern — Anvil',
    metaDescription:
      'Hol deinen Clan zu Anvil: Discord-Kanäle einrichten, Clanliste synchronisieren, Skill oder Boss of the Week starten und deine Mitglieder informieren.',
    eyebrow: 'Umstieg auf Anvil',
    title: 'Umstieg von anderen Plugins und Trackern',
    dek: 'Anvil postet die Drops und Erfolge deines Clans auf Discord. Außerdem pflegt es die Clanliste und führt Wochenwettbewerbe durch.',

    staff: {
      title: 'Wenn du den Clan leitest',
      body: [
        '**Lass den Bot deine Kanäle einrichten.** Geh zu Admin → Settings → Discord → **Set it up for me**. Wähle einen Kanal oder ein paar. Lief vorher ein anderes Plugin irgendwo, setze den Haken bei _Use the same channels_. Für deine Mitglieder ändert sich nichts.',
        '**Synchronisiere die Clanliste.** Öffne in RuneLite die Einstellungen des Anvil-Plugins. Schalte **Keep the clan roster in sync** ein. Ein Admin macht das einmal, im Spiel. Das ersetzt jede Clanliste, die du anderswo geführt hast.',
        '**Starte einen Skill oder Boss of the Week.** Gehe zu Admin → All events → **+ New event** und wähle Skill of the Week oder Boss of the Week. Alle auf der Clanliste sind automatisch dabei. Das ersetzt Wettbewerbe, die du anderswo veranstaltet hast.',
        '**Sag deinen Mitgliedern Bescheid.** Geh zu Admin → Settings → Discord → **Tell your members** → **Post it**. Der Bot postet die Schritte für Spieler für dich.',
        '**Eine Woche später aufräumen.** Geh zu Admin → Settings → Discord → **Remove old webhooks from other plugins**, hake die an, die weg sollen, drück **Remove … webhooks** und dann **Yes, remove them**. Danach kann nichts mehr doppelt posten. Drück **Keep** bei allen, die du behalten willst.',
      ],
    },

    player: {
      title: 'Wenn du Spieler bist',
      body: [
        '**Installiere Anvil.** Öffne in RuneLite den Plugin Hub, suche nach Anvil und klicke auf **Install**. Melde dich dann im Anvil-Seitenpanel mit Discord an.',
        '**Schalte die Benachrichtigungen deines alten Plugins aus**, damit nichts doppelt gepostet wird. Oder deinstalliere es, falls du es für nichts anderes brauchst.',
        '**Das war’s.** Du musst nichts weiter einrichten.',
      ],
    },

    questions: {
      title: 'Fragen',
      intro: 'Die, die Clans am häufigsten stellen:',
      rows: [
        {
          term: 'Erfasst Anvil Kill Counts, Slayer-Aufgaben und persönliche Bestleistungen?',
          body: 'Ja. Anvil erfasst Kill Counts, Slayer-Aufgaben und persönliche Bestleistungen selbst, daher muss nichts anderes weiterlaufen.',
        },
        {
          term: 'Müssen Spieler irgendwo einen Webhook einfügen?',
          body: 'Nein. Der Clan legt die Kanäle auf der Website fest.',
        },
        {
          term: 'Willst du Posts auch auf deinem eigenen Server?',
          body: 'Gehe zu [Settings → Posts & alerts](/settings/posts#webhooks) → _Your webhooks_.',
        },
      ],
    },
  },

  clan: {
    metaTitle: 'Clan gründen — Anvil',
    metaDescription: 'Einen Clan auf Anvil erstellen: benennen, Adresse wählen, Discord verbinden, Mitgliederliste synchronisieren und das erste Event starten.',
    eyebrow: 'Anvil · Erste Schritte',
    title: 'Clan gründen',
    dek: 'Zwei Namen und eine Adresse, und dein Clan ist online — kostenlos, ohne Wartezeit. Genau das steht hier, plus die vier Dinge, die sich direkt danach lohnen.',
    facts: [
      {
        strong: 'Kostenlos',
        rest: 'keine Karte zum Starten',
      },
      {
        strong: 'Sofort online',
        rest: 'sobald du absendest',
      },
      {
        strong: '~4 Min.',
        rest: 'bis zum fertigen Clan',
      },
    ],
    footnote: 'Alles davon kannst du später unter Admin → **Settings** ändern, außer der Adresse — die lohnt sich, jetzt kurz zu überlegen.',
    before: {
      title: 'Bevor du loslegst',
      body: [
        'Du brauchst ein Discord-Konto, das ist die ganze Liste. Melde dich zuerst auf `{apex}` an: ein Clan braucht einen Besitzer, und über die Anmeldung weiß die Seite, dass du das bist. Starte über **Clan gründen** auf den Plattformseiten oder direkt über `{apex}/clans/new`.',
        'Der Start kostet nichts. Kein Tarif zum Auswählen und keine Karte zum Eingeben. Ein neuer Clan bekommt eine kostenlose Testphase des höchsten Tarifs von Anvil. Wenn die Testphase endet, ist der Clan im kostenlosen Tarif und behält sein Board, seine Mitgliederliste und seinen Verlauf.',
        'Große Clans können später unter **Plan and billing** im Admin-Bereich in einen höheren Tarif wechseln. Alles, wofür du auf Anvil zahlst — ein Clan, ein Creator-Space oder deine eigene Supporter-Mitgliedschaft —, findest du auf [deiner Abrechnungsseite](/portal).',
      ],
      note: {
        tag: 'Du wirst sein Besitzer',
        body: 'Owner ist die eine Rolle, die dir niemand wegnehmen kann, und sie geht an die Person, die den Clan erstellt. Staff fügst du danach unter Admin → **Manage members** → **Staff & roles** hinzu; siehe [On the rota]({moderatorGuide}).',
      },
    },
    create: {
      title: 'Benennen und Adresse wählen',
      intro: 'Drei Felder, nur zwei echte Entscheidungen. Das Formular prüft die Adresse beim Tippen und sagt dir vor dem Absenden Bescheid.',
      fields: [
        {
          term: 'Clanname im Spiel',
          body: 'Pflichtfeld, und er muss **exakt** mit OSRS übereinstimmen. Das ist keine Deko: Die Roster-Synchronisierung gleicht darüber ab und lehnt jede Mitgliederliste ab, die unter einem anderen Namen gemeldet wird. Genau das verhindert, dass die Liste eines fremden Clans auf deiner Seite landet.',
        },
        {
          term: 'Clanname',
          body: 'Optional. Das, was die Leute sehen — auf der Seite und in jedem Discord-Post. Lässt du es leer, wird dein Spielname für beides verwendet.',
        },
        {
          term: 'Adresse',
          body: 'Dein Clan liegt unter `{apex}/c/dein-slug`. Sie wird aus dem Namen vorgeschlagen, du kannst sie bearbeiten, und einige Wörter sind reserviert. Wähle eine, die dir in einem Jahr noch gefällt: Das ist der Link, der in deinem Discord angepinnt wird.',
        },
      ],
      note: {
        tag: 'Der Spielname ist ein Schloss, kein Etikett',
        body: 'Wird dein Clan im Spiel umbenannt, ändere ihn auch hier — bis dahin lehnt die Roster-Synchronisierung den neuen Namen ab. Das ist die Prüfung bei der Arbeit, kein Fehler.',
      },
    },
    live: {
      title: 'Er ist online',
      body: [
        'Drücke **Clan erstellen**, und er existiert. Kein Bereitstellen, keine Warteschlange, kein „wir bauen deine Seite, schau gleich nochmal vorbei“ — ein Clan ist eine Zeile, also läuft er schon, bevor die Seite fertig gewechselt hat.',
        'Du landest bei der Wahl zwischen **Einrichten**, was den Assistenten öffnet, und **Erst mal umsehen**. Nichts geht kaputt, wenn du morgen wiederkommst; der Assistent merkt sich die erledigten Schritte.',
      ],
    },
    setup: {
      title: 'Der Einrichtungsassistent',
      intro: 'Drei Schritte stehen zwischen einem frischen Clan und einem laufenden Event, und der Assistent geht sie der Reihe nach durch und überspringt, was schon erledigt ist. Das Board kommt direkt danach.',
      steps: [
        {
          term: 'Dein Clan',
          body: 'Dein Anzeigename, dein Clanname im Spiel und ein Einladungslink zu deinem Server. Über die Einladung können Anmeldeseiten und Guides auf dich verweisen.',
        },
        {
          term: 'Discord verbinden',
          body: 'Ein gemeinsamer Bot, also keine App zu registrieren und kein Token einzufügen. Drück **Connect your bot** und bestätige einmal, wähle dann **A few channels** oder **Just one channel** und drück **Set it up for me** — der Bot legt die Kanäle für dich an.',
        },
        {
          term: 'Deine Mitglieder hereinholen',
          body: 'Installiere das Plugin, melde dich mit Discord an, öffne dann im Spiel dein Clan-Fenster und drück den **Anvil**-Button in seiner Titelleiste. Aus dieser Liste kommen deine Mitglieder. Bis sie drin ist, können sich Leute trotzdem als Gäste für deine Events anmelden.',
        },
        {
          term: 'Board erstellen',
          body: 'Der Assistent endet bei **Create your first event →**. Format wählen, Felder anlegen, Anmeldungen öffnen — das ist [Dein erstes Event durchführen]({adminGuide}), und mit Abstand der längste Schritt.',
        },
      ],
      after: [
        'Den Assistenten kannst du mit **Skip setup** komplett überspringen und alles später unter Admin → **Settings** und Admin → **Settings** → **Discord** erledigen. Er gibt es, weil die Reihenfolge wichtig ist, wenn du es noch nie gemacht hast: erst Discord, dann Kanäle, erst Mitglieder, bevor ein Board sie braucht, für das sie sich anmelden müssen.',
      ],
    },
    members: {
      title: 'Deine Mitglieder hereinholen',
      body: [
        'Niemand muss sich anmelden, registrieren oder einzeln eingeladen werden. Deine Mitgliederliste kommt aus dem Spiel.',
      ],
      ways: [
        {
          term: 'Roster-Synchronisierung (nimm die)',
          body: 'Öffne im Spiel das Clan-Fenster bei laufendem Plugin und drücke den **Anvil**-Button in der Titelleiste. Deine ganze Mitgliederliste kommt mitsamt Rängen an, und eine Liste aus einem Clan, dessen Name nicht passt, wird abgelehnt. Wiederhole das, wenn Leute kommen oder gehen — siehe den [Spieler-Einrichtungsguide]({pluginGuide}).',
        },
        {
          term: 'Sie bitten um Beitritt',
          body: 'Mitglieder kommen nur aus deiner Mitgliederliste im Spiel. Erkennt das Plugin jemanden, der in deinem Clan im Spiel spielt, bevor deine Liste ihn hat, stellt es für ihn eine Beitrittsanfrage, die das Team oben im Reiter **Roster** beantwortet. Alle anderen können mit ihrem RSN auf deiner Clanseite auf **Apply** drücken: Wer den Charakter per Plugin oder über den XP-Check bestätigt, wird sofort Gast, und wer das Team bittet, für ihn zu bürgen, folgt **Who can join**: Wo Gäste eine Freigabe brauchen, ist es eine Beitrittsanfrage, und die Person hat keinen Platz, bis du sie annimmst; wo Gäste ohne Prüfung hereinkommen, wird sie sofort als Gast hinzugefügt. In beiden Fällen wird sie unter **Needs review** festgehalten, bis du für sie bürgst. Stellst du **Who can join** auf geschlossen, stoppt all das. Wer einen Charakter spielt, der schon auf deiner Mitgliederliste steht, wird stattdessen unter **Needs review** bestätigt. Die Details stehen in [Deine Leute]({peopleGuide}).',
        },
        {
          term: 'Von Hand',
          body: 'Admin → **Manage members** → **Add someone** nimmt Namen einzeln entgegen, für Leute am Handy oder im offiziellen Client, die das Plugin gar nicht laufen lassen können.',
        },
      ],
      note: {
        tag: 'Gäste sind kein zu lösendes Problem',
        body: 'Ein Gast spielt bei deinen Events mit, ohne in deinem Clan im Spiel zu sein: ein Spieler eines Gastclans, ein Freund, ein Twink. Er bekommt einen Sitz, wenn das Team seine Anfrage annimmt, oder sofort, wenn **Who can join** auf **Let anyone in** steht. Gäste werden erfasst, können an Events teilnehmen und zählen nicht für deinen Tarif. Wer deinem Clan im Spiel beitritt, wird bei der nächsten Synchronisierung der Mitgliederliste Mitglied.',
      },
    },
    first: {
      title: 'Dein erstes Event',
      body: [
        'Der kürzeste Weg zu etwas Passierendem: ein Board anlegen, ein paar Felder hinzufügen, die das Plugin von allein sieht, Anmeldungen öffnen und starten. Drops, Killcounts und XP tragen sich dann von selbst ein.',
        'Zwei Guides tragen hier die Last. [Dein erstes Event durchführen]({adminGuide}) führt von Anfang bis Ende — Discord, Teams, Start und was am Ende zu tun ist. [Ein Board bauen, das sich selbst trackt]({boardGuide}) geht speziell um Felder: was jede Art wirklich erkennen kann und welche sich sauber importieren und dann nie auslösen.',
        'Wenn du in der ersten Woche lieber gar kein Board bauen willst, mach stattdessen ein **Skill of the Week** oder **Boss of the Week**. Alle auf der Liste sind automatisch dabei, die Wertung läuft über die Hiscores, und es gibt nichts zu erstellen.',
      ],
    },
    together: {
      title: 'Events über mehrere Clans hinweg',
      body: [
        'Ein Event muss nicht zu einem Clan gehören. Mehrere Clans können dasselbe Board gemeinsam austragen — zwei oder ein Dutzend — wobei jede Seite ihre eigene Mitgliederliste, ihr eigenes Team und ihre eigene Hälfte der Moderation behält.',
        'Sie können sich auch einen Spielerpool teilen, statt auf gegenüberliegenden Seiten einer Wertung zu sitzen: ein Event, alle dabei, wie auch immer die Teams geschnitten werden. Clan gegen Clan ist eine Form davon, nicht die einzige.',
        'Jeder Gastclan bekommt einen Einladungslink pro Team, sodass du nie einen RSN von Hand einsammelst, und einen Sitz, mit dem der eigene Moderator die Nachweise der eigenen Mitglieder freigeben kann. [Einen Gastclan aufnehmen]({clanVsClanGuide}) behandelt das Ausrichten.',
      ],
      note: {
        tag: 'Nichts zu kaufen',
        body: 'An fremden Events teilzunehmen ist kostenlos, und eines auszurichten ebenfalls. Ein Clan, der nur bei den Boards anderer auftaucht, braucht nie mehr als seinen eigenen kostenlosen Clan.',
      },
    },
    boosts: {
      title: 'Clan-Boosts',
      body: [
        'Mitglieder, die Anvil Supporter als **Champion** (ein Boost) oder **Patron** (zwei) bezahlen, können den Clan in ihren eigenen **Settings → Clan boosts** boosten. Ein Boost zählt, sobald ihr Platz im Clan 14 Tage alt ist, und von einer Person zählen höchstens zwei.',
        'Wo der Clan steht, siehst du unter Admin → **Settings** → **Boosts**: das Level des Clans, wie viele Boosts zählen und wie viele dem nächsten Level noch fehlen. Level 1 braucht 3 Boosts, Level 2 braucht 8 und Level 3 braucht 15. Fallen die Boosts unter ein Level, bleiben dessen Vorteile erst eine Woche lang bestehen.',
        'Stufe 1 setzt ein **Boosted**-Abzeichen auf deine Clanseite, deine Karte in der Clan Hall und in die Suche, listet dich in der Clan Hall über Clans ohne Boost und gibt deinem Namen einen Farbverlauf. Stufe 2 bringt einen Platz in der Featured-Reihe der Clan Hall, spielt dein animiertes Banner ab und schaltet eine **Recruiting line** frei: ein Satz mit bis zu 140 Zeichen, den Besucher sehen. Stufe 3 bringt ein Spotlight ganz oben in der Clan Hall und einen **Recruitment post in the Anvil Discord** pro Monat, bis zu 500 Zeichen, einmal gesendet mit **Post to the Anvil Discord**, mit einem Link zu deiner Clanseite und ohne dass jemand gepingt wird.',
      ],
      note: {
        tag: 'Nur die Optik',
        body: 'Boosts ändern, wie der Clan aussieht und wo er gelistet wird. Sie ändern nie einen Rang, eine Wertung, deine Sitze oder deinen Tarif.',
      },
    },
    features: {
      title: 'Funktionen und Tarif',
      intro: 'Admins können ganze Bereiche von Anvil unter **Features** ein- oder ausschalten. Ausgeschaltet verschwinden sie aus den Menüs; nichts wird gelöscht.',
      rows: [
        {
          term: 'Events',
          body: '**Skill & Boss of the Week** (an), **Überraschungsaufgaben-Formate** (aus), **Missions** (aus), **Umfrage nach dem Event** (aus).',
        },
        {
          term: 'Geld',
          body: '**Anmeldegebühren** (an), **Clan-Kasse** (aus).',
        },
        {
          term: 'Discord & Plugin',
          body: '**Auf Discord posten** (an), **Tod- & Spaßnachrichten** (aus), **Clan-Hall-Karte**, die auf deiner öffentlichen Clan-Seite zeigt, wer in deinem Discord online ist (an).',
        },
      ],
      outro: '**Tarif und Abrechnung** zeigt deinen Tarif, wie viele Mitglieder du im Verhältnis zu dessen Größe hast, und die größeren Tarife. Wenn du zahlst, findest du dort auch **Abo und Rechnungen verwalten**.',
    },
  },

  discord: {
    metaTitle: 'Anvil in Discord — Anvil',
    metaDescription: 'Den Anvil-Bot mit deinem Discord-Server verbinden: eine Einladung, die Kanäle für jeden Feed, Rollen- und Nicknamen-Sync, Slash-Befehle und was zu prüfen ist, wenn es still wird.',
    eyebrow: 'Anvil · Discord',
    title: 'Anvil in Discord',
    dek: 'Ein Bot, eine Einladung, keine App zu registrieren. Hier steht, was er postet, wo er es postet, was er in deinem Server ändern darf — und was du dir ansiehst, wenn er aufhört.',
    facts: [
      {
        strong: 'Ein Bot',
        rest: 'gemeinsam, nichts zu erstellen',
      },
      {
        strong: '~5 Min.',
        rest: 'von der Einladung zum ersten Post',
      },
      {
        strong: 'Opt-in',
        rest: 'jeder Feed ist aus, bis du ihn zuweist',
      },
    ],
    footnote: 'Alles hier findest du unter Admin → **Settings** → **Discord**: die Schnelleinrichtung oben, dann **More settings** — Connection, What goes where, Event posts, Roles & nicknames, Team channels, Commands und Post without a bot.',
    bot: {
      title: 'Ein Bot, schon fertig',
      body: [
        'Es gibt keine Discord-App zu erstellen, kein Token zu generieren und kein Geheimnis einzufügen. Anvil betreibt einen Bot, den sich alle Clans teilen — verbinden ist eine Einladung und sonst nichts.',
        'Du kannst trotzdem deinen eigenen mitbringen — füge unter **Use your own bot instead (advanced)** ein Token ein, und es wird stattdessen benutzt. Lohnt sich nur, wenn der Bot in der Mitgliederliste den Namen und das Bild deines Clans tragen soll; alles hier funktioniert so oder so gleich.',
      ],
      permissions: [
        {
          term: 'Kanäle ansehen, Nachrichten senden, Links einbetten, Dateien anhängen',
          body: 'Die Grundlage. Ohne diese ist er in deinem Server und stumm.',
        },
        {
          term: 'Webhooks verwalten',
          body: 'Damit **Set it up for me** und **Post here** Webhooks für dich anlegen können, statt dass du URLs von Hand aus Discord kopierst, und damit Anvil alte Webhooks finden kann, die du entfernen kannst.',
        },
        {
          term: 'Rollen verwalten',
          body: 'Nur wenn du den Rollen-Sync einschaltest. Er vergibt dann die Rollen, die du zuordnest — und kann nie eine Rolle über seiner eigenen anfassen, was Discords Regel ist, nicht unsere.',
        },
        {
          term: 'Nicknames verwalten',
          body: 'Nur wenn du den Nicknamen-Sync einschaltest, damit der Servername eines Mitglieds auf seinen RSN gesetzt werden kann.',
        },
        {
          term: 'Kanäle verwalten',
          body: 'Für private Teamkanäle während eines Drafts und für Guides, die als neue Kategorie oder als Forum gepostet werden. Ohne sie funktioniert alles andere trotzdem.',
        },
        {
          term: 'Threads verwalten, Nachrichten in Threads senden',
          body: 'Für Guides in einem Forum: im Beitrag schreiben und ihn wieder entfernen — ohne diese Berechtigung lässt Discord einen Bot nicht einmal seinen eigenen Forenbeitrag löschen.',
        },
        {
          term: 'Nickname ändern',
          body: 'Nur wenn du dem Bot unter **Connection → Bot appearance in your server** den Namen eures Clans gibst. Das ändert nur seinen Namen auf eurem Server.',
        },
      ],
      note: {
        tag: 'Er fragt alles auf einmal ab',
        body: 'Discord kann eine Berechtigung nicht nachträglich anfordern, also verlangt der Einladungslink den ganzen Satz, und die Funktionen, die du nie einschaltest, nutzen ihre nie. Den Link erneut zu öffnen ist auch der Weg, eine entfernte Berechtigung zu reparieren.',
      },
    },
    connect: {
      title: 'Verbinden',
      intro: 'Zwei Dinge, in dieser Reihenfolge. Der Bot muss in deinem Server sein, und Anvil muss wissen, welcher Server deiner ist.',
      steps: [
        {
          term: 'Bot einladen',
          body: 'Admin → **Settings** → **Discord** → **Connect your Discord server** (oder **Add Anvil to Discord**). Discord fragt, zu welchem Server Anvil hinzugefügt werden soll, und schickt dich hierher zurück, du kannst ihn also nicht versehentlich dem falschen hinzufügen. Später findest du **Invite / re-invite the bot** unter **More settings → Connection**.',
        },
        {
          term: 'Server-ID setzen',
          body: 'Nur wenn der Button es nicht schafft: Öffne **Can’t use the button? Enter the server ID**, klick in Discord mit rechts auf dein Server-Symbol → **Server-ID kopieren** (dafür muss der Entwicklermodus an sein, zu finden in Discords eigenen Einstellungen unter Erweitert), füge sie in **Your Discord server’s ID** ein und drück **Save**. Dieses Feld macht die Verbindung zu deiner.',
        },
      ],
      after: [
        'Das Panel sagt dir dann die Wahrheit statt deiner Absicht: ob der Bot wirklich Mitglied dieses Servers ist und welche Berechtigungen ihm fehlen. Eine grüne Zeile dort ist mehr wert als ein gespeichertes Formular.',
      ],
      note: {
        tag: 'Die Server-ID ist die ganze Bindung',
        body: 'Ein Server gehört auf Anvil zu genau einem Clan, und Slash-Befehle aus einem Server, den niemand beansprucht hat, werden abgelehnt statt geraten. Bis du sie setzt, ist der Bot eingeladen und untätig.',
      },
    },
    channels: {
      title: 'Webhooks einrichten',
      body: [
        'Anvil postet über **Webhooks**, einen pro Kanal, und jeder davon ist optional. Nichts wird irgendwo gepostet, bis du einen Feed auf einen Kanal richtest — ein frischer Clan ist absichtlich still, nicht versehentlich.',
        'Mit dem Anvil-Bot auf deinem Server macht **Set it up for me** oben unter **Admin → Settings → Discord** die Kanäle und lässt jeden Feed dorthin posten. Von Hand öffnest du **More settings → What goes where** und fängst mit dem **Catch-all channel** unter **Clan & events** an, dann der **In-game catch-all** unter **In-game (plugin)**: wähle einen Kanal aus dem Dropdown, dann wird gespeichert. Ohne Bot öffnest du bei diesem Discord-Kanal **Edit Channel → Integrations → Webhooks**, erstellst einen, kopierst seine URL, wählst im Dropdown **Paste a webhook…**, fügst sie ein und drückst **Save**. Eine Webhook-URL kann in ihren Kanal posten, also behandle sie wie ein Passwort; wenn sie leakt, lösche sie in Discord und erstelle eine neue. **Test** und **Add another**, um belebte Posts zwischen zwei Webhooks zu verteilen, findest du unter **Post without a bot**.',
      ],
      feeds: [
        {
          term: 'Sammelkanal',
          body:
            'Der Hauptkanal, im Tab **Clan & events**. Start und Ende von Events, geöffnete Anmeldungen, Rangliste, Wochenergebnisse – alles, was die Seite ohne eigenen Kanal postet. Wenn du nur diesen einen Kanal einrichtest, hast du einen funktionierenden Clan.',
        },
        {
          term: 'Ingame-Sammelkanal',
          body:
            'Im Tab **In-game (plugin)**: Hier landet alles aus dem Spiel, das keinen eigenen Kanal hat. Richte ihn als Zweites ein.',
        },
        {
          term: 'Meilensteine & mehr',
          body:
            'Im Tab **In-game (plugin)**. Slayer, Clues, Speedruns, Killzahlen, BA-Gambles und eigene Chatnachrichten werden hier gepostet, sobald Spieler sie aktivieren. Mit dem Button **Filters** legst du fest, was dein Clan seinen Mitgliedern standardmäßig gibt. Eigene Vorlagen und private Arten der Spieler stehen unter [Settings, page by page]({settingsGuide}).',
        },
        {
          term: 'Die aufgeteilten Feeds',
          body:
            'Event-Posts, Boards, die du mitbetreust, Skill & Boss der Woche und Termine aus dem Clan-Kalender können sich vom Sammelkanal trennen. Seltene Drops, Pets, Collection Log, Stufen, Combat Achievements, Quests, Tagebücher, Tode und PvP-Kills können sich vom Ingame-Sammelkanal trennen. Mitgliederwechsel, Anmeldegenehmigungen und das Kassenbuch liegen unter **Staff only**. Leere aufgeteilte Feeds fallen auf ihren Sammelkanal zurück. Die Kasse ist die Ausnahme: leer heißt, dass kein Geld gepostet wird. Leagues und andere Modi haben ihren eigenen Tab **Game modes**.',
        },
      ],
      note: {
        tag: 'Trenne zuerst die Tode ab',
        body: 'Tode sind auf den meisten Boards der Feed mit dem größten Volumen und der, der alles andere begräbt. Wenn du nur eine Sache abtrennst, dann die.',
      },
    },
    roles: {
      title: 'Rollen und Nicknamen',
      body: [
        'Beide Syncs sind aus, bis du sie unter **Admin → Settings → Discord → Roles & nicknames** einschaltest, und beide werden von der Mitgliederliste gesteuert. Schalte **Enable Discord role sync** ein, lass **Auto-match in-game rank → Discord role by name** an, wähle beliebige allgemeine **Member roles** und **Guest roles**, speichere und drück dann **Sync roles & nicknames now**. Rollen gehen an Leute, die sich mit Discord bei Anvil angemeldet haben. Ein Mitglied, das sich nicht angemeldet hat, bekommt nur Rollen, wenn du auch **Also match members by Discord nickname** einschaltest, das in jedem Clan zu Beginn aus ist. Der Sync-Bericht nennt jeden, den er nicht zuordnen konnte.',
      ],
      ways: [
        {
          term: 'Rollen-Sync',
          body: 'Ordne deine Ingame-Ränge Discord-Rollen zu, und Anvil hält sie in Einklang. Es gibt außerdem einzelne Rollen für Mitglieder, Gäste, Captains und das laufende Event, damit du die richtigen Leute anpingen kannst, ohne eine Liste von Hand zu pflegen.',
        },
        {
          term: 'Nicknamen-Sync',
          body: 'Setzt den Servernamen eines Mitglieds auf seinen RSN. Standardmäßig füllt er einen leeren Nicknamen aus und kann angewiesen werden, einen selbst gewählten zu überschreiben — über diese Einstellung denkt man besser vorher nach als nachher.',
        },
      ],
      note: {
        tag: 'Die Rolle des Bots muss über den verwalteten liegen',
        body: 'Discord lässt keinen Bot eine Rolle auf oder über seiner eigenen anfassen, und es verweigert das von deiner Seite aus stillschweigend — der Sync tut dann einfach nichts. Zieh die Anvil-Rolle unter **Servereinstellungen → Rollen** nach oben, und er funktioniert; neu einladen musst du nichts.',
      },
    },
    commands: {
      title: 'Slash-Befehle',
      body: [
        'Der Bot beantwortet `/bingo` in deinem Server (das Board, den Stand, die Regeln, deine eigene Karte) und dazu Clan-Befehle wie `/sotw`, `/stats` und `/coffer`. Sie lesen die Seite live mit, sodass niemand Discord verlassen muss, um seinen Stand zu prüfen. [Jeder Befehl und seine Optionen]({commandsGuide}) hat eine eigene Seite.',
        'Sie erscheinen etwa eine Minute nachdem der Bot beigetreten ist. Erscheinen sie gar nicht, hat die Einladung den Bot gewährt, aber nicht seine Befehle — das sind zwei getrennte Berechtigungen, und ein älterer Einladungslink hat nur eine davon angefragt. Führ **Invite / re-invite the bot** unter **Connection** auf der Discord-Seite erneut aus; das wirft den Bot nicht raus und setzt nichts zurück.',
      ],
      note: {
        tag: 'Er antwortet in der Sprache jedes Einzelnen',
        body: 'Standardmäßig antwortet der Bot in der Sprache, die das Mitglied in Discord eingestellt hat, und fällt auf Englisch zurück. Wähle unter **Bot-Sprache** eine feste Sprache, um das für alle zu überschreiben — das ist auch der einzige Weg zu Arabisch, da Discord keine arabische Client-Sprache zum Erkennen hat.',
      },
    },
    posts: {
      title: 'Was wann gepostet wird',
      body: [
        'Zwei Quellen, und es lohnt sich zu wissen, welche welche ist, wenn etwas falsch aussieht.',
        'Die **Seite** postet Events: ein geöffnetes Board, Anmeldungen, ein Start, Wertungen, das Ergebnis. Das kommt aus Anvil selbst und funktioniert, ob jemand das Plugin hat oder nicht.',
        'Das **Plugin** postet, was im Spiel passiert: Drops, Pets, Tode, Level, Sammlungslog-Einträge, Combat Achievements. Das gibt es nur für Mitglieder, die es nutzen — ein stiller Drop-Kanal heißt meist ein stilles Plugin, nicht ein kaputter Webhook.',
      ],
      note: {
        tag: 'Nichts wird doppelt gepostet',
        body: 'Ein Drop, der ein Feld abschließt, ist ein Post — nicht einer vom Plugin und noch einer vom Board.',
      },
    },
    modes: {
      title: 'Leagues, Deadman und andere Modi',
      body: [
        'Leagues, Deadman, Hardcore und andere Modi laufen auf eigenen Welten mit eigenen Charakteren. Ihre Posts sind immer gekennzeichnet und zählen nie für Boards oder Wettbewerbe. Sie haben einen eigenen Tab: **Admin → Settings → Discord → What goes where → Game modes**. Ein Modus taucht dort auf, sobald ein Mitglied ihn zum ersten Mal spielt.',
        'Jeder Modus hat einen Schalter und einen Kanal **To**. Aktiviere **Send game-mode posts to their own channels**, um diese Kanäle zu nutzen. Lässt du ihn aus, posten alle Modi in die normalen Kanäle, weiterhin gekennzeichnet. Der Button **Posts** in der Zeile eines Modus listet jede Art auf, die er sendet – die üblichen und die eigenen Events des Modus –, jeweils mit eigenem Schalter.',
        'Darunter legen **Custom thresholds** fest, dass ein Modus weniger postet als das Hauptspiel. **Post drops rarer than 1 in…** (mindestens 2) und **Post drops worth at least (gp)** (mindestens 1,000) setzen eigene Untergrenzen (leer = wie im Hauptspiel). Danach auf **Save drop thresholds** drücken: Gegenstände, die immer gepostet werden, erscheinen weiterhin, aber Drops, die nur über ihren Wert zählen, nicht. **Use its own level milestones** postet einen Levelaufstieg nur, wenn er beide Regelsätze erfüllt.',
      ],
      note: {
        tag: 'Strenger, nie lockerer',
        body: 'Die Filter eines Modus können Posts nur wegnehmen. Das Plugin hat deine Einstellungen fürs Hauptspiel schon angewendet, also kann kein Modusfilter einen Post zurückholen.',
      },
    },
    cleanup: {
      title: 'Alte Webhooks von anderen Plugins oder Bots',
      body: [
        'Ist der Bot auf deinem Server, listet die Discord-Seite jeden Webhook dort auf, der nicht von Anvil ist. **Coming from other plugins?** bietet **Use the same channels** an, damit **Set it up for me** dorthin postet, wo deine alten Feeds gepostet haben, und sich für deine Mitglieder nichts ändert.',
        'Sobald deine Mitglieder auf Anvil sind, geh zu **Remove old webhooks from other plugins**, hake die an, die weg sollen, und drück **Remove … webhooks**, dann **Yes, remove them**. Das löscht sie in Discord endgültig — rückgängig machen lässt sich das nicht.',
        'Die Liste enthält jeden Webhook, der nicht von Anvil ist, nicht nur die von anderen Plugins. Einen willst du behalten, etwa den Feed eines anderen Bots? Drück **Keep**, und er verschwindet aus der Liste; **Show kept** und **Put back** holen ihn zurück. Behalten blendet ihn nur hier aus — in Discord ändert sich nichts.',
      ],
      note: {
        tag: 'Braucht „Webhooks verwalten“',
        body: 'Der Bot liest die Webhooks deines Servers, um sie zu finden. Ohne _Webhooks verwalten_ auf seiner Rolle sagt die Seite, dass sie sie nicht sehen kann.',
      },
    },
    announce: {
      title: 'Post to Discord',
      body: [
        'Admins können über **Post to Discord**, unter **Clan** im Admin-Menü, als Bot posten. Wähle einen **Channel**, schreib die **Message** und drück **Send message**. Lange Texte wie ein Regelwerk werden von selbst auf mehrere Nachrichten aufgeteilt.',
        '**Send as an embed** ist standardmäßig an und fügt einen optionalen **Title** und eine **Accent colour** hinzu; schalte es für reinen Text aus. **Ping** wählt eine Rolle oder @everyone, die erwähnt werden soll, und Anvil fragt nach, bevor es sendet.',
        'Jeder Post, den du sendest, steht unter **Sent from here**. **Edit** ändert ihn in Discord, ohne erneut zu pingen, und **Delete** entfernt ihn.',
      ],
      note: {
        tag: 'Nur für Admins, mit dem Bot',
        body: 'Es postet als Anvils Bot, also verbinde zuerst deinen Server. Moderatoren sehen es nicht. Es ist der Schalter **Post to Discord** unter **Admin → Settings → Features**; ausgeschaltet verschwindet er aus dem Menü.',
      },
    },
    quiet: {
      title: 'Wenn es still wird',
      body: [
        'Der Reihe nach, weil jeder Punkt den nächsten ausschließt:',
      ],
      checks: [
        {
          term: 'Ist der Bot wirklich im Server?',
          body: '**Connection** auf der Discord-Seite sagt es direkt. „Token gültig“ und „in deinem Server“ sind zwei verschiedene Tatsachen, und die erste bedeutet die zweite nicht — bei einem gemeinsamen Bot ist das Token immer gültig.',
        },
        {
          term: 'Stimmt die Server-ID?',
          body: 'Eine falsche, aber echte ID sieht genau wie eine richtige aus, bis dir auffällt, dass die Posts woanders landen.',
        },
        {
          term: 'Gibt es den Webhook noch?',
          body: 'Einen Discord-Kanal zu löschen löscht seinen Webhook, und Anvil behält die tote URL. Wähl unter **What goes where** wieder einen Kanal dafür.',
        },
        {
          term: 'Ist die Rolle des Bots hoch genug?',
          body: 'Nur für Rollen- und Nicknamen-Sync: Platziere den Bot über jeder Rolle, die er verwaltet, prüfe, ob sich jede Person mit Discord angemeldet hat (oder schalte für deinen Clan **Also match members by Discord nickname** ein), und prüfe die Rang-Rollennamen genau so, wie oben aufgeführt. Speichere zuerst und führe dann **Sync roles & nicknames now** aus; die Liste der übersprungenen zeigt, wer noch verknüpft werden muss.',
        },
      ],
      note: {
        tag: 'Er kann Beitretende nicht begrüßen',
        body: 'Discord meldet Beitritte nur über eine Gateway-Verbindung, die ein gemeinsamer Bot nicht für jeden Server hält. Es gibt also keinen „Willkommen“-Post — leg den Anmeldelink stattdessen in einen #rollen- oder #start-Kanal, wo die Leute ohnehin schauen.',
      },
    },
    drops: {
      title: 'Drop-Schwellen',
      body: [
        'Anvil beginnt bei **1m gp** oder **1 in 1,000**. Ein Drop wird gepostet, sobald er eine der beiden Bedingungen erfüllt. Niemand kann eigene Werte darunter setzen, und 0 schaltet eine Regel ab.',
        'Die Standards deines Clans legst du unter **Admin → Settings → Discord → What goes where → Drops** fest: **Default minimum drop value (gp)**, **Default: post drops rarer than 1 in…** und **Require both**. Schalte **Require both** ein, dann muss ein Drop sowohl den Wert **als auch** die Seltenheit erfüllen.',
        'Jeder Charakter folgt dem Standard des Clans, dessen Mitglied er ist, und dem Standard von Anvil, falls er keinen hat. Spieler können eigene Werte in den **Settings** wählen. Dort steht **Using clan default** oder **Custom**, und **Reset** setzt alles zurück.',
        '**Hard floor: never post drops more common than 1 in…** ist die strenge Regel. Mitglieder können in den Kanälen deines Clans nicht lockerer gehen als diese. Ihre eigenen Webhooks können das.',
      ],
      note: {
        tag: 'Mehr zur Spielerseite',
        body: 'Eigene Werte, Vorlagen und Webhooks der Spieler stehen unter [Settings, page by page]({settingsGuide}).',
      },
    },
    pools: {
      title: 'Mehr Webhooks für stark frequentierte Kanäle',
      body: [
        'Ein Webhook kann nur so schnell senden. Füge bei einem großen Event weitere Webhooks zu demselben Kanal hinzu. Drücke **Busy channel? Let the bot add … more webhooks** (dafür braucht es **Manage Webhooks**) oder füge mehrere Webhook-Links in das Feld des Kanals ein. Anvil schlägt mehr vor, wenn du 50 oder mehr Spieler hast, viele Posts pro Minute anfallen oder Discord zuletzt „slow down“ gesagt hat. Bis zu 10 reichen völlig.',
        'Anvil wechselt sich zwischen ihnen ab. Sagt Discord „slow down“ zu einem, pausiert dieser Webhook kurz und der nächste übernimmt den Post. Wird einer gelöscht oder funktioniert nicht mehr, wird er 10 Minuten übersprungen. Die Posts laufen weiter, solange ein Webhook funktioniert.',
        'Alle müssen auf denselben Kanal zeigen. Anvil warnt dich, wenn das nicht so ist. Mit **Test** prüfst du einen, mit **Stop posting here** entfernst du ihn.',
      ],
      note: {
        tag: 'Gleicher Kanal, gleiche Posts',
        body:
          'Mehr Webhooks posten nie doppelt. Sie teilen sich nur die Arbeit. Dieselbe Idee steckt in [Drop-Schwellen](#drops) oben, und die Admin-Seite steht unter [Running the event]({adminGuide}).',
      },
    },
  },

  plugin: {
    metaTitle: 'RuneLite-Plugin einrichten — Anvil',
    metaDescription:
      'Das Anvil-RuneLite-Plugin installieren, dich über sein Seitenpanel anmelden und Discord-Benachrichtigungen einrichten.',
    eyebrow: 'Anvil · RuneLite-Plugin',
    title: 'Einrichtungsanleitung für Spieler',
    dek: 'Installieren, anmelden, spielen. Das Plugin reicht deine Bingo-Drops ein, postet deine seltenen Drops, Tode und Meilensteine auf Discord und lässt dich jeden per Rechtsklick nachschlagen.',
    facts: [
      { strong: '1 Klick', rest: 'und die Erfassung läuft' },
      { strong: '~3 Min.', rest: 'für die Grundeinrichtung' },
      { strong: 'Rechtsklick', rest: 'um jeden nachzuschlagen' },
    ],
    footnote:
      'Die Screenshots stammen aus einer echten Einrichtung — das Account-Token ist absichtlich unkenntlich gemacht. Deins sollte genauso privat bleiben.',

    install: {
      title: 'Plugin installieren',
      body: [
        'In RuneLite: **Configuration** (der Schraubenschlüssel) → **Plugin Hub** → nach **Anvil** suchen → **Install**. Der Herausgeber ist `AhmedFathy2001`.',
        'Ein Plugin bedient alle Clans — es verbindet sich immer mit `anvilosrs.com`, und erst die Anmeldung (nächster Schritt) verknüpft es mit dir und deinen Clans. Es gibt nichts clanspezifisches herunterzuladen und keine Adresse einzutippen. Nach der Installation erscheint in der RuneLite-Seitenleiste eine **Anvil**-Schaltfläche, und die Einstellungen findest du unter **Configuration → Anvil**.',
      ],
      reel: '**Auch Replays, Livestreams und Clips?** Die kommen von **Anvil Reel**, dem zweiten Plugin von Anvil. Such im Plugin Hub nach **Anvil Reel**, installier es und drück in seinem Panel auf **Sign in with Discord**. Es nutzt dasselbe Anvil-Konto und holt sich seine Einstellungen von der Website. Was es kann und die Schritte dazu stehen unter [Settings → In game → Get more from Anvil](/settings/in-game#get-more); OBS-Clips haben [einen eigenen Guide](/guide/clips).',
    },

    connect: {
      title: 'Anmelden',
      intro: 'Öffne das **Anvil**-Panel in der RuneLite-Seitenleiste und klick auf **Sign in with Discord**. Dein Browser öffnet sich auf `anvilosrs.com`; bestätige dort den Code, und das Plugin meldet sich selbst an — nichts zu tippen, nichts zu kopieren und nichts in den Einstellungen einzutragen.',
      panelFigure: {
        caption: 'RuneLite → die Anvil-Schaltfläche',
        alt: 'Die Symbolleiste von RuneLite, in der die Anvil-Schaltfläche ganz unten eingerahmt ist',
        legend: [
          {
            label: 'Die Anvil-Schaltfläche',
            body: 'am Rand des RuneLite-Fensters, ganz unten in der Symbolleiste. Ein Klick öffnet das Panel. Sie erscheint, sobald das Plugin installiert und eingeschaltet ist — und du kannst sie in der Leiste nach oben ziehen, wenn du sie lieber weiter oben hast.',
          },
        ],
      },
      signInFigure: {
        caption: 'Das Anvil-Panel',
        alt: 'Das Anvil-Panel mit eingerahmter Schaltfläche Sign in with Discord und der Seite, zu der es verbindet',
        legend: [
          {
            label: 'Sign in with Discord',
            body: 'erscheint nur, solange dieser Computer abgemeldet ist. Klick darauf, der Rest passiert in deinem Browser.',
          },
          {
            label: 'Connects to',
            body: 'immer `anvilosrs.com` — die einzige Seite, mit der das Plugin spricht, und die, zu der dein Token gehört.',
          },
          {
            label: 'Paste a token instead',
            body: 'die Notlösung, falls der Schritt im Browser bei dir nicht klappt — siehe das Ende dieses Schritts.',
          },
        ],
      },
      easySteps: [
        'Klick auf **Sign in with Discord**. Das Panel zeigt einen kurzen Code und öffnet deinen Browser auf `anvilosrs.com`.',
        'Melde dich dort mit Discord an, falls du es noch nicht bist, prüfe, ob der Code auf der Seite mit dem in RuneLite übereinstimmt, und klick dann auf **Approve**.',
        'Zurück in RuneLite steht oben im Panel _Signed in_ — und, sobald du dich einloggst, welcher Charakter erfasst wird. Das war’s.',
      ],
      linkFigure: {
        caption: 'anvilosrs.com → /link-device',
        alt: 'Die Seite Link your RuneLite client, mit umrahmtem Codefeld und Approve-Schaltfläche',
        legend: [
          { label: 'Der Code', body: 'er muss mit dem übereinstimmen, was dir das Plugin gerade anzeigt.' },
          {
            label: 'Approve',
            body: 'bestätige nur einen Code, den _dein eigener_ Client anzeigt. Hat dir jemand einen Link oder einen Code geschickt, lehne ihn ab — bestätigen hieße, ihm deinen Account zu übergeben.',
          },
        ],
      },
      directNote: {
        tag: 'Wo das passiert',
        body: [
          'Dieser ganze Ablauf bleibt auf `anvilosrs.com` — der Code wird dort ausgestellt, du bestätigst ihn dort mit deinem eigenen Discord-Login, und das Token geht direkt zurück ans Plugin. Das Plugin öffnet Anmeldeseiten nur auf `anvilosrs.com`; ein Anmeldelink, der woanders hinführt, stammt also nicht von ihm.',
        ],
      },
      federationAside:
        'Nicht zu verwechseln mit **Connect clans** im Seitenpanel — das ist die separate, freiwillige Schaltfläche, die dich mit anderen Anvil-Clans verbindet, und sie erscheint erst, wenn du hier bereits angemeldet bist.',
      manualFallback:
        'Öffnet sich der Browser nicht von selbst, gibt das Panel Adresse und Code aus, damit du sie manuell öffnen kannst. Codes laufen nach zehn Minuten ab — drück einfach noch mal auf die Schaltfläche.',
      manualHeading: 'Notlösung: Token von Hand einfügen',
      manualIntro:
        'Wenn die Anmeldung aus dem Plugin bei dir nicht klappt, erstelle ein Token unter [Settings → In game → Plugin connection](/settings/in-game#plugin) (es wird einmal erstellt, und dort kannst du alle Tokens widerrufen), klick dann im Anvil-Panel unter der Anmelde-Schaltfläche auf **Paste a token instead** und füge es dort ein.',
      tokenFigure: {
        caption: 'Settings → In game → Plugin connection',
        alt: 'Die Karte Plugin connection unter Settings → In game, mit umrahmtem Tokenfeld und den Schaltflächen Reveal, Copy token und Revoke all',
        legend: [
          {
            label: 'Dein Token',
            body: 'wird einmal erstellt, wenn du **Make a token** drückst, und ist verborgen, bis du **Reveal** drückst. Er ist auf diesem Screenshot absichtlich unkenntlich. Er meldet dich an, behandle ihn also wie ein Passwort und poste deinen niemals in Discord.',
          },
          {
            label: 'Reveal / Copy token / Revoke all',
            body: '**Copy token** funktioniert, ohne ihn aufzudecken. Kopiere ihn, nutze dann **Paste a token instead** im Anvil-Panel. Einen weiteren Token zu erstellen macht die alten nicht ungültig; **Revoke all** schon, drück es also, wenn du je glaubst, dass ein Token abhandengekommen ist.',
          },
        ],
      },
      goodToKnow: {
        tag: 'Nutze im Alltag das Seitenpanel',
        body: ['Das **Anvil-Seitenpanel ist dein zentraler Arbeitsbereich**: Melde dich dort an und ab, sieh deine Clans und laufenden Events, durchsuche und beanspruche Felder, verfolge den Fortschritt, nimm Startbilder auf, führe Synchronisierungen aus und öffne die Support-Werkzeuge. **Configuration → Anvil**, unten gezeigt, ist nur für Einstellungen gedacht — dort gibt es keinen Token. Um diesen Computer abzumelden, öffne das **⋯**-Menü neben deinem Namen oben im Panel; das beendet auch die Anmeldung dieses Computers auf der Seite, deine anderen Computer bleiben angemeldet. Wenn ein Token abhandengekommen sein könnte, nutze **Revoke all** unter Settings → In game → Plugin connection. Eine Anmeldung gilt für alle Events, für die du angemeldet bist — du musst sie nicht für jedes Bingo wiederholen.'],
      },
    },

    accounts: {
      title: 'Accounts verknüpfen',
      body: [
        'Sobald der Token eingetragen ist, erscheinen gespielte Accounts automatisch in deinem Profil. Ein brandneuer Account kann sofort verknüpft werden; ein Account, der bereits auf einer Clanliste steht, braucht zuerst einen Eigentumsnachweis, weil ein öffentlicher RuneScape-Name nicht beweist, wem er gehört.',
        'Nutze für die erste Verknüpfung [den schnellen XP-Test](/settings/characters#link-account) oder bitte einen Clan-Moderator, ihn zu bestätigen, ausgehend von [We noticed you playing](/settings/characters#detected). Danach speichert das Plugin fest den stabilen Account-Fingerabdruck, folgt künftigen Namensänderungen und erkennt den Account bei jedem Login automatisch.',
      ],
      figure: {
        caption: 'Settings → Characters',
        alt: 'Die Seite Characters unter Settings mit der Liste der verknüpften Charaktere und dem umrahmten Kasten We noticed you playing',
        legend: [
          {
            label: 'Your linked characters',
            body: 'alles, was hier aufgelistet ist, ist verknüpft und wird automatisch wiedererkannt.',
          },
          {
            label: 'We noticed you playing',
            body: 'Charaktere, die das Plugin bei dir gesehen hat und die noch nicht verknüpft sind. Drücke **Verify ownership**, um einen zu verknüpfen (ein brandneuer Account wird sofort verknüpft; einer, der schon auf einer Clanliste steht, verlangt vorher einen einmaligen XP- oder Moderatoren-Test), oder **Not mine**, um ihn auszublenden.',
          },
        ],
      },
      noPluginHeading: 'Kannst du das Plugin nicht nutzen?',
      noPluginIntro:
        'Auf Mobilgeräten oder im offiziellen Client nutzt du stattdessen [Settings → Characters → Link a character](/settings/characters#link-account):',
      noPluginOptions: [
        '**Verify by XP** — gib deinen RSN ein, die Seite wählt einen zufälligen Skill, und du musst darin innerhalb von 30 Minuten 1.000 XP sammeln.',
        '**Manual review** — für verborgene Hiscores oder brandneue Zweitaccounts: bitte auf der Seite eines Clans das Team, für deinen RSN zu bürgen. Wenn der Clan seine Gäste zuerst freigibt, kannst du dich für seine Events anmelden, sobald das Team deine Anfrage annimmt. Deine Anmeldung wird festgehalten, bis das Team den Charakter bestätigt.',
      ],
      signupNote:
        'Du kannst dich für ein Event anmelden, sobald du deinen Charakter genannt hast. Mit dem Plugin oder einem bestandenen XP-Check bist du sofort drin. Hast du das Team gebeten, für dich zu bürgen, kannst du dich anmelden, sobald der Clan dich als Gast angenommen hat, und deine Anmeldung wird festgehalten, bis das Team den Charakter bestätigt.',
    },

    working: {
      title: 'Prüfen, ob es läuft',
      intro:
        'Melde dich an und lies dein Chatfenster. Das Plugin begrüßt dich, wenn es verbunden ist und ein Event läuft.',
      chat: [
        { text: 'Bingo running: Summer Bingo 2026.', tone: 'gold' },
        { text: 'Skill of the Week is live: Runecraft.', tone: 'gold' },
        { text: '…später, wenn Dinge passieren…', tone: 'muted' },
        { text: 'Tracked drop detected: Dragon warhammer (1/1)', tone: 'plain' },
        { text: 'Tracked kill: Zulrah (7/10)', tone: 'plain' },
      ],
      outro:
        'Außerdem füllt sich das **Anvil-Seitenpanel** mit deinen Clans, den laufenden Events, deiner Platzierung und den Sync-Schaltflächen — und in der Titelleiste deines Collection Log im Spiel erscheint eine **Anvil**-Schaltfläche.',
      guestNote: {
        tag: 'Gast oder Mitglied',
        body: 'Sagt der Chat _Tracked as a guest_, wirst du erfasst, stehst aber noch nicht auf der Clan-Mitgliederliste. Das behebt ein Admin, indem er die Mitgliederliste aus dem Spiel synchronisiert — frag {discordLink}.',
        discordWord: 'in Discord',
      },
      panelHeading: 'Das Seitenpanel',
      panelBody: [
        'Vier Tabs und ein Zahnrad. **Clan** sind deine Events und dein Clan: jedes laufende und kommende Bingo und jeder Wochenwettbewerb samt deiner Platzierung. **Feed** sind die großen Momente deines Clans und deiner Boards, während sie passieren, mit Event-Chat. **You** ist dein eigenes Profil, und **Lookup** findet das von allen anderen, Spieler oder Clan. Im Zahnrad liegen die Synchronisierung und deine Banner-Sounds.',
        'Jeder Tab, Event-Chat, Reaktionen und die Einstellungen, die den Feed und die Supporter-Farben in dein Spiel bringen, stehen in [Das Seitenpanel, Tab für Tab]({panelGuide}).',
      ],
      panelFigure: {
        caption: 'Clan · You · Lookup',
        alt: 'Die drei Tabs des Anvil-Seitenpanels nebeneinander: der Clan-Tab mit Events und der Woche des Clans, der You-Tab mit deinem Collection Log und der Lookup-Tab mit der Karte eines anderen Spielers',
      },
      lookupHeading: 'Jeden nachschlagen',
      lookupBody:
        'Rechtsklicke einen Spieler — direkt neben dir oder per Name im Chat, in deiner Freundesliste oder im Clan-Panel — und wähle **Anvil**, um seine Karte im **Lookup**-Tab des Seitenpanels zu öffnen. Deine eigene ist der **You**-Tab.',
      lookupFigure: {
        caption: 'Rechtsklick auf einen Namen → Anvil',
        alt: 'Das Rechtsklick-Menü eines Spielers im Spiel mit einem Anvil-Eintrag unter Lookup',
      },
      lookupSettingNote:
        'Unter **Player lookup** in den Plugin-Einstellungen legst du fest, wo der **Anvil**-Eintrag erscheint. Auf einem Namen im Chat ist er nie die Linksklick-Option, ein Klick auf einen Namen tut also weiterhin, was das Spiel tut.',
      lookupSettingFigure: {
        caption: 'Configuration → Anvil → Player lookup',
        alt: 'Der Abschnitt Player lookup der Anvil-Einstellungen mit umrahmten und nummerierten Einstellungen',
        legend: [
          {
            label: 'Anvil lookup on players',
            body: 'der Hauptschalter. Aus blendet den Eintrag überall aus.',
          },
          {
            label: 'Players in the world',
            body: 'Rechtsklick auf einen Spieler, der in deiner Nähe steht.',
          },
          {
            label: 'Chatbox and private messages',
            body: 'Namen in der Chatbox und im privaten Chat.',
          },
          {
            label: 'Clan panels / Friends chat / Friends, ignore and party lists',
            body: 'die Namenslisten: Mitglieder deines Clans und des Gast-Clans, der Friends-Chat-Kanal, deine Freundes- und Ignorierliste und das Raid-Party-Panel.',
          },
        ],
      },
    },

    bingo: {
      title: 'Bingo-Einstellungen',
      intro:
        'Die sind nur relevant, solange du in einem Event bist. Die Standardwerte sind in Ordnung — hier steht, was jede einzelne tatsächlich tut.',
      figure: {
        caption: 'Configuration → Anvil → Bingo',
        alt: 'Der Bingo-Abschnitt der Plugin-Konfiguration mit umrahmten und nummerierten Einstellungen',
        legend: [
          {
            label: 'Show Overlay',
            body: 'zeichnet ein kleines Panel mit _Anvil / Team / UTC-Datum_ oben links. Es wird Teil des Bildes in deinen Nachweis-Screenshots, und genau das macht einen Nachweis schwer zu fälschen oder rückzudatieren. Auf diesem Screenshot ist es aus — schalte es ein, wenn dein Clan Team und Zeit auf jedem Nachweis sehen will.',
          },
          {
            label: 'Team completion popups',
            body: 'ein Banner, wenn jemand aus deinem Team ein Feld abschließt. Mehrere gleichzeitig: das schwerste bekommt das Banner, der Rest geht in den Chat.',
          },
          {
            label: 'My tile popups',
            body: 'ein Popup, wenn dein eigener Drop ein Feld voranbringt oder abschließt. Aus wird trotzdem erfasst — nur leise.',
          },
          {
            label: 'Banner sound + volume',
            body: 'spielt zum Banner einen Ton ab. Es passiert nichts, bis du selbst mindestens eine .wav-Datei hinzufügst, über **Add clip** unter „Banner sounds“ im Anvil-Seitenpanel. Missionen haben einen eigenen Ordner — füge unter **Mission sounds** einen Clip hinzu, und sie spielen ihn statt des eingebauten Tons, der sie von einem fertigen Feld unterscheidet.',
          },
          {
            label: 'Auto starting shot',
            body: 'macht den Startschuss eines Events für dich, sobald du auf seinem festgelegten Ort stehst. Aus drückst du **Take starting shot** im Seitenpanel selbst.',
          },
        ],
      },
      teamsHeading: 'Teams',
      teamsBody:
        'Die Schaltfläche **Teams** an einem Event listet seine Teams nach Rang, deins ganz oben. Öffne eins für seinen Kader, Captain zuerst, oder suche einen Spieler über alle Teams hinweg — ein Klick auf einen Namen schlägt ihn nach.',
      teamsFigure: {
        caption: 'Event → Teams',
        alt: 'Die Teams-Seite mit den Teams eines Events samt Punkten und Mitgliederzahl, daneben der Kader eines Teams mit dem Captain zuerst',
      },
      startHeading: 'Startaufnahme',
      startBody: [
        'Manche Events verlangen von allen eine **Startaufnahme**: einen Screenshot, aufgenommen nachdem das Event begonnen hat, an einem Ort, der im Startmoment ausgelost wird. Das verhindert, dass jemand die Woche vor dem Event damit verbringt, Clues, Kisten und Kills zu horten, um sie am ersten Tag abzuladen.',
        'Wenn du das Plugin nutzt, gibt es nichts vorzubereiten. Beim Eventstart bekommst du eine Chatzeile, die dir sagt, wohin du gehen sollst, und das Anvil-Seitenpanel zeigt eine Schaltfläche **Take starting shot**. Stell dich dorthin, drück einmal, und fertig — das Plugin nimmt das Bild auf, stempelt deinen RSN, dein Team, den Ort und ein Kennwort darauf, das nur dein Account bekommt, und legt es für dich ab.',
        'Zwei Dinge prüft es, bevor es irgendetwas ablegt, damit du sie im Spiel behebst statt hinterher in einem Discord-Streit. Hat der Ausrichter den Ort auf der Karte markiert, weiß das Plugin, wie weit du entfernt bist, und sagt es dir, statt ein Bild von der falschen Seite Gielinors zu schicken. Und verlangt das Event eine frische Sitzung, musst du dich vorher **aus- und wieder einloggen**: deine Hiscores werden nur beim Ausloggen gespeichert, ein Relog kurz vor der Aufnahme ist also das, was deine Startwerte — und damit jedes XP- und KC-Feld — korrekt macht.',
        'Auf dem Handy oder ohne Plugin: öffne **My Team** auf dieser Seite, lies dein Kennwort auf der Startaufnahme-Karte ab, tippe es ins Spielchat-Fenster, mache einen Screenshot, auf dem sowohl dein Charakter als auch das Kennwort zu sehen sind, und lade ihn auf derselben Karte hoch. Der Upload zählt sofort — du kannst spielen, sobald er drin ist, und das Team prüft ihn im Nachhinein. Logge dich vorher aus und wieder ein, wenn die Karte dich dazu auffordert.',
      ],
    },

    notifications: {
      title: 'Discord-Benachrichtigungen',
      intro:
        'Diese feuern unabhängig davon, ob gerade ein Bingo läuft, und posten in die Kanäle des Clans. Welcher Kanal eingerichtet ist, legen die Admins hier fest — du wählst nur, _was_ du postest. Diese Auswahl liegt auf der Website unter **Settings → Posts & alerts → What your plugin posts** und folgt dir auf jeden Rechner; das Plugin selbst hat dafür keine Einstellungen mehr. Auf derselben Seite legt **Screenshot privacy** fest, welcher Chat (private Nachrichten, öffentlicher Chat, Clan-Chat) auf jedem Screenshot des Plugins ausgeblendet wird. Das Plugin behält zwei Schalter unter **Notifications**: **Share clan posts** pausiert alle Posts aus dem Hauptspiel auf einmal, und **Share seasonal activity** tut dasselbe auf Leagues, Deadman und anderen saisonalen Welten.',
      examplesFigure: {
        caption: 'So sieht ein Post aus',
        alt: 'Zwei Discord-Posts von Anvil: eine Grandmaster-Kampfaufgabe mit Punkten und dem Fortschritt bis zur nächsten Freischaltung und ein Tod mit seiner Nachricht, jeweils mit einem Screenshot des Moments',
      },
      dropsFigure: {
        caption: 'Settings → Posts & alerts → What your plugin posts: Drops & pets · Deaths & PvP',
        alt: 'Die Gruppen Drops & pets und Deaths & PvP unter What your plugin posts auf der Seite Posts & alerts, jede Einstellung umrahmt und nummeriert',
        legend: [
          {
            label: 'Rare drops',
            body: 'der Hauptschalter für Drop-Posts. Standardmäßig an.',
          },
          {
            label: 'Min drop value / Min drop rarity (1 in N)',
            body: 'ein Drop wird gepostet, wenn er mindestens diesen Wert hat (GE oder High Alch, je nachdem, was höher ist) oder seltener als 1 zu N ist. Anvils eigene Werte sind 1.000.000 gp und 1 zu 1.000; keinen von beiden kannst du lockerer setzen. Setze eine Zahl auf 0, um sie abzuschalten. Dein Clan kann eigene Standards für seine Mitglieder festlegen; die Zeile unter jedem Feld zeigt **Using your clan’s default**, bis du selbst eine Zahl eingibst. **Reset to clan default** (oder **Reset to Anvil default**, wenn du keinen Clan hast) setzt wieder darauf zurück. Ein Clan kann außerdem eine harte Seltenheitsgrenze setzen, die nur für Posts in den eigenen Kanälen des Clans gilt.',
          },
          {
            label: 'Require both (and)',
            body: 'standardmäßig postet ein Drop, wenn er den Wert **or** die Seltenheit erfüllt. Aktivierst du **Require both (and)**, muss er den Wert **and** die Seltenheit erfüllen. Dein Clan kann diesen Standard für seine Mitglieder wählen; solange du nichts wählst, zeigt die Zeile unter dem Feld **Using your clan’s choice**. Ohne Clan gilt eins von beiden. Jeder deiner eigenen Webhooks kann außerdem seinen eigenen Mindestwert, seine Seltenheit und entweder/beide setzen. Was er leer lässt, folgt deinen Einstellungen.',
          },
          {
            label: 'Loot key value',
            body: 'ein Lootkey wird einmal als einzelne Benachrichtigung gepostet, sobald sein gesamter Inhalt diese Zahl erreicht. Er startet bei 1.000.000 gp; 0 schaltet ihn ab.',
          },
          {
            label: 'Pets',
            body: 'Pets werden im Clan-Kanal für Drops gepostet. Standardmäßig an.',
          },
          {
            label: 'Deaths',
            body: 'wird im Clan-Kanal für Tode gepostet, mit einem Screenshot des Moments, in dem du gestorben bist. Standardmäßig an.',
          },
          {
            label: 'Death message',
            body: 'deine eigene Zeile. `{name}` wird durch deinen RSN ersetzt. Der Standard ist `{name} just died!`.',
          },
          {
            label: 'PvP kills',
            body: 'ein Screenshot des Ticks, in dem dein Ziel auf 0 HP fällt, gepostet in den PvP-Kanal des Clans. Standardmäßig aus.',
          },
        ],
      },
      caFigure: {
        caption: 'Settings → Posts & alerts → What your plugin posts: Achievements',
        alt: 'Die Gruppe Achievements unter What your plugin posts auf der Seite Posts & alerts, jede Einstellung umrahmt und nummeriert',
        legend: [
          {
            label: 'Collection log slots',
            body: 'jeder neue Platz im Collection Log, gepostet in den Achievement-Kanal des Clans. Standardmäßig an.',
          },
          {
            label: 'Level milestones',
            body: 'Level-ups, die dein Clan ankündigen will — standardmäßig 99er, alle 100 Gesamtlevel ab 1800 und Max. Die Admins deines Clans legen die Regeln fest; du kannst weniger posten (oder eigene Regeln für deine persönlichen Webhooks setzen) über die Einstellungen unter Announcements.',
          },
          {
            label: 'Diary completions',
            body: 'Stufen der Achievement Diaries, mit Screenshot. Standardmäßig an.',
          },
          {
            label: 'Diary tier',
            body: 'die niedrigste Diary-Stufe, die gepostet wird. Sie startet auf **Clan default**, also jeder Stufe, sofern dein Clan nichts anderes gewählt hat; du kannst eine strengere Stufe wählen, nie eine lockerere als die deines Clans.',
          },
          {
            label: 'Combat task tier',
            body: 'die niedrigste Aufgabenstufe, die gepostet wird; abgeschlossene Stufen werden ebenfalls gepostet. Sie startet auf **Clan default** (Master, sofern dein Clan keine andere Stufe gewählt hat). Grandmaster postet nur die seltensten, **Off** gar keine, und du kannst nicht lockerer gehen als dein Clan. CA-Felder im Bingo zählen so oder so.',
          },
          {
            label: 'Quest tier',
            body: 'Quests ab der Schwierigkeit, die du wählst, von All (jede Quest) bis Grandmaster; **Off** postet gar keine. Sie startet auf **Clan default** (Master, sofern dein Clan nichts anderes gewählt hat). Quest-Felder im Bingo zählen so oder so.',
          },
        ],
      },
      clips: 'Willst du ein Video zu deinen Posts? **Clips** auf derselben Seite speichert einen kurzen Clip aus OBS, wenn ein Pet, ein Drop oder ein anderer Moment passiert. Das Einrichten von OBS und das Spielen auf mehreren Clients steht in [Clips mit OBS]({clipsGuide}).',
    },

    trouble: {
      title: 'Wenn etwas kaputtgeht',
      intro:
        'Das Plugin sagt dir im Chat Bescheid, wenn die Erfassung aufgehört hat — es wartet etwa 90 Sekunden, bevor es sich beschwert, und wiederholt sich höchstens alle 5 Minuten.',
      rows: [
        {
          term: '`Anvil: your Account Token was rejected — tracking is OFF.`',
          body: 'Der Token ist falsch oder wurde rotiert. Öffne das **⋯**-Menü oben im Anvil-Panel, drück **Sign out** und dann erneut **Sign in with Discord** — oder nutze **Paste a token instead** mit einem frischen Token aus [Settings → In game → Plugin connection](/settings/in-game#plugin).',
        },
        {
          term: '`Anvil: can’t reach the site (anvilosrs.com) — tracking is OFF.`',
          body: 'Das Plugin erreicht `anvilosrs.com` nicht. Prüfe deine Internetverbindung und eine eventuelle Firewall oder ein VPN, das RuneLite blockieren könnte. Ist all das in Ordnung, ist die Seite vermutlich kurz down — das Plugin verbindet sich von selbst wieder.',
        },
        {
          term: '`…you’re logged in as "<RSN>" but isn’t linked… your drops won’t count.`',
          body: 'Dieser Account ist noch nicht verknüpft. Öffne [Settings → Characters → We noticed you playing](/settings/characters#detected), um ihn hinzuzufügen oder die Eigentumsprüfung zu starten.',
        },
        {
          term: '`Anvil: reconnected — tracking is back on.`',
          body: 'Nichts. Es hat sich von selbst erholt.',
        },
        {
          term: '„<RSN> belongs to another Anvil player“',
          body: 'Jemand anderes hat diesen Charakter zuerst auf Anvil verknüpft, deshalb zählt bei deinem Login nichts für ihn. Gehört er wirklich dir, drück im Reiter **You** des Panels auf **This is my account** und besteh den kurzen XP-Check. Danach wird der aktuelle Besitzer gefragt, oder das Anvil-Team entscheidet. Du erfährst nie, wer es ist. Verfolge den Stand unter [Settings → Ownership claims](/settings/characters#claims).',
        },
      ],
      logHeading: 'Immer noch fest? Schick einem Admin ein Log',
      logBody:
        'Schick einem Admin dein RuneLite-Log: `client.log` im Ordner `.runelite/logs` in deinem Benutzerordner (unter Windows `%USERPROFILE%\\.runelite\\logs` in die Adressleiste des Explorers einfügen). Das Plugin schreibt hinein, was es gesehen hat und warum, so sieht er genau, was schiefgelaufen ist.',
      missingNote: {
        tag: 'Fehlen Nachweise?',
        body: 'Pets und doppelte Champion’s scrolls brauchen einen manuellen Screenshot. Das Plugin macht ihn für dich und legt ihn in `.runelite/osrs-bingo-pending/` ab — **Copy folder path** im Anvil-Seitenpanel öffnet den Ordner — damit du ihn auf der Seite anhängst, statt hinterher nach einem Bild zu suchen.',
      },
    },
    limits: {
      title: 'Bekannte Einschränkungen',
      intro:
        'Ein paar Dinge lassen sich nicht perfekt erfassen — fast immer wegen dem, was das Spiel selbst meldet, nicht wegen Anvil. Die Lösung ist jedes Mal dieselbe: Screenshot machen und manuell einreichen.',
      rows: [
        {
          term: 'Barraging und andere Kills mit mehreren Zielen',
          body: 'Kill-Zahlen (KC) stammen aus dem, was das Spiel pro Kill meldet, und Zauber mit mehreren Zielen wie Ice Barrage lassen es manche verpassen, sodass **KC niedriger ausfallen kann**, als du getötet hast. Auch RuneLites eigener Loot Tracker zählt so zu wenig — das ist eine Grenze der Spiel-Engine, kein Anvil-Fehler.',
        },
        {
          term: 'Combat Achievements, die du schon erledigt hast',
          body: 'Schalte **repeat completion** in den Combat-Achievements-Einstellungen des Spiels ein. Ohne sie kündigt das Spiel eine bereits erledigte Aufgabe nicht an, und das Plugin kann nur anrechnen, was das Spiel ankündigt.',
        },
        {
          term: 'Die Combat Achievement für den Yama-Vertrag',
          body: 'Diese kündigt das Spiel selbst mit eingeschaltetem repeat completion nicht erneut an, also sieht das Plugin sie nie. Mach einen Screenshot und reiche sie manuell ein.',
        },
        {
          term: 'Sammelfelder ohne das Plugin',
          body: 'Gegenstandszahlen — eine Anzahl Fische, Erze, Baumstämme — stehen nicht in den Hiscores, also erfasst sie nur das Plugin. Ohne es: Screenshot von jedem Inventar; oder, wenn der Gegenstand im Loot Tracker auftaucht, ein Screenshot nach dem Zurücksetzen auf 0 zu Beginn und noch einer am Ende.',
        },
        {
          term: 'Implings, Fisch, Erze und andere Item-Zuwächse',
          body: 'Das Fangen von Implings und das Sammeln von Items (Fisch, Erze und alles andere, das danach gezählt wird, was in deinem Inventar landet) **wird manchmal auch mit dem Plugin nicht korrekt erfasst**. Mach unterwegs Screenshots, und wenn eine Zahl zu niedrig aussieht, melde es und reiche die Differenz manuell ein.',
        },
        {
          term: 'Fischfässer, Holzkörbe und anderer Stauraum',
          body: 'Item-Zuwachs-Felder zählen nur, was **direkt von der Quelle** in deinem Inventar landet — einem Fischplatz, einem Felsen, einem Baum. Alles, was aus einem Behälter kommt (Fischfass, Holzkorb, Kohle- oder Edelsteinbeutel, Kräutersack leeren), im Shop gekauft, von der Bank abgehoben oder vom Boden aufgehoben wird, **zählt nicht**. So bleibt ein Feld ehrlich: sonst könnte derselbe Fisch endlos ins Fass gefüllt und wieder herausgeholt werden. Was du direkt in ein Fass oder einen Korb sammelst, wird nicht gezählt.',
        },
        {
          term: "Doppelte Pets und Champion's Scrolls",
          body: 'Wenn du das Pet oder die Scroll schon hast, sagt das Spiel nur, dass du ein **„funny feeling“** hast — welches, verrät es nie. Das Plugin erschließt es aus dem, was du gerade getötet oder trainiert hast, rechnet das Feld an und **markiert es zur Prüfung durch das Staff**. Kann es das nicht eindeutig sagen — zwei Pets aus derselben Quelle oder ein Pet ohne Kill oder Skill dahinter (Bloodhound aus einem Master-Clue, ein erspieltes Jad- oder Zuk-Pet, Chompy chick) —, landet der Screenshot in **Saved proofs**, damit du ihn manuell einreichst.',
        },
      ],
    },
    screen: {
      title: 'Auf dem Bildschirm, während du spielst',
      intro: 'Was das Plugin während des Spielens zeichnet und ausgibt, und die Einstellung dahinter.',
      rows: [
        {
          term: 'Angeheftete Kacheln',
          body: 'öffne eine Kachel im Seitenpanel und drücke **Track on screen** (bis zu 3). Ist **Pinned tiles in one panel** an, teilen sie sich ein kleines Panel: der Name jeder Kachel, der Fortschritt deines Teams und Zeilen wie _3/5 runs_ oder welche Teile einer Combo erledigt sind. Ist es aus, bekommt jede ein eigenes größeres Widget mit deinen Teammitgliedern und den anderen Teams. Mit Alt-Ziehen verschiebst du es. Rechtsklick darauf für **Unpin** oder **Unpin all**. Eine abgeschlossene Kachel zeigt **Done** und löst sich danach selbst.',
        },
        {
          term: 'Die Starting-Shot-Karte',
          body: 'solange ein Event auf deinen Starting Shot wartet, zeigt eine Karte **Starting shot needed** oben am Bildschirm, wohin du gehen musst, und jede Prüfung in Grün oder Rot: das Relog, wie lange deine Session läuft, wie viele Felder du vom Startpunkt entfernt bist. Ein Richtungspfeil und ein Pin auf der Weltkarte (**Anvil starting shot**) führen dich dorthin. Mit **Auto starting shot** an wird er ausgelöst, sobald alles grün ist; dann zeigt die Karte **You’re tracked** und verschwindet. Einstellung: **Starting shot guide**.',
        },
        {
          term: 'Banner',
          body: '**Tile complete!**, wenn dein Team eine Kachel abschließt, der Fortschritt deines eigenen Drops auf einer Kachel und **New mission!**. Einstellungen: **Team completion popups** und **My tile popups**.',
        },
        {
          term: 'Vestige-Würfe',
          body: 'bei den Desert-Treasure-II-Bossen schreibt jedes Unique eine Zeile, wo du in der Vestige-Rotation stehst, etwa _Roll 2 of 4_ oder _the next unique is the vestige_. Es steht _(estimated)_, bis es gesehen hat, dass du ein Vestige bekommst. Keine Einstellung; es läuft mit oder ohne Event.',
        },
        {
          term: 'Namensvervollständigung bei der Suche',
          body: 'wenn du im Feld **Lookup** tippst, ergänzt es den Namen aus deinen letzten Suchen, Freunden, Clanmitgliedern, die online sind, und Spielern in der Nähe. **Enter** übernimmt. Es liest nur deinen eigenen Client; nichts wird gesendet.',
        },
        {
          term: 'Chatfarben',
          body: '**[Anvil] tag colour** und **Message colour** unter **Settings → In game → Chat colours** auf der Website. Bis du etwas wählst, sind sie dunkelgold und schwarz auf einer undurchsichtigen Chatbox, damit sie lesbar bleiben. Fährst du im Chat über den Namen eines Supporters, siehst du seine Stufe, etwa _Anvil Patron_.',
        },
      ],
    },
    sync: {
      title: 'Profilsynchronisierung und was sonst gesendet wird',
      intro: 'Die Einstellungen von **Profile sync** füllen dein Anvil-Profil. Zum Start sind alle vier an:',
      rows: [
        {
          term: 'Collection Log synchronisieren',
          body: 'jede Collection-Log-Seite, die du öffnest, wird an dein Profil gesendet.',
        },
        {
          term: 'Ganzes Log beim Öffnen synchronisieren',
          body: 'das Öffnen des Collection Logs sendet alles, nicht nur die Seite, die du ansiehst. Um es auf Abruf zu tun, drücke den Button **Anvil** in der Titelleiste des Collection Logs oder **Sync profile** im Seitenpanel, während das Log offen ist. Der Chat bestätigt es: _Profile synced — N collection log slots._',
        },
        {
          term: 'Persönliche Bestzeiten synchronisieren',
          body: 'Boss- und Raid-Zeiten werden gesendet, sobald du sie aufstellst.',
        },
        {
          term: 'Vorhandene Bestzeiten einmalig importieren',
          body: 'einmal pro Charakter werden die persönlichen Bestzeiten kopiert, die RuneLite bereits auf deinem Computer gespeichert hat: _Imported N personal best(s) from RuneLite._',
        },
        {
          term: 'Highlights mit dem Clan teilen',
          body: 'deine Pets, großen Drops, Tode, Combat-Tasks, Level-Meilensteine, neuen Log-Slots, Tagebücher und Quests erscheinen im Feed der Clan-Seite und im Chat-Feed der Spieler, die sie sehen können. Neue Log-Slots, Tagebücher und Quests erscheinen außerdem im Feed jedes Live-Boards, auf dem du bist.',
        },
      ],
      outro: 'Drei weitere Dinge werden ohne eigene Einstellung gesendet. **Wer dich getötet hat**: Das Monster oder der Spieler, das/der dich in deinen letzten 15 Sekunden anvisiert hatte, wird im Feed genannt. **Spielzähler**: Manche Kill-Kacheln zählen eine Zahl, die das Spiel führt, etwa Tithe-Farm-Punkte, Giants’-Foundry-Ruf, Doom-Delves oder Slayer-Serien; nur Anstiege zählen. **Leagues, Deadman und andere Modi**: Auf diesen Welten werden die eigenen Meldungen des Spiels zu Relikten, Gebieten und Aufgaben gesendet, damit dein Clan sie in seinem Modus-Kanal posten kann.',
    },
  },

  admin: {
    metaTitle: 'So führst du dein erstes Event durch — Anvil-Adminanleitung',
    metaDescription:
      'Richte einen Clan auf Anvil ein und führe ein Bingo von Anfang bis Ende durch: Discord, Mitgliederliste, Boards, Felder, Teams und Draft, Start, und was nach dem Eventende passiert.',
    eyebrow: 'Anvil · für das Clan-Team',
    title: 'So führst du dein erstes Event durch',
    dek: 'Der ganze Weg, in der Reihenfolge, in der du ihn wirklich gehst: {clanName} konfigurieren, die Mitgliederliste hereinholen, ein Board bauen, Teams draften, das Ganze starten und die Preise verteilen. Etwa ein Abend Arbeit fürs erste Bingo — Minuten fürs zweite.',
    facts: [
      { strong: '5 Schritte', rest: 'auf der Einrichtungs-Checkliste' },
      { strong: 'Von Bingo bis Battleship', rest: 'und alles dazwischen' },
      { strong: '1 Schaltfläche', rest: 'um die Mitgliederliste zu synchronisieren' },
    ],
    footnote:
      'Diese Anleitung folgt der App, wie sie heute ausgeliefert wird. Passt ein Bildschirm hier nicht zu dem, was du siehst, hat die App recht und die Anleitung ist veraltet — [sag uns Bescheid](/feedback), dann korrigieren wir sie.',

    access: {
      title: 'Wer darf was',
      intro:
        'Alle melden sich mit Discord an — es gibt keine Passwörter. Der erste Admin ist der Owner, also wer den Clan erstellt hat; danach befördert ein Admin Leute unter **Manage members → Staff & roles**. Rollen bauen nach unten auf: alles, was ein Moderator darf, dürfen auch ein Treasurer und ein Admin.',
      rows: [
        {
          term: 'Admin',
          body: 'voller Zugriff — Events, Felder, Teams, Einstellungen, Team, Auszahlungen. Gib sie an so wenige wie möglich.',
        },
        { term: 'Treasurer', body: 'alles, was ein Moderator kann, plus Teilnahmegebühren und Auszahlungen.' },
        {
          term: 'Moderator',
          body: 'das Tagesgeschäft: Mitgliederliste, Verifizierungen, zu prüfende Nachweise, Wochenwettbewerbe, der Terminplan und Clan-Events. Kann keine Events anlegen oder bearbeiten.',
        },
        {
          term: 'Editor',
          body: 'nur das Anlegen von Feldern. Vergib sie global, oder begrenze sie auf bestimmte Boards, damit ein eingeladener Board-Bauer nur an das Event kommt, das du ihm übergeben hast.',
        },
        { term: 'Member', body: 'spielt; sieht überhaupt keine Adminoberfläche.' },
      ],
      seeAlso:
        'Zwei dieser Rollen haben eine eigene Seite: [Im Dienst]({moderatorGuide}) dazu, was ein Moderator tatsächlich mit seinem Abend macht, und [Gebühren und Auszahlungen]({feesGuide}) für den Kassenwart.',
      ownerNote: {
        tag: 'Eigentümer',
        body: 'Ein Account ist der Eigentümer. Niemand sonst kann ihn herabstufen, und es ist die einzige Rolle, die das Eigentum weitergeben kann — einen Streit mit einem Mit-Admin zu verlieren, kann dich also nie den Clan kosten.',
      },
    },

    setup: {
      title: 'Clan benennen, Discord verbinden',
      intro:
        'Ein neuer Clan öffnet auf einer kurzen Einrichtungsseite, und **To do** behält die Fünf-Schritte-Checkliste, bis sie fertig ist: Clan benennen, Plugin verbinden, beweisen, dass der Clan dir gehört, Mitglieder dazuholen, erstes Event erstellen. Der Status wird aus echten Daten berechnet, daher hakt ein Schritt nur ab, wenn er wirklich fertig ist. Discord ist optional und liegt unter **Settings** → **Discord**, wann immer du willst.',
      discord:
        'Für Discord hast du zwei Wege, und sie ergänzen sich: gib Anvil einen **Bot**, dann kann es Webhooks anlegen, Rollen und Spitznamen synchronisieren und private Teamkanäle bauen; gib ihm eine einzelne **Webhook-URL**, dann kann es Ankündigungen posten und sonst nichts. Fang mit dem Webhook an, wenn du in zwei Minuten live sein willst, und ergänze den Bot, wenn du die Automatik willst.',
      permsNote: {
        tag: 'Bot-Rechte',
        body: 'Der Bot braucht _Webhooks verwalten_, _Rollen verwalten_, _Kanäle verwalten_ und _Nicknames verwalten_, und seine Rolle muss in der Rollenliste deines Servers _über_ den Rollen stehen, die er verwaltet. Sonst verweigert Discord es stillschweigend.',
      },
      hosted:
        'Bei einem gehosteten Tarif hast du diesen Bildschirm schon einmal gesehen: den Bot während der Einrichtung hinzuzufügen war der Weg, über den Anvil erfahren hat, welcher Server eurer ist — es gab also nie eine Server-ID zu kopieren. Derselbe Link liegt hier, wann immer du den Bot auf einen anderen Server umziehen willst.',
    },

    channels: {
      title: 'Beiträge auf mehrere Kanäle verteilen',
      body: [
        'Standardmäßig geht alles in einen einzigen Catch-all-Kanal. Wenn der laut wird, öffne **Discord → What goes where** und gib den lauten Kategorien ein eigenes Zuhause — Event-Posts, Wochenwettbewerbe, seltene Drops, Tode, PvP-Kills, Combat Achievements. Alles, was du leer lässt, fällt auf seinen Catch-all zurück, du kannst also eine Kategorie nach der anderen abtrennen.',
        'Mit verbundenem Bot fasst du nie eine Webhook-URL an: Wähle in der Auswahlliste der Zeile einen Kanal, und er wird gespeichert. Bei einem vollen Event kannst du mit **Add another** unter **Post without a bot** einen zweiten Webhook hinzufügen — Anvil wechselt zwischen ihnen, damit Discords Ratenbegrenzung keine Beiträge verschluckt.',
      ],
      clipsNote: {
        tag: 'Der Clip-Kanal ist anders',
        body: 'Clip-Videos werden direkt vom PC jedes Spielers zu Discord hochgeladen — sie laufen nie über diese Seite. Deshalb ist der Clip-Webhook, den du hier setzt, derjenige, den du _weitergibst_: die Mitglieder fügen ihn selbst in ihr Plugin ein. Alles andere auf dieser Seite passiert serverseitig, und Mitglieder sehen es nie.',
      },
    },

    roster: {
      title: 'Die Mitgliederliste hereinholen',
      body: [
        'Clanmitgliedschaft kommt aus genau einer Quelle: einer Synchronisierung der Mitgliederliste aus dem Spiel. Installiere [Anvils RuneLite-Plugin]({pluginGuide}) auf dem Account eines _Admins_, öffne im Spiel dein Clan-Fenster und drück den **Anvil**-Button in seiner Titelleiste. Das schiebt eure tatsächliche Clanliste aus dem Spiel mit einem Klick auf die Seite.',
        'Anmelden, einen Charakter verknüpfen oder mit dem Plugin spielen setzt nie jemanden auf die Mitgliederliste. Sieht das Plugin jemanden in deinem Clan im Spiel, den die Liste noch nicht hat, legt es eine Beitrittsanfrage an; alle anderen können mit **Apply** auf deiner Clanseite fragen. Das Personal beantwortet Anfragen unter **Manage members → Joining**, und die **Guests**-Einstellungen dort entscheiden, ob Leute auf ein Ja warten, sofort einen Gastplatz bekommen oder gar nicht fragen dürfen. Das ist Absicht: Niemand tritt deinem Clan bei, indem er seinen Namen eintippt. Das ganze Bild steht in [Your people]({peopleGuide}).',
        'Du kannst jemanden auch von Hand hinzufügen unter **Manage members → Add someone** und ihn in seinem Namen über **Add member** auf der Seite **Sign-ups** des Events anmelden, wenn er die Seite nicht erreichen kann.',
      ],
    },

    board: {
      title: 'Dein erstes Board anlegen',
      intro:
        '**Events → All events → + New event**. Wähle zuerst ein Format — es entscheidet, wie das Board gewertet wird und was das restliche Formular von dir will.',
      formats: {
        classic: {
          label: 'Klassisches Bingo',
          blurb: 'Ein quadratisches N×N-Raster — Teams erledigen Felder in beliebiger Reihenfolge, jedes zählt 1.',
        },
        leagues: {
          label: 'Point Hunt',
          blurb: 'Eine Aufgabenliste, in der jedes Feld seinen eigenen Punktwert trägt — beliebig viele Felder.',
        },
        race: {
          label: 'Feldrennen',
          blurb: 'Eine geordnete Strecke — Teams erreichen die Felder der Reihe nach; wer am weitesten kommt, gewinnt. Der Host kann sie in Routen verzweigen, die sich teilen und wieder treffen — das Feld, das ihr schafft, wählt euren Weg.',
        },
        showdown: {
          label: 'Showdown',
          blurb:
            'Felder bleiben verborgen, bis ihr geplanter Moment kommt. Stelle jede Enthüllungszeit im Tab **Board** unter **Edit** ein. Punkte-Wertung, im Stil von DMM All Stars.',
        },
        luckydraw: {
          label: 'Glücksziehung',
          blurb: 'Ein Bingo-Ausrufer: verborgene Felder gehen in zufälligen Ziehungen in festen Abständen auf. Punktgewertet.',
        },
        bounty: {
          label: 'Kopfgeldjagd',
          blurb:
            'Ein offenes Feld nach dem anderen — das erste Team, das es erledigt, holt die Punkte, und das nächste Kopfgeld wird gezogen.',
        },
        ladder: {
          label: 'Leiter',
          blurb:
            'Eine punktgewertete Aufgabenliste als Einzelrangliste (Teams optional). Aufgaben rotieren — fortlaufend, einzeln, oder in einem gleitenden Fenster — und können an Wert verlieren. Im Stil einer Monatsleiter.',
        },
      },
      outro:
        'Setze dann die Termine, das Anmeldefenster, und ob die Anmeldung eine Gebühr kostet. Starte von einer Vorlage, wenn du nicht mit einem leeren Raster anfangen willst — die Galerie hält sowohl die eingebauten Vorlagen als auch jedes Board bereit, das du zuvor als Vorlage gespeichert hast.',
      seeAlso:
        'Das Format ist nur die halbe Entscheidung — wie Felder spielbar werden, ist die andere Hälfte, und beide bauen aufeinander auf. Beides vollständig: [Formate, und wie Felder aufgehen]({formatsGuide}).',
      utcNote: {
        tag: 'Termine sind UTC',
        body: 'Jeder Zeitstempel in Anvil wird in UTC gespeichert und verglichen und in der Ortszeit jedes Besuchers angezeigt. Setze die Endzeit, die du meinst; die Seite zeigt einem Briten und einem Australier zwei verschiedene Uhrzeiten für denselben Moment.',
      },
    },

    tiles: {
      title: 'Das Board füllen',
      body: [
        'Der Tab **Board** des Events, auf **Edit** umgeschaltet, ist der Ort, an dem aus einem Board ein Bingo wird. Jedes Feld ist eine _Art_ von Aufgabe, und die Art bestimmt, worauf das Plugin achtet: ein Drop, ein Boss-Killcount, XP einer Fertigkeit, ein NPC-Kill, ein Timed Clear, ein Erfolgstagebuch, ein Combat Achievement, eine Collection-Log-Freischaltung, ein PvP-Kill, ein Inventargewinn oder ein Lauf ohne Tod. Manuelle Felder — die, die ein Mensch anhand eines Screenshots prüft — gibt es auch immer.',
        'Für ein volles Board arbeitest du in Bulk: exportiere die Tabelle, füll sie in einem Tabellenprogramm aus, und importiere sie zurück. CSV und .xlsx laufen beide in beide Richtungen, und Zeilen entsprechen Positionen — du kannst also ein ganzes 25-Felder-Raster mit einem Einfügen neu schreiben.',
      ],
      rows: [
        {
          term: 'Schwierigkeitsstufen',
          body: 'Punktwerte werden auf benannte Stufen abgebildet (easy → elite). Passe die Stufen unter **Admin → Settings → Rules & scoring → Difficulty & balance** an, wenn dein Clan anders bewertet.',
        },
        {
          term: 'Balance-Prüfer',
          body: 'prüft ein fertiges Board auf strukturelle Probleme und schiefe Aufwandsverteilung, bevor Spieler es überhaupt sehen.',
        },
        {
          term: 'Verborgen bis zur Aufdeckung',
          body: 'neue Boards starten verborgen. Das Team sieht sie immer; Spieler sehen nichts, bis du aufdeckst — ein Board kann also offen gebaut werden, ohne gespoilert zu sein.',
        },
      ],
      seeAlso:
        'Zu welcher Art du greifst, wie du zweihundert davon in einer Tabelle schreibst, und die Fehler, die sauber importieren und dann nie auslösen: [Ein Board bauen, das sich selbst verfolgt]({boardGuide}).',
    },

    teams: {
      title: 'Teams und der Draft',
      body: [
        'Die Seite **Teams & draft** passt sich dem gewählten Format an: Ein Format ohne Teams überspringt sie ganz. Für ein normales Teambingo legst du die Teams an, bestimmst die Kapitäne, und verteilst die Spieler entweder selbst oder führst einen Live-Draft durch.',
        'Die Kapitäne draften aus dem Anmeldepool in der Reihenfolge, die du festlegst, und jeder Kapitän sieht die Antworten, die die Leute im Anmeldeformular gegeben haben — eingefroren, wie sie eingereicht wurden, damit niemand seine „Stunden pro Woche“ nachträglich anpasst.',
      ],
      placementIntro:
        'Du musst nicht draften. **Team placement** im Erstellformular und im Reiter **Sign-ups** legt fest, wo jede neue Anmeldung landet:',
      placementRows: [
        {
          term: 'Even split',
          body: 'jede Person, die sich anmeldet, kommt ins Team mit den wenigsten Spielern, damit die Teamgrößen gleich bleiben. Es richtet sich nach der Anzahl, nicht nach dem Können. Du wählst nur, wie viele Teams es gibt. Gut für große öffentliche Events.',
        },
        {
          term: 'Players pick',
          body: 'du legst zuerst die Teams an, und jeder Spieler wählt eins im Anmeldeformular. Kein Team kann mehr als zwei Spieler vor dem kleinsten liegen, damit sich nicht alle auf einem Team stapeln. Setz ein Limit pro Team, wenn du zusätzlich eine harte Obergrenze willst.',
        },
        {
          term: 'Host drafts',
          body: 'alle warten in einem Pool. Deine Kapitäne wählen abwechselnd in Schlangenreihenfolge (1, 2, 3, dann 3, 2, 1) aus dem Pool, gegen eine Pick-Uhr, und sehen die Anmeldeantworten jedes Spielers. Oder du verteilst die Leute von Hand. Am besten, wenn du die Spieler kennst.',
        },
        {
          term: 'Solo',
          body: 'gar keine Teams. Jeder Spieler ist für sich, benannt nach seinem Charakter, und die Rangliste ordnet Spieler.',
        },
      ],
      lockNote: {
        tag: 'Der Draft sperrt die Aufstellung',
        body: 'Sobald ein Draft läuft, sind die Teams und die Pickreihenfolge eingefroren. Füge das vergessene Team _vor_ dem Start hinzu, nicht danach.',
      },
      seeAlso:
        'Schick deinen Kapitänen [die Kapitänsanleitung]({captainGuide}) vor dem Draftabend — der Kriegsraum ist in den Tagen davor am wertvollsten, und niemand liest einen neuen Bildschirm, während eine Uhr läuft.',
      visitingClans:
        'Spielt ihr gegen einen anderen Clan, statt eure eigenen zu draften? Die Gastseite stellt ihre eigene Mannschaft über einen einzigen Link, und ihr Moderator führt sie ohne Adminkonto hier — siehe [Einen Gastclan ausrichten]({clanVsClanGuide}).',
    },

    launch: {
      title: 'Starten und durchführen',
      body: [
        'Decke die Felder auf und starte dann das Event. Anvil weigert sich, ein Board zu starten, das nicht bereit ist — ein noch laufender Draft, oder Spieler ohne Team — und sagt dir, welches davon. Wenn du es besser weißt (ein Testlauf, eine Wiederholung, ein Board, das du prüfst), kannst du es erzwingen.',
        'Danach läuft es weitgehend von selbst. Das Plugin schreibt automatisch alles gut, was es sieht, und postet Nachweis-Screenshots, gestempelt mit Team und UTC-Zeitstempel. Was auf deinem Tisch landet, ist:',
      ],
      rows: [
        {
          term: 'Einreichungen zur Prüfung',
          body: 'manuelle Felder und alles, was das Plugin markiert hat. Drück **Looks fine** oder **Remove…** mit Begründung, den Nachweis vor dir.',
        },
        {
          term: 'Statistik',
          body: 'der Stats-Reiter des Events zeigt den Beitrag pro Spieler — nützlich, wenn ein Team darüber streitet, wer wen getragen hat.',
        },
        {
          term: 'Ankündigungen',
          body: '**Post to Discord** (unter **Clan** im Menü) postet mitten im Event als Bot eine Nachricht in einen beliebigen Kanal, ohne dass du einen Webhook von Hand schreibst.',
        },
      ],
      missionNote: {
        tag: 'Überraschungen mitten im Event',
        body: 'Du kannst eine **Mission** in ein laufendes Bingo werfen — ein verborgenes Bonusfeld, das angekündigt wird, wenn du es auslöst, und das optional an Wert verliert oder abläuft. Es ist der billigste Weg, ein Board an Tag fünf aufzuwecken.',
      },
      startProofNote: {
        tag: 'Horten vor dem Event unterbinden',
        body: [
          'Schalte **Starting shot** ein (Event → Home → **Extras**), dann muss jeder Spieler einen Screenshot einreichen, aufgenommen nach dem Eventstart, an einem Ort, den Anvil im Startmoment auslost — damit niemand bei null auf einer Woche gebunkerter Clues und Kisten sitzt. Der Ort wird mit dem Start angekündigt; das Kennwort jedes Spielers ist persönlich, aus der Ziehung abgeleitet, und existiert vor dem Eventstart nicht, es kann also von niemandem vorbereitet werden.',
          'Markiere die Orte auf der Weltkarte (der Pool-Editor hat eine), dann prüft das Plugin, ob die Spieler tatsächlich dort stehen, statt es ihnen nur gesagt zu haben. Du kannst außerdem eine **frische Sitzung** verlangen — standardmäßig 15 Minuten: Hiscores werden nur beim Ausloggen gespeichert, alle kurz vor ihrer Aufnahme zum Relog zu zwingen ist also das, was die Startwerte hinter jedem XP- und KC-Feld ehrlich macht.',
          'Plugin-Nutzer drücken eine Taste. Alle anderen tippen ihr Kennwort im Spiel und laden auf My Team hoch. Du entscheidest, was mit einer Gutschrift von jemandem passiert, der nichts eingereicht hat: zur Prüfung markieren (Standard) oder ablehnen, bis er es tut. Dasselbe Panel auf der Home-Seite des Events ist die Prüfliste — Plugin-Aufnahmen mit verifiziertem Kennwort kommen bereits bestätigt an, in der Praxis siehst du dir also nur die Handyspieler an.',
        ],
      },
    },

    after: {
      title: 'Nach dem letzten Feld',
      intro:
        'Wenn die Uhr abläuft, friert das Board ein und das Event wird gesperrt — Punkte, Beiträge und wer-was-getan-hat werden so eingefroren, wie sie standen. Musst du danach etwas korrigieren, kann ein Admin es bewusst entsperren.',
      rows: [
        {
          term: 'Auszahlungen',
          body: 'die **Prizes**-Seite des Events macht aus dem Preistopf eine Liste, wer was bekommt, und hakt sie ab, während du auszahlst.',
        },
        {
          term: 'Rückblick',
          body: 'eine öffentliche Rückblickseite mit dem Endstand und Auszeichnungen zum Eventende — größter Drop, meiste Kills, und der Rest.',
        },
        {
          term: 'Umfrage',
          body: 'frag den Clan, was er davon hielt. Bau sie im Survey-Reiter; Spieler antworten nach Eventende, und nur das Team sieht die Ergebnisse.',
        },
        {
          term: 'Als Vorlage speichern',
          body: 'behalte das Board, das du gerade gebaut hast, über **Settings → More** des Events. Das nächste Bingo startet daraus statt aus einem leeren Raster.',
        },
      ],
      federation:
        'Mit aktivierter Föderation können Mitglieder sich aus dem Plugin heraus auch mit anderen Anvil-Clans verbinden — praktisch für clanübergreifende Events, und pro Mitglied vollkommen freiwillig.',
      outro: 'Verweise deine Mitglieder dann auf die [Einrichtungsanleitung für Spieler]({pluginGuide}) und plane das nächste.',
    },
    survey: {
      title: 'Die Spieler befragen',
      intro: 'Aktiviere **Post-event survey** unter **Features** und öffne dann die Seite **Survey** des Events.',
      body: [
        'Unter **Build** fügst du Fragen hinzu: **Rating (1–5)**, **Free text**, **Choose one** oder **Choose many**, jeweils optional **Required**. Oder lade eine Vorlage: **Bingo wrap-up**, **Quick pulse**, **PvM mass**, **Raid team** oder **Skilling / social**. **Preview the participant view** zeigt sie so, wie ein Spieler sie sieht.',
        'Sie öffnet sich, wenn das Event endet, nur für genehmigte Teilnehmer, und sie können ihre Antworten später ändern. **Results** zeigt die Antworten **By question** oder **By person**. Sie ist nicht anonym: Staff sieht, wer was gesagt hat.',
      ],
    },
  },

  clanVsClan: {
    metaTitle: 'Einen Gastclan ausrichten — Anvil-Ausrichteranleitung',
    metaDescription:
      'Clan gegen Clan auf Anvil: gib jedem Gastclan einen Einladungslink, der seine Spieler in ein Team setzt, und einen Platz, damit ihr eigener Moderator ihre Hälfte führt.',
    eyebrow: 'Anvil · für Ausrichter',
    title: 'Einen Gastclan ausrichten',
    dek: 'Du richtest das Board aus; sie stellen die Mannschaft. Das ist der Weg, der dir erspart, ein Dutzend RSNs per DM einzusammeln — ein Link pro Team, und ein Platz, mit dem ihr eigener Moderator ihre Hälfte des Events führt.',
    facts: [
      { strong: '1 Link', rest: 'pro Gastteam' },
      { strong: '0 Adminplätze', rest: 'an Außenstehende vergeben' },
      { strong: '~5 Min.', rest: 'pro eingeladenem Clan' },
    ],
    footnote:
      'Die Screenshots stammen aus einer echten Einrichtung auf einem Testboard — Einladungs-Tokens und Discord-Namen sind unkenntlich. Ein echter Link ist es wert, gehütet zu werden: jeder, der ihn hat, kann sich einen Platz in diesem Team nehmen, solange er aktiv ist.',

    teamCompsLine: "Möchtest du stattdessen, dass Clans bei Fertigkeiten oder Bossen gegeneinander antreten? Siehe [Team-Wettbewerbe]({teamCompsGuide}).",

    shape: {
      title: 'Was du hier aufsetzt',
      body: [
        'Clan gegen Clan ist ein ganz normales Event mit einem Unterschied: die Hälfte der Spieler ist nicht in deinem Clan und wird es nie sein. Sie lassen sich nicht über die Mitgliederliste hereinsynchronisieren, du willst sie nicht befördern, und du willst ganz sicher nicht zwanzig von ihnen von Hand anmelden und dann jeden einzeln ins richtige Team ziehen.',
        'Zwei Bausteine lösen das, und sie sind unabhängig — nimm einen davon, oder beide.',
      ],
      rows: [
        {
          term: 'Ein Einladungslink',
          body: 'eine URL, die du einmal für ein Team erzeugst. Wer sie öffnet, meldet sich an, füllt das normale Anmeldeformular aus, und landet in diesem Team bereits bestätigt — kein Draftpool, keine Freigabewarteschlange.',
        },
        {
          term: 'Ein Platz im Teamstab',
          body: 'eine benannte Person, die _genau dieses eine Team_ führen kann — dessen Aufstellung, dessen Einreichungen und Nachweise, dessen Gebühren — ohne Adminkonto hier, und ohne dem, der tatsächlich spielt, den Kapitänsplatz wegzunehmen.',
        },
      ],
      note: {
        tag: 'Was eine Einladung nicht ist',
        body: 'Sie ist keine Anmeldung und keine Abkürzung um die Verifizierung herum. Wer sie öffnet, meldet sich trotzdem mit Discord an und nennt trotzdem seinen RSN, genau wie bei jeder anderen Anmeldung. Der Link entscheidet nur, _in welches Team_ die Anmeldung geht, und dass sie niemandes Freigabe braucht. Ein Charakter, für den das Team noch bürgen muss, kommt ins Team, sobald es ihn bestätigt.',
      },
    },

    team: {
      title: 'Zuerst das Team anlegen',
      body: [
        'Öffne dein Event und geh zur Seite **Teams & draft**. Lege ein Team pro eingeladenem Clan an und benenne es nach ihm — der Name ist das, was ihre Spieler im Anmeldeformular sehen, „Ironforge“ schlägt also „Team 2“.',
        'Du musst _keinen_ Draft durchführen. Einladungslinks und ein Draft sind Alternativen: ein Draft verteilt einen gemeinsamen Anmeldepool, ein Link setzt Leute direkt. Bei einem reinen Clan-gegen-Clan legen die meisten Ausrichter die Teams an, geben je einen Link heraus, und öffnen den Draft nie.',
        'Öffne dann das Team selbst — **Teams & draft → das Team** — denn dort passieren beide nächsten Schritte.',
      ],
      captainNote: {
        tag: 'Erst der Kapitän',
        body: 'Benenne den Kapitän der Gastseite, bevor du den Link herausgibst, damit die Teamseite von Anfang an einen Verantwortlichen hat. Einen Kapitän zu benennen setzt ihn zugleich ins Team; warnt die Karte, dass er nicht in der Aufstellung steht, nimm die angebotene Korrektur an.',
      },
    },

    staff: {
      title: 'Ihrem Moderator einen Platz geben',
      body: [
        'Das Panel **Team staff** auf der Teamseite ist der Weg, wie der eigene Moderator des Gastclans loslegt, ohne dass du ihm auf deiner Seite irgendetwas einräumst. Drück **Add someone**, such ihn, füge eine Notiz wie „Ironforge’s mod“ hinzu, damit der nächste Admin weiß, warum er da ist, und drück **Add to team staff**.',
      ],
      figure: {
        caption: 'Event → Teams & draft → das Team → Team staff',
        alt: 'Das Team-staff-Panel mit einem vergebenen Platz, mit dem umrahmten Button Add someone, dem Platz und seiner Notiz sowie dem umrahmten Button Remove',
        legend: [
          {
            label: 'Add someone',
            body: 'öffnet die Suche. Nur Leute, die sich hier mindestens einmal mit Discord angemeldet haben, können auftauchen — siehe Hinweis unten.',
          },
          {
            label: 'Die Notiz',
            body: 'Freitext, 120 Zeichen. Schreib hin, aus welchem Clan sie kommen. Plätze bleiben nach dem Event in der Liste, und „wer ist das?“ ist die Frage, die du in drei Monaten hast.',
          },
          {
            label: 'Remove',
            body: 'nimmt den Platz sofort zurück. Mach das, wenn das Event endet — ein Platz ist nicht von selbst befristet.',
          },
        ],
      },
      canDo: 'Was ein Platz kann, nur in diesem Team:',
      canDoList: [
        'die Aufstellung des Teams sehen und verwalten',
        'dessen Einreichungen und Nachweise bearbeiten',
        'die Gebühren seiner Spieler als bezahlt markieren',
        'Einladungslinks dafür erzeugen, wenn du das einschaltest (der übernächste Schritt)',
      ],
      cantDo: 'Was er nie kann:',
      cantDoList: [
        'irgendein anderes Team anfassen',
        'das Board oder seine Felder bearbeiten',
        'Draftpicks machen',
        'jemanden austauschen, sobald das Event läuft',
      ],
      note: {
        tag: 'Sie müssen sich hier einmal anmelden',
        body: 'Die Suche listet nur Accounts mit verknüpftem Discord — ein Platz hängt an einer Person, die sich tatsächlich anmelden kann. Schick also den Moderator des Gastclans auf diese Seite, lass ihn einmal **Login** drücken, und vergib _dann_ den Platz. Taucht er in der Suche nicht auf, hat diese Anmeldung noch nicht stattgefunden.',
      },
    },

    link: {
      title: 'Den Einladungslink erzeugen',
      body: [
        'Weiterhin auf der Teamseite erzeugt das Panel **Invite links** den Link. Zwei Felder legen fest, was der Link verspricht, und beide verstehen `0` als „versprich nichts“.',
      ],
      figure: {
        caption: 'Event → Teams & draft → das Team → Invite links',
        alt: 'Das Invite-links-Panel mit den Feldern für Plätze und Ablauf, der Schaltfläche Make a link, und einem aktiven Link in der Liste',
        legend: [
          {
            label: 'Seats und Expires in hours',
            body: 'wie viele Personen der Link setzen darf (bis 100) und wie lange er gültig bleibt (bis 30 Tage). Setze die Plätze auf die Größe der zugesagten Mannschaft, dann schließt sich der Link von selbst, sobald alle drin sind; setze einen Ablauf, wenn der Link in ein öffentliches Discord geht. `0` in einem der Felder heißt kein Limit.',
          },
          {
            label: 'Make a link',
            body: 'erzeugt ihn und kopiert ihn sofort in deine Zwischenablage. Schick ihn ihnen, bevor du irgendetwas anderes machst.',
          },
          {
            label: 'Die Liste der aktiven Links',
            body: 'jeder Link, den dieses Team draußen hat, mit der Zahl der Beigetretenen und der verbleibenden Plätze. **Copy** holt ihn erneut; **Turn off** beendet ihn endgültig.',
          },
        ],
      },
      shape:
        'Der Link sieht so aus: `{origin}/c/{clan}/events/{eventId}/join/{token}` — eine Zeile, gefahrlos in eine Discord-Nachricht einzufügen.',
      note: {
        tag: 'Sinnvolle Voreinstellungen',
        body: 'Bei einem Clan-gegen-Clan, bei dem du eine Mannschaft mit einem Moderator vereinbart hast: lass beide Felder auf `0` und lass ihn machen. Greif zu Plätzen und Ablauf, wenn der Link irgendwohin geht, das du nicht kontrollierst.',
      },
      revoke:
        'Einen Link abzuschalten wirkt sofort und entfernt niemanden, der schon beigetreten ist — die sind jetzt ganz normale Spieler in diesem Team. Willst du jemanden herausnehmen, nutze die Aufstellung des Teams.',
    },

    captains: {
      title: 'Lass sie ihre eigenen Links erzeugen',
      body: [
        'Standardmäßig kann nur ein Ausrichter Links erzeugen, und ein Kapitän, der es versucht, bekommt das gesagt. Diese Voreinstellung ist für ein normales Clanevent richtig — ein Kapitän, der Plätze verteilt, würde eine Aufstellung füllen, die niemand freigegeben hat — und für ein Clan-gegen-Clan falsch, wo die Gastseite ihre eigene Mannschaft besser kennt als du.',
        'Der Schalter sitzt im selben **Invite links**-Panel: **Let captains make their own links**. Er gilt für _jedes Team in diesem Event_, nicht nur für das, das du gerade ansiehst — genau das willst du, wenn beide Seiten Gastclans sind.',
        'Ist er an, können der Kapitän des Teams und jeder mit einem Platz im Stab selbst Links erzeugen, über **Your team → Invite links**. Sie bekommen dasselbe Panel wie du, ohne den Schalter.',
      ],
      figure: {
        caption: 'Your team → Invite links',
        alt: 'Der Invite-links-Reiter aus Sicht des Kapitäns im Team-Hub, mit den Feldern für Plätze und Ablauf und einem aktiven Link',
        legend: [
          {
            label: 'Dasselbe Panel, Kapitänsansicht',
            body: 'erzeugen, kopieren, abschalten. Hat der Ausrichter den Schalter nicht aktiviert, steht dort „Only a host can make links for this event“, und die Felder fehlen.',
          },
          {
            label: 'Die Liste der aktiven Links',
            body: 'ein Kapitän, der keine Links erzeugen darf, sieht trotzdem die, die sein Team draußen hat — so kann er dich um einen weiteren bitten, statt anzunehmen, es gäbe keine.',
          },
        ],
      },
    },

    player: {
      title: 'Was ihre Spieler sehen',
      intro:
        'Es lohnt sich, das einmal selbst durchzugehen, bevor du den Link herausgibst, damit du Fragen dazu beantworten kannst.',
      steps: [
        'Sie öffnen den Link. Sind sie nicht angemeldet, melden sie sich zuerst mit Discord an und kommen direkt zurück — der Link geht unterwegs nicht verloren.',
        'Sie landen auf dem ganz normalen Anmeldeformular, mit einem Banner: **You’re joining {teamExample} by invite**. Dieselben Fragen, dieselbe Accountauswahl, dieselbe Gebühr wie für alle anderen.',
        'Mit dem Absenden sind sie in diesem Team, bestätigt. Kein Eingreifen des Ausrichters, kein Draft.',
      ],
      figure: {
        caption: 'Das Anmeldeformular, über einen Einladungslink geöffnet',
        alt: 'Das Event-Anmeldeformular mit einem Banner, dass der Spieler per Einladung einem benannten Team beitritt',
        legend: [
          {
            label: 'Das Einladungsbanner',
            body: 'nennt das Team, dem sie gleich beitreten. Nennt es das falsche Team, haben sie den falschen Link — anhalten und prüfen, bevor sie absenden.',
          },
          {
            label: 'Der Rest des Formulars',
            body: 'unverändert. Ein RSN ist weiterhin nötig, die Anmeldefragen werden weiterhin gestellt, und eine Anmeldegebühr gilt weiterhin.',
          },
        ],
      },
      note: {
        tag: 'Schon angemeldet?',
        body: 'Hat sich jemand zuerst normal angemeldet und sitzt im Pool, verschiebt das Öffnen des Links ihn ins Team, statt einen zweiten Eintrag anzulegen. Wer bereits für ein anderes Team bestätigt ist, wird in Ruhe gelassen — verschieb ihn stattdessen über die Aufstellung.',
      },
    },

    dead: {
      title: 'Wenn ein Link nicht mehr funktioniert',
      intro:
        'Ein abgelehnter Link erklärt sich auf der Seite selbst, statt einen 404 zu liefern — wer ihn hat, kann dir also sagen, welcher Fall vorliegt.',
      rows: [
        {
          term: 'This invite has been turned off.',
          body: 'Jemand hat **Turn off** gedrückt. Erzeug einen neuen — ein alter Link kommt nie zurück.',
        },
        {
          term: 'This invite has expired.',
          body: 'Er hat die von dir gesetzten Stunden erreicht. Erzeug einen weiteren, diesmal mit `0` Stunden, falls der Ablauf nichts bringt.',
        },
        {
          term: 'This invite is full.',
          body: 'Alle Plätze sind belegt. Erhöhe es, indem du einen neuen Link mit mehr Plätzen erzeugst — die Platzzahl liegt fest, sobald ein Link existiert.',
        },
        {
          term: 'Sign-ups for this event aren’t open.',
          body: 'Der einzige Fall, der sich von selbst lösen kann. Prüfe das Anmeldefenster des Events: schon geöffnet, Frist abgelaufen, oder Event bereits gestartet.',
        },
        {
          term: 'That invite belongs to a different event.',
          body: 'Ein Link von einem anderen Board wurde eingefügt. Prüfe, ob die Event-ID in der URL die gemeinte ist.',
        },
      ],
      checklist: 'Geh diese Liste vor dem Event einmal pro Gastclan durch:',
      checklistItems: [
        'ihr Team existiert und ist nach ihnen benannt',
        'ihr Kapitän ist benannt und im Team gesetzt',
        'ihr Moderator hat sich hier angemeldet und hat einen Platz im Teamstab',
        'der Link ist erzeugt, kopiert und tatsächlich bei einem Menschen angekommen',
        'das Anmeldefenster ist so lange offen, wie sie es brauchen',
      ],
      note: {
        tag: 'Wenn alles vorbei ist',
        body: 'Schalte die Links ab und entferne die Plätze im Teamstab. Beides läuft nicht von selbst aus, und ein aktiver Link auf einem beendeten Event ist bloß ein loses Ende.',
      },
    },
    cohost: {
      title: 'Wenn du der Co-Host bist',
      intro: 'Alles oben ist die Seite des Gastgebers. Das Staff des Gastclans bekommt eine eigene Seite für das Event, **Co-hosted with <host>**. Der Gastgeber behält die Termine, den Entwurf, die Teams und wer es sehen darf.',
      rows: [
        {
          term: 'Die Anmeldungen deines Clans',
          body: '**Approve**, **Reject** oder **Withdraw** für die Spieler deines eigenen Clans. Die des Gastgebers siehst oder bearbeitest du nie.',
        },
        {
          term: 'Das Board',
          body: 'du kannst es nur bearbeiten, wenn der Gastgeber dem Staff deines Clans das erlaubt hat. Sonst kannst du **Suggest a tile** vorschlagen: die Kachel, Details und Punkte, bis zu 25 gleichzeitig wartend. Jede wird als **waiting**, **accepted ✓** oder **turned down** mit dem Grund des Gastgebers angezeigt.',
        },
        {
          term: 'Dein Team',
          body: '**Manage** das Team deines Clans.',
        },
        {
          term: 'Discord',
          body: 'deine Admins wählen, was auf deinen eigenen Server gelangt: **Everything shared**, **Big moments** oder **Nothing**, welcher Kanal, wer angepingt wird und ob deine Spieler die Rolle **@Bingo player** bekommen.',
        },
      ],
    },
  },

  board: {
    metaTitle: 'Ein Board bauen — Anvils Anleitung zum Anlegen von Feldern',
    metaDescription:
      'Lege Bingofelder an, die sich selbst gutschreiben: was jede Feldart tatsächlich sehen kann, Massenpflege per Tabelle, und die Fehler, die still scheitern.',
    eyebrow: 'Anvil · für Board-Bauer',
    title: 'Ein Board bauen, das sich selbst verfolgt',
    dek: 'Ein Feld ist das Versprechen, dass etwas bemerkt wird. Hier steht, was jede Art tatsächlich sehen kann, wie du zweihundert davon schreibst, ohne deinen Abend zu verlieren, und die wenigen Fehler, die still scheitern — das Feld löst schlicht nie aus, und niemand merkt es vor Tag vier.',
    facts: [
      { strong: 'Eine Art', rest: 'pro Feld, und sie entscheidet, was zählt' },
      { strong: '1000 Felder', rest: 'pro Board, per Tabelle' },
      { strong: 'Still', rest: 'so scheitert ein schlechtes Feld' },
    ],
    footnote:
      'Das Tabellenformat ist vollständig in `docs/tile-authoring.md` beschrieben, geschrieben für den (oder das), was die Zeilen erzeugt. Diese Seite ist die menschliche Hälfte: zu welcher Art du greifst, und was schiefgeht.',

    kinds: {
      title: 'Ein Feld, eine Art',
      body: [
        'Jedes Feld ist genau eine _Art_, und die Art ist die ganze Frage: sie entscheidet, worauf das Plugin oder der Hiscores-Durchlauf achtet, und damit, ob das Feld überhaupt von selbst fertig werden kann. Felder zweier Arten zu mischen wird an der Tür abgewiesen, statt angenommen und kaputt liegen gelassen zu werden.',
        'Die Arten fallen in drei Familien, und die Familie zählt mehr als die Bezeichnung:',
      ],
      families: [
        {
          term: 'Manuell',
          body: 'ein Mensch sieht sich einen Screenshot an und sagt ja. Immer verfügbar, funktioniert immer, kostet immer jemanden seinen Abend. Nimm es für das, was Software nicht sehen kann.',
        },
        {
          term: 'Aus den Hiscores',
          body: 'Skill-XP und Boss-Killcounts, alle 15 Minuten aus den offiziellen Hiscores gelesen. Braucht kein Plugin und funktioniert für alle auf der Mitgliederliste — sieht aber nur, was die Hiscores zählen, und erst nachdem der Spieler sich ausgeloggt hat.',
        },
        {
          term: 'Vom Plugin erkannt',
          body: 'alles andere: Drops, NPC-Kills, Zeitvorgaben, Diaries, Combat Tasks, Runden, Lootwert. Schreibt binnen Sekunden gut und backt einen Nachweis-Screenshot ein — aber nur für Spieler, die das Plugin tatsächlich nutzen.',
        },
      ],
      kindsIntro: 'Die vollständige Liste, in der Reihenfolge der Artauswahl:',
      kindLabels: {
        standard: { label: 'Standard', blurb: 'Manuelles Feld — ein Kapitän markiert es als erledigt. Keine automatische Erfassung.' },
        skill: { label: 'Skill', blurb: 'Wird automatisch fertig, wenn ein Skill ein XP-Ziel erreicht (aus den Hiscores gelesen).' },
        boss: { label: 'Boss-KC', blurb: 'Wird automatisch fertig, wenn ein Boss ein Killcount-Ziel erreicht (aus den Hiscores gelesen).' },
        drop: { label: 'Drop', blurb: 'N Drops eines Gegenstands (oder irgendeines aus einem Pool) — vom Plugin erkannt, mit eingebackenem Screenshot.' },
        collection: { label: 'Gegenstandssatz', blurb: 'Mehrere Gegenstände, jeder mit eigener geforderter Anzahl — je einer für einen vollen Satz.' },
        kill: { label: 'Kills', blurb: 'N Kills beliebiger Bosse oder Monster. Aus den Hiscores gezählt, wenn jedes Monster auf dem Feld dort steht, sonst vom Plugin beim Spielen (Hühner, Kühe, Slayer-Mobs).' },
        lap: { label: 'Agility-Runden', blurb: 'N Runden auf einem Agility-Kurs, oder N Stockwerke / komplette Durchläufe im Hallowed Sepulchre — live am Spielzähler mitgezählt. Nur Runden während des Events zählen.' },
        pvp: { label: 'PvP-Kill', blurb: 'Töte Spieler — irgendwen, gegnerische Teams, oder ein benanntes Kopfgeld — in der Wilderness oder auf PvP-Welten. Sichere Minispiele zählen nie.' },
        gain: { label: 'Gegenstandsgewinn', blurb: 'Fange, koche oder sammle N eines Gegenstands — gezählt an dem, was ins Inventar wandert. Vom Plugin erkannt.' },
        timed: { label: 'Auf Zeit', blurb: 'Schließe eine Aktivität unter einer Zeitvorgabe ab (Inferno, Raids, Colosseum). Das Plugin stoppt die Zeit.' },
        deathless: { label: 'Ohne Tod', blurb: 'Schließe ein Raid mit NULL Toten im Team ab, N Mal. Das Plugin zählt jeden Tod in der Instanz.' },
        lms: { label: 'LMS', blurb: 'Erreiche Top N in Last Man Standing (1 = Sieg), M Mal. Vom Plugin am Spielende erkannt.' },
        value: { label: 'Lootwert', blurb: 'Loot im Wert von X gp — eine Beute, oder Beuten, die zusammen ein Ziel erreichen. Das Plugin bepreist die Beute.' },
        diary: { label: 'Diary', blurb: 'Schließe Achievement-Diary-Stufen während des Events ab. Vom Plugin an der Abschlussmeldung erkannt.' },
        ca: { label: 'Combat Task', blurb: 'Schließe Combat-Achievement-Aufgaben während des Events ab. Vom Plugin an der Abschlussmeldung erkannt.' },
      },
      note: {
        tag: 'Die Plugin-Frage, einmal gestellt',
        body: 'Ein vom Plugin erkanntes Feld ist für einen Spieler ohne Plugin unsichtbar. Das ist kein Fehler, den man wegkonfigurieren kann — es schaut schlicht nichts hin. Spielt ein Teil deines Clans auf dem Handy oder im offiziellen Client: halte diese Felder entweder vom kritischen Weg zum Sieg fern, oder kombiniere sie mit einer manuellen Alternative und rechne damit, Screenshots zu prüfen.',
      },
    },

    pick: {
      title: 'Wähle die Art, die tatsächlich auslöst',
      intro:
        'Die meisten Felder, die sich schlecht benehmen, sind die richtige Idee in der falschen Art ausgedrückt. Die vier, über die Leute stolpern:',
      rows: [
        {
          term: 'Eine Boss-Liste plus ein Monster außerhalb der Hiscores',
          body: 'ist **komplett** ein Plugin-Feld. Ein Kills-Feld wird nur dann aus den Hiscores gezählt, wenn jedes Monster darauf dort steht; nimm zu vier GWD-Bossen ein Huhn dazu, und das ganze Feld braucht das Plugin. Wenn ein Teil eures Clans ohne spielt, gib den Hiscores-Bossen ein eigenes Feld.',
        },
        {
          term: 'Ein Collection-Log-Platz',
          body: 'ist ein Drop-Feld. Die Freischaltung des Logeintrags schreibt es gut, das Feld löst also auch bei einem Duplikat aus, das der Spieler schon besaß — was meistens genau das ist, was du meintest.',
        },
        {
          term: '„Von jedem eins“',
          body: 'ist ein Drop-Feld mit Gegenstandsliste und **ohne** `requiredAmount`. Ergänze ein `requiredAmount`, und es wird still zu „irgendwelche N davon“ — dieselbe Zeile, ein völlig anderes Feld.',
        },
        {
          term: 'Ein Diary oder Combat Task',
          body: 'schreibt nur an der Abschlussmeldung im Spiel gut, die genau in dem Moment kommt, in dem die Stufe oder Aufgabe fertig ist. Was ein Spieler schon besitzt, kann nicht erneut auslösen — außer bei einem Combat Task, wo **Settings → Combat Achievements → Repeat completion** ihn erneut auslösen lässt.',
        },
      ],
      note: {
        tag: 'Zusammengesetzte Boss-Felder',
        body: 'Der erfasste Wert eines Boss-Felds darf mehrere Hiscores-Schlüssel enthalten, durch Kommas getrennt, und die Fortschritte werden über sie summiert. `chambersOfXeric,chambersOfXericChallengeMode` ist ein Feld, das CoX und CM zusammen zählt — fast immer das, was ein Raid-Feld meint.',
      },
    },

    drops: {
      title: "Drops: Uniques, verschiedene Items und Sets",
      intro: "Drei Einstellungen entscheiden, was ein Drop-Feld wirklich verlangt. Jede ist ein Klick im Feld-Editor, und der Editor schlägt sie vor, wenn ein Feld sie zu brauchen scheint.",
      rows: [
        { term: "Nur verschiedene Items", body: "auf einem Drop-Feld mit mehreren Items lässt **Wiederholungen zählen** dasselbe Item es abschließen: drei Dharok’s helms schließen „3 holen“ ab. **Nur verschiedene Items** zählt jedes Item einmal, pro Team auf einem Teamfeld und pro Spieler auf einem Solofeld, also heißt „4 verschiedene Barrows-Teile“ vier verschiedene Teile." },
        { term: "Sets: Ein Set oder Jedes Set", body: "auf einem **Item-Set**-Feld gibst du jedem Item einen Setnamen. **Ein Set** endet mit dem ersten vollständigen Set; **Wie viele Sets** verlangt mehr. **Jedes Set** braucht alle, und **Items pro Set** auf 1 heißt eins aus jedem. Barrows nach Slot: die sechs Helme ins Set Helm, die Oberteile in Top, Beine und Röcke in Bottom, die Waffen in Weapon, dann **Jedes Set** wählen und jedes auf 1 stellen." },
        { term: "Nur Uniques", body: "beim Hinzufügen einer Collection-Log-Seite werden ihre Uniques angehakt und die Nebenitems weggelassen: Bolt racks bei Barrows, die Juwelen, Shrouds und Kits von ToA, die Kosmetik eines Raids und die häufigen Drops und Teleport-Rollen eines Bosses. Schalte **Nur Uniques** der Seite aus, um die ganze Seite zu zählen. Du kannst jedes Item weiter selbst an- oder abhaken; der Schalter zeigt die Seite dann als eigene Auswahl. Seiten ohne Nebenitems haben keinen Schalter." },
      ],
      examplesIntro: "Die Schnelleingabe liest diese so, wie sie dastehen:",
      examples: [
        "`toa unique` / `any toa purple`: ein Drop aus den Uniques von ToA",
        "`4 different barrows pieces`: vier Teile, jedes einmal gezählt",
        "`dharok set`, `2 barrows sets`: vollständige Sets",
        "`one of each barrows slot` / `1 barrows helm, 1 top, 1 legs and 1 weapon`: ein Helm, ein Oberteil, ein Unterteil und eine Waffe",
        "`a unique from each dt2 boss`: eins von jedem der vier",
      ],
      note: { tag: "Eine Drop-Zeile, die es nicht lesen kann", body: "wird nie zu einem Kill-Count-Feld. Die Prüfung fragt, was du meintest, und zeigt, wie man es schreibt." },
    },

    bulk: {
      title: 'Leg sie in Bulk an, nicht im Browser',
      body: [
        'Ein 25-Felder-Raster von Hand anzuklicken ist in Ordnung. Ein 200-Aufgaben-Board für Point Hunt anzuklicken ist es nicht, und es danach durchzulesen auch nicht. Dafür gibt es **Edit** im Tab Board: ein Hin- und Rückweg, genau dafür gebaut.',
      ],
      steps: [
        '**Board**-Tab → **Edit** → **Add tiles** → **Download spreadsheet** beim Event. Du bekommst eine .xlsx des aktuellen Boards mit Dropdowns, der Gegenstandsliste und den Spaltenhinweisen auf eigenen Blättern.',
        'Bearbeite sie. Eine Zeile pro Feld; die Zeilenreihenfolge ist die Feldreihenfolge.',
        '**Upload CSV or Excel** an derselben Stelle. Nur das Blatt **Tiles** wird gelesen.',
      ],
      rules: [
        {
          term: 'Der Rundweg verliert nichts',
          body: 'herunterladen und unverändert wieder hochladen, und es passiert nichts — übereinstimmende Zeilen werden als unverändert gemeldet und nicht einmal neu gestempelt. Das macht den Export zu einer sicheren Sicherung vor einer großen Änderung.',
        },
        {
          term: 'Zeilen entsprechen Positionen',
          body: 'Zeile 1 ist Feld 1. Bestehende Felder werden an Ort und Stelle aktualisiert, und eine Spalte, die du weglässt, bleibt unangetastet, statt geleert zu werden — du kannst also eine Tabelle mit zwei Spalten schicken, die nur Punkte ändert.',
        },
        {
          term: 'Nur dynamische Boards wachsen',
          body: 'zusätzliche Zeilen legen neue Felder auf einem Point Hunt-Board oder einem Feldrennen an, vor dem Eventstart, bis zu 1000. Ein klassisches N×N-Raster hat eine feste Form und ignoriert sie. Willst du Hunderte Aufgaben erzeugen, mach ein Point Hunt-Event daraus.',
        },
        {
          term: 'Alles oder nichts',
          body: 'alle Zeilen werden zuerst geprüft. Ein einziger nicht auflösbarer Gegenstandsname lässt den ganzen Import scheitern, nennt die Übeltäter, und ändert nichts — du bekommst nie ein halbes Board.',
        },
        {
          term: 'Manche Felder sperren beim Start',
          body: 'Name, Art, geforderte Anzahl und Gegenstandskonfiguration werden nur vor dem Eventstart übernommen. Beschreibung, Punkte, Kategorie und das Optional-Flag bleiben durchgehend bearbeitbar, du kannst also einen Tippfehler mitten im Event korrigieren, ohne das Board neu zu öffnen.',
        },
      ],
    },

    traps: {
      title: 'Die Fehler, die still scheitern',
      intro:
        'Jeder davon importiert sauber, sitzt richtig aussehend auf dem Board, und löst nie aus. Sie sind eher vor dem Hochladen eine Lektüre wert als danach.',
      rows: [
        {
          term: 'Skill- und Boss-Felder sind `type=standard`',
          body: 'es gibt kein `type=skill`. Die Art ergibt sich aus `trackedStat` + `statType` + `statGoal` auf einer ansonsten normalen Standardzeile. `type=boss` wird abgelehnt; `type=standard` zu schreiben und die Stat-Spalten zu vergessen aber nicht — dann bekommst du ein manuelles Feld, das nie jemand bestätigt.',
        },
        {
          term: 'Die Trennzeichen unterscheiden sich je Spalte',
          body: '`items` nutzt Semikolons (das Komma ist das CSV-Trennzeichen). `targetNpcs` nutzt senkrechte Striche. In einer Combat-Task-Zeile ist der senkrechte Strich die **einzige** Option, weil echte Aufgabennamen Kommas enthalten — `Nylocas, On the Rocks` ist eine Aufgabe.',
        },
        {
          term: 'Raid-Namen werden wortwörtlich abgeglichen',
          body: 'ein Deathless- oder Zeitfeld trägt den Modus genau so, wie er im Spiel geschrieben wird: `Chambers of Xeric: Challenge Mode`, `Theatre of Blood: Hard Mode`, `Tombs of Amascut: Expert Mode`. Eine fast richtige Schreibweise ist ein Feld, das nie fertig wird. Entry-Mode-Durchläufe schreiben nie ein normales Raid-Feld gut; schwerere Modi schon.',
        },
        {
          term: 'Gegenstandsnamen müssen exakt sein',
          body: 'die Schreibweise aus dem Spiel, sonst scheitert der Import und listet auf, was er nicht auflösen konnte. Ist ein Name mehrdeutig, fixiere ihn als `Name#id` und hör auf zu raten.',
        },
        {
          term: '`timeThresholdSeconds` bedeutet vier Dinge',
          body: 'eine Zeitvorgabe bei einem Zeitfeld, eine Platzierungsgrenze bei einem LMS-Feld (1 = Sieg), eine exakte Gruppengröße bei einem Deathless-Feld, und eine exakte Raid-Gruppengröße bei einem Drop-Feld. Dieselbe Spalte, vier Bedeutungen — prüfe, dass du die ausfüllst, die deine Art tatsächlich liest.',
        },
        {
          term: 'Eine geforderte Anzahl bei der falschen Art',
          body: 'sie gehört auf Drop-, Kill-, Gain-, Lap-, PvP-, Deathless- und LMS-Zeilen. Auf einer Stat- oder Zeitzeile tut sie nichts, und auf einer Drop-Zeile macht sie aus einem Gegenstandssatz einen „irgendwelche N“-Pool.',
        },
      ],
      note: {
        tag: 'Teste eins, bevor du zweihundert schreibst',
        body: 'Leg ein einziges Feld der Art an, bei der du unsicher bist, deck es in einem Wegwerf-Event auf, und geh die Sache tun. Fünf Minuten dort schlagen die Entdeckung am Bingoabend des Clans, dass eine ganze Kategorie tot war.',
      },
    },

    points: {
      title: 'Punkte, Stufen und ob es fair ist',
      body: [
        'Auf einem punktgewerteten Board trägt jedes Feld seinen eigenen Wert, und diese Werte bilden sich auf benannte Schwierigkeitsbänder ab — easy bis elite — die du unter **Rules & scoring** bearbeiten kannst, wenn dein Clan anders einstuft. Das Band ist das, was Spieler lesen; die Zahl ist das, was zählt.',
        'Markiere ein Feld als **optional**, und es zählt nicht mehr zur Boardsumme — so fügst du Zusatzziele hinzu, ohne ein Blackout unmöglich zu machen.',
        'Wenn das Board voll ist, starte den **balance auditor** im Tab Board unter **Edit**. Er prüft die Struktur und die Verteilung des Aufwands und sagt dir, wo das Board schief ist — eine Kategorie, die niemand schaffen kann, eine Stufe, die pro Stunde weit mehr wert ist als ihre Nachbarn —, bevor Spieler diese Dinge für dich finden und drum herum spielen.',
      ],
    },

    reveal: {
      title: 'Niemand sieht es, bis du es sagst',
      body: [
        'Neue Boards starten verborgen. Das Team sieht sie immer; Spieler sehen überhaupt nichts, bis du aufdeckst — ein Board kann also offen gebaut werden, über Tage, in einem Kanal, den deine Mitglieder lesen können, ohne dass etwas gespoilert wird.',
        'Dieser Hauptschalter ist der Boden unter allem anderen. Auf einem Board mit einer Aufdeckregel — geplant, Intervall, Kopfgeld, rotierend — beginnt die Mechanik erst dann, einzelne Felder umzudrehen, wenn das Board selbst aufgedeckt ist; ein Board scharf zu stellen ist also immer eine bewusste Handlung. Welche Regel du wählst, hat eine eigene Seite: [Formate, und wie Felder aufgehen]({formatsGuide}).',
        'Missionen sind die Ausnahme, die man kennen sollte: vorab angelegte, aber zurückgehaltene Felder, die mitten im Event aus einem eigenen Pool angekündigt werden, während der Rest des Boards sichtbar bleibt.',
      ],
    },

    check: {
      title: 'Bevor du aufdeckst',
      intro: 'Einmal pro Board durchzugehen lohnt sich. Das meiste sind fünf Minuten.',
      items: [
        'jedes Feld hat die Art, die du meintest, nicht die, die sauber importiert hat',
        'Raid-Modi, Gegenstandsnamen und Aufgabennamen stimmen Zeichen für Zeichen mit der Schreibweise im Spiel überein',
        'die vom Plugin erkannten Felder sind nicht der einzige Weg zum Sieg, falls ein Teil deines Clans ohne spielt',
        'Punkte sind gesetzt und der Balance-Prüfer ist zufrieden, oder du widersprichst ihm absichtlich',
        'optionale Felder sind als optional markiert',
        'du hast die Tabelle einmal heruntergeladen, als Sicherung, die du wieder hochladen kannst',
      ],
      note: {
        tag: 'Wer darf das',
        body: 'Das Anlegen von Feldern ist die eine Adminaufgabe mit einer eigenen Rolle. Ein **Editor** kann Felder anlegen und sonst nichts, und lässt sich auf bestimmte Boards begrenzen — ein eingeladener Board-Bauer aus einem anderen Clan bekommt also genau das Event, das du ihm übergeben hast, ohne Zugriff auf irgendetwas anderes, das du betreibst.',
      },
    },
    library: {
      title: 'Die Aufgabenbibliothek und Vorschläge',
      body: [
        'Kachel-Editoren haben **Task library** im Admin-Menü: die gespeicherten Aufgaben deines Clans und Anvils eigene Bibliothek, aus der du kopieren kannst. **⬇ Export pack** speichert deine Aufgaben als Datei und **⬆ Import pack** lädt eine, so wandert ein Board zwischen Clans.',
        'Einen Fehler in Anvils Bibliothek gefunden oder fehlt dort eine Aufgabe? Drücke **Suggest a fix** bei der Aufgabe oder **Suggest a new task**. Anvil prüft es, und die Antwort erscheint unter **Your suggestions**: **Waiting for review**, **Approved** oder **Not taken**, mit einer Notiz. Du kannst 5 gleichzeitig wartend haben. Eine genehmigte Korrektur erreicht jede Clan-Kopie, die noch der Bibliothek folgt.',
      ],
    },
    stats: {
      title: 'Startwerte und späte Teilnehmer',
      intro: 'XP- und Kill-Count-Kacheln vergleichen die aktuellen Werte jedes Spielers mit seinen **starting stats**, die beim Start des Events festgehalten werden. Auf der Seite **Stats** des Events prüfst und korrigierst du sie:',
      rows: [
        {
          term: 'Startwerte erfassen',
          body: 'vor dem Start wärmt es nur die Hiscores auf; die eigentliche Startlinie wird beim Start genommen. Nach dem Start wird der Button zu **Capture late joiners** für Spieler, die seitdem hinzugekommen sind. Er kann alle 30 Minuten einmal laufen.',
        },
        {
          term: 'Jetzt aktualisieren',
          body: 'frischt die Rangliste mit den neuesten Zahlen auf. Sie aktualisiert sich außerdem jede Stunde von selbst.',
        },
        {
          term: 'Ausgangswert korrigieren',
          body: 'pro Spieler: ändere einen Skill- oder Boss-Startwert von Hand. Nutze das, wenn ein Grind von vor dem Event mitgezählt wurde, weil der Spieler sich vor dem Start nicht ausgeloggt hat.',
        },
        {
          term: 'Alle Startwerte zurücksetzen',
          body: 'versteckt unter **Danger zone**: nimmt die Startlinie aller Spieler neu aus ihren aktuellen Werten und löscht alle bisherigen Gewinne. Nur für ein Event, das versehentlich gestartet wurde.',
        },
      ],
      outro: 'Darunter zeigt **Member breakdown**, wer im jeweiligen Team was getan hat, und **Stat tile standings** die Start- und aktuellen Werte jedes Spielers auf jeder XP- oder Kill-Kachel.',
    },
    race: {
      title: 'Tile-Rennstrecken',
      intro:
        'Bei einem Tile-Rennen baust du eine Strecke statt eines Gitters. Die Tiles liegen auf nummerierten Schritten, und ein Team bewegt sich entlang davon.',
      body: [
        'Öffne den Tab **Board** in **Edit** und nutze den Bereich **Route**. Wähle eine Vorlage (**Diamond** ist die Voreinstellung), füge deine Felder den Schritten hinzu und drücke **Save roads**. Jedes Feld, das du verknüpfst, muss auf dem nächsten Schritt liegen.',
        'Straßen können sich teilen und wieder zusammenführen, aber es gibt nur ein Ziel. An einer Gabelung wählst du, ob das Abschließen eines Tiles die Straße festlegt oder ob der Captain sie wählt und festschreibt. Die vollständige Liste der Optionen und was Spieler sehen, steht unter [Formats, and how tiles open]({formatsGuide}).',
      ],
    },
  },

  captain: {
    metaTitle: 'Kapitänsanleitung — Anvil',
    metaDescription:
      'Der Drafttag und die Wochen danach: den Pool lesen, bevor die Uhr läuft, Picks machen, und Aufstellung, Nachweise und Gebühren deines Teams führen.',
    eyebrow: 'Anvil · für Kapitäne',
    title: 'Kapitänsanleitung',
    dek: 'Man drückt dir einen Kriegsraum, eine Uhr und fünfundzwanzig Anmeldeformulare Fremder in die Hand. Hier steht, was das alles tut, in der Reihenfolge, in der du es triffst — plus die Teile der Teamführung, die erst nach dem Draft beginnen.',
    facts: [
      { strong: 'Schlangenreihenfolge', rest: 'damit späte Picks sich ausgleichen' },
      { strong: 'Die Uhr', rest: 'pickt nie für dich' },
      { strong: 'Ein Reiter', rest: 'führt dein Team das ganze Event' },
    ],
    footnote:
      'Alles hier ist das, was ein Kapitän sieht. Gebühren, die Aufstellungen anderer Teams und das Board vor der Aufdeckung gehören dem Team und bleiben dort — nichts auf dieser Seite bringt dich also in den Verdacht, etwas gesehen zu haben, was du nicht sollst.',

    before: {
      title: 'Was du bekommst, und wann',
      body: [
        'Ein Ausrichter ernennt dich zum Kapitän, was zwei Dinge tut: es setzt dich als Spieler ins Team, und es öffnet dir die Oberflächen des Teams. Warnt die Teamseite je, dass du gar nicht in der Aufstellung stehst, nimm die angebotene Korrektur an — ein Kapitän außerhalb seines eigenen Teams ist ein Zustand, der jeden nachgelagerten Bildschirm verwirrt.',
        'Danach hast du zwei Orte. **Your team** ist der Knotenpunkt deines Teams, und dort verbringst du das Event. Der **Kriegsraum** ist der Bildschirm des Drafttags, und er öffnet, sobald die Anmeldung öffnet — lange vor dem Draftabend.',
      ],
      note: {
        tag: 'Geh früh hin',
        body: 'Der Kriegsraum ist in den Tagen _vor_ dem Draft am nützlichsten, wenn du jedes Anmeldeformular in Ruhe lesen kannst. Am Abend selbst wird er zur Stoppuhr, und du wirst keine Zeit zum Lesen haben.',
      },
    },

    warroom: {
      title: 'Lies den Pool, bevor die Uhr läuft',
      body: [
        'Der Kriegsraum zeigt alle, die gepickt werden können, mit allem, was die Seite über sie weiß: was sie spielen, bei welchen Bossen sie echte Killcounts haben, zu wie vielen früheren Events sie erschienen sind, und die Antworten aus dem Anmeldeformular.',
        'Diese Antworten sind **eingefroren, wie sie eingereicht wurden**. Niemand bearbeitet seine „Stunden pro Woche“, nachdem er gesehen hat, wer zuerst gepickt wurde — und genau deshalb lohnt es sich, sie zu lesen.',
        'Bau dir beim Lesen eine **Merkliste**. Sie ist privat, sie überlebt bis zum Draftabend, und an diesem Abend ist sie der Unterschied zwischen einer Liste, der du schon vertraust, und dem, wer gerade oben auf dem Bildschirm steht.',
      ],
      rows: [
        {
          term: 'Bewertung und Stufe',
          body: 'eine Zusammenfassung dessen, was jemand tatsächlich getan hat, aus seiner Accounthistorie abgeleitet statt aus dem, was er dir erzählt hat. Beratend — ein Ausgangspunkt für ein Gespräch, kein Urteil.',
        },
        {
          term: 'Bereiche und Marker',
          body: 'was sie nachweislich tun: Raids, PvM, Skilling, PvP. Nützlich, um die Lücke in deiner Aufstellung zu finden, statt viermal die höchste Zahl zu nehmen.',
        },
        {
          term: 'Teilnahme',
          body: 'wie oft sie frühere Events, für die sie sich angemeldet hatten, auch zu Ende gespielt haben. Die leiseste Zahl auf der Seite und häufig die aussagekräftigste.',
        },
      ],
    },

    draft: {
      title: 'Der Drafttag',
      body: [
        'Die Picks laufen in **Schlangenreihenfolge**: bei vier Teams geht die erste Runde A, B, C, D und die zweite D, C, B, A — als Letzter in einer Runde zu picken heißt also, als Erster in der nächsten zu picken. Wer den ersten Pick gezogen hat, zahlt eine Minute später dafür.',
        'Eine Person ist ein Pick, kein Account. Jemanden zu nehmen, zieht alle Accounts, die er registriert hat, gemeinsam in dein Team — du gibst nie einen zweiten Pick für den Zweitaccount von jemandem aus.',
      ],
      rows: [
        {
          term: 'Die Pickuhr',
          body: 'hat der Ausrichter eine gesetzt, bekommst du so viele Sekunden pro Zug. Läuft sie ab, pickt sie **nicht** für dich — sie schaltet für den Ausrichter die Möglichkeit frei, an deiner Stelle zu picken, und sagt das auf beiden Bildschirmen. Nichts passiert im Stillen.',
        },
        {
          term: 'Eine eingeengte Liste',
          body: 'manche Events laufen mit einem Balance-Modus. Je nachdem kann dem stärksten Team verwehrt werden, noch einen Topspieler zu nehmen, während ein Rivale keinen hat — oder es gibt eine Obergrenze, wie weit seine Aufstellung über den Durchschnitt gehen darf. Ist jemand, den du wolltest, ausgegraut, ist das der Grund, und es gilt für alle.',
        },
        {
          term: 'Wenn du ihn verpasst',
          body: 'sag dem Ausrichter vorher Bescheid. Er kann vom selben Board aus für dich picken, und eine hinterlassene Merkliste ist die Anweisung, der er folgt.',
        },
      ],
      note: {
        tag: 'Der Draft sperrt die Aufstellung',
        body: 'Sobald ein Draft läuft, sind Teams und Pickreihenfolge eingefroren. Fehlt ein Team oder stimmt die Reihenfolge nicht, muss das vor dem ersten Pick behoben werden, nicht danach.',
      },
    },

    roster: {
      title: 'Der Knotenpunkt deines Teams, das ganze Event',
      intro:
        'Auf **Your team** enthält die Karte **Manage this team** alles, was du für deine Seite tun kannst. Sie kommt eingeklappt; öffne sie einmal, dann bleibt sie, wo du sie gelassen hast.',
      rows: [
        {
          term: 'Roster',
          body: 'wer im Team ist und was er beigetragen hat. Der erste Ort zum Nachsehen, wenn jemand fragt, warum sein Drop nicht gezählt hat — ein nicht verknüpfter Account taucht hier auf.',
        },
        {
          term: 'Requests',
          body: 'Leute, die um Aufnahme bitten, bei Events, in denen Spieler ihr Team selbst wählen. Erscheint nur, wenn es welche gibt.',
        },
        {
          term: 'Proof',
          body: 'die Einreichungen deines Teams und ihre Screenshots. Du bist nicht die letzte Instanz — das ist das Team — aber du siehst, was geschickt wurde, und kannst hinterher sein, was fehlt.',
        },
        {
          term: 'Fees',
          body: 'wer in deinem Team noch eine Teilnahmegebühr schuldet. Du kannst eine als bezahlt markieren; sie zu bestätigen ist bewusst Sache des Teams.',
        },
        {
          term: 'Invite links',
          body: 'erscheint, wenn der Ausrichter Kapitänen erlaubt hat, eigene zu erzeugen. Ein Link setzt den, der ihn öffnet, direkt in dein Team. Siehe [Einen Gastclan ausrichten]({clanVsClanGuide}) dazu, was der Link tatsächlich tut.',
        },
      ],
    },

    during: {
      title: 'Es führen, sobald es läuft',
      body: [
        'Das meiste am Event läuft von selbst: das Plugin schreibt gut, was es sieht, und legt einen gestempelten Screenshot dazu ab. Übrig bleiben Menschen, und das ist die Arbeit.',
        'Was wirklich einen Kapitän braucht: sicherstellen, dass alle auf deiner Seite das Plugin verbunden und ihre Accounts verknüpft haben, bevor es losgeht — ein nicht verknüpfter Zweitaccount trägt zu nichts bei; zur Halbzeit bemerken, welche Felder niemand angefasst hat; und die manuellen Felder vor der letzten Stunde fotografiert bekommen, wenn alle gleichzeitig anfangen.',
        'Verlangt das Event eine Startaufnahme, ist das die eine Sache, die jeder Spieler in den ersten Stunden selbst erledigen muss. Sei früh dahinter — bei einem Spieler ohne wird jede Gutschrift zur Prüfung markiert oder direkt abgelehnt, je nachdem, wie der Ausrichter es eingestellt hat.',
      ],
      note: {
        tag: 'Auswechslungen',
        body: 'Sobald ein Event läuft, kann nur ein Admin jemanden austauschen, und das mit Absicht: Beiträge hängen bereits an Personen. Frag einen Ausrichter, statt darum herum zu basteln.',
      },
    },
  },

  formats: {
    metaTitle: 'Formate, und wie Felder aufgehen — Anvil',
    metaDescription:
      'Jedes Event-Format, die fünf Arten, wie Felder sich öffnen können, und die Wertungsmodifikatoren — was jedes davon daran ändert, wie sich ein Event beim Spielen anfühlt.',
    eyebrow: 'Anvil · für das Clan-Team',
    title: 'Formate, und wie Felder aufgehen',
    dek: 'Zwei Entscheidungen prägen ein Event stärker als alle Felder darin: welche Form das Board hat, und wie Felder spielbar werden. Sie sind unabhängig — jedes Format kann jede Aufdeckregel nutzen — und zusammen sind sie der Unterschied zwischen einer Woche Schufterei und einem Rennen an einem Abend.',
    facts: [
      { strong: 'Jedes Format', rest: 'die Form des Boards' },
      { strong: '5 Regeln', rest: 'wie Felder aufgehen' },
      { strong: '3 Modifikatoren', rest: 'was eine Erledigung wert ist' },
    ],
    footnote:
      'Das Format wird bei der Anlage festgelegt, lässt sich danach aber unter Settings → Event des Events ändern; die Aufdeckregel und die Punktmodifikatoren lassen sich jederzeit ändern, bevor die betroffenen Felder aufgedeckt sind.',

    shape: {
      title: 'Die Form des Boards',
      intro:
        'Das Format entscheidet, wie das Board gewertet wird und was das Anlageformular als Nächstes von dir will. Alles andere auf dieser Seite baut darauf auf.',
      note: {
        tag: 'Festes Raster oder Aufgabenliste',
        body: 'Ein **klassisches** Board ist ein festes Raster, quadratisch oder eine andere Form; seine Größe richtet sich nach der Form, die du wählst. Alles andere ist eine Aufgabenliste beliebiger Länge, und nur diese Art Board kann durch einen Massenimport aus einer Tabelle wachsen. Wenn du hundert Aufgaben erzeugst, wird diese Entscheidung hier getroffen.',
      },
    },

    reveal: {
      title: 'Wie Felder aufgehen',
      intro:
        'Unabhängig vom Format. Der Aufdeckschalter auf Eventebene bleibt das Haupttor — solange ein Board verborgen ist, ist nichts sichtbar und keine dieser Mechaniken läuft; du stellst ein Board also immer bewusst scharf.',
      rows: [
        {
          term: 'Alles auf einmal',
          body: 'der Klassiker. Jedes Feld ist in dem Moment spielbar, in dem du das Board aufdeckst, und die Teams wählen ihre eigene Reihenfolge. Nimm das, wenn du keinen Grund dagegen hast.',
        },
        {
          term: 'Geplant',
          body: 'jedes Feld hat seine eigene Enthüllungszeit, gesetzt im Tab **Board** unter **Edit**, und wird aktiv, sobald diese Zeit verstreicht. Ein Stündliches-Feld-Board: Es gibt dir das Tempo vor und braucht die Zeiten von vornherein.',
        },
        {
          term: 'Intervall',
          body: 'die Mechanik zieht verborgene Felder in festem Abstand — ein Schwung alle N Minuten, zufällig oder in Boardreihenfolge. Ein Bingo-Ausrufer. Kein zusätzlicher Aufwand über die Felder hinaus, und das Board deckt sich auf, während du schläfst.',
        },
        {
          term: 'Kopfgeld',
          body: 'genau ein Feld ist offen, und das erste Team, das es erledigt, holt es sich — das Feld schließt und das nächste wird sofort gezogen. Gnadenlos, sehr sehenswert, und unbarmherzig gegenüber Zeitzonen.',
        },
        {
          term: 'Rotierend',
          body: 'ein gleitendes Fenster mit ein paar offenen Feldern: jede Ziehung öffnet neue und lässt die ältesten auslaufen. Anders als beim Kopfgeld schaffen alle ein offenes Feld, bevor es verschwindet. Für Einzelleitern gebaut.',
        },
      ],
      note: {
        tag: 'Die Zeitzonenfrage',
        body: 'Kopfgeld- und Intervallboards belohnen den, der zufällig wach ist. In einem über die Welt verteilten Clan ist das ein echter Vorteil, den die Uhr verteilt und nicht das Spielen. Rotierende Fenster mildern das — ein offenes Feld bleibt so lange offen, wie das Fenster dauert, ein schlafender Spieler bekommt also trotzdem eine Chance.',
      },
    },

    scoring: {
      title: 'Was eine Erledigung wert ist',
      intro:
        'Drei Modifikatoren, alle nur im Punktmodus, alle in dem Moment in die Erledigung eingefroren, in dem sie passiert — eine spätere Änderung schreibt also nie die Geschichte um.',
      rows: [
        {
          term: 'Bonus fürs erste Team',
          body: 'Zusatzpunkte für das erste Team, das jedes Feld erledigt. Der billigste Weg, ein Board, auf dem alles sichtbar ist, wie ein Rennen wirken zu lassen, ohne sonst etwas zu ändern.',
        },
        {
          term: 'Wertverfall',
          body: 'der Wert eines Felds skaliert linear von voll bei der Aufdeckung auf einen Zielprozentsatz nach N Stunden und hält dann. Unter 100 % verfällt er und belohnt Tempo; über 100 % **wächst** er, was das Abarbeiten der alten Aufgaben belohnt, die alle übersprungen haben. Die wachsende Richtung ist die, deren Existenz die Leute vergessen.',
        },
        {
          term: 'Lockout',
          body: 'die erste Erledigung schließt das Feld für alle anderen. Beim Kopfgeld impliziert. Auf einem Board mit großem Stärkeunterschied kann das den Wettbewerb früh entscheiden — am besten ist es, wenn die Teams eng beieinander liegen.',
        },
      ],
    },

    missions: {
      title: 'Missionen: Überraschungen mitten im Event',
      body: [
        'Missionen sind vorab angelegte, aber zurückgehaltene Felder — aus einem eigenen Pool angekündigt, während der Rest des Boards sichtbar bleibt. Sie sind unabhängig von der Aufdeckregel, selbst ein ganz normales Bingo mit sichtbaren Feldern kann sie also haben.',
        'Wirf sie von Hand ein, wenn das Board still wird, in festem Abstand, oder nach einem Zeitplan je Mission. Jede Mission bringt ihre eigene Wertung mit: eigenen Lockout, Bonus, Wertverfall und Ablauf, pro Feld gesetzt statt fürs Event.',
        'Sie sind der billigste Weg, ein Board an Tag fünf aufzuwecken — und Tag fünf ist der Tag, an dem jedes lange Event geweckt werden muss.',
      ],
    },

    choose: {
      title: 'Auswählen, auf einer Seite',
      intro: 'Wenn du weißt, welches Gefühl du willst, ist das der kürzeste Weg dorthin.',
      rows: [
        { term: 'Ein normales Clanbingo', body: 'Klassisches Raster, alle Felder sichtbar. Ergänze einen Bonus fürs erste Team, wenn du etwas Dringlichkeit willst.' },
        { term: 'Hunderte Aufgaben, nach Schwierigkeit gewertet', body: 'Point Hunt, alles sichtbar. Das ist auch die einzige Form, in die ein großer Tabellenimport hineinwachsen kann.' },
        { term: 'Eine Woche, die auf etwas zuläuft', body: 'Point Hunt mit geplanter oder Intervall-Aufdeckung, damit sich das Board über die Woche öffnet statt auf einmal.' },
        { term: 'Ein Abend, den Leute live verfolgen', body: 'Kopfgeld. Ein Feld, das erste Team holt es, sofort das nächste.' },
        { term: 'Ein Einzelwettbewerb, kein Teamwettbewerb', body: 'Leiter mit rotierendem Fenster und Wertverfall. Aufgaben kommen und gehen, und niemand kann sie horten.' },
        { term: 'Ein Rennen mit Ziellinie', body: 'Feldrennen — eine geordnete Strecke, und wer am weitesten kommt, gewinnt.' },
      ],
      outro:
        'Was du auch wählst, die Felder selbst sind dieselbe Arbeit: siehe [Ein Board bauen, das sich selbst verfolgt]({boardGuide}).',
    },
    race: {
      title: 'Tile-Rennen-Routen',
      intro:
        'Ein Tile-Rennen ist eine Strecke aus nummerierten Schritten. Teams bewegen sich von Schritt zu Schritt, und wer am weitesten kommt, gewinnt. Der Host kann die Strecke in eine Karte mit Straßen verwandeln, die sich teilen und wieder verbinden.',
      body: [
        'Jede Route hat einen Start, Straßen, die sich teilen und wieder zusammenführen können, und ein Ziel. Jede Straße hat dieselbe Länge. Der Fortschritt eines Teams ist die Straße, die es bisher gegangen ist.',
      ],
      rows: [
        {
          term: 'Nach Erfolg',
          body:
            'Jedes Tile nach deinem aktuellen ist offen. Das erste, das ein Team abschließt, legt seine Straße fest, und die anderen schließen sich für dieses Team.',
        },
        {
          term: 'Wählen und festlegen',
          body:
            'der Captain (oder das Team-Staff) wählt das nächste Tile mit **Pick this road**, bevor etwas zählt. Nur die Auswahl ist offen. Eine Auswahl kann nicht rückgängig gemacht werden, außer durch einen Admin-Reset.',
        },
        {
          term: 'Frühe Abschlüsse speichern',
          body:
            'standardmäßig aus, sodass nur Tiles auf der Straße eines Teams zählen. Aktivierst du es, wird ein Abschluss auf einem Tile, das das Team noch nicht erreicht hat, gespeichert. Er wird abgeschlossen, sobald die Straße dort ankommt. Es überspringt nie ein Team, das vorne liegt, und öffnet nie etwas zu früh.',
        },
      ],
      steps: [
        'Öffne den Tab **Board** des Events, wechsle zu **Edit** und finde **Route**.',
        'Wähle eine **Route template** und drücke **Apply template**. **Diamond** ist der Standard: ein Start, zwei Straßen, ein Ziel. **Two roads**, **Braid**, **Straight line** und **Free** (ohne Verbindungen) gibt es auch.',
        'Wähle **How a team’s road is set at a fork**: nach Erfolg oder wählen und festlegen.',
        'Füge Schritte hinzu oder verschiebe sie mit **+ Empty step before**, **Move step earlier/later** und **Remove step** und drücke dann **Save roads**.',
        'Ist das Event bereits live, fragt Anvil, was mit Abschlüssen passieren soll, die die neue Route abschneidet: **Keep** sie oder **Roll back**.',
      ],
      outro:
        'Spieler sehen eine **Race track** auf der Eventseite, mit einer goldenen **You**-Markierung auf dem Tile ihres Teams. **Fullscreen board** vergrößert sie, und **Esc** schließt sie. Im Plugin zeigt das Seitenpanel **Your road** und **After that**.',
    },
  },

  fees: {
    metaTitle: 'Gebühren und Auszahlungen — Anvils Kassenwart-Anleitung',
    metaDescription:
      'Eine Teilnahmegebühr erheben, sie einsammeln, die zweite Unterschrift, die sie abschließt, und den Preistopf in ausgezahlte Platzierungen verwandeln.',
    eyebrow: 'Anvil · für Kassenwarte',
    title: 'Gebühren und Auszahlungen',
    dek: 'Geld ist der Punkt, an dem Clanevents schiefgehen, und sie gehen leise schief: eine Gebühr, von der jemand schwört, sie bezahlt zu haben, ein Topf, den niemand nachrechnen kann, eine Preisaufteilung, über die gestritten wird, nachdem die Gewinner sich ausgeloggt haben. Das ist der Weg, der bei jedem Schritt eine Spur hinterlässt.',
    facts: [
      { strong: '2 Unterschriften', rest: 'schließen eine Gebühr ab, standardmäßig' },
      { strong: 'Topf = eingelegt', rest: '+ Gebühr × bestätigte Anmeldungen' },
      { strong: '1 Zeile', rest: 'pro Person, die Geld bekommt' },
    ],
    footnote:
      'Gebühren und Auszahlungen gehören zur Oberfläche des Schatzmeisters und liegen auf der Seite **Coffer** des Clans. Ein Schatzmeister kann alles, was ein Moderator kann, plus dies; ein einfacher Moderator sieht die Gebührenwerkzeuge gar nicht.',

    set: {
      title: 'Die Gebühr festlegen',
      body: [
        'Das Startgeld gehört zum Event und wird beim Erstellen gesetzt oder später unter **Settings** → **Sign-ups and prizes** → **Entry fee** des Events geändert. Ein Startgeld von null ist eine völlig gute Antwort — viele Events laufen allein auf einem vom Host hinzugefügten Topf.',
        'Zwei Einstellungen entscheiden, was die Gebühr tatsächlich bedeutet, und sie werden leicht überlesen:',
      ],
      rows: [
        {
          term: 'Pro Person oder pro Account',
          body: 'bei einem Event, in dem Leute mit mehreren Accounts antreten dürfen, entscheidet das, ob sie einmal zahlen oder je einmal. Stimmt es nicht, wirst du Geld zurückzahlen.',
        },
        {
          term: 'Zahlungsfrist',
          body: 'nach ihrem Ablauf hören unbezahlte Anmeldungen auf, etwas zu sein, dem du hinterherläufst, und werden zu einer Entscheidung. Setz sie früher, als du denkst — der Tag vor dem Event ist zu spät, um Ersatz zu finden.',
        },
        {
          term: 'Gastgebühr',
          body: 'was Spieler zahlen, die kein Mitglied eines Clans sind, der das Board ausrichtet. Lässt du das Feld leer, zahlen Gäste die Mitgliedergebühr. Um einem einzelnen Spieler einen anderen Betrag zu berechnen, drück in seiner Zeile unter **Sign-ups** auf **Change this player’s fee**.',
        },
      ],
      note: {
        tag: 'Der Topf folgt den Anmeldungen',
        body: 'Der angezeigte Preistopf ist das, was du von Hand eingelegt hast, plus die Teilnahmegebühr mal die Zahl der **bestätigten** Anmeldungen. Er bewegt sich, während Anmeldungen bestätigt und ausgeschlossen werden — die Zahl auf der Seite ist also immer die, die du tatsächlich auszahlen könntest.',
      },
    },

    collect: {
      title: 'Einsammeln',
      body: [
        'Gebühren werden so eingesammelt, wie dein Clan ohnehin Geld einsammelt — im Spiel, in Discord, wie auch immer ihr das macht. Anvils Arbeit beginnt in dem Moment, in dem es ankommt: jemand mit Teamzugang markiert es als **bezahlt**, und das hält fest, wer sagt, er habe es entgegengenommen, und wann.',
        'Auch die Spieler haben ein Wort mitzureden. Ein Mitglied kann melden, an wen es gezahlt hat, und einen Screenshot anhängen — und genau das macht aus „ich hab definitiv bezahlt“ einen Eintrag mit zwei Enden. Wenn die Meldung des Spielers und die Angabe des Einsammlers verschiedene Personen nennen, ist das ein Widerspruch, den die Seite dir zeigen kann, statt dass du ihn mitten im Streit erfährst.',
        'Nachhaken geht mit einem Knopf. Jedes Board, das noch Startgelder hält, erscheint unter **Needs you** auf der Seite **Coffer**, und **Remind unpaid** dort schickt allen, die bei diesem Event noch etwas schulden, eine Discord-DM. Wenn das Event vorbei ist, begleicht **Close out**, was eingesammelt wurde, und schreibt ab, was nie eingegangen ist.',
      ],
      note: {
        tag: 'Der Nachweis wird absichtlich gelöscht',
        body: 'Ein Zahlungs-Screenshot wird nur bis zum Abschluss der Gebühr aufbewahrt und dann entfernt. Er existiert, um eine Meinungsverschiedenheit zu klären, nicht um ein Jahr im Archiv zu liegen.',
      },
    },

    sign: {
      title: 'Die zweite Unterschrift',
      body: [
        'Eine Gebühr steht auf **eingesammelt**, bis ein _anderes_ Teammitglied bestätigt, dass sie angekommen ist. Wer das Geld angefasst hat, kann nicht auch derjenige sein, der unterschreibt, dass es aufgetaucht ist — das ist die ganze Kontrolle, und deshalb weist die Seite die eigene Bestätigung eines Einsammlers zurück, statt bloß davon abzuraten.',
        'Wie viele Unterschriften eine Gebühr braucht, ist eine Clan-Einstellung (**Admin → Settings → Rules & scoring → Fee sign-off**), von null bis fünf. Null gibt es aus gutem Grund: In einem Clan, in dem der Schatzmeister _zugleich_ der Owner ist, gibt es niemanden sonst, der unterschreibt, und „34 Gebühren warten auf eine zweite Unterschrift“ würde zu einer Schlange, die nie abgearbeitet werden kann, und dauerhaft das lauteste Ding auf dem Dashboard. Bei null ist das Markieren einer Gebühr als bezahlt **die** Freigabe.',
        'Stell sie auf eins — den Standard — wenn ihr zu zweit seid. Stell sie auf null, wenn ihr das ehrlich nicht seid, und höher nur dann, wenn dein Clan sowohl die Leute als auch den Grund hat.',
      ],
    },

    pay: {
      title: 'Auszahlen',
      body: [
        'Wenn das Event endet, macht die **Prizes**-Seite des Events aus dem Topf eine Liste von Menschen. Erzeuge sie, und du bekommst eine Zeile pro Empfänger, nicht pro Team: Der Preis eines Siegerteams teilt sich zu gleichen Teilen auf seine Mitglieder auf, damit die Auszahlung eine Liste aus Namen und Zahlen ist und keine Rechenaufgabe um Mitternacht.',
        'Die Beträge starten aus einer vorgeschlagenen Aufteilung — siegerlastig, und je mehr bezahlte Plätze du setzt, desto flacher wird sie — und jede Zeile ist bearbeitbar. Der Vorschlag ist ein Ausgangspunkt, keine Vorgabe.',
        'Dann zahlst du aus und hakst die Zeilen dabei ab. Der Punkt ist, dass eine Woche später jeder auf die Liste schauen und sehen kann, wer was bekommen hat, statt es aus dem Discord-Verlauf zu rekonstruieren.',
      ],
      note: {
        tag: 'Kündige es einmal an, von hier',
        body: 'Auszahlungen werden aus dem Event selbst in eure Discord-Kanäle gepostet, Ankündigung und Eintrag sind also dasselbe. Ein von Hand angekündigter Preis ist ein Preis, von dem später jemand behauptet, er sei nie angekommen.',
      },
    },

    disputes: {
      title: 'Wenn die Zahlen nicht zusammenpassen',
      intro: 'Die vier, die dir wirklich begegnen:',
      rows: [
        {
          term: 'Er sagt, er habe bezahlt, niemand hat es markiert',
          body: 'bitte ihn, die Zahlung mit einem Screenshot zu melden. Das setzt einen benannten Einsammler und einen Zeitstempel in den Eintrag, und die benannte Person kann bestätigen oder widersprechen.',
        },
        {
          term: 'Zwei aus dem Team glauben beide, es entgegengenommen zu haben',
          body: 'die eigene Meldung des Spielers ist der Stichentscheid — sie nennt, wem er das Geld gegeben hat. Korrigiere den Einsammler, und schließe dann ab.',
        },
        {
          term: 'Eine Gebühr hängt und wartet auf eine Unterschrift',
          body: 'entweder wartet sie wirklich auf jemand anderen, oder dein Clan hat weniger Leute im Team, als die Einstellung für nötige Bestätigungen annimmt. Senk die Einstellung, statt deine eigene Einsammlung zu bestätigen.',
        },
        {
          term: 'Der Topf hat sich geändert, nachdem du es angekündigt hast',
          body: 'er folgt den bestätigten Anmeldungen, eine Anmeldung zu bestätigen oder auszuschließen verschiebt ihn also. Nenne den Topf so, wie er beim Schließen der Anmeldung steht, nicht beim Öffnen.',
        },
      ],
    },
  },

  coffer: {
    metaTitle: 'Die Clankasse — Anvil-Anleitung für Kassenwarte',
    metaDescription:
      'Der Goldtopf des Clans in Anvil: Spenden erfassen und denen gutschreiben, die sie gegeben haben, die drei Wege einer Preisauszahlung, wer das Geld bewegen darf, und was passiert, wenn der Topf nicht reicht.',
    eyebrow: 'Anvil · für Kassenwarte',
    title: 'Die Clankasse',
    dek: 'Die meisten Clans haben ihr Gold auf einer Bank und ihre Buchführung in einem Gedächtnis. Die Kasse ist ein Topf mit einer Zeile für jede Bewegung — wer sie gegeben hat, wofür sie versprochen ist, und wer sie tatsächlich geschickt hat.',
    facts: [
      { strong: '3 Zahlen', rest: 'verfügbar zum Versprechen, gewonnen aber noch nicht gesendet, gehalten' },
      { strong: '3 Wege hinaus', rest: 'Wochenwettbewerbe, Missionsfelder, der Topf eines Boards' },
      { strong: 'Kassenwart', rest: 'oder Admin — nie der Rang allein' },
    ],
    footnote:
      'Alles hier ist auf einer Seite, **Coffer** im Menü, außer den Preisleitern, die beim jeweiligen Preis selbst liegen. Mitglieder sehen dieselbe Seite ohne die Staff-Werkzeuge: den Kontostand, die größten Spender und die Bewegungen, und einen Knopf **I donated**. Schatzmeister und Admins bekommen außerdem Karten für **This month**, **Pot over 12 weeks** und **Runway**, eine Liste **Needs you** (Spenden zu bestätigen, Preise zu versenden, Boards mit noch offenen Startgeldern), ein Hauptbuch mit den Filtern **All**, **In**, **Out** und **Waiting** sowie Seitenpanels für **Record a donation**, **Correct the pot** und **Settings**.',

    what: {
      title: 'Was sie ist',
      body: [
        'Ein Kassenbuch, keine Geldbörse. Anvil hält euer Gold nie — es bleibt dort, wo der Clan es ohnehin verwahrt — die Kasse ist also die Aufzeichnung dessen, was hereinkam, was versprochen ist und was tatsächlich übergeben wurde. Ihr Nutzen liegt darin, dass Versprechen und Zahlung zwei verschiedene Zeilen sind.',
        'Die Seite beginnt mit dem Topf: eine große Zahl und eine Leiste, die ihn in zwei teilt. Es sind drei Zahlen, weil sie drei verschiedene Fragen beantworten:',
      ],
      rows: [
        {
          term: 'Gehalten',
          body: 'genehmigte Spenden und Korrekturen. Was der Clan bekommen hat, minus dem, was er abgeschrieben hat.',
        },
        {
          term: 'Gewonnen, noch nicht gesendet',
          body: 'Gold, das ein Preis beansprucht hat — gewonnen, aber noch nicht verschickt, plus ein für ein Board zurückgelegter Topf. Verplant, auch wenn es noch auf jemandes Bank liegt.',
        },
        {
          term: 'Frei zum Versprechen',
          body: 'was gehalten wird, abzüglich dem, was gewonnen, aber noch nicht gesendet ist. Die große Zahl auf der Seite. Die einzige Zahl, an der ein neuer Preis geprüft wird, denn die Alternative wäre, dieselben 50m zwei Gewinnern zu versprechen, während ein Schatzmeister schläft.',
        },
      ],
      note: {
        tag: 'Eine offene Spende zählt nirgends',
        body: 'Dass jemand „ich habe 100M gegeben" tippt, ist eine Behauptung über die Vergangenheit, kein Gold auf einer Bank. Sie steht außerhalb aller drei Zahlen, bis das Team sie anerkennt — so kann sie nie einen Preis finanzieren, der danach nicht bezahlt werden kann.',
      },
    },

    inbound: {
      title: 'Gold hineinbekommen',
      body: [
        'Den gewöhnlichen Weg erledigt das RuneLite-Plugin automatisch: öffne die Clan Coffer im Spiel, und Anvil erfasst Ein- und Auszahlungen anhand ihres echten Münzbestands. Der erste Blick ist nur eine Ausgangsbasis — er tut nie so, als hätte derjenige, der sie geöffnet hat, alles gespendet, was schon drin liegt.',
        'Manuelle Einträge bleiben für alles, was passiert ist, während niemand das Plugin offen hatte. Ein Mitglied meldet die eigene Spende mit **I donated** auf der Seite Coffer, und sie wartet, bis das Personal ihr glaubt; ein Schatzmeister trägt eine ein, die bereits eingegangen ist, und sein Eintippen **ist** die Freigabe.',
        'So oder so wird sie einer **Person** gutgeschrieben. Das wiegt schwerer, als es klingt: die Spenderliste auf der öffentlichen Seite ist der einzige Dank, den die meisten Spender je bekommen, und Gold, das als „der Clan" ankommt, dankt niemandem.',
      ],
      rows: [
        {
          term: 'Die Kasse im Spiel öffnen',
          body: 'mit aktiviertem und angemeldetem Anvil (Profile sync → **Sync Clan Coffer** ist standardmäßig an). Eine passende Spielnachricht schreibt dir deine eigene Einzahlung oder Coffer-zu-Bank-Überweisung gut; Änderungen nach einer Lücke werden abgeglichen, ohne den Beobachter zu nennen. Eine Überweisung auf dein Bankkonto bleibt im Anvil-Kontostand, bis das Personal eine tatsächliche Auszahlung oder Ausgabe einträgt. Die Seite Coffer zeigt dem Personal den letzten Betrag im Spiel und wann er gesehen wurde.',
        },
        {
          term: 'Ein Mitglied meldet eine',
          body: 'mit **I donated** auf der Seite Coffer. Sie landet als offen und erscheint unter **Needs you**. Bestätigen ist, was es zu echtem Geld macht.',
        },
        {
          term: 'Du erfasst eine',
          body: '**Record a donation** oben auf der Seite Coffer öffnet ein Seitenpanel. Suche in der Mitgliederliste, wer gegeben hat, trage einen Betrag bei seinem Namen ein, fertig. Auch Gäste können gutgeschrieben werden — wer kein Vollmitglied ist, kann trotzdem in den Topf eingezahlt haben.',
        },
        {
          term: 'Mehrere zusammen',
          body: 'wähl sie alle aus, tipp die Summe und drück **Split … ways**, und pass einzelne Anteile danach von Hand an. Es schreibt je eine Zeile statt einer Zeile mit einer Liste, damit jeder unter seinem eigenen Namen in der Spenderliste steht.',
        },
      ],
      note: {
        tag: 'Eine Korrektur ist etwas anderes',
        body: '**Correct the pot** ist für Gold, das sich außerhalb all dessen bewegt hat — den Topf befüllen, ihn für etwas ausgeben, das Anvil nie gesehen hat, einen Fehler richtigstellen. Sie gehört bewusst niemandem und ist ausdrücklich nicht der Weg, ein Geschenk zu erfassen.',
      },
    },

    out: {
      title: 'Die drei Wege der Auszahlung',
      intro: 'Jeder Preis in Anvil kommt aus diesem einen Topf, und jeder Weg bestimmt die Gewinner anders. Setz die Leiter dort, wo das Gewonnene lebt — die Kasse fragt nie, wer etwas gewonnen hat.',
      rows: [
        {
          term: 'Ein Wochenwettbewerb, auf seiner eigenen Seite',
          body: 'ein Skill oder Boss of the Week trägt eine Platzleiter: Erster bekommt dies, Zweiter das. Sie wird **einmal** abgerechnet, wenn der Wettbewerb endet, anhand des Endstands — während er läuft, wechselt nichts den Besitzer. Setz sie beim Anlegen des Wettbewerbs oder später auf dessen eigener Seite.',
        },
        {
          term: 'Ein Missionsfeld, auf dem Board',
          body: 'Missionen zahlen in der Reihenfolge, in der Leute fertig werden, ihre Leiter wird also beansprucht statt abgerechnet: das erste Team, das sie schafft, nimmt das Gold des ersten Platzes. Wird im Rewards-Abschnitt des Feldes gesetzt, auf jedem Board, das Missionen erlaubt.',
        },
        {
          term: 'Der Preistopf eines Boards',
          body: 'ein Bingo verteilt seinen Topf selbst auf Platzierungen, die Kasse reicht ihm also nur eine Zahl. Event → **Prizes** → *From the clan coffer*. Sie kommt zu den Startgeldern und zu dem, was du selbst zugelegt hast, und die Aufteilung auf Plätze wird auf derselben Seite gesetzt. Du entscheidest außerdem, ob die Kasse dieses Gold sofort **bindet** oder nur das Versprechen festhält — es ist ja noch nicht weg, und ein Board in sechs Wochen braucht nicht den halben Topf bis dahin eingefroren.',
        },
      ],
      note: {
        tag: 'Wenn Leute gleichauf enden',
        body: 'Eine Wochenleiter kann **Gleichstände teilen**: alle Gleichauf-Platzierten legen die von ihnen belegten Plätze zusammen und nehmen einen gleichen Anteil — drei mit je 40 KC nehmen also ein Drittel von Platz eins, zwei und drei, statt dass der erste von ihnen alles bekommt. Lässt du es aus, entscheidet die Reihenfolge des Boards. Beides ist vertretbar — nach Bekanntgabe der Ergebnisse zu entscheiden nicht.',
      },
    },

    who: {
      title: 'Wer sie bewegen darf',
      intro: 'Geld ist eine eigene Berechtigung, kein Rang. Ein Moderator kann Einreichungen prüfen und die Kasse nie berühren, und das ist Absicht, kein Versehen.',
      rows: [
        {
          term: 'Kassenwart oder Admin',
          body: 'das ganze Kassenbuch: Spenden erfassen und genehmigen, den Topf korrigieren, Preisleitern setzen, einen Preis als verschickt markieren. Der Eigentümer zählt hier als Admin.',
        },
        {
          term: 'Ein Moderator',
          body: 'nichts davon. Sie sehen die Seite Coffer wie ein Mitglied, ohne Staff-Werkzeuge. Geld einzutreiben ist die Aufgabe des Schatzmeisters, und ein Rang allein hat sie nie verliehen.',
        },
        {
          term: 'Ein Board-Kassenwart',
          body: 'das Geld eines Events: dessen Gebühren, Auszahlungen, Preistopf. Wird pro Board vergeben — so führt ein Gastclan seine eigene Hälfte eines Clan-gegen-Clan, ohne euer Kassenbuch in die Hand zu bekommen. An die Clankasse kommt er nicht.',
        },
        {
          term: 'Jedes Mitglied',
          body: 'kann eine Spende melden und die öffentliche Seite lesen. Das ist alles.',
        },
      ],
      note: {
        tag: 'Sag es dem Clan, in einem Kanal',
        body: 'Richte das **Coffer ledger** auf einen Discord-Kanal unter Admin → Settings → Discord → What goes where → **Staff only**, dann postet jede Bewegung den Kontostand, den sie hinterlässt. Es ist der eine Feed ohne Fallback: Lässt du ihn leer, wird nichts zum Geld irgendwo gepostet. Siehe [Anvil in Discord]({discordGuide}).',
      },
    },

    short: {
      title: 'Wenn der Topf nicht reicht',
      body: [
        'Ein Preis, der größer ist als die Kasse, wird nicht abgelehnt. Er wird als **geschuldet und ungedeckt** verbucht — eine echte Zeile mit dem Namen eines Gewinners darauf — denn die Alternative ist ein Gewinner ohne alles und ohne Spur davon, dass je etwas versprochen wurde.',
        'Die Lösung ist also die gewöhnliche: Gold hereinholen, dann zahlen. Was du nicht tun solltest, ist die Leiter hinterher still zu ändern; das Kassenbuch sagt bereits, was angekündigt war, und dass beide sich widersprechen, ist schlimmer, als knapp zu sein.',
      ],
      note: {
        tag: 'Anvil verschickt nichts',
        body: 'Jeder Preis endet damit, dass ein Mensch im Spiel Gold übergibt und eine Zeile abhakt. Die Aufgabe des Kassenbuchs ist es, dafür zu sorgen, dass diese Zeile existiert, dass sie wer und wie viel sagt, und dass niemand sie eine Woche später aus dem Discord-Verlauf rekonstruieren muss.',
      },
    },
  },
  moderator: {
    metaTitle: 'Im Dienst — Anvils Moderatorenanleitung',
    metaDescription:
      'Ein Moderatorentag auf einer Anvil-Clanseite: die Warteschlange, das Prüfen von Einreichungen und Accounts, die Mitgliederliste ehrlich halten, und die Ermessensfragen.',
    eyebrow: 'Anvil · für Moderatoren',
    title: 'Im Dienst',
    dek: 'Ein Moderator erledigt die Arbeit, die anfällt, egal ob ein Event läuft: Nachweise zum Ansehen, Accounts zum Verifizieren, eine Mitgliederliste, die abdriftet. Hier steht, woraus die Warteschlange besteht, und wie du sie leerst, ohne selbst der Grund zu sein, warum Leute warten.',
    facts: [
      { strong: 'Keine Events', rest: 'ein Moderator kann sie weder anlegen noch bearbeiten' },
      { strong: 'Eine Seite', rest: 'sagt, was auf dich wartet' },
      { strong: 'Schnell bestätigen', rest: 'eine träge Warteschlange wirkt wie eine kaputte Seite' },
    ],
    footnote:
      'Ein Moderator sieht alles, was ein Mitglied sieht, plus die Prüfoberflächen. Events anlegen und bearbeiten, Einstellungen, Team und Auszahlungen sind Admin- und Kassenwartaufgaben — fehlt eine Schaltfläche, ist das der Grund, und es ist Absicht.',

    what: {
      title: 'Was die Rolle ist',
      intro:
        'Die Rollen stapeln sich nach unten: alles, was ein Moderator kann, können auch ein Kassenwart und ein Admin. Was ein Moderator speziell besitzt:',
      canList: [
        'die Mitgliederliste: Leute hinzufügen und entfernen und Beitrittsanfragen beantworten ([Deine Leute]({peopleGuide}))',
        'Accountverifizierungen — die XP-Aufgabe und die manuelle Prüfung',
        'Einreichungen und Nachweis-Screenshots',
        'Wochenwettbewerbe und den Terminplan',
        'Termine im Clan-Kalender',
      ],
      cantIntro: 'Was sie bewusst nicht können:',
      cantList: [
        'ein Event oder dessen Felder anlegen oder bearbeiten',
        'Clan-Einstellungen oder die Discord-Anbindung ändern',
        'jemanden befördern oder das Team anfassen',
        'eine Gebühr abschließen oder eine Auszahlung durchführen',
      ],
    },

    queue: {
      title: 'Fang bei dem an, was auf dich wartet',
      body: [
        'Das Admin-Dashboard ist keine Zusammenfassung der Seite — es ist eine Liste dessen, was wartet, sortiert danach, wie sehr es zählt, aus echten Daten berechnet statt aus Zählern, die abdriften. Sagt es, dass nichts auf dich wartet, wartet nichts.',
        'Arbeite von oben nach unten. Die Punkte, die nach oben rutschen, sind die mit einem Menschen am anderen Ende: jemand, der sich nicht anmelden kann, weil sein Account nicht verifiziert ist, oder dessen Drop nicht gezählt hat, weil noch niemand hingesehen hat.',
      ],
    },

    submissions: {
      title: 'Einreichungen und Nachweise',
      body: [
        'Die meisten Gutschriften erreichen dich nie: das Plugin sieht den Drop, legt einen mit Team und UTC-Zeitstempel gestempelten Screenshot ab, und das Feld wird fertig. In der Warteschlange landen die manuellen Felder und alles, was das Plugin markiert hat.',
        'Der Stempel ist das, was einen Nachweis schwer bestreitbar macht. Ein Plugin-Screenshot trägt Team und Zeitpunkt ins Bild eingebacken, und mit Zwei-Bild-Nachweis zeigt ein zweites Bild ein paar Sekunden später den Loot auf dem Boden liegend. Ein Screenshot ohne all das ist ein Screenshot vom Handy, was völlig in Ordnung ist — es heißt nur, dass du derjenige bist, der prüft.',
      ],
      rows: [
        {
          term: 'Drück Looks fine, wenn es plausibel ist',
          body: 'du prüfst keine Bank. Zeigt das Bild die Sache, steht der Account auf der Mitgliederliste und liegt der Zeitstempel im Event, drück **Looks fine** und mach weiter.',
        },
        {
          term: 'Remove mit Begründung',
          body: '**Remove** fragt nach einer Begründung, und das Team sieht sie. Sag, was gefehlt hat, damit der zweite Versuch stimmt.',
        },
        {
          term: 'Eine markierte Einreichung ist eine Frage, kein Vorwurf',
          body: 'das Plugin markiert, was es nicht vollständig bestätigen konnte — meistens einen Spieler, der keine Startaufnahme eingereicht hat. Lies es als „sieh dir die mal an“, nicht als „jemand hat betrogen“.',
        },
      ],
    },

    verify: {
      title: 'Accounts verifizieren',
      intro:
        'Leute können sich sofort anmelden, aber wer dich gebeten hat, für ihn zu bürgen, wartet auf dich: auf seine Beitrittsanfrage, wo deine Gäste eine Freigabe brauchen, und danach hier, bis du für ihn bürgst, angemeldet, aber in keinem Team. Diese Warteschlange hält Leute also direkt vom Spielen ab. Sie lohnt sich täglich zu leeren.',
      rows: [
        {
          term: 'Per Plugin verifiziert',
          body: 'nach dem ersten Eigentumsnachweis erkennt das Plugin den Account automatisch, und ein stabiler Fingerabdruck erhält die Verknüpfung bei Namensänderungen. Ein Listen-Account ohne bekannten Fingerabdruck nutzt einmal den XP-Test oder einen Moderator.',
        },
        {
          term: 'Verify by XP',
          body: 'für Spieler ohne Plugin. Die Seite wählt einen zufälligen Skill, und sie müssen darin binnen dreißig Minuten 1.000 XP sammeln. Das prüft sich selbst, und ein bestandener Test fügt sie automatisch als Gast in deinen Clan ein, markiert unter **Needs review**, damit du es prüfst, wenn du Zeit hast (entferne sie dort, falls es falsch war), denn XP zeigt, dass jemand trainiert hat, nicht wer. Ein fehlgeschlagener Check ist der, den du dir genauer ansehen solltest.',
        },
        {
          term: 'Manuelle Prüfung',
          body: 'verborgene Hiscores, oder ein Zweitaccount, der zu neu ist, um dort aufzutauchen. Jemand bittet dich, für einen RSN zu bürgen, und du entscheidest. Wo deine Gäste eine Freigabe brauchen, schickt die Person zuerst eine Beitrittsanfrage und hat keinen Platz, bis du sie annimmst; wo Gäste ohne Prüfung hereinkommen, wird sie sofort als Gast hinzugefügt. Als Gast kann sie sich anmelden, aber ihre Anmeldungen werden festgehalten, ohne Team, bis du zustimmst. Zustimmen schließt sie ab, und **Not our member** nimmt sie wieder zurück. Frag nach einem Screenshot des Anmeldebildschirms, wenn du dir nicht sicher bist.',
        },
      ],
      note: {
        tag: 'Verifiziert ist nicht Mitglied',
        body: 'Einen Account zu verifizieren sagt „der gehört wirklich ihm“. Es macht ihn nicht zum Teil des Clans. Mitgliedschaft kommt nur aus einer Synchronisierung der Mitgliederliste im Spiel oder vom Team, das ihn von Hand hinzufügt, und ein Gast-Sitz nur aus einer Beitrittsanfrage, die das Team annimmt (oder sofort, wenn der Clan jeden reinlässt). Das ist Absicht, und genau das hindert jemanden daran, deinem Clan durch Eintippen eines Namens beizutreten.',
      },
    },

    roster: {
      title: 'Die Mitgliederliste ehrlich halten',
      body: [
        'Die Mitgliederliste kommt aus genau einer Quelle: ein Admin startet eine Synchronisierung aus der Clanliste im Spiel, über den **Anvil**-Button in der Titelleiste des Clan-Fensters (oder **Sync clan roster** im Seitenpanel des Plugins). Alles andere — Verifizierungen, Verknüpfungen, Anmeldungen — hängt daran.',
        'Die Pflegearbeit ist also klein, aber real: Bitte einen Admin, nach jeder Rekrutierungsrunde die Synchronisierung zu starten (sie macht Gäste, die im Spiel beigetreten sind, zu Mitgliedern), beantworte die Beitrittsanfragen oben im Reiter **Roster** und arbeite **Needs review** ab, statt zu warten, bis sich Leute beschweren. Siehe [Deine Leute]({peopleGuide}).',
      ],
      note: {
        tag: 'Zuletzt gesehen ist nicht zuletzt gespielt',
        body: 'Der Zeitstempel „zuletzt im Clan gesehen“ hält die letzte Synchronisierung fest, die das Mitglied gefunden hat, nicht seine letzte Anmeldung. Für „spielt er noch“ lies stattdessen die Zeit seiner Live-Statistik — die ist die, die sich von selbst bewegt.',
      },
    },

    startshot: {
      title: 'Startaufnahmen prüfen',
      body: [
        'Bei einem Event, das eine verlangt, muss jeder Spieler einen Screenshot einreichen, aufgenommen nach dem Eventstart, an einem im Startmoment ausgelosten Ort. Plugin-Aufnahmen mit verifiziertem Kennwort kommen bereits bestätigt an, in der Praxis siehst du dir also nur die Spieler an, die von Hand vom Handy hochgeladen haben.',
        'Was du prüfst, ist wenig: dass der Charakter im Bild ist, dass das Kennwort im Chatfenster steht, und dass es das Kennwort ist, das dieser Spieler tatsächlich bekommen hat. Die Uploads zählen sofort, und du prüfst sie im Nachhinein — niemand wird also am Spielen gehindert, während er auf dich wartet.',
      ],
    },

    judgement: {
      title: 'Die Entscheidungen, die du treffen musst',
      intro:
        'Keine davon hat eine richtige Antwort in Software, und genau deshalb landen sie bei einem Menschen.',
      rows: [
        {
          term: 'Der Nachweis ist echt, aber spät',
          body: 'der Drop passierte innerhalb des Events, und der Screenshot kam danach. In der Regel bestätigen — sieh auf den Stempel im Bild, nicht auf die Uploadzeit.',
        },
        {
          term: 'Der Account ist noch nicht verknüpft',
          body: 'der Drop ist echt, der Account gehört ihm, er wurde nur vor dem Spielen nicht hinzugefügt. Lass ihn verknüpfen, dann bestätige. Lass niemanden wegen Papierkram ein Raid wiederholen.',
        },
        {
          term: 'Es sieht gestellt aus',
          body: 'bring es zu einem Admin, statt es selbst abzulehnen. Eine Ablehnung ist in einem kleinen Clan eine öffentliche Anschuldigung, und sie sollte nie die schnelle Entscheidung einer einzelnen Person sein.',
        },
        {
          term: 'Du bist selbst im Event',
          body: 'das bist du mit ziemlicher Sicherheit. Gib alles, was dein eigenes Team betrifft, an einen anderen Moderator ab — nicht weil du unfair wärst, sondern weil du nicht beweisen müssen sollst, dass du es nicht warst.',
        },
      ],
    },
  },

  commands: {
    metaTitle: 'Discord-Slash-Befehle — Anvil',
    metaDescription:
      'Jeder Slash-Befehl von Anvil — /bingo, /sotw, /botw, /eff, /coffer, /stats und /guide — mit jeder Option erklärt, Beispielen, wer was nutzen darf, und Lösungen für Befehle, die nicht erscheinen.',
    eyebrow: 'Anvil · in Discord',
    title: 'Slash-Befehle',
    dek: 'Tipp `/` im Discord deines Clans, und Anvil antwortet live von der Seite: das Board, der Stand, deine eigene Karte, die Wochenwettbewerbe, die Kasse und die Stats von wem auch immer. Diese Seite ist die vollständige Liste, erzeugt aus den Befehlen, die der Bot tatsächlich registriert — sie ist also nie veraltet.',
    facts: [
      { strong: 'Privat', rest: 'Antworten, die nur du siehst, mit einem Share-Button' },
      { strong: 'Deine Sprache', rest: 'die, auf die dein Discord eingestellt ist' },
      { strong: 'Nur lesend', rest: 'außer /coffer add und remove' },
    ],
    footnote:
      'Den Bot überhaupt einzurichten ist Sache der [Discord-Anleitung](/guide/discord). Diese Seite handelt davon, ihn zu benutzen.',

    using: {
      title: 'So funktioniert ein Befehl',
      body: [
        'Tipp `/` in einem beliebigen Kanal, den der Bot sehen kann, und wähl einen Anvil-Befehl aus der Liste. Discord zeigt dann seine Optionen als Felder zum Ausfüllen: drück Tab oder klick auf eine, um sie hinzuzufügen. Optionen in spitzen Klammern, `<angle brackets>`, sind unten Pflicht; Optionen in eckigen Klammern, `[square brackets]`, sind optional, und du kannst sie weglassen.',
        'Jede Antwort ist **privat**: nur du siehst sie, also stört es niemanden, wenn du zehnmal am Tag aufs Board schaust. Wenn es sich lohnt, es dem Kanal zu zeigen, drück **Share to channel** unter der Antwort. Die geteilte Kopie wird in dem Moment neu erstellt — ein später geteilter Stand ist also der Stand von dann.',
      ],
      rows: [
        { term: 'Pflicht', body: '`<amount>` — Discord schickt den Befehl erst ab, wenn das ausgefüllt ist.' },
        { term: 'Optional', body: '`[member]` — lass es weg, und der Befehl antwortet über dich, dein Team oder den ganzen Clan.' },
        { term: 'Eine Liste', body: 'wähl einen der Werte, die Discord anbietet; eigene kannst du nicht eintippen.' },
        { term: 'Tippen zum Suchen', body: 'fang an zu tippen und wähl aus den Vorschlägen, etwa Bossnamen oder deine eigenen Accounts.' },
        { term: 'Ein Mitglied', body: 'wähl jemanden aus dem Server, genau wie bei einer @-Erwähnung.' },
      ],
      note: {
        tag: 'Befehle funktionieren nur im Server deines Clans',
        body: 'Jede Antwort betrifft einen Clan, und eine DM hat keinen Clan, über den sie antworten könnte. Deshalb erscheinen die Befehle nicht in DMs.',
      },
    },

    bingo: {
      title: 'Board-Befehle: /bingo',
      intro:
        '`/bingo` dreht sich um ein Board. Wenn mehrere Boards laufen, listen **board** und **leaderboard** sie alle auf; der Rest antwortet über das Board, das gerade läuft, sonst das nächste, das startet, sonst das, das gerade geendet hat.',
    },

    clan: {
      title: 'Clan-Befehle',
      intro:
        'Diese antworten über den Clan statt über ein Board, funktionieren also, ob gerade ein Bingo läuft oder nicht: die Wochenwettbewerbe, Effizienz, die Kasse, die Stats von jedem und die Einrichtungsanleitungen.',
    },

    options: {
      title: 'Optionen, die dir überall begegnen',
      intro: 'Ein paar Optionen bedeuten bei jedem Befehl, der sie hat, dasselbe:',
      rows: [
        {
          term: '`member`',
          body: 'jemand anderes im Server. Lass es weg, um nach dir selbst zu fragen. Es findet den Anvil-Account der Person über den Discord-Login, den sie auf der Seite benutzt hat — funktioniert also nur bei Mitgliedern, die sich einmal bei Anvil angemeldet haben.',
        },
        {
          term: '`account`',
          body: 'welcher der OSRS-Accounts dieser Person, für Leute mit Alts. Tippen zum Auswählen; lass es weg für den Main.',
        },
        {
          term: '`page`',
          body: 'ein Boss oder eine Aktivität, per Suche getippt: `Zulrah`, `Theatre of Blood`, `Tempoross`. Lass es weg für die Gesamtansicht.',
        },
        {
          term: '`language`',
          body: 'antwortet dieses eine Mal in einer anderen Sprache. Standardmäßig bekommst du die Sprache, auf die dein Discord eingestellt ist, oder die vom Clan gewählte Bot-Sprache.',
        },
        {
          term: '`amount`',
          body: 'gp auf die bequeme Art: `5m`, `2.5b`, `500k` oder eine einfache Zahl wie `2,500,000`.',
        },
      ],
    },

    who: {
      title: 'Wer was nutzen darf',
      body: [
        'Jeder im Server kann jeden nur lesenden Befehl ausführen. Was du siehst, ist das, was ein Mitglied sehen würde: ein Board, dessen Felder noch nicht aufgedeckt sind, bleibt auch in Discord verborgen, selbst für das Team.',
        'Befehle, die über **dich** antworten (`/bingo me`, `/stats` ohne member), müssen wissen, welcher Anvil-Account deiner ist. Sie finden ihn über den Discord-Login, den du auf der Seite benutzt hast — melde dich also einmal mit Discord bei Anvil an, und ab dann funktionieren sie.',
        '`/stats` funktioniert für **jeden Spieler** und **überall**: auf dem Server deines Clans, in einer DM mit dem Bot oder in einem anderen Server oder einer anderen DM, sobald du Anvil zu deinem eigenen Discord-Konto hinzugefügt hast. Bei Spielern, die Anvil nicht verfolgt, siehst du Level und Boss-Kills aus den offiziellen Hiscores. Alle anderen Befehle brauchen den Server deines Clans.',
      ],
      rows: [
        { term: 'Alle', body: 'jeder Befehl außer `/coffer add` und `/coffer remove`.' },
        {
          term: 'Kassenwarte, Admins, Besitzer',
          body: '`/coffer add` und `/coffer remove`. Geprüft wird deine Rolle **auf der Anvil-Seite**, nie deine Discord-Rolle, denn ein Rang in einem Chatserver hat noch nie Verfügungsgewalt über das Geld des Clans bedeutet.',
        },
      ],
    },

    trouble: {
      title: 'Wenn ein Befehl nicht funktioniert',
      intro: 'Die üblichen Ursachen, ungefähr in der Reihenfolge, in der sie auftreten:',
      rows: [
        {
          term: 'Keine Anvil-Befehle in der Liste',
          body: 'der Bot wurde ohne seine Befehle eingeladen — das ist eine eigene Berechtigung, und ältere Einladungslinks haben nur eine davon verlangt. Ein Admin führt **Invite / re-invite the bot** erneut aus, unter Admin → Settings → Discord → **Connection**. Dabei wird der Bot nicht gekickt und nichts zurückgesetzt. Neu hinzugefügte Befehle können bis zu einer Stunde brauchen, bis sie erscheinen.',
        },
        {
          term: '„The application did not respond“',
          body: 'Anvil war kurz nicht erreichbar, meist mitten in einem Update. Führ den Befehl ein paar Sekunden später noch einmal aus.',
        },
        {
          term: '„Nicht auf diesem Brett“ über dich selbst',
          body: 'entweder bist du diesem Board nicht beigetreten, oder Anvil kann dein Discord nicht deinem Account zuordnen. Melde dich mit diesem Discord-Konto auf der Seite an und prüf dein Profil.',
        },
        {
          term: 'Die Stats eines Mitglieds kommen leer zurück',
          body: 'Collection Log, Bestzeiten und Glück kommen aus dem Anvil-Plugin und bleiben leer, bis die Person es benutzt. Level und Boss-Kills kommen aus den offiziellen Hiscores und funktionieren für alle, die dort gelistet sind.',
        },
        {
          term: '`/coffer add` sagt, du darfst nicht',
          body: 'deine Rolle auf der Anvil-Seite ist nicht Kassenwart, Admin oder Besitzer, oder dieses Discord ist nicht das Konto, mit dem du dich auf der Seite anmeldest.',
        },
      ],
    },

    labels: {
      options: 'Optionen',
      noOptions: 'Keine Optionen — einfach ausführen.',
      example: 'Beispiel',
      examples: 'Beispiele',
      required: 'Pflicht',
      optional: 'optional',
      choices: 'Auswahl',
      range: 'von {min} bis {max}',
      kinds: {
        text: 'Text',
        number: 'Zahl',
        member: 'ein Mitglied',
        choice: 'aus einer Liste wählen',
        search: 'tippen zum Suchen',
        yesno: 'ja oder nein',
        file: 'ein Bild',
      },
    },

    examples: {
      'bingo board': {
        examples: ['/bingo board'],
        tip: 'Das Board, das gerade läuft. Bis das Board aufgedeckt ist, bleiben die Feldnamen auch hier verborgen.',
      },
      'bingo leaderboard': {
        examples: ['/bingo leaderboard'],
        tip: 'Der Teamstand, mit Punkten oder Feldern, je nachdem, wie das Board wertet.',
      },
      'bingo rules': {
        examples: ['/bingo rules'],
        tip: 'Wie dieses Board wertet (direkt aus dem Event gelesen, also immer korrekt), danach die Hausregeln deines Clans.',
      },
      'bingo apply': {
        examples: ['/bingo apply'],
        tip: 'Wie du reinkommst: Anmeldungen, die Gebühr, und wo deine eigene Anmeldung steht.',
      },
      'bingo next': {
        examples: ['/bingo next'],
        tip: 'Was als Nächstes kommt: ein Feld wird aufgedeckt, eine Mission oder eine Deadline.',
      },
      'bingo me': {
        examples: ['/bingo me'],
        tip: 'Dein Team, deine Platzierung und die Felder, die dir gutgeschrieben wurden.',
      },
      'bingo help': {
        examples: ['/bingo help'],
        tip: 'Eine kurze Liste dessen, worauf der Bot antwortet, direkt in Discord.',
      },
      'bingo team': {
        examples: ['/bingo team', '/bingo team name:Iron Wolves'],
        tip: 'Die Karte eines Teams: Punktzahl, Aufstellung und letzte Felder. Lass den Namen weg für dein eigenes Team.',
      },
      events: {
        examples: ['/events', '/events event:SOTW: Woodcutting'],
        tip: 'Alles, was dein Clan gerade laufen hat, Boards wie Wochenwettbewerbe. Laufen mehrere, bekommst du ein Menü; wähl eines aus und wechsle dann mit den Buttons zwischen Rangliste, Board, Regeln und deinem eigenen Fortschritt.',
      },
      sotw: {
        examples: ['/sotw', '/sotw language:Deutsch'],
        tip: 'Jeder aktive Skill of the Week, die Spitze von jedem, und wo du stehst.',
      },
      botw: {
        examples: ['/botw'],
        tip: 'Jeder aktive Boss of the Week und sein Live-Stand.',
      },
      eff: {
        examples: ['/eff', '/eff metric:Hours bossed'],
        tip: 'Die Effizienz-Rangliste des Clans und dein Platz darin. Standardmäßig Spielstunden; wähl Bossstunden fürs Bossing.',
      },
      thanks: {
        examples: ['/thanks who:Iron Kev reason:taught 3 of us ToB tonight'],
        tip: 'Gibt der Person Clanpunkte, im Kanal gepostet. Ein paar Danke pro Woche, dieselbe Person einmal pro Woche, nie dir selbst oder deinen eigenen anderen Charakteren.',
      },
      split: {
        examples: ['/split item:Twisted bow value:1.2b with:Iron Kev with2:Tidecaller'],
        tip: 'Für einen Drop, den das Plugin nicht erfasst hat. Jede genannte Person drückt Got my split, und nur bestätigte Anteile zählen für Ränge. Häng im Feld image einen Screenshot des Drops an: Dann zählt er, sobald jede Person bestätigt; ohne Screenshot prüft ihn zusätzlich ein Clan-Moderator.',
      },
      'coffer balance': {
        examples: ['/coffer balance'],
        tip: 'Der Kontostand der Kasse, die größten Spender und die letzten Bewegungen.',
      },
      'coffer add': {
        examples: ['/coffer add amount:5m', '/coffer add amount:250k note:Raffle proceeds'],
        tip: 'Nur für Kassenwarte, Admins und Besitzer. Erfasst eingehendes Gold; es wird außerdem im Kassen-Feed-Kanal gepostet.',
      },
      'coffer remove': {
        examples: ['/coffer remove amount:20m note:SOTW prize'],
        tip: 'Nur für Kassenwarte, Admins und Besitzer. Bringt die Kasse nie unter null; erfasse das auf der Kassenseite, wenn du es wirklich so meinst.',
      },
      'stats profile': {
        examples: ['/stats profile', '/stats profile player:Zezima'],
        tip: 'Ein Account auf einen Blick: Kampf- und Gesamtlevel, Spielstunden und Bossstunden, Einträge im Collection Log und persönliche Bestzeiten.',
      },
      'stats levels': {
        examples: ['/stats levels', '/stats levels player:My Iron'],
        tip: 'Level und XP jedes Skills.',
      },
      'stats efficiency': {
        examples: ['/stats efficiency'],
        tip: 'Spielstunden und Bossstunden, und aus welchen Skills und Bossen sie stammen.',
      },
      'stats clog': {
        examples: ['/stats clog', '/stats clog page:Zulrah'],
        tip: 'Fortschritt im Collection Log insgesamt, oder die Seite eines Bosses.',
      },
      'stats pbs': {
        examples: ['/stats pbs', '/stats pbs page:Theatre of Blood mode:Hard size:3'],
        tip: 'Persönliche Bestzeiten. Raids speichern eine Zeit pro Modus und Teamgröße, nimm also `mode` und `size`, um den Run zu finden, den du meinst.',
      },
      'stats luck': {
        examples: ['/stats luck', '/stats luck player:Zezima'],
        tip: 'Wie viel Glück der Account bei den Drops hatte, die Anvil verfolgt.',
      },
      'stats collectors': {
        examples: ['/stats collectors'],
        tip: 'Die größten Collection Logs des Clans.',
      },
      'stats luckboard': {
        examples: ['/stats luckboard'],
        tip: 'Die Clanmitglieder mit dem meisten Pech und dem meisten Glück.',
      },
      setup: {
        examples: ['/setup topic:Plugin setup', '/setup topic:Plugin setup step:5'],
        tip: 'Eine Einrichtungsanleitung direkt in Discord: die Liste der Schritte, oder ein einzelner Schritt mit einem Link direkt dorthin auf der Seite.',
      },
      guide: {
        examples: ['/guide guide:ToB 4-man gear'],
        tip: 'Eine der Spielanleitungen des Clans (Raids, Bossing, Money Making…): tippe den Namen an und wähle sie aus der Liste.',
      },
    },
  },

  tiles: {
    metaTitle: 'Feldregeln und Grenzen — Anvil',
    metaDescription:
      'Was jede Art von Bingo-Feld von dir braucht (Spieleinstellungen, das RuneLite-Plugin, ein synchronisiertes Collection Log, ein Hiscores-Rang) und wo die Grenzen dessen liegen, was es erfassen kann.',
    eyebrow: 'Anvil · für Spieler',
    title: 'Feldregeln und Grenzen',
    dek: 'Jedes Feld zeigt, was es von dir braucht und was es nicht kann. Diese Seite erklärt jede Zeile; die **Why?**-Links auf einem Feld führen hierher.',
    needs: 'Braucht',
    limit: 'Gut zu wissen',
    checked: 'Das Feld prüft das für dich',
    englishOnly: 'Die Regeln unten sind vorerst auf Englisch, damit sie immer genau dem entsprechen, was die Seite tatsächlich tut.',
  },
  // /guide/creators — die Anleitung für Hosts eines Creator-Space.
  creators: {
    metaTitle: 'Ein OSRS-Bingo für deine Zuschauer veranstalten — Anvil',
    metaDescription:
      'Veranstalte ein Old-School-RuneScape-Bingo oder Tile-Rennen für deinen Stream, ganz ohne Clan: Space erstellen, einen Link teilen, wählen, wer mitmachen darf (Twitch, Kick, YouTube oder Discord), und das Board per OBS in den Stream bringen.',
    eyebrow: 'Für Streamer und Creator',
    title: 'Events für deine Zuschauer veranstalten',
    dek: 'Mit einem Creator-Space veranstaltest du ein Bingo für deinen Stream. Du brauchst keinen Clan im Spiel. Du erstellst ein Event, teilst einen Link, und deine Zuschauer machen mit.',
    facts: [
      { strong: 'Kein Clan', rest: 'nötig' },
      { strong: 'Kostenlos', rest: 'zum Start' },
      { strong: 'Ein Link', rest: 'für deinen Chat' },
    ],

    what: {
      title: 'Was ein Creator-Space ist',
      body: [
        'Es ist deine eigene Seite auf Anvil, unter `{apex}/c/dein-name`. Dort veranstaltest du Events für deine Zuschauer.',
        'Es ist kein Clan. Es gibt keine Clan-Liste, keine Ränge und keine wöchentlichen Wettbewerbe. Wer bei deinem Event mitmacht, spielt dieses Event. Mehr nicht.',
        'Zuschauer melden sich mit Discord an, fügen ihren RuneScape-Charakter hinzu und drücken **Join**. Das Anvil-RuneLite-Plugin zählt ihre Drops dann von selbst.',
      ],
    },

    create: {
      title: 'Deinen Space erstellen',
      body: [
        'Geh zu [{apex}/host](/host) und melde dich mit Discord an.',
        'Gib deinem Space einen Namen. Dein Kanalname ist eine gute Wahl. Dein Link entsteht aus dem Namen. Drück **change link**, wenn du einen anderen willst.',
        'Drück **Create my space**. Du bekommst einen Space pro Discord-Account.',
      ],
    },

    first: {
      title: 'Dein erstes Event erstellen',
      body: [
        'Gleich nach dem Erstellen deines Space landest du bei **Create your first event**. Später nimmst du **+ New event** oben bei **Your events**.',
        '**Name.** Das sehen deine Zuschauer.',
        '**What kind?** Wähle eine Karte. **Team bingo** ist ein 5×5-Raster, und Anvil teilt die Spieler für dich in Teams auf. **Solo bingo** ist dasselbe Raster, jeder für sich. **Team race** sind Aufgaben der Reihe nach: Das Team, das am weitesten ist, gewinnt.',
        '**Ready-made tiles** gibt dir eine Mischung aus leichten bis schweren Aufgaben, die du später ändern kannst. **Blank, I’ll write my own** startet leer.',
        '**Who can join?** Lass es auf **Anyone**, oder wähle, wer mitmachen darf. Siehe Schritt 5.',
        '**When?** Wähle Start- und Enddatum. Oder lass es leer und starte das Event selbst, wenn du bereit bist.',
        'Drück **Create event**. Drück dann **Copy invite link**.',
      ],
    },

    share: {
      title: 'Den Link teilen',
      body: [
        'Füge den Einladungslink in deinen Stream-Chat, dein Discord oder deine Social Media ein. Mehr brauchen deine Zuschauer nicht.',
        'Du kannst ihn jederzeit erneut kopieren: **Your events** → **Copy invite link** neben dem Event.',
        'Soll der Bot im Chat auf `!join` mit dem Link antworten? Siehe Schritt 9.',
      ],
    },

    who: {
      title: 'Wählen, wer mitmachen darf',
      body: [
        'Jedes Event startet offen für **Anyone**. Um es für deine Community zu reservieren, öffne die **Settings** des Events → **Viewers** → **Who can join?** und wähle eine oder mehrere Optionen. Dieselben Optionen gibt es auf dem Bildschirm fürs erste Event.',
        'Wenn du mehr als eine wählst, **reicht eine davon**. Ein Follower ODER ein Server-Booster kommt rein.',
      ],
      intro: 'Jede Option, und was ein Zuschauer tun muss:',
      rows: [
        {
          term: 'Anyone',
          body: 'Jeder mit dem Link macht sofort mit.',
        },
        {
          term: 'Twitch followers',
          body: 'Der Zuschauer drückt auf der Event-Seite **Link Twitch** und meldet sich bei Twitch an. Anvil prüft, ob er dir folgt.',
        },
        {
          term: 'Twitch subs',
          body: 'Wie bei Followern, aber er muss abonniert haben. Wähle die niedrigste Stufe: **Tier 1 or higher**, **Tier 2 or higher** oder **Tier 3**. Prime-Subs zählen als Tier 1. Dein Kanal muss Twitch-Affiliate oder -Partner sein.',
        },
        {
          term: 'Kick followers',
          body: 'Kick verrät Apps nicht, wer dir folgt. Deshalb zählt Anvil Leute, die dir folgen, _nachdem_ du Kick verbunden hast. Vorher gefolgt? Dann entfolgt der Zuschauer und folgt neu. Ist dein Kick-Chat nur für Follower? Schalte im Kasten **Kick channel** die Option **My Kick chat is followers-only** ein. Dann zählt ein Zuschauer, der seinen Anvil-Code in deinen Chat tippt, als Follower.',
        },
        {
          term: 'Kick subs',
          body: 'Subs, die Anvil nach dem Verbinden von Kick gesehen hat, zählen von selbst. Alle anderen drücken **Get Kick code** und tippen den Code (er sieht so aus: `ANVIL-7F3K9Q`) in deinen Kick-Chat, und Anvil sieht ihr Sub-Badge. Kick hat keine Sub-Stufen.',
        },
        {
          term: 'YouTube subscribers',
          body: 'Der Zuschauer drückt **Check my YouTube subscription** und meldet sich bei Google an. Seine Abos müssen auf YouTube öffentlich sein.',
        },
        {
          term: 'YouTube members',
          body: 'Der Zuschauer tippt seinen Anvil-Code in deinen YouTube-Livechat. Mitglieder können also nur beitreten, **während du live bist**.',
        },
        {
          term: 'Discord role',
          body: 'Leute mit einer Rolle, die du auf deinem Discord-Server auswählst (bis zu 5 Rollen). Verbinde zuerst deinen Server: **Discord (optional)** im Menü.',
        },
        {
          term: 'Server boosters',
          body: 'Leute, die deinen Discord-Server boosten. Dafür muss dein Server ebenfalls verbunden sein.',
        },
      ],
      note: {
        tag: 'Gut zu wissen',
        body: 'Verbinde zuerst deinen Kanal (Schritt 7), sonst bleiben die Optionen für Twitch, Kick und YouTube ausgegraut. Ein Twitch-, Kick- oder YouTube-Account bringt nur einen Spieler in jedes Event. Dein Staff und Leute, die du namentlich einlädst, überspringen die Prüfungen.',
      },
    },

    approve: {
      title: 'Zu jedem Spieler Ja sagen (optional)',
      body: [
        'Du willst auswählen, wer spielt? Öffne die **Settings** des Events → **Viewers** → **Who can enter** und wähle **Ask me about everyone**. Drück **Save changes**.',
        'Jetzt drücken Zuschauer **Ask to join** statt **Join**. Sie müssen vorher trotzdem deine **Who can join?**-Optionen erfüllen.',
        'Ihre Anfragen erscheinen bei **Your events** als **N waiting for you**. Klick darauf, oder öffne den Tab **Sign-ups** des Events. Die Liste oben heißt **Waiting for your yes**. Nimm jede an oder lehne sie ab.',
      ],
    },

    channels: {
      title: 'Deinen Twitch-, Kick- oder YouTube-Kanal verbinden',
      body: [
        'Öffne **Settings** im Menü. Drück im Kasten **Twitch channel**, **YouTube channel** oder **Kick channel** auf **Connect Twitch**, **Connect YouTube** oder **Connect Kick** und melde dich als dein Kanal an.',
        'Jeder verbundene Kanal erscheint auf deiner Seite als **verified**-Link. Du kannst keinen Link von Hand eintippen: Durch die Anmeldung weiß Anvil, dass der Kanal dir gehört.',
        'Ein Kanal kann nur mit einer Stelle auf Anvil verbunden sein. Ist er schon bei einem anderen Space oder Clan von dir, fragt Anvil, ob du ihn verschieben willst.',
      ],
    },

    overlay: {
      title: 'Das Board in den Stream bringen (OBS)',
      body: [
        'Drück bei **Your events** neben dem Event **Stream overlay**, dann **Make overlay links**.',
        'Du bekommst drei Links. **Standings**: die besten Teams und wie weit sie sind. **Feed**: die neuesten Drops und fertigen Felder. **Board**: das Board, mit markierten fertigen Feldern.',
        'Wähle vor dem Kopieren eine **Text size** (S, M, L oder XL). Drück dann **Copy** neben dem gewünschten Link.',
      ],
      stepsTitle: 'In OBS hinzufügen',
      steps: [
        'Drück in OBS unter **Sources** auf **+** und wähle **Browser**.',
        'Füge den Link bei **URL** ein.',
        'Stell eine Größe ein, zum Beispiel 800 × 600. Lass **Custom CSS** leer.',
        'Drück **OK**. Es aktualisiert sich alle paar Sekunden von selbst.',
      ],
      tipsTag: 'Gut zu wissen',
      tips: [
        'Häng `&limit=10`, `&title=0` oder `&align=right` ans Ende eines Links, um ihn anzupassen.',
        'Das Overlay zeigt, was deine öffentliche Event-Seite zeigt. Versteckte Standings und versteckte Felder bleiben auch im Stream versteckt.',
        '**Reset link** erzeugt neue Links und stoppt die alten. Nutze es, falls ein Link durchsickert. Du musst die neuen Links dann erneut in OBS einfügen.',
        'Ein kleines „Anvil“-Zeichen sitzt in der Ecke. Im Gold-Tarif kannst du es unter **Settings** → **Anvil mark on your overlay** ausblenden.',
      ],
    },

    chatjoin: {
      title: '!join in deinem Chat',
      body: [
        'Öffne **Settings** → **!join in Twitch chat** und schalte es ein.',
        'Wenn ein Zuschauer `!join` tippt, antwortet der Anvil-Bot (Anvil_OSRS) mit dem Link zu deinem offenen Event. Er antwortet höchstens alle 30 Sekunden einmal, egal wie viele es tippen.',
        'Er antwortet nur in einem Kanal, den du in Schritt 7 verbunden hast. Für Kick schaltest du im Kasten **Kick channel** die Option **!join in Kick chat** ein.',
        'Kein Event offen? Dann sagt er das: „No event is open to join right now — keep an eye on the stream!“',
      ],
      tips: [
        'Blockiert dein Chat Links (Twitchs **Block hyperlinks** oder AutoMod), wird die Antwort des Bots zurückgehalten. Schreib einmal `/vip anvil_osrs` oder `/mod anvil_osrs` in deinen Chat, damit der Link durchkommt.',
        'Du arbeitest gerade an einem Event? **Space settings** im Menü des Events bringt dich zurück zu diesen Schaltern. Genauso **Switch it on in your settings** unter **Who can join?**.',
      ],
    },

    page: {
      title: 'Deine Seite gestalten',
      body: [
        'Deine Seite sehen die Leute unter `{apex}/c/your-name`, zusammen mit deinen Events. Öffne **Settings** → **Your page**. Jeder Teil hat seinen eigenen Speichern-Knopf.',
      ],
      items: [
        '**Bio.** Ein paar Zeilen über dich und deine Streams. Links, die mit `https://` beginnen, sind anklickbar.',
        '**Logo and banner.** Drück **Upload a logo** oder **Upload a banner**. Das Banner liegt quer über dem oberen Rand deiner Seite, also mach es breit (3:1, zum Beispiel 1500 × 500). PNG, JPEG, GIF oder WebP. Beide dürfen animiert sein.',
        '**Panels.** Bis zu 8 Karten unter deinen Events, wie die Panels unter einem Twitch-Kanal. Drück **+ Add a panel** und gib ihm einen Titel und etwas Text. Ein Bild und ein Link sind optional. Mit den Pfeilen änderst du die Reihenfolge.',
        '**Schedule.** Wann du normalerweise live gehst, in deiner eigenen Zeitzone. Besucher sehen jede Zeit in ihrer eigenen Uhrzeit.',
        '**Featured.** Ein Clip, oben auf deiner Seite angeheftet. Wähle eines deiner Stream-Highlights (nächster Schritt) oder füge einen Clip-Link von Twitch, YouTube, Kick oder Medal ein.',
        'Drück **Preview your page**, um sie so zu sehen wie Besucher.',
      ],
      note: {
        tag: 'Die Regeln von Jagex',
        body: 'Alles auf deiner Seite muss den Regeln von Jagex folgen: kein Gold- oder Account-Verkauf, kein Glücksspiel, keine Bots und keine privaten Server. Anvil prüft deine Texte und Links beim Speichern. Blendet das Anvil-Team deine Seite nach einer Meldung aus, steht das in deinen Einstellungen. Frag im Anvil-Discord nach, wenn du denkst, dass es ein Fehler ist.',
      },
    },

    highlights: {
      title: 'Stream-Highlights',
      body: [
        'Ist dein Twitch- oder YouTube-Kanal verbunden, hält Anvil die großen Momente deiner Events fest, während du live bist. Die Schalter findest du unter **Settings** → **Stream highlights**.',
        '**Auto-clip big moments on my stream** ist an, sobald du verbindest. Während du auf Twitch live bist, macht Anvil einen Clip, wenn eines deiner Events startet, wenn ein Team das Board abräumt oder gewinnt und wenn dein eigener Charakter einen seltenen Drop oder ein Pet bekommt. Auf YouTube speichert es stattdessen einen Link zu genau dieser Sekunde deines Streams. Kick hat noch keine Highlights.',
        'Die Clips erscheinen unter **Highlights** auf der Event-Seite und auf deiner Seite. Einen davon kannst du als deinen **Featured**-Clip anheften (Schritt 10).',
        '**Let Anvil feature clips from my events in its own promotion** bleibt aus, bis du es einschaltest. Dann darf Anvil einen Clip auf seinen eigenen Seiten und Social-Media-Kanälen teilen und nennt dich dabei immer.',
        'Deine Spieler können ihre eigenen großen Momente auch clippen. Sie schalten **Clip my stream when I hit a big moment** unter ihrem Twitch-Account in **Settings** → **Connected accounts** ein.',
      ],
    },

    listing: {
      title: 'Auf Anvil gelistet werden',
      body: [
        'Dein Space ist beim Erstellen nicht gelistet. Nur Leute mit deinem Link finden ihn.',
        'Öffne **Settings** → **Advertise on Anvil** und schalte es ein. Dein Space erscheint im Anvil-Clan-Verzeichnis, und deine neuen Events erscheinen auf `{apex}/events`.',
        'Um nur ein Event zu listen, öffne dessen **Settings** → **Viewers** → **List on Anvil**. Es erscheint, solange das Event bevorsteht oder läuft.',
        'Ein Event ohne Termine erscheint unter **Open to join**, markiert mit „Open now · starts when the host starts it“.',
      ],
    },

    plans: {
      title: 'Tarife und Limits',
      body: [
        'Dein Tarif bestimmt, wie viele Spieler gleichzeitig in deinen Events sein können. Events mit überlappenden Terminen teilen sich diese Zahl; Events an verschiedenen Terminen bekommen sie jeweils für sich. Ein Spieler in zwei überlappenden Events zählt doppelt. Alles andere ist in jedem Tarif gleich: das Board, das Plugin-Tracking, das Overlay und Discord.',
        'Deine Tarifkarte findest du bei **Your events**. Zum Vergleich der Tarife siehe [Preise](/pricing#creators). Um zu ändern oder zu kündigen, was du zahlst, geh zu [deiner Abrechnungsseite](/portal).',
      ],
      rows: [
        { term: 'Free', body: 'Bis zu 50 Spieler gleichzeitig über all deine Events hinweg. Ein Event gleichzeitig. Prüfungen für Discord-Rolle und Booster.' },
        { term: 'Bronze', body: 'Bis zu 150 Spieler gleichzeitig über all deine Events hinweg. Prüfungen für Twitch, Kick und YouTube.' },
        { term: 'Silver', body: 'Bis zu 300 Spieler gleichzeitig über all deine Events hinweg. Mehr als ein Event gleichzeitig. `!join` im Chat. Wird in der Liste zuerst gezeigt.' },
        { term: 'Gold', body: 'Bis zu 1.000 Spieler gleichzeitig über all deine Events hinweg. Das Anvil-Zeichen im Overlay ausblenden.' },
        { term: 'Partner', body: 'Keine Spielergrenze. Wird direkt mit Anvil eingerichtet — melde dich bei uns.' },
      ],
      note: {
        tag: 'Deine Tarifkarte',
        body: 'Deine Tarifkarte zeigt, wie nah du an den Zahlen deines Tarifs bist und welche Stufe dir mehr Platz gibt.',
      },
    },

    faq: {
      title: 'Fragen',
      intro: 'Die, die Streamer am häufigsten stellen:',
      rows: [
        {
          term: 'Brauchen meine Zuschauer einen Clan?',
          body: 'Nein. Sie brauchen einen Discord-Account und einen OSRS-Charakter. Schick ihnen die [Zuschauer-Anleitung]({joiningGuide}).',
        },
        {
          term: 'Brauchen sie das RuneLite-Plugin?',
          body: 'Für Drops und Kills ja. Das Plugin schickt sie von selbst ein. Einige Felder lesen stattdessen die Hiscores.',
        },
        {
          term: 'Ein Zuschauer sagt „The host’s Twitch connection isn’t working“.',
          body: 'Twitch akzeptiert deine Verbindung nicht mehr. Öffne **Settings** und drück **Reconnect Twitch**. Dasselbe gilt für Kick und YouTube.',
        },
        {
          term: 'Kann mir jemand anderes beim Veranstalten helfen?',
          body: 'Ja. Öffne **Players** → **Staff & roles**, füge die Person hinzu und wähle, was sie jeweils darf.',
        },
        {
          term: 'Ich führe auch einen Clan im Spiel.',
          body: 'Dann brauchst du vielleicht keinen Space. Ein öffentlicher Clan kann stattdessen **Streaming** einschalten. Siehe [Streaming für Clans]({streamingGuide}).',
        },
        {
          term: 'Kann ich einen zweiten Space erstellen?',
          body: 'Vorerst ein Space pro Discord-Account. Melde dich bei uns, wenn du einen weiteren brauchst.',
        },
        {
          term: 'Wo sind die Einstellungen meines Space?',
          body: 'Drück **Settings** im Menü. Aus einem Event heraus drückst du **Space settings** im Menü des Events.',
        },
        {
          term: 'Was macht der **Report**-Knopf auf meiner Seite?',
          body: 'Jeder, der angemeldet ist, kann deine Seite, ein Panel, ein Event oder ein Highlight beim Anvil-Team melden. Meldungen sieht nur das Team. Blendet das Team deine Bio, Panels, deinen Zeitplan oder Featured-Clip aus, steht das in deinen Einstellungen.',
        },
      ],
    },
  },

  // /guide/joining-a-streamer-event — für Zuschauer, die auf den Link eines Streamers geklickt haben.
  joiningStream: {
    metaTitle: 'Beim OSRS-Bingo eines Streamers mitmachen — Anvil',
    metaDescription:
      'Link von einem Streamer bekommen? Mit Discord anmelden, OSRS-Charakter hinzufügen, Join drücken. Was du bei Events nur für Follower oder Subs auf Twitch, Kick oder YouTube tun musst, und wie deine Drops zählen.',
    eyebrow: 'Für Zuschauer',
    title: 'Beim Event eines Streamers mitmachen',
    dek: 'Ein Streamer hat einen Link geteilt. So kommst du aufs Board. Du brauchst keinen Clan.',
    facts: [
      { strong: '~2 Min.', rest: 'zum Beitreten' },
      { strong: 'Kein Clan', rest: 'nötig' },
    ],

    join: {
      title: 'In vier Schritten beitreten',
      body: [
        '**Öffne den Link**, den der Streamer geteilt hat. Oder tippe `!join` in seinem Chat, dann postet der Bot ihn.',
        '**Melde dich mit Discord an.** Das ist dein Anvil-Account. Du musst nichts ausfüllen.',
        '**Füge deinen Charakter hinzu.** Drück **Add my character** und tippe deinen RuneScape-Namen. Steht dort **Prove it’s mine**, folge den Schritten in deinem Profil. Die [Plugin-Anleitung]({pluginGuide}) zeigt, wie.',
        '**Drück Join.** Wähle deinen Charakter, falls du mehrere hast. Du siehst **You’re in!**, wenn es geklappt hat.',
      ],
    },

    gated: {
      title: 'Events für Follower oder Subs',
      body: [
        'Manche Events sind nur für die Community des Streamers. Die Join-Karte sagt, für wen, zum Beispiel „Open to followers of somename on Twitch“.',
        'Drück trotzdem **Join**. Wirst du noch nicht reingelassen, listet die Karte, was zu tun ist. Erledige eins davon und drück dann erneut **Join**.',
      ],
      intro: 'Was du bei jeder Art tun musst:',
      rows: [
        {
          term: 'Twitch follow or sub',
          body: 'Drück **Link Twitch** und melde dich bei Twitch an. Anvil fragt nach keinen Berechtigungen. Drück dann erneut **Join**.',
        },
        {
          term: 'Kick follow or sub',
          body: 'Drück **Get Kick code**. Tippe den Code (wie `ANVIL-7F3K9Q`) innerhalb von 10 Minuten im Kick-Chat des Streamers. Jeder Code funktioniert einmal. Drück dann erneut **Join**.',
        },
        {
          term: 'YouTube subscriber',
          body: 'Drück **Check my YouTube subscription** und melde dich bei Google an. Wähle den Account, mit dem du schaust. Deine Abos müssen in den YouTube-Datenschutzeinstellungen öffentlich sein.',
        },
        {
          term: 'YouTube member',
          body: 'Drück **Link my YouTube account**, tippe dann deinen Code im YouTube-Livechat und drück **check the chat**. Das klappt nur, während der Streamer live ist.',
        },
        {
          term: 'Discord role or booster',
          body: 'Tritt dem Discord-Server des Streamers bei und hol dir die Rolle (oder boost ihn). Anvil prüft das mit dem Discord-Account, mit dem du angemeldet bist.',
        },
      ],
      note: {
        tag: 'Bestätigung',
        body: 'Manche Streamer sagen zu jedem Spieler Ja. Dann steht auf dem Button **Ask to join**, und du siehst **Waiting for the host**, bis er antwortet.',
      },
    },

    plugin: {
      title: 'Das Anvil-Plugin installieren',
      body: [
        'Deine Drops und Kills zählen über das Anvil-Plugin für RuneLite. Installiere es aus dem Plugin Hub und melde dich im Seitenpanel mit Discord an.',
        'Die [Plugin-Anleitung]({pluginGuide}) führt dich in etwa drei Minuten durch.',
      ],
    },

    play: {
      title: 'Spielen',
      body: [
        'Das war’s. Spiel ganz normal. Wenn du einen Drop oder Kill bekommst, den das Board braucht, schickt das Plugin ihn von selbst ein.',
        'Öffne den Event-Link jederzeit, um das Board und die Standings zu sehen. Du spielst nur dieses eine Event: Du trittst keinem Clan bei.',
      ],
    },

    accounts: {
      title: 'Deine verbundenen Accounts',
      body: [
        'Die Twitch-, YouTube- und Kick-Accounts, die du verknüpft hast, findest du unter [Settings → Connected accounts](/settings/account#streaming). Dort kannst du sie auch vor dem Beitreten verknüpfen.',
        'Du kannst jederzeit eine Verknüpfung lösen. Events, denen du schon beigetreten bist, behalten dich. Bei einem beschränkten Event, dem du später beitrittst, musst du erneut verknüpfen.',
        'Verknüpfte Twitch-, YouTube- und Kick-Accounts erscheinen auf deinem Profil mit einem Verifiziert-Haken: Du hast bewiesen, dass sie dir gehören. Schalte **Show on my profile** aus, um einen zu verbergen. Ein Medal-Link ist anders. Den fügst du selbst ein, deshalb hat er keinen Haken.',
        'Streamst du selbst auf Twitch? Schalte **Clip my stream when I hit a big moment** unter deinem Twitch-Account ein. Während du in einem Streamer-Event live bist, clippt Anvil deine seltenen Drops, Pets und fertigen Felder.',
      ],
    },

    faq: {
      title: 'Fragen',
      intro: 'Wenn etwas Nein sagt:',
      rows: [
        {
          term: '„This event is full“',
          body: 'Es ist kein Platz mehr für weitere Spieler. Nur der Streamer kann Platz schaffen — sag ihm Bescheid.',
        },
        {
          term: 'Ich bin Sub, komme aber nicht rein.',
          body: 'Prüfe, ob du denselben Account verknüpft hast, mit dem du abonniert hast. Bei Twitch schau auf der Join-Karte bei **Your Twitch**. Bei Kick tippe einen frischen Code in den Chat: Anvil liest das Sub-Badge an dieser Nachricht. Bei YouTube mach deine Abos öffentlich und prüfe erneut.',
        },
        {
          term: 'Ich bin auf Kick gefolgt, aber es sagt, ich nicht.',
          body: 'Anvil sieht nur Follows, die nach dem Verbinden von Kick durch den Streamer entstanden sind. Entfolge und folge neu, dann drück **Join**.',
        },
        {
          term: '„That Twitch account was already used to join this event“',
          body: 'Ein Twitch-Account (oder Kick, oder YouTube) bringt einen Spieler rein. Jemand anderes ist damit schon beigetreten.',
        },
        {
          term: '„Twitch didn’t answer just now“',
          body: 'Bei Twitch, Kick, YouTube oder Discord gab es einen Aussetzer. Warte eine Minute und drück erneut **Join**.',
        },
        {
          term: '„The host’s … connection isn’t working“',
          body: 'Das liegt am Streamer. Sag ihm, er soll seinen Kanal auf Anvil neu verbinden.',
        },
        {
          term: 'Meine Drops erscheinen nicht.',
          body: 'Prüfe, ob das Plugin installiert und angemeldet ist und ob du mit dem Charakter beigetreten bist, den du spielst. Siehe die [Plugin-Anleitung]({pluginGuide}).',
        },
        {
          term: 'Wo finde ich mehr Events wie dieses?',
          body: '[Die Events-Seite](/events) listet Events, bei denen jeder mitmachen kann, auch Streamer-Events, die gerade offen sind.',
        },
        {
          term: 'Etwas auf der Seite eines Streamers verstößt gegen die Regeln.',
          body: 'Drück **Report** auf der Seite, dem Event oder dem Highlight. Wähle, was nicht stimmt, und drück **Send**. Es geht nur an das Anvil-Team. Der Streamer erfährt nie, wer es gemeldet hat.',
        },
      ],
    },
  },

  // /guide/streaming-for-clans — ein öffentlicher Clan schaltet Streaming ein.
  streamingClans: {
    metaTitle: 'Die Events deines Clans streamen — Anvil',
    metaDescription:
      'Lass die Zuschauer deines Streams bei einem Event deines Clans mitspielen, ohne dem Clan beizutreten: Streaming einschalten, ein Event für Zuschauer öffnen und wählen, welche Zuschauer reinkommen.',
    eyebrow: 'Für Clans, die streamen',
    title: 'Streaming für Clans',
    dek: 'Dein Clan streamt seine Events? Lass Zuschauer bei einem Event mitspielen, ohne deinem Clan beizutreten.',

    on: {
      title: 'Streaming einschalten',
      body: [
        'Geh zu Admin → **Settings** → **Profile** und schalte **Streaming** ein.',
        'Ist es an, verbinde direkt darunter deinen Twitch-, YouTube- oder Kick-Kanal.',
      ],
    },

    event: {
      title: 'Ein Event für Zuschauer öffnen',
      body: [
        'Jedes Event bleibt **Members only**, bis du etwas anderes sagst. So war es auch vorher.',
        'Öffne die **Settings** des Events → **Entry & co-hosts** → **Who can join?** und wähle **Members and viewers**. Wähle dann **Which viewers?**: jeder, oder Follower, Subs, eine Discord-Rolle und so weiter. Drück **Save**.',
        'Diese Prüfungen gelten nur für Zuschauer. Deine Clan-Mitglieder kommen wie bisher immer rein.',
      ],
    },

    viewers: {
      title: 'Was Zuschauer sind',
      body: [
        'Ein Zuschauer, der beitritt, ist ein **Event-Spieler**. Er spielt nur dieses eine Event.',
        'Er ist weder Clanmitglied noch Gast. Er landet nie auf deiner Clanliste und bekommt keinen Rang.',
        'Alle, die so beigetreten sind, siehst du unter **Manage members** → **Past viewers**.',
        'Ein Stammzuschauer, den du behalten willst? **Make guest** in seiner Zeile macht ihn zum Clan-Gast, sodass er jedem deiner Events beitreten kann, die für Gäste offen sind, nicht nur diesem. **Make a guest a viewer again** macht einen Gast wieder zu einem Zuschauer eines einzelnen Events.',
      ],
    },

    tools: {
      title: 'Deine Stream-Werkzeuge',
      body: [
        'Die Streamer-Werkzeuge funktionieren wie in einem Creator-Space: verifizierte Kanal-Links, **Who can join?**-Prüfungen, das OBS-Overlay und `!join` im Chat.',
        'Die Overlay-Links für ein Clan-Event findest du unter **Settings** → **Stream** → **Stream overlay** des Events. `!join` und die Overlay-Markierung liegen unter Admin → **Settings** → **Profile** → **Streaming**.',
        'Die [Creator-Anleitung]({creatorsGuide}) erklärt jedes Werkzeug Schritt für Schritt.',
        'Stream-Highlights funktionieren hier auch: Mit verbundenem Twitch oder YouTube clippt Anvil die großen Momente von Events, die für Zuschauer offen sind. `!join` im Kick-Chat hat einen eigenen Schalter im Kasten **Kick channel**.',
      ],
    },

    faq: {
      title: 'Fragen',
      intro: 'Die kurzen Antworten:',
      rows: [
        {
          term: 'Zählen Zuschauer zu unserem Mitgliederlimit?',
          body: 'Nein. Sie sind Event-Spieler, keine Mitglieder. Die Streamer-Limits zählen Spieler gleichzeitig über alle Events, die du veranstaltest (siehe die [Creator-Anleitung]({creatorsGuide})).',
        },
        {
          term: 'Schickt `!join` Leute zu einem Event nur für Mitglieder?',
          body: 'Nein. Es verweist nur auf ein Event, das für Zuschauer offen ist.',
        },
        {
          term: 'Sollte ich stattdessen einen Creator-Space erstellen?',
          body: 'Nur wenn du keinen Clan hast. Ein Space ist für Streamer ohne Clan im Spiel.',
        },
      ],
    },
  },

  people: {
    metaTitle: 'Deine Leute: Mitgliederliste, Gäste und wer beitreten darf — Anvil',
    metaDescription:
      'Woher die Mitgliederliste eines Anvil-Clans kommt, was Members, Guests, No Anvil account, Left und Quiet bedeuten, wie Beitrittsanfragen und Needs review funktionieren, die drei Einstellungen unter Who can join, und jemanden entfernen oder sperren.',
    eyebrow: 'Anvil · für das Clan-Team',
    title: 'Deine Leute: Mitgliederliste, Gäste und wer beitreten darf',
    dek: 'Alle unter Admin → **Manage members** sind auf eine von vier Arten dorthin gekommen: Die Clanliste im Spiel hat sie genannt, das Personal hat sie bestätigt, der Clan lässt jeden hinein, oder jemand hat sie von Hand hinzugefügt. Hier steht, wie jede Art funktioniert, was dir der Tab Roster sagt und was du prüfen solltest, wenn jemand am falschen Ort steht.',
    facts: [
      { strong: 'Mitgliederliste im Spiel', rest: 'der einzige automatische Weg, Mitglied zu werden' },
      { strong: 'Anmelden', rest: 'setzt niemanden auf die Mitgliederliste' },
      { strong: 'Zwei Warteschlangen', rest: 'auf zwei verschiedenen Reitern' },
    ],
    footnote:
      'Alles hier liegt unter Admin → **Manage members**. Roster, Joining und die Punkte unter **Ranks & points** sind Moderatorenarbeit. Die **Guests**-Einstellungen bei Joining, die Rangaufstiege und Rangregeln unter **Ranks & points** sowie **Staff & roles** sind nur für Admins. Wer im gesamten Adminbereich was darf, steht unter [Staff roles: who can do what]({staffGuide}).',

    roster: {
      title: 'Woher die Mitgliederliste kommt',
      body: [
        'Die Mitgliederliste ist eure Clanliste aus dem Spiel, auf die Seite kopiert. Ein Admin schickt sie aus RuneLite mit dem Anvil-Plugin: Drück den **Anvil**-Button in der Titelleiste des Clan-Fensters oder **Sync clan roster** im Seitenpanel des Plugins. Jeder auf der Liste kommt als **Mitglied** an, mit seinem Rang im Spiel. Nur wer auf der Seite die Admin-Rolle hat, kann sie schicken. Alle anderen bekommen das im Spiel gesagt.',
        'Eine Synchronisierung ist das Einzige, was jemanden von selbst zum Mitglied macht. Wer den Clan im Spiel verlässt, wird bei der nächsten Synchronisierung als ausgetreten markiert, und wer zurückkommt, ist bei der Synchronisierung danach wieder da. Sein Verlauf bleibt in beiden Fällen erhalten.',
        'Jeder andere Sitz ist ein **Gast**-Sitz: jemand, der bei euren Events mitspielt, ohne in eurem Clan im Spiel zu sein. Gäste werden erfasst und können an Events teilnehmen. Sie sind keine Mitglieder und zählen nicht für euren Tarif.',
      ],
      note: {
        tag: 'Anmelden setzt niemanden auf die Mitgliederliste',
        body: 'Sich mit Discord anmelden, einen Charakter verknüpfen oder mit dem Plugin spielen gibt niemandem einen Sitz. Sieht das Plugin jemanden, dessen Clan im Spiel eurer ist, der aber noch nicht auf der Mitgliederliste steht, fragt es für ihn an (siehe Schritt 3). Alle anderen haben einfach einen Anvil-Account ohne Clan. Genau das verhindert, dass ein Fremder eurem Clan beitritt, indem er seinen Namen eintippt.',
      },
    },

    filters: {
      title: 'Den Roster-Reiter lesen',
      intro:
        'Der Balken oben teilt die Mitgliederliste in **Members**, **Guests** und **Left**. Klick auf einen Abschnitt, um danach zu filtern. Die Chips darunter grenzen die Liste weiter ein:',
      rows: [
        {
          term: 'Members',
          body: 'Mitglieder, die noch auf der Mitgliederliste stehen. Gäste und Ausgetretene sind nicht dabei.',
        },
        {
          term: 'Quiet 7d+',
          body: 'Mitglieder, die das Plugin seit sieben Tagen oder länger nicht spielen gesehen hat. Wer das Plugin nie benutzt hat, ist nicht dabei, weil es nichts gibt, woran man ihn messen könnte. Bei ihm steht unter **Last played** stattdessen **no plugin data**.',
        },
        {
          term: 'Guests',
          body: 'aktuelle Gast-Sitze: Leute, die bei euren Events mitspielen, aber nicht in eurem Clan im Spiel sind.',
        },
        {
          term: 'No Anvil account',
          body: 'aktuelle Mitglieder und Gäste, hinter denen noch kein Account auf der Seite steht. Normal für jeden, der sich nie mit Discord angemeldet hat. Sie bleiben auf der Mitgliederliste; sie melden sich an und verknüpfen den Charakter, wenn sie sich für etwas anmelden wollen.',
        },
        {
          term: 'Left',
          body: 'Leute, die im Spiel ausgetreten sind oder die das Team entfernt hat. Ihre Ergebnisse und ihr Verlauf bleiben.',
        },
        {
          term: 'All',
          body: 'alle oben Genannten.',
        },
      ],
      outro:
        'Klick auf einen Namen, um die Details zu öffnen. **How they got here** sagt, wie jeder Sitz entstanden ist: **Clan sync**, **Added manually** oder **Applied or self-reported**. **Last played** kommt vom Plugin, nicht von der Synchronisierung der Mitgliederliste.',
      note: {
        tag: 'Rang und Rolle sind zwei verschiedene Dinge',
        body: 'Die beiden Auswahllisten neben den Chips filtern nach Rang im Spiel und nach Site-Rolle. Der Rang ist, was das Spiel meldet. Die Site-Rolle setzt ein Admin unter **Staff & roles**, oder eine Regel unter **Ranks & points** → **Ranks**. Eine Regel kann allen mit einem bestimmten Spielrang eine Site-Rolle geben, entweder automatisch oder als Vorschlag, den ein Admin bestätigt. Automatische werden wieder entzogen, wenn der Rang sinkt oder die Person den Clan verlässt. Von Hand vergebene Rollen ändert keine Regel, und keine Regel macht jemanden zum Owner.',
      },
    },

    review: {
      title: 'Beitrittsanfragen und Needs review',
      intro: 'Zwei Arten von Leuten warten auf ein Ja, und sie warten auf verschiedenen Reitern.',
      rows: [
        {
          term: 'Asking to join',
          body: 'oben im Reiter **Roster**, nur sichtbar, solange jemand wartet. Eine Anfrage kommt von der Seite (er hat auf eurer Clanseite **Apply** gedrückt oder versucht, an einem eurer Events teilzunehmen) oder vom Plugin (es hat ihn in eurem Clan im Spiel spielen sehen, bevor er auf der Mitgliederliste stand). Jede Zeile sagt, woher, und ob er Mitglied eines anderen Clans ist. **Approve** gibt ihm einen Gast-Sitz. **Decline** sagt es ihm, per Discord-Direktnachricht, wenn euer Bot ihn erreicht. Hak mehrere an, um sie auf einmal zu beantworten.',
        },
        {
          term: 'Awaiting confirmation',
          body: 'unter **Needs review**. Leute, die einen Charakter von eurer Mitgliederliste verknüpft haben, indem sie darauf XP gesammelt, darum gebeten oder ihn mit dem Plugin gespielt haben. Sie können schon spielen, während sie warten. Prüf, ob der Discord-Name zum Charakter passt, und drück dann **Approve**. **Not our member** nimmt den Charakter von eurer Liste und lässt ihn bei seinem Besitzer. **Report to Anvil** ist für einen Charakter, der nicht ihm gehört.',
        },
        {
          term: 'Claim requests',
          body: 'ebenfalls unter **Needs review**. Jemand hat einen Charakter gespielt, der hier schon ein etabliertes Mitglied ist, also verknüpft Anvil ihn nicht von selbst mit ihm. Wenn du weißt, dass er es ist, drück **Yes, that’s them**; wenn nicht, **Not them**. Ein Charakter, der nur je in eurem Clan war, wird sofort verknüpft. Einer, der auch in einem anderen Clan ist, geht zur Entscheidung an Anvil.',
        },
      ],
      note: {
        tag: 'Das Abzeichen zählt keine Beitrittsanfragen',
        body: 'Die Zahl an **Needs review** und an **People** in der Seitenleiste zählt Awaiting confirmation und Claim requests. Beitrittsanfragen sind nicht dabei, schau also auch oben in den Roster-Reiter.',
      },
    },

    policy: {
      title: 'Wer beitreten darf',
      intro:
        'Admin → People → **Who can join** hat drei Einstellungen, und nur Admins sehen den Reiter. Wie Außenstehende hereinkommen, entscheidet **Players from other clans**:',
      rows: [
        {
          term: 'Ask first',
          body: 'die Voreinstellung. Wer sich bewirbt oder wen das Plugin aus eurem Clan im Spiel aufgreift, wartet als Beitrittsanfrage, bis das Team ihn annimmt. Ohne ein Ja bekommt niemand einen Sitz.',
        },
        {
          term: 'Let anyone in',
          body: 'Fragen reicht. Er bekommt sofort einen Gast-Sitz, und es wird keine Anfrage angelegt. Gut für ein offenes Event, sonst laut.',
        },
        {
          term: 'No guests',
          body: 'nur eure eigenen Mitglieder spielen. Spieler aus anderen Clans können weder an euren Events teilnehmen noch eine Beitrittsanfrage stellen, und das Plugin legt für sie nichts an.',
        },
      ],
      outro:
        '**List in the Clan Hall** setzt den Clan auf die öffentliche Clanliste. Ausschalten macht den Clan nicht privat.',
      note: {
        tag: 'Nichts davon betrifft eure Mitglieder',
        body: 'Die Synchronisierung der Mitgliederliste gibt Mitgliedern ihren Sitz, egal was hier steht. Auch euer eigenes Team wird nie als Gast behandelt: Der Charakter eines Teammitglieds bekommt ohne Anfrage einen Mitglieds-Sitz.',
      },
    },

    manual: {
      title: 'Jemanden von Hand hinzufügen',
      body: [
        'Roster → **Add someone** setzt einen Charakter auf die Mitgliederliste. Füll **RSN** aus, und wenn du willst **Discord ID** und **Rank**. Hak **Add as guest** an für jemanden, der nicht in eurem Clan im Spiel ist. Moderatoren und Admins können das beide.',
        'Nutz das für jemanden, den die Synchronisierung noch nicht sieht, etwa einen Neuzugang, der nach der letzten Synchronisierung beigetreten ist. Der Sitz wird als **Added manually** markiert, und die Synchronisierung behandelt ihn als deine Entscheidung: Entfernst du später einen von Hand hinzugefügten Sitz, holt ihn die nächste Synchronisierung nicht zurück.',
        'Jemanden auf die Mitgliederliste zu setzen, meldet ihn nicht für ein Event an. Dafür öffnest du den Reiter **Sign-ups** des Events und nimmst **Add member**. Das dürfen nur Admins.',
      ],
    },

    removing: {
      title: 'Entfernen und sperren',
      intro: 'Jede Zeile der Mitgliederliste hat ein Aktionsmenü. Diese Aktionen tun Verschiedenes:',
      rows: [
        {
          term: 'Demote to guest',
          body: 'er bleibt auf der Liste und kann weiter für Events eingetragen werden, zählt aber nicht mehr als Mitglied. **Promote to member** macht es rückgängig.',
        },
        {
          term: 'Remove from roster',
          body: 'markiert ihn als ausgetreten. Sein Verlauf und seine Ergebnisse bleiben. Ist er noch in eurem Clan im Spiel, kann die nächste Synchronisierung ihn wieder hinzufügen.',
        },
        {
          term: 'Not our member',
          body: 'unter Needs review, für einen verknüpften Charakter, der nicht in eurem Clan ist. Er kommt von eurer Liste und bleibt bei seinem Besitzer.',
        },
        {
          term: 'Ban from this clan',
          body: 'beendet jeden Sitz, den die Person hier hat, Zweitaccounts eingeschlossen, nimmt ihr jede Teamrolle und jede Board-Aufgabe in diesem Clan und hält sie draußen: Synchronisierung, Plugin und Beitrittsanfragen weisen sie alle ab, bis die Sperre aufgehoben ist. Ihr Anvil-Account und ihre anderen Clans bleiben unberührt. Nur Admins, für jemanden mit Account auf der Seite und einer Rolle unter Admin, über das Zeilenmenü, unter **Staff & roles** oder für mehrere Leute auf einmal. Eine aufgehobene Sperre holt niemanden zurück; er tritt im Spiel wieder bei, oder du fügst ihn hinzu.',
        },
      ],
      note: {
        tag: 'Eine Sperre nimmt auch die Teamrolle weg',
        body: 'Eine Sperre beendet die Sitze und nimmt die Teamrolle sowie jede Aufgabe als Board-Editor oder Board-Kassenwart auf den Boards dieses Clans weg. Wird die Sperre aufgehoben, kommt nichts davon zurück: Setz die Rolle unter Staff & roles neu, wenn die Person sie haben soll.',
      },
    },

    faq: {
      title: 'Häufige Fragen',
      intro: 'Was meistens erklärt, warum jemand am falschen Platz steht.',
      rows: [
        {
          term: 'Jemand aus dem Clan fehlt',
          body: 'Mach zuerst eine Synchronisierung der Mitgliederliste: Die Liste ändert sich nur, wenn ein Admin sie schickt. Schau dann unter **Left**, falls er entfernt wurde, und ob er gesperrt ist; die Synchronisierung überspringt jeden, der hier gesperrt ist, und meldet, wen sie übersprungen hat. Ist der Clan über seinem Tarif und die Schonfrist vorbei, fügt eine Synchronisierung keine neuen Mitglieder mehr hinzu, bis du upgradest oder die Liste kürzt.',
        },
        {
          term: 'Jemand ist im Clan, steht aber als Gast da',
          body: 'Meistens ist er auf Anvil noch Mitglied eines anderen Clans. Ein Charakter kann nur in einem Clan zugleich Mitglied sein, also setzt ihn die Synchronisierung hier als Gast und macht ihn bei der ersten Synchronisierung, nachdem er den anderen Clan verlassen hat, zum Mitglied. Sonst kam er über eine Beitrittsanfrage, oder jemand hat ihn herabgestuft oder als Gast hinzugefügt. Mach eine Synchronisierung oder nimm **Promote to member**.',
        },
        {
          term: 'Jemand hat sich angemeldet, steht aber nicht auf der Mitgliederliste',
          body: 'Das ist so gewollt. Anmelden legt einen Anvil-Account an, keinen Sitz. Er erscheint, wenn die Synchronisierung ihn aufführt, wenn du seine Anfrage annimmst oder wenn du ihn von Hand hinzufügst.',
        },
        {
          term: 'Namen wie #Player1234',
          body: 'RuneLite zeigt kurz so einen Platzhalter, während sich ein Spieler einloggt, und für Clanmitglieder, die es nicht benennen kann. Anvil ignoriert solche Namen inzwischen: Die Synchronisierung überspringt sie, das Plugin legt keine Anfrage für sie an, und alte Anfragen unter so einem Namen sind ausgeblendet. Steht noch einer auf deiner Mitgliederliste, ist es eine alte Zeile. **Remove from roster** räumt sie weg.',
        },
        {
          term: 'Ein entferntes Mitglied kommt immer wieder',
          body: 'Jemanden zu entfernen, ändert nichts am Clan im Spiel, also fügt ihn die nächste Synchronisierung wieder hinzu, solange das Spiel ihn noch aufführt. Entfern ihn im Spiel oder sperr ihn hier.',
        },
        {
          term: 'Ein Moderator sieht Who can join nicht',
          body: 'Das ist ein Reiter nur für Admins, wie Staff & roles. Siehe [Teamrollen: wer was darf]({staffGuide}).',
        },
      ],
    },
  },

  ranksPoints: {
    metaTitle: 'Ranks & points: Rollen, Rang-Aufstiege und Clanpunkte — Anvil',
    metaDescription: 'So vergibst du Discord- und Anvil-Rollen anhand der Clanränge im Spiel, legst fest, was jeder Rang braucht, prüfst, wer für einen Aufstieg bereit ist, und nutzt Clanpunkte auf Anvil.',
    eyebrow: 'Anvil · für Eigentümer und Admins',
    title: 'Ranks & points: Rollen, Rang-Aufstiege und Clanpunkte',
    dek: 'Die Seite ist Admin → Manage members → **Ranks & points**. Sie hat zwei Tabs. **Ranks** ist eine Liste deiner Spielränge: was jeder Rang bekommt und wie man ihn erreicht. **Points** ist dafür da, Leute zu belohnen, die auftauchen und helfen.',
    facts: [
      {
        strong: 'Eine Liste',
        rest: 'jeder Rang, was er bekommt und wie man ihn erreicht',
      },
      {
        strong: 'Gleiche Reihenfolge wie im Spiel',
        rest: 'sobald die Mitgliederliste synchronisiert ist',
      },
      {
        strong: 'Du genehmigst',
        rest: 'Aufstiege warten auf das Team, wenn du nichts anderes einstellst',
      },
    ],
    footnote: 'Moderatoren sehen nur **Points**. Zu den Rollen selbst siehe [Teamrollen: wer was darf]({staffGuide}). Zur Mitgliederliste siehe [Deine Leute]({peopleGuide}).',
    which: {
      title: 'Was willst du tun?',
      intro: 'Fang bei dem an, was passieren soll:',
      rows: [
        {
          term: '„Unsere Generals sollen auf Discord die General-Rolle bekommen“',
          body: 'öffne **Ranks**, klick auf General und wähl die **Role in Discord**.',
        },
        {
          term: '„Sagt uns, wer den nächsten Rang verdient hat“',
          body: 'öffne **Ranks**, klick auf einen Rang und trag ein, was er braucht. Anvil prüft alle einmal pro Woche.',
        },
        {
          term: '„Belohne Leute, die auftauchen und helfen“',
          body: 'schalte unter **Points** die Clanpunkte ein. Ein Rang kann dann eine Anzahl Punkte verlangen.',
        },
      ],
    },
    roles: {
      title: 'Was ein Rang bekommt',
      intro: 'Klick in der Liste auf einen Rang. Die linke Seite zeigt, was Leute bekommen, wenn sie diesen Rang im Spiel haben.',
      steps: [
        'Wähl die **Role in Discord**, eine **Role on Anvil** oder beides.',
        'Wähl unter **Given to**, ob die Ränge darüber es auch bekommen oder nur dieser Rang.',
        'Bei einer Rolle auf Anvil wähl **Ask me first**, um jede Person einzeln zu genehmigen, oder **Give it automatically**.',
        'Speichere den Rang. Die Liste zeigt jetzt, was er bekommt.',
        'Discord ändert sich beim nächsten Sync der Mitgliederliste. Drück **Update them now**, wenn du nicht warten willst.',
      ],
      outro: 'Höhere Ränge bekommen auch, was die Ränge darunter bekommen, außer die Liste sagt **this rank only**. Wenn jemand herabgestuft wird, wird die Discord-Rolle wieder entzogen, außer du hast bei diesem Rang **Let them keep it** gewählt.',
      note: {
        tag: 'Keine Rollen auf Discord?',
        body: 'Discord-Rollen werden nur vergeben, solange die Rollensynchronisierung an ist. Siehe [Rollen und Spitznamen]({discordGuide}#roles).',
      },
    },
    order: {
      title: 'Die Reihenfolge deiner Ränge',
      body: [
        'Die Liste hat dieselbe Reihenfolge wie im Spiel. Das ist wichtig, weil höhere Ränge bekommen, was niedrigere bekommen. Die Reihenfolge kommt, wenn ein Admin die Mitgliederliste mit dem Anvil-Plugin aus RuneLite synchronisiert.',
        'Das Plugin schickt alle Ränge, die ihr im Spiel eingerichtet habt, auch die, die niemand hat. Fehlt ein Rang oder steht er falsch, aktualisiere das Anvil-Plugin in RuneLite und synchronisiere die Mitgliederliste erneut. Bis dahin öffne den Rang und nutze **Move up** und **Move down**.',
        'Rang im Spiel umbenannt? Synchronisiere die Mitgliederliste und lege dann den neuen Namen fest. Der alte bleibt nur in der Liste, wenn daran etwas eingestellt war, damit du siehst, was er hatte.',
      ],
    },
    rankups: {
      title: 'Wie man einen Rang erreicht',
      intro: 'Klick auf einen Rang. Die rechte Seite zeigt, was jemand braucht, um ihn zu bekommen.',
      steps: [
        'Drück **+ Add something they need** und wähl aus der Liste: Gesamtlevel, Boss-Kills, Zeit im Clan, gespielte Events, Clanpunkte und mehr. Trag die Zahl ein.',
        'Unter der Liste siehst du, wie viele Leute es heute erfüllen.',
        'Brauchst du eine Auswahl, etwa irgendwelche 2 von 3 Dingen? Öffne **More settings** unter den Anforderungen.',
        'Wähl unter **To stay an Officer** **They have to keep something up**, wenn der Rang wieder verloren gehen kann. Sonst bleibt er für immer.',
        'Speichere den Rang. Ein Rang ohne Anforderungen zeigt **Staff decide**, und dafür wird niemand aufgelistet.',
      ],
      outro: 'Mitglieder sehen auf der Clan-Startseite, was ihr nächster Rang braucht und was sie bisher erreicht haben.',
    },
    review: {
      title: 'Wer einen neuen Rang verdient hat',
      intro: 'Einmal pro Woche prüft Anvil alle und zeigt das Ergebnis ganz oben unter **Ranks**. Bei jeder Person entscheidest du:',
      rows: [
        {
          term: 'Erfüllt alles',
          body: 'drück **Approve** oder **Not yet**.',
        },
        {
          term: 'Du prüfst',
          body: 'Anvil kann diesen Teil nicht sehen, also schau ihn dir selbst an, bevor du genehmigst.',
        },
        {
          term: 'Hält den Rang nicht mehr',
          body: 'sie haben die Anforderungen ihres Rangs für so viele Prüfungen verfehlt, wie du gewählt hast. Drück **Drop them** oder **Keep them**.',
        },
        {
          term: 'Kurz vor dem nächsten Rang',
          body: 'noch nicht so weit, mit dem, was noch fehlt. Nichts zu tun.',
        },
      ],
      outro: 'Einen Rang im Spiel zu genehmigen, ändert ihn nicht im Spiel: befördere die Person dort, dann verschwindet sie nach dem nächsten Sync der Mitgliederliste aus der Liste. Der Prüftag, ein Discord-Kanal für das Team und **Look up one member** stehen unter **More settings** unter der Liste.',
    },
    points: {
      title: 'Clanpunkte',
      intro: 'Öffne **Points** und schalte Clanpunkte ein. Punkte kommen dann von:',
      rows: [
        {
          term: 'Playing',
          body: 'Clan-Events, einem gewinnenden Team, Bingo-Feldern, aktiven Wochen und einem Top-10-Platz bei Skill oder Boss of the Week. Drück **Change**, um deine eigenen Zahlen festzulegen. 0 schaltet eine davon aus.',
        },
        {
          term: 'Members',
          body: '`/thanks` auf Discord gibt jemandem Punkte für Hilfe. Jedes Mitglied hat ein paar pro Woche.',
        },
        {
          term: 'Staff',
          body: '**Give points**, immer mit einem Grund. Das Mitglied sieht den Grund.',
        },
        {
          term: 'Splits',
          body: 'bringen selbst keine Punkte, aber ein Rang kann sie verlangen. Die Person, die den Drop bekam, sagt, wer ihn geteilt hat, und er zählt, sobald diese Leute bestätigen.',
        },
      ],
      outro: 'Ränge zählen die Punkte der letzten 90 Tage, außer du änderst das, damit sichtbar ist, wer jetzt aktiv ist. Die Gesamtsumme bleibt sichtbar.',
    },
    faq: {
      title: 'Häufige Fragen',
      intro: 'Das fragen Clans am häufigsten:',
      rows: [
        {
          term: 'Kann Anvil Ränge im Spiel ändern?',
          body: 'Nein. Das kann nur, wer im Spiel im Clan die Berechtigung dafür hat.',
        },
        {
          term: 'Die falschen Leute bekommen eine Rolle',
          body: 'öffne den Rang, der sie vergibt, und schau auf **Given to**. Vergleiche dann die Reihenfolge der Liste mit dem Spiel. Wenn sie abweicht, lass einen Admin die Mitgliederliste aus RuneLite synchronisieren.',
        },
        {
          term: 'Jemand hat mehrere Charaktere',
          body: 'Rollen richten sich nach dem höchsten Rang, den einer davon im Clan hat.',
        },
        {
          term: 'Kann ein Rang jemanden zum Owner machen?',
          body: 'Nein. Nur der Owner kann einen Rang so einstellen, dass er Admin automatisch vergibt, und nichts vergibt Owner.',
        },
        {
          term: 'Können wir Ränge haben, die nicht im Spiel sind?',
          body: 'Ja. Drück unter **More settings** auf **Add Discord ranks**. Sie bekommen eine eigene Liste, und Anvil vergibt die Discord-Rolle, wenn du jemanden genehmigst.',
        },
      ],
    },
  },

  staffRoles: {
    metaTitle: 'Teamrollen: wer was darf — Anvil',
    metaDescription:
      'Die Clanrollen auf Anvil (Eigentümer, Admin, Kassenwart, Moderator, Mitglied), was jede erreicht, wie du jemanden zum Moderator machst, wer welche Rolle vergeben darf, und die Aufgaben für ein einzelnes Event.',
    eyebrow: 'Anvil · für Eigentümer und Admins',
    title: 'Teamrollen: wer was darf',
    dek: 'Fünf Rollen, pro Clan unter Admin → Manage members → **Staff & roles** festgelegt. Eine Rolle gibt hier nichts in einem anderen Clan, und niemand kann eine Rolle auf oder über seiner eigenen vergeben. Diese Seite ist die ganze Karte: was jede Rolle erreicht, wie man sie vergibt und welche Aufgaben ein einzelnes Event abdecken.',
    facts: [
      { strong: 'Pro Clan', rest: 'eine Rolle hier bedeutet anderswo nichts' },
      { strong: 'Unter deiner eigenen', rest: 'ist alles, was du vergeben kannst' },
      { strong: 'Eigentümer', rest: 'wechselt nur per Übertragung' },
    ],
    footnote:
      'Rollen werden bei jedem Seitenaufruf neu geprüft, eine Änderung gilt also beim nächsten Klick der Person; abmelden muss sie sich nicht. Zur Mitgliederliste selbst siehe [Deine Leute]({peopleGuide}). Zum Alltag eines Moderators siehe [Im Dienst]({moderatorGuide}).',

    roles: {
      title: 'Die Rollen',
      intro: 'Jeder, der sich mit Discord anmeldet, beginnt als einfaches **Member**. Darüber:',
      rows: [
        {
          term: 'Eigentümer',
          body: 'wer den Clan gegründet hat, bis er ihn weitergibt. Alles, was ein Admin kann, plus das Eigentum übertragen und den Clan löschen. Es gibt genau einen, und niemand kann ihn herabstufen, entfernen oder sperren.',
        },
        {
          term: 'Admin',
          body: 'alles außer der Übergabe des Clans: Events und Boards, Einstellungen, Discord, das Team und das Geld des Clans.',
        },
        {
          term: 'Kassenwart',
          body: 'Gebühren, die Kasse und Preise, zusätzlich zu allem, was ein Moderator macht: die Mitgliederliste, Nachweise, Wettbewerbe, der Schedule und Needs review.',
        },
        {
          term: 'Moderator',
          body: 'Neulinge, die Mitgliederliste, Nachweise, Wochenwettbewerbe und Clan-Events. Keine Events oder Boards, keine Einstellungen, kein Team und kein Geld.',
        },
        {
          term: 'Mitglied',
          body: 'keine Teamaufgabe. Spielt, meldet sich an und kann eine Spende an die Kasse melden.',
        },
      ],
      outro:
        'Unter der Rolle auf **Staff & roles** stehen vier Kästchen, für alle unter Admin, auch einfache Mitglieder. **Can edit board tiles** öffnet **Edit** im Tab Board jedes Boards und die Aufgabenbibliothek. **Can create events** ergänzt **New event**: Sie legen ein Board an und füllen seine Felder, Einstellungen, Teams und Anmeldungen bleiben bei den Admins. **Can change event settings** öffnet die Einstellungen jedes Events: Aussehen, Termine, Anmeldungen, Teams, Regeln und Chat. Gebühren, Preise, Co-Hosts, Staff, die Art des Events sowie Beenden oder Löschen bleiben bei den Admins. **Can write guides** erlaubt ihnen, die Anleitungen des Clans zu schreiben. Admins haben alle vier schon.',
    },

    assign: {
      title: 'Jemanden zum Moderator machen',
      intro:
        'Er muss sich mit Discord angemeldet und einen Charakter verknüpft haben, der auf eurer Mitgliederliste steht, als Mitglied oder als Gast. Dann:',
      steps: [
        'Öffne Admin → **Manage members** → **Staff & roles**.',
        'Die Liste öffnet sich auf **Staff**. Wechsle zu **Members** oder **All accounts** und such nach seinem Namen.',
        'Wähl in der Spalte **Role** den Eintrag **Moderator: newcomers, roster, sign-ups, proofs**. Gespeichert wird sofort beim Auswählen.',
        'Soll er auch Boards bauen, hak **Can edit board tiles** an.',
      ],
      outro:
        'Noch nicht angemeldet? Finde ihren Charakter auf dem Tab **Roster**, öffne sein Menü und wähle **Set role**. Das speichert die Rolle am Charakter. Sie bekommen sie beim ersten Anmelden und Verknüpfen oder, wenn sie auf Joining warten, sobald ein Moderator sie bestätigt. Du kannst auch Spielränge Site-Rollen vergeben lassen. Unter **Ranks & points** → **Ranks** kann eine Regel wie „wenn der Rang Captain oder höher ist“ eine **Role on Anvil** setzen, entweder **Give it automatically** oder **Ask me first**. Automatische Rollen werden zurückgenommen, wenn der Rang sinkt oder die Person den Clan verlässt; von Hand vergebene Rollen werden nie geändert, und keine Regel macht jemanden zum Owner.',
      note: {
        tag: 'Die Rolle wieder wegnehmen',
        body: 'Setz die Rolle zurück auf **Member**. Eine Rollenänderung nimmt auch alle Board-Aufgaben weg, die jemand auf den Boards dieses Clans hatte (siehe Schritt 5). Trag sie danach wieder ein, wenn er sie behalten soll.',
      },
    },

    who: {
      title: 'Wer was vergeben darf',
      intro:
        'Staff & roles ist ein Reiter nur für Admins, und jede Änderung dort wird gegen zwei Regeln geprüft: Du kannst nur eine Rolle unter deiner eigenen vergeben, und du kannst nur jemanden ändern, dessen Rolle unter deiner eigenen liegt.',
      rows: [
        {
          term: 'Der Eigentümer',
          body: 'kann Admin, Kassenwart und Moderator vergeben oder wegnehmen.',
        },
        {
          term: 'Ein Admin',
          body: 'kann Kassenwart und Moderator vergeben oder wegnehmen. Ein Admin kann keinen weiteren Admin ernennen, keinen anderen Admin ändern und nicht seine eigene Rolle ändern.',
        },
        {
          term: 'Kassenwarte und Moderatoren',
          body: 'können niemandes Rolle ändern. Der Reiter ist für sie ausgeblendet.',
        },
        {
          term: 'Niemand',
          body: 'kann die Rolle des Eigentümers ändern, ihn entfernen oder sperren. Außerdem behält der Clan immer einen Admin: Der letzte kann nicht herabgestuft werden.',
        },
      ],
      note: {
        tag: 'Den Clan übergeben',
        body: 'Das kann nur der Eigentümer, und nur an jemanden, der schon Admin ist: Die Zeile dieses Admins bekommt die Aktion **Make owner**. Aus Sicherheitsgründen dauert es 3 Tage, wie das Ändern einer Bank-PIN: Ein Banner auf jeder Admin-Seite zeigt, wann es passiert, bis dahin kannst du mit **Cancel** abbrechen, er kann mit **Decline** ablehnen, und das Anvil-Team wird informiert und kann es stoppen. Nach den 3 Tagen wird er Eigentümer, und du wirst ein normaler Admin. Nur der neue Eigentümer kann es zurückübertragen.',
      },
    },

    table: {
      title: 'Wer was darf',
      intro:
        'Was jede Rolle im Adminbereich erreicht. „Wenn angehakt“ meint das Kästchen **Can edit board tiles**, **Can create events**, **Can change event settings** oder **Can write guides** unter Staff & roles.',
      areaLabel: 'Bereich',
      columns: ['Eigentümer', 'Admin', 'Kassenwart', 'Moderator', 'Mitglied'],
      rows: [
        { area: 'Dashboard', cells: ['Ja', 'Ja', 'Ja', 'Ja', 'Nein'] },
        { area: 'Ein neues Event anlegen', cells: ['Ja', 'Ja', 'Wenn angehakt', 'Wenn angehakt', 'Wenn angehakt'] },
        { area: 'Events: bearbeiten, Teams, Anmeldungen, starten', cells: ['Ja', 'Ja', 'Nein', 'Nein', 'Nein'] },
        { area: 'Event-Einstellungen: Aussehen, Termine, Anmeldungen, Teams, Regeln, Chat', cells: ['Ja', 'Ja', 'Wenn angehakt', 'Wenn angehakt', 'Wenn angehakt'] },
        { area: 'Board-Felder und die Task library', cells: ['Ja', 'Ja', 'Wenn angehakt', 'Wenn angehakt', 'Wenn angehakt'] },
        { area: 'Nachweise prüfen', cells: ['Ja', 'Ja', 'Ja', 'Ja', 'Nein'] },
        { area: 'Wochenwettbewerbe', cells: ['Ja', 'Ja', 'Ja', 'Ja', 'Nein'] },
        { area: 'Clan-Events', cells: ['Ja', 'Ja', 'Ja', 'Ja', 'Nein'] },
        { area: 'Schedule', cells: ['Ja', 'Ja', 'Ja', 'Ja', 'Nein'] },
        { area: 'Mitgliederliste: ansehen, hinzufügen, entfernen', cells: ['Ja', 'Ja', 'Ja', 'Ja', 'Nein'] },
        { area: 'Beitrittsanfragen und Needs review', cells: ['Ja', 'Ja', 'Ja', 'Ja', 'Nein'] },
        { area: 'Jemanden aus dem Clan sperren', cells: ['Ja', 'Unter Admin', 'Nein', 'Nein', 'Nein'] },
        { area: 'Staff & roles', cells: ['Ja', 'Unter Admin', 'Nein', 'Nein', 'Nein'] },
        { area: 'Who can join', cells: ['Ja', 'Ja', 'Nein', 'Nein', 'Nein'] },
        { area: 'Kasse und Preisleitern', cells: ['Ja', 'Ja', 'Ja', 'Nein', 'Nein'] },
        { area: 'Gebühren: als eingesammelt markieren', cells: ['Ja', 'Ja', 'Ja', 'Nein', 'Nein'] },
        { area: 'Gebühren: bestätigen (die zweite Unterschrift)', cells: ['Ja', 'Ja', 'Nein', 'Nein', 'Nein'] },
        { area: 'Discord-Einstellungen', cells: ['Ja', 'Ja', 'Nein', 'Nein', 'Nein'] },
        { area: 'Auf Discord posten', cells: ['Ja', 'Ja', 'Nein', 'Nein', 'Nein'] },
        { area: 'Settings: Profile, Features, Rules & scoring, Boosts', cells: ['Ja', 'Ja', 'Nein', 'Nein', 'Nein'] },
        { area: 'Tarif und Abrechnung', cells: ['Ja', 'Ja', 'Nein', 'Nein', 'Nein'] },
        { area: 'Anleitungen', cells: ['Schreiben', 'Schreiben', 'Lesen; schreiben wenn angehakt', 'Lesen; schreiben wenn angehakt', 'Schreiben wenn angehakt'] },
        { area: 'Aktivitätsprotokoll', cells: ['Ja', 'Ja', 'Ja', 'Ja', 'Nein'] },
        { area: 'Mitgliederliste aus RuneLite synchronisieren', cells: ['Ja', 'Ja', 'Nein', 'Nein', 'Nein'] },
        { area: 'Eigentum übertragen, Clan löschen', cells: ['Ja', 'Nein', 'Nein', 'Nein', 'Nein'] },
      ],
      note: {
        tag: 'Ausgeblendet heißt nicht erlaubt',
        body: 'Die Seitenleiste zeigt nur, was deine Rolle nutzen kann, aber die Prüfung, die zählt, läuft auf dem Server. Wer die Adresse einer Seite eintippt, die seine Rolle nicht nutzen darf, landet wieder auf dem Dashboard, und die Aktion dahinter wird abgelehnt.',
      },
    },

    event: {
      title: 'Aufgaben für ein Event',
      intro:
        'Manche Aufgaben gelten für ein einzelnes Event statt für den Clan. Ein Admin vergibt sie am Event selbst, und sie reichen bis zu diesem Event und nicht weiter. Du kannst sie also ruhig einem einfachen Mitglied geben.',
      rows: [
        {
          term: 'Board-Editor',
          body: 'baut und bearbeitet die Felder dieses Boards. Vergeben unter **Settings** → **Staff** → **Board staff** des Events, oder mit **Boards…** in den Aktionen einer Person unter Staff & roles. Ein Mitglied mit dieser Aufgabe sieht im Adminbereich nur seine Boards.',
        },
        {
          term: 'Settings-Editor',
          body: 'bearbeitet Aussehen, Termine, Anmeldungen, Teams, Regeln und Chat dieses Events, aber nichts an Geld, Co-Hosts oder Staff. Wird am selben Ort vergeben, allein oder zusammen mit **Board editor**.',
        },
        {
          term: 'Board-Kassenwart',
          body: 'sammelt die Gebühren dieses Boards ein und wickelt seine Auszahlungen ab, ohne an die Clan-Kasse zu kommen. Im Adminbereich sieht er nur seine eigenen Boards und von jedem Board nur die Reiter **Sign-ups** und **Prizes**. Wird ebenfalls unter **Board staff** vergeben.',
        },
        {
          term: 'Team staff',
          body: 'führt ein Team: seine Aufstellung, seine Einreichungen und Nachweise, und das Markieren bezahlter Gebühren seiner Spieler. Sie können kein anderes Team anfassen, das Board nicht bearbeiten, keine Draft-Picks machen und niemanden auswechseln, sobald das Event läuft. Hinzugefügt auf der Teamseite unter **Team staff**. So führt der Moderator eines Gastclans seine Hälfte eines Clan-gegen-Clan.',
        },
        {
          term: 'Kapitän',
          body: 'vom Ausrichter für ein Team ernannt. Alles, was Team staff kann, plus die Draft-Picks des Teams.',
        },
      ],
      note: {
        tag: 'Eine Clanrolle ersetzt Board-Aufgaben',
        body: 'Wer eine Clanrolle bekommt oder eine andere, verliert seine Aufgaben als Board-Editor und Board-Kassenwart auf den Boards dieses Clans. Staff & roles warnt dich vorher, wenn Board-Aufgaben alles sind, was er hat. Trag sie danach wieder ein, wenn er sie behalten soll.',
      },
    },

    safety: {
      title: 'Damit es sicher bleibt',
      intro: 'Das gilt, egal wie die Rollen gesetzt sind.',
      rows: [
        {
          term: 'Der Eigentümer ist geschützt',
          body: 'seine Zeile unter Staff & roles zeigt **Protected**. Seine Rolle lässt sich nicht ändern, und er kann nicht gesperrt werden. Das Eigentum wechselt nur, wenn er es überträgt.',
        },
        {
          term: 'Admins können sich nicht gegenseitig entfernen',
          body: 'ein Admin kann einen anderen Admin weder herabstufen noch sperren, weder einzeln noch mehrere auf einmal. Sind sich zwei Admins uneinig, entscheidet der Eigentümer. Eine Sperre nimmt der Person auch ihre Teamrolle und ihre Board-Aufgaben in diesem Clan.',
        },
        {
          term: 'Geld braucht zwei Leute',
          body: 'wenn eine Gebühr bestätigt werden muss, muss die Bestätigung von einem anderen Admin kommen als dem, der sie als eingezogen markiert hat. Wie viele Bestätigungen eine Gebühr braucht, von null bis fünf, wird unter Admin → **Settings** → **Rules & scoring** → **Fee sign-off** festgelegt. Ein Admin, der als Einziger mit Geld zu tun hat, kann eine Gebühr trotzdem mit einem eigenen Knopf zwangsweise schließen.',
        },
        {
          term: 'Was ein Moderator nicht kann',
          body: 'Events anlegen oder bearbeiten, Einstellungen oder Discord ändern, jemandem eine Rolle geben (sich selbst eingeschlossen) oder das Geld des Clans anfassen.',
        },
        {
          term: 'Alles wird festgehalten',
          body: 'Rollenänderungen, Eigentumsübertragungen, Sperren und beantwortete Beitrittsanfragen landen im **Activity log**, das jedes Teammitglied lesen kann.',
        },
        {
          term: 'Discord-Rollen sind etwas anderes',
          body: 'Anvils Rollen-Synchronisierung ordnet Discord-Rollen den **Rängen im Spiel** zu, nicht den Rollen auf der Seite. Wer hier Moderator wird, bekommt dadurch nichts auf eurem Discord-Server, und eine Moderatorenrolle, die du in Discord von Hand vergeben hast, bleibt unangetastet. Der eine Bot-Befehl, der etwas ändert, eine Einzahlung in die Kasse mit `/coffer`, prüft die Rolle auf der Seite: Kassenwart, Admin oder Eigentümer.',
        },
      ],
    },
    log: {
      title: 'Das Aktivitätsprotokoll',
      body: [
        '**Activity log**, ein Tab unter **Settings**, listet die neuesten 200 Änderungen, und jedes Staff-Mitglied kann sie lesen: Beitritte, Austritte, Umbenennungen und Verifizierungen, Eigentümerwechsel, ernannte und entfernte Captains, bestätigte oder abgelehnte Anmeldungen, bestätigte Gebühren, umgeschaltete Features und geänderte Einstellungen. **Filter by event type** grenzt sie ein.',
        'Hier werden auch Duplikate aufgeräumt. **Merge two members** fasst ein Duplikat in das echte Mitglied zusammen, und **Suspected renames** listet Namensänderungen, die Anvil für dich erkannt hat, damit du sie bestätigen oder ablehnen kannst.',
      ],
    },
  },

  supporter: {
    metaTitle: 'Anvil Supporter: Stufen und Vorteile — Anvil',
    metaDescription:
      'Was Anvil Supporter, Champion und Patron jeweils bekommen: Namensfarben und der Stern, goldenes GZ, animierter Avatar und Banner, die Vitrine, Freundes-Events, Head-to-head, Event-Chat und Clan-Boosts. Wie die Abrechnung über Gumroad läuft und was passiert, wenn du kündigst.',
    eyebrow: 'Anvil · für Spieler',
    title: 'Anvil Supporter: Stufen und Vorteile',
    dek: 'Anvil Supporter ist ein persönliches Abo, das Anvils Server bezahlt. Es gibt drei Stufen, und jede hat alles, was die darunter hat. Jeder Vorteil ist Optik oder mehr Platz zum Ausrichten: Tracking, Events, Wertung und deine eigenen Statistiken bleiben für alle kostenlos, und nichts hier ändert, was ein Event zählt.',
    facts: [
      { strong: 'Ab $1 im Monat', rest: 'oder $10 im Jahr' },
      { strong: 'Nur Optik', rest: 'nie eine Wertung, ein Rang oder ein Item' },
      { strong: 'Nichts wird gelöscht', rest: 'wenn du aufhörst' },
    ],
    footnote:
      'Alles hier stellst du auf der Website unter **Settings** ein: **Account** → **Your plan & billing**, und **Profile & look** mit seinen **Name colours** und **Clan boosts**. Boosts im Detail stehen in [Einen Clan boosten]({boostsGuide}). Wo deine Farben in RuneLite erscheinen, steht in [Das Seitenpanel, Tab für Tab]({panelGuide}).',

    tiers: {
      title: 'Die drei Stufen',
      intro: 'Die Preise stehen auf der Seite **Anvil Supporter**, `/supporter`. Ein Jahresplan kostet so viel wie zehn Monate.',
      rows: [
        {
          term: 'Supporter',
          body: '$1 im Monat oder $10 im Jahr. Ein goldener Name und ein Stern, ein goldenes GZ, eine Vitrine mit 4 Plätzen, und du kannst ein Freundes-Event ausrichten.',
        },
        {
          term: 'Champion',
          body: '$2 im Monat oder $20 im Jahr. Ein Namensverlauf aus unseren Vorlagen (oder eine eigene Farbe), dein eigener Avatar und Banner (auf Wunsch animiert), 8 Vitrinenplätze, schnellerer Event-Chat und 1 Clan-Boost.',
        },
        {
          term: 'Patron',
          body: '$5 im Monat oder $50 im Jahr. Dein eigener Verlauf aus bis zu 4 Farben, der sich bewegt, 12 Vitrinenplätze, keine Wartezeit im Event-Chat, 2 Freundes-Events gleichzeitig und 2 Clan-Boosts.',
        },
      ],
      note: {
        tag: 'Zeit durch Einladungen',
        body: 'Unter Settings → Account → Your plan & billing bekommst du einen Einladungslink. Wenn ein Freund, den du eingeladen hast, bezahlt, verdienst du Gratismonate; die Belohnung kommt zwei Wochen nach seiner ersten Zahlung. So verdiente Zeit gibt jeden Vorteil ihrer Stufe außer Clan-Boosts.',
      },
    },

    compare: {
      title: 'Was jede Stufe bekommt',
      intro: 'Dieselbe Tabelle wie auf der Supporter-Seite, plus die Chat-Vorteile.',
      table: {
        areaLabel: 'Vorteil',
        columns: ['Kostenlos', 'Supporter', 'Champion', 'Patron'],
        rows: [
          { area: 'Namensfarben', cells: ['—', 'Gold', 'Vorlagen oder eine eigene Farbe', 'Vorlagen oder bis zu vier Farben, bewegt'] },
          { area: 'Stern neben deinem Namen', cells: ['—', 'Ja', 'Ja', 'Ja'] },
          { area: 'Goldenes GZ', cells: ['—', 'Ja', 'Ja', 'Ja'] },
          { area: 'Eigener Avatar und Banner, animiert', cells: ['—', '—', 'Ja', 'Ja'] },
          { area: 'Vitrine', cells: ['—', '4 Plätze', '8 Plätze', '12 Plätze'] },
          { area: 'Freundes-Events (gleichzeitig · Spieler)', cells: ['Nur beitreten', '1 · 10', '1 · 25', '2 · 50'] },
          { area: 'Head-to-head-Herausforderungen', cells: ['1 aktiv', '5 aktiv', 'Unbegrenzt', 'Unbegrenzt'] },
          { area: 'Event-Chat: Wartezeit zwischen Zeilen', cells: ['5 s', '3 s', '1 s', 'Keine'] },
          { area: 'Clan-Boosts', cells: ['—', '—', '1', '2'] },
        ],
      },
      outro:
        'Unter **Settings** → **In-game chat** gibt es drei weitere: eigene Farben für deinen Chat-Feed (Supporter), die Wahl, was deine Login-Zusammenfassung abdeckt (Champion), und einen Stern neben deinem Namen in den Chat-Feeds anderer Spieler (Patron).',
    },

    names: {
      title: 'Namensfarben',
      intro:
        'Du stellst sie unter **Settings** → **Profile & look** → **Name colours** ein. Die Vorschau zeigt deinen Namen auf dunklem und auf hellem Hintergrund.',
      rows: [
        {
          term: 'Supporter',
          body: 'einfarbiges Gold. Es gibt nichts auszuwählen.',
        },
        {
          term: 'Champion',
          body: 'einer der vorgefertigten Verläufe (**Classic**, die Voreinstellung, **Ember**, **Ocean**, **Aurora**, **Rose gold** oder **Toxic**) oder **Your own**: eine feste Farbe. Über alle deine Charaktere hinweg kannst du höchstens zwei verschiedene eigene Farben verwenden.',
        },
        {
          term: 'Patron',
          body: 'jede Vorlage plus **Prism**, die Voreinstellung für Patrons, oder **Your own** mit einer bis vier Farben. Eine Farbe bleibt stehen; zwei bis vier ergeben einen Verlauf, der von links nach rechts wandert.',
        },
      ],
      outro:
        '**Your Anvil display name** ist der Name auf deinem mit Discord verknüpften Account. Unter **Your RuneScape characters** wählst du **Same for all** oder **Customize each**, um jedem Charakter einen eigenen Look zu geben. Drück **Save** (oder **Save for all characters**); **Reset to default** geht zurück zu den Farben deiner Stufe.',
      note: {
        tag: 'Dunkle und helle Hintergründe',
        body: 'Die Seite, das Plugin-Panel und Discord sind dunkel; die feste Chatbox des Spiels ist hell. Anvil passt deine Farben an, damit sie auf beiden lesbar bleiben. Willst du auf einem davon einen anderen Look, schalte **Set a separate look for dark backgrounds** oder **for light backgrounds** ein. Dieser Look wird genau so gezeigt, wie du ihn gewählt hast, ohne Kontrastkorrektur, und die Vorschau warnt dich, wenn er schwer lesbar ist.',
      },
    },

    where: {
      title: 'Wo dein Flair erscheint',
      intro: 'Deine Farben und der Stern gehen überall hin, wo dein Name auftaucht:',
      rows: [
        {
          term: 'Auf der Seite',
          body: 'Boards, Mitgliederlisten, Profile, dein eigener Name in der oberen Leiste und deine Charakternamen. Der Stern trägt deine Farben.',
        },
        {
          term: 'Im Plugin-Panel',
          body: 'der Feed, Event-Chat, Karten und die **Tracking**-Zeile. Der Verlauf eines Patrons gleitet; jeder Spieler kann ihn mit **Animated names** anhalten.',
        },
        {
          term: 'Im Spiel',
          body: 'für andere Spieler, die das Anvil-Plugin nutzen: öffentlicher, Clan-, Freundes- und privater Chat, Clan-Broadcasts, Login-Hinweise, Freundes- und Clanlisten und das Rechtsklickmenü (nie auf PvP-Welten oder in der Wilderness). Im Spielchat ist der Stern den Patrons vorbehalten.',
        },
        {
          term: 'In Discord',
          body: 'ein Stern neben deinem Namen in Anvils Posts, in deinen eigenen Farben, wenn du welche gewählt hast.',
        },
        {
          term: 'Goldenes GZ',
          body: 'auf den Drop eines Clankameraden im Feed deines Clans auf der Seite kann dein GZ golden sein. Nur Supporter können eins vergeben.',
        },
      ],
      note: {
        tag: 'Nur auf Charakteren, die nachweislich dir gehören',
        body: 'Farben erscheinen nur auf Charakteren, bei denen das Plugin bestätigt hat, dass sie dir gehören, auf der Seite und im Spiel. Um sie im Spielchat anderer Leute von deinen Namen fernzuhalten, entferne unter Settings → Account → Your plan & billing den Haken bei **Show my colours on my characters’ names in game chat**.',
      },
    },

    profile: {
      title: 'Avatar, Banner und Vitrine',
      intro: 'Alle drei liegen unter **Settings** → **Profile & look**.',
      rows: [
        {
          term: 'Avatar & Banner',
          body: 'Champion und Patron. Lade deine eigenen hoch; ein GIF oder WebP bleibt animiert. Sie erscheinen auf deiner Karte, deinem Profil und jedem deiner Charaktere, auf der Seite und im Plugin. Ein Banner darf bis zu 6 MB groß und mindestens 600×150 sein; ein Avatar bis zu 2 MB.',
        },
        {
          term: 'Pro Charakter',
          body: 'gib einem Charakter sein eigenes Banner oder seinen eigenen Avatar, oder beides. Das ersetzt deine Voreinstellung nur auf den Seiten und der Plugin-Karte dieses Charakters.',
        },
        {
          term: 'Vitrine',
          body: 'deine besten Drops, Killcounts und Zeiten, an dein Profil gepinnt: 4 Plätze für Supporter, 8 für Champion, 12 für Patron.',
        },
      ],
    },

    hosting: {
      title: 'Freundes-Events, Head-to-head und Chat',
      intro: 'Die Vorteile, die dir mehr Raum zum Spielen geben statt eines Looks:',
      rows: [
        {
          term: 'Freundes-Events',
          body: 'richte über **Host an event for your friends** dein eigenes Bingo, Solo-Bingo oder Rennen für Freunde aus, vom Plugin getrackt wie ein Clan-Event. Freunde treten über deinen Einladungslink bei. Supporter: 1 laufendes Event, 10 Spieler. Champion: 1 Event, 25 Spieler. Patron: 2 gleichzeitig, 50 Spieler zusammen. Beitreten kann jeder.',
        },
        {
          term: 'Head-to-head',
          body: 'fordere einen Freund über sein Profil heraus: wer zuerst einen Drop hat, oder die meisten Kills oder XP in 1 Stunde, 24 Stunden oder 7 Tagen. Nur für die Ehre. Spieler ohne Stufe können 1 gleichzeitig offen haben, Supporter 5, Champions und Patrons so viele sie wollen.',
        },
        {
          term: 'Event-Chat',
          body: 'wie lange du zwischen Zeilen wartest: 5 Sekunden ohne Stufe, 3 für Supporter, 1 für Champions, keine für Patrons. Wenn der Chat eines Boards voll wird, warten alle 10 Sekunden, Patrons auch.',
        },
        {
          term: 'Clan-Boosts',
          body: 'Champion 1, Patron 2, solange du zahlst. Siehe [Einen Clan boosten]({boostsGuide}).',
        },
      ],
    },

    billing: {
      title: 'Bezahlen, wechseln und kündigen',
      intro: 'Anvil Supporter wird über Gumroad abgerechnet, monatlich oder jährlich.',
      steps: [
        'Melde dich bei Anvil an und öffne `/supporter`.',
        'Drück **Choose Supporter**, **Choose Champion** oder **Choose Patron**. Gumroads Kasse öffnet sich, mit monatlicher oder jährlicher Abrechnung.',
        'Bezahl. Deine Vorteile schalten sich ein, sobald Gumroad es Anvil meldet, und deine Stufe erscheint auf der Supporter-Seite als **Your tier**.',
      ],
      outro:
        'Um die Stufe zu wechseln, nutz **Change tier** unter Settings → Account → Your plan & billing. Zum Kündigen oder um deine Karte zu ändern, nutz dort **Manage on Gumroad**. Eine gekündigte Mitgliedschaft behält jeden Vorteil bis zum Ende des bezahlten Zeitraums.',
      note: {
        tag: 'Fang immer bei /supporter an',
        body: 'Der **Choose**-Button trägt einen Code, der Anvil sagt, welcher Account bezahlt hat. Anvil ordnet eine Zahlung nie per E-Mail zu, daher bleibt ein Kauf direkt bei Gumroad, ohne diesen Button, unverknüpft. Ist dir das passiert, frag im Anvil-Discord, und das Team kann die Zahlung von Hand deinem Account zuordnen.',
      },
    },

    lapse: {
      title: 'Herabstufen oder aufhören',
      intro:
        'Nichts, was du eingestellt hast, wird gelöscht. Jeder Vorteil wird gegen die Stufe geprüft, die du gerade hast, also schaltet er sich von selbst ab und kommt zurück, sobald du verlängerst.',
      rows: [
        {
          term: 'Namensfarben',
          body: 'deine gespeicherte Wahl bleibt erhalten. Du trägst die Farben deiner neuen Stufe, oder keine, bis eine Stufe zurückkommt, die sie erlaubt.',
        },
        {
          term: 'Avatar & Banner',
          body: 'unterhalb von Champion zeigen sie ihr stehendes erstes Bild, statt sich zu bewegen.',
        },
        {
          term: 'Vitrine',
          body: 'zeigt die ersten Pins, die deine Stufe erlaubt, und blendet den Rest aus. Ohne Stufe ist sie ausgeblendet; die Pins warten auf dich.',
        },
        {
          term: 'Clan-Boosts',
          body: 'deine ältesten Boosts zählen weiter, und der Rest wird pausiert, nicht entfernt.',
        },
      ],
      note: {
        tag: 'Ein befristetes Upgrade vom Anvil-Team',
        body: 'Das Anvil-Team kann jemandem für eine Weile eine höhere Stufe geben, zum Beispiel als Dankeschön. Sie liegt über dem, was du bezahlst, und ändert nie dein Abo. Unter Settings → Account → Your plan & billing zeigt sich **A gift from Anvil** und wann es endet; danach bist du wieder auf deiner bezahlten Stufe. Das Team kann auch Zeit zu einer Stufe hinzufügen, die du bereits hast. Zahlst du für diese Stufe, beginnt die hinzugefügte Zeit, sobald deine Mitgliedschaft endet, und deine Abbuchungen ändern sich nicht. Ein Geschenk gibt nur dann Clan-Boost-Plätze, wenn das Team sie mit einschließt.',
      },
    },
  },

  sidePanel: {
    metaTitle: 'Das Anvil-Seitenpanel, Tab für Tab — Anvil',
    metaDescription:
      'Was jeder Tab des Anvil-Seitenpanels in RuneLite zeigt (Clan, Feed, You, Lookup und das Zahnrad), wie Event-Chat und Feed-Reaktionen funktionieren, und die Plugin-Einstellungen für den Feed im Spielchat, Supporter-Farben und animierte Namen.',
    eyebrow: 'Anvil · für Spieler',
    title: 'Das Seitenpanel, Tab für Tab',
    dek: 'Der Anvil-Button in der Seitenleiste von RuneLite öffnet ein Panel mit vier Tabs und einem Zahnrad: **Clan**, **Feed**, **You**, **Lookup** und ⚙. Das meiste, was es zeigt, kommt von der Seite, also bleibt es ohne Plugin-Update aktuell. Ein paar Dinge unten sind als „kommt im nächsten Plugin-Update“ markiert.',
    facts: [
      { strong: 'Vier Tabs', rest: 'und ein Zahnrad für Synchronisierung und Einstellungen' },
      { strong: 'Event-Chat', rest: 'im Feed-Tab' },
      { strong: 'GZ, Sad, Sit', rest: 'auf Feed-Zeilen' },
    ],
    footnote:
      'Wie du das Plugin installierst und dich anmeldest, steht in [RuneLite-Plugin einrichten]({pluginGuide}). Supporter-Farben, der Stern und die Chat-Vorteile sind in [Anvil Supporter: Stufen und Vorteile]({supporterGuide}) erklärt.',

    header: {
      title: 'Oben im Panel',
      intro: 'Über den Tabs sitzen der Titel, **Refresh** und die Account-Zeile.',
      rows: [
        {
          term: 'Refresh',
          body: 'lädt das Panel neu, den Feed-Tab eingeschlossen. Während es arbeitet, steht dort **Refreshing…**. Im nächsten Plugin-Update lädt es auch You und Lookup neu, sodass ein neuer Avatar oder Banner sofort erscheint, und es leert den Feed-Tab nicht mehr.',
        },
        {
          term: 'Tracking',
          body: 'die Zeile unter dem Titel nennt den Charakter, der getrackt wird, in seinen Supporter-Farben, falls er welche hat. **Not my account…** beendet das Tracking eines Charakters, den jemand anderes auf diesem Computer spielt; **Track again** macht das rückgängig.',
        },
        {
          term: 'Das Account-Menü',
          body: 'der ⋯-Link öffnet **View my profile on Anvil**, **Not my account…** und **Sign out…**. Im nächsten Plugin-Update enthält es auch **Become a Supporter**, oder **Your Supporter perks**, wenn du schon einer bist.',
        },
        {
          term: 'Saisonfortschritt',
          body: 'im nächsten Plugin-Update steht auf Leagues-, Deadman- und anderen saisonalen Welten eine Zeile **Sharing season progress · Turn off**. Sie schickt deine Relikte, Gebiete und Aufgaben (mit Screenshot) an deinen Clan; dein Clan entscheidet auf der Website, was gepostet wird. **Turn on** teilt sie wieder. Derselbe Schalter ist **Share seasonal activity** in den Plugin-Einstellungen.',
        },
      ],
    },

    clan: {
      title: 'Clan',
      intro:
        'Deine Events und dein Clan. Im Space eines Creators heißt der Tab **Space**.',
      rows: [
        {
          term: 'Die Clan-Auswahl',
          body:
            'wird angezeigt, wenn du in mehr als einem Clan oder Space spielst. **All clans** (der Standard) zeigt alles, was du spielst, mit dem Live-Event zuerst. Wählst du einen Clan, zeigt das Panel nur ihn und ordnet deine Einreichungen dort ein.',
        },
        {
          term: 'Als Nächstes',
          body:
            'eine goldene Karte oben, die auf das eine zeigt, was sich jetzt lohnt, etwa einem Event beizutreten, eine Umfrage zu beantworten oder deinen Startschuss abzugeben.',
        },
        {
          term: 'Events',
          body:
            'jedes Live- und kommende Board, Skill oder Boss der Woche und Clan-Event, mit deinem Stand. Dann **Running**, **Coming up**, **Also live** und **Your clan**.',
        },
        {
          term: 'Ein Board',
          body:
            'öffne eines für seine Rangliste (die Top drei und deine eigenen Zeilen, mit **View all** für den Rest), Teams, Missionen, letzte Aktivität, die nächsten Tiles und **View all tiles**. Die Buttons **Feed** und **Chat** öffnen dieses Board im Tab Feed.',
        },
        {
          term: 'Rangänderungen',
          body:
            'ein grünes **▲** oder korallenfarbenes **▼** mit einer Zahl neben einem Namen zeigt, wie weit er sich seit Tagesbeginn bewegt hat.',
        },
        {
          term: 'Ein Clan-Event',
          body: '**I’m going**, **Register** (oder **Register on Anvil**, wenn der Host Fragen hat) oder **Answer the survey**, je nach Event.',
        },
        {
          term: 'Discover',
          requires: 'recording',
          body: 'ein kleiner Tipp unten im Tab, zu Anvil Reel oder einem Teil von Anvil, den du noch nicht ausprobiert hast. **Hide** blendet diesen Tipp aus, **Next tip** zeigt einen anderen, und per Rechtsklick schaltest du Tipps ab. Derselbe Schalter ist unter [Settings → In game](/settings/in-game#get-more).',
        },
      ],
    },

    feed: {
      title: 'Feed',
      intro:
        'Die großen Momente deines Clans und deiner Boards, live: Drops, Pets, Erfolge, Quests, Tode und fertige Felder.',
      rows: [
        {
          term: 'Wessen Feed',
          body:
            'Die Auswahl oben listet **Clan ·** jeden Clan, dessen Mitglied du bist, und **Event ·** jedes Live-Board, auf dem du bist. Sie öffnet sich mit deinem Board, falls du eins hast, sonst mit deinem Clan.',
        },
        {
          term: 'Filter',
          body:
            '**All**, **Tiles** (nur Boards), **Drops**, **Pets**, **Achievements**, **Deaths**, **Milestones** (Slayer, Clues, Killzahlen und Ähnliches, sobald Spieler sie aktivieren) und **My team** auf einem Board, in dem du in einem Team bist. Ein Clan-Feed hat außerdem einen Button für Spielmodus-Aktivität für Leagues und andere Modi.',
        },
        {
          term: 'Neue Zeilen',
          body:
            'erscheinen von selbst. Wenn du weggescrollt bist, bringt dich ein Hinweis **↑ N new** zurück zu ihnen.',
        },
      ],
      note: {
        tag: 'Nicht dasselbe wie der Chat-Feed im Spiel',
        body: 'Der Feed-Tab funktioniert, egal was in deinen Plugin-Einstellungen steht. **Anvil messages in chat** (Schritt 8) ist die separate Einstellung, die ihn zusätzlich in deiner Chatbox ausgibt.',
      },
    },

    reactions: {
      title: 'Reaktionen',
      intro: 'Jede Zeile im Feed hat ihre Reaktion darunter:',
      rows: [
        {
          term: 'GZ',
          body: 'auf Drops, Pets und Erfolgen. Die Zahl steht daneben, etwa **GZ 3**.',
        },
        {
          term: 'Sad und Sit',
          body: 'auf Toden, statt GZ. „Sit“ ist die Art des Spiels, jemandem, der gestorben ist, zu sagen, er soll sich hinsetzen.',
        },
        {
          term: 'Wer reagieren kann',
          body: 'in einem Clan-Feed die Clankameraden. Auf einem Board die Spieler darauf und das Team des Ausrichters; wenn ein Board seine Rangliste verbirgt, können Spieler nur auf die Zeilen ihres eigenen Teams reagieren.',
        },
        {
          term: 'Wer reagiert hat',
          body: 'fahr mit der Maus über eine Reaktion, um Namen zu sehen, etwa „GZ · Mossy and 3 others“. Klick sie erneut, um deine zurückzunehmen.',
        },
      ],
      note: {
        tag: 'Im nächsten Plugin-Update',
        body: 'Reaktionen werden zu Pillen-Buttons, eingefärbt, wenn eine von dir ist, und die Reaktionen anderer aktualisieren sich live für alle, die zuschauen, auch auf deinen anderen offenen Clients. Heute ändert sich die Zahl, wenn du reagierst oder der Feed neu lädt. Goldenes GZ, die Supporter-Reaktion, wird in den Feeds der Website vergeben; der Feed-Tab hat GZ, Sad und Sit.',
      },
    },

    chat: {
      title: 'Event-Chat',
      intro:
        'Ein Board mit eingeschaltetem Chat hat oben im Feed-Tab einen Schalter **Feed / Chat**, für die Spieler auf diesem Board und das Team des Ausrichters. Die Board-Seite im Clan-Tab hat auch einen **Chat**-Button.',
      rows: [
        {
          term: 'Alle oder dein Team',
          body:
            'Wähle einen Kanal mit den Chips oben: **All teams** für das ganze Board, **My team** nur für dein Team und **Announcements**, wo nur Host und Mods posten können. Jeder Chip zeigt eine Anzahl ungelesener Zeilen. Zeilen von Host und Mods sind mit **HOST** oder **MOD** markiert.',
        },
        {
          term: 'Senden',
          body:
            'Tippe in das Feld und drücke Enter. Zeilen sind bis zu 80 Zeichen lang (eine längere wird abgelehnt), und nur Host und Mods dürfen Links posten.',
        },
        {
          term: 'Wie oft',
          body:
            'die Wartezeit zwischen deinen Zeilen richtet sich nach deiner Supporter-Stufe: 5 Sekunden ohne eine, 3 für Supporter, 1 für Champions, keine für Patrons. Die Zeile unter dem Feld zeigt deine. Staff wartet nie.',
        },
        {
          term: 'Langsamer Modus',
          body:
            'wenn der Chat eines Boards sehr voll wird, muss jeder mindestens 10 Sekunden warten, eine Minute lang, auch Patrons. Niemand kann mehr als 10 Zeilen in 10 Sekunden senden.',
        },
        {
          term: 'Moderation',
          body:
            'Host und Mods können mit einem Rechtsklick auf eine Zeile **Delete message** wählen oder jemanden mit **Mute** stummschalten, und den Chat mit **Pause chat** pausieren. Eine Pause hindert alle außer Staff am Posten, außer in **Announcements**. **Mute** im Panel ist ein Bann, der bleibt, bis er auf der Moderationsseite aufgehoben wird. Dort kannst du außerdem eine Auszeit von 5 Minuten, 1 Stunde oder 24 Stunden geben (oder einen beliebigen Zeitraum von 1 Minute bis 30 Tagen), die jeden Kanal für diese Person schließt, und den Chat nach Kanal filtern.',
        },
      ],
      outro:
        'Mehrere Zeilen hintereinander von einer Person teilen sich einen Namen und eine Uhrzeit, bis eine Lücke von 5 Minuten kommt. Der Chat wird nach Eventende 7 Tage lang aufbewahrt.',
    },

    you: {
      title: 'You und Lookup',
      intro: 'Zwei Tabs für Spielerkarten: deine und die von allen anderen.',
      rows: [
        {
          term: 'Du',
          body:
            'deine eigene Karte für den Charakter, bei dem du angemeldet bist: Banner und Avatar, **Display case**, und die Tabs **Stats**, **Bosses** und **Log** (das Collection Log bis zu den Items jeder Seite sowie Clues, Zeiten und Combat Achievements). Darunter erscheinen Herausforderungen **Head-to-head**, die auf dich warten (**Accept** oder **Decline**), und deine **Goals** mit **+ Add goal**.',
        },
        {
          term: 'Suche',
          body:
            'wechsle zwischen **Players** und **Clans**, tippe einen Namen und drücke Enter. **Recent** listet deine letzten paar. Rechtsklicke im Spiel auf jemanden und wähle **Anvil**, um hier zu landen.',
        },
        {
          term: 'Vergleichen',
          body:
            'auf der Karte eines anderen zeigt **Compare with me** euch beide Skill für Skill, Boss für Boss und Seite für Seite nebeneinander. Die Karte eines Clans hat **Compare with my clan**.',
        },
      ],
    },

    gear: {
      title: 'Der Zahnrad-Tab',
      intro: 'Synchronisierung und Einstellungen statt Dingen zum Anschauen:',
      rows: [
        {
          term: 'Sync profile',
          body: 'schickt dein Collection Log und deine Bestzeiten an Anvil.',
        },
        {
          term: 'Sync clan roster',
          body: 'nur Clan-Admins: schickt die Mitgliederliste des Clans aus dem Spiel an die Seite. Kann das Plugin deinen Clan nicht lesen, steht dort stattdessen **Join your clan channel to sync the roster**.',
        },
        {
          term: 'Banner sounds',
          body: '**Add clip** für den Sound, den ein Banner spielt, **Copy folder path**, um sie zu verwalten, und **Add mission clip** für Missionen.',
        },
        {
          term: 'Become a Supporter',
          body: 'im nächsten Plugin-Update öffnet ein ★-Link ganz unten die Supporter-Seite, oder dort steht **Your Supporter perks**, wenn du schon einer bist.',
        },
      ],
    },

    settings: {
      title: 'Einstellungen, die ändern, was du siehst',
      intro:
        'In der RuneLite-Konfiguration für Anvil, unter **General**. Am Anfang sind alle eingeschaltet.',
      rows: [
        {
          term: 'Anvil messages in chat',
          body: 'gibt den Feed zusätzlich in deiner Chatbox aus, sobald etwas passiert: große Drops, Pets und Erfolge von Boards, deren Ausrichter es eingeschaltet hat, und von Clans, in denen du Gast bist, der Feldfortschritt deiner Teamkameraden und fertige Felder anderer Teams.',
        },
        {
          term: 'Supporter names in chat',
          body: 'die Farben von Supportern (und der Stern eines Patrons) im öffentlichen, Clan-, Freundes- und privaten Chat sowie in deiner Freundesliste und den Mitgliederlisten von Channels. Die Namensliste wird von Anvil heruntergeladen; darüber, wen du siehst, wird nichts gesendet. Wähle **Animated** (der Verlauf eines Patrons gleitet), **Still colours** oder **Off**.',
        },
        {
          term: 'Supporter & clan looks in game (outside chat)',
          body: 'die Farben von Supportern auf ihrem Namen, wenn du sie mit rechts anklickst, auf Freundes- und Channel-Mitgliederlisten, und der Name eines geboosteten Clans im Clan-Panel. Nie auf PvP-Welten oder in der Wilderness.',
        },
      ],
    },
  },

  clanBoosts: {
    metaTitle: 'Einen Clan boosten — Anvil',
    metaDescription:
      'Wie Anvils Clan-Boosts funktionieren: wer sie hat, einen Boost setzen und verschieben, die drei Boost-Stufen und was jede freischaltet, die Namensfarben des Clans, geschenkte Boosts, und Booster-Zeichen und Abzeichen.',
    eyebrow: 'Anvil · für Supporter und das Clan-Team',
    title: 'Einen Clan boosten',
    dek: 'Ein zahlender Champion oder Patron kann einen Boost auf einen Clan setzen, in dem er Mitglied ist. Genug Boosts von den Mitgliedern eines Clans heben ihn eine Stufe höher, und jede Stufe ändert, wie der Clan aussieht und wo er gelistet wird. Boosts sind nur Optik: Sie ändern nie einen Rang, eine Wertung, einen Sitz oder den Tarif des Clans.',
    facts: [
      { strong: 'Champion 1, Patron 2', rest: 'Boosts, solange du zahlst' },
      { strong: 'Stufen bei 3, 8 und 15', rest: 'gezählten Boosts' },
      { strong: 'Einmal pro Woche', rest: 'kann ein Boost umziehen' },
    ],
    footnote:
      'Mitglieder setzen Boosts unter **Settings** → **Profile & look** → **Clan boosts**. Clan-Staff sieht das Level und seine Optionen unter Admin → **Settings** → **Boosts**. Zu den Stufen selbst siehe [Anvil Supporter: tiers and perks]({supporterGuide}).',

    what: {
      title: 'Wer Boosts hat',
      intro: 'Boosts kommen mit einer bezahlten Mitgliedschaft:',
      rows: [
        { term: 'Champion', body: '1 Boost.' },
        { term: 'Patron', body: '2 Boosts.' },
        {
          term: 'Supporter',
          body: 'keine. Durch Einladungen verdiente Zeit ebenso wenig. Ein befristetes Upgrade vom Anvil-Team gibt nur dann Plätze, wenn das Team sie mit einschließt.',
        },
      ],
      outro:
        'Boosts gehören dir, nicht einem Charakter: Drei Charaktere in drei Clans teilen sich trotzdem einen Satz. **Settings** → **Profile & look** → **Clan boosts** erscheint immer, aber nur eine Champion- oder Patron-Mitgliedschaft gibt Plätze; ohne eine siehst du die Regeln und einen Link zu Supporter.',
    },

    place: {
      title: 'Einen Boost setzen und verschieben',
      intro: 'Du setzt deine Boosts selbst; niemand kann einen für dich setzen.',
      steps: [
        'Öffne **Settings** → **Clan boosts**. **Your boosts** listet, was du gesetzt hast, und jeden **Free slot**.',
        'Drück unter **Clans you can boost** neben einem Clan auf **Boost**. Du kannst auch im Boosters-Bereich auf der Seite des Clans selbst **Boost this clan** drücken.',
        'Um einen zu verschieben, drück **Move** in seiner Zeile und wähl einen anderen Clan unter **Move to…**. **Remove** nimmt ihn weg.',
      ],
      rows: [
        {
          term: 'Ein Mitglieds-Sitz, 14 Tage alt',
          body: 'jeder Boost hängt an einem Mitglieds-Sitz, den einer deiner Charaktere im Clan im Spiel hat. Ein Gast-Sitz kann keinen tragen. Der Sitz zählt ab dem früheren von zwei Zeitpunkten: als Anvil ihn zuerst gesehen hat, oder als der Charakter laut Spiel beigetreten ist. Bis dahin sagt die Zeile des Clans, wie viele Tage noch fehlen.',
        },
        {
          term: 'Eine Zeile pro Clan',
          body: 'die Liste zeigt jeden Clan einmal, und Anvil wählt den Charakter, an dem der Boost hängt: wo möglich deinen Main, sonst den am längsten gehaltenen Sitz. Der Clan sieht nur diesen Charakter, nie deine anderen.',
        },
        {
          term: 'Einmal pro Woche',
          body: 'ein gesetzter Boost kann 7 Tage nach dem Setzen umziehen. Der Platz eines entfernten Boosts wird am selben Datum wieder frei, also ist Entfernen und neu Setzen keine Abkürzung. Hat der Charakter, an dem er hing, den Clan verlassen, kannst du ihn sofort verschieben.',
        },
      ],
      note: {
        tag: 'Was die Markierungen bedeuten',
        body: '**counting**: Er zählt für die Stufe des Clans. **paused**: Deine Supporter-Stufe hat jetzt weniger Plätze, als du gesetzt hast, also zählen deine ältesten Boosts weiter, und der Rest wartet. **seat gone**: Der Charakter, an dem er hing, ist dort kein Mitglied mehr; verschieb ihn. **over the 2-per-person cap**: Der Clan zählt schon zwei von deinen.',
      },
    },

    levels: {
      title: 'Stufen',
      intro:
        'Die Stufe eines Clans ergibt sich aus seinen gezählten Boosts. Von einer einzelnen Person zählen höchstens zwei Boosts für einen Clan, also bedeutet eine Stufe immer, dass sich mehrere Mitglieder dafür entschieden haben.',
      rows: [
        { term: 'Stufe 1', body: '3 gezählte Boosts.' },
        { term: 'Stufe 2', body: '8 gezählte Boosts.' },
        { term: 'Stufe 3', body: '15 gezählte Boosts.' },
      ],
      outro:
        'Mitglieder sehen den Fortschritt auf der Seite des Clans, zum Beispiel „5 of 8 to Level 2“. Ein Clan, der aufsteigt, bekommt die neue Stufe sofort.',
      note: {
        tag: 'Eine Woche Schonfrist',
        body: 'Fallen die Boosts unter ein Level, behält der Clan die Vorteile dieses Levels 7 Tage. Admin → Settings → Boosts zeigt, wann sie enden. Boosten Mitglieder rechtzeitig wieder, ändert sich nichts.',
      },
    },

    perks: {
      title: 'Was jede Stufe freischaltet',
      intro: 'Jede Stufe behält alles von der darunter.',
      rows: [
        {
          term: 'Stufe 1',
          body: 'ein **Boosted**-Abzeichen auf der Clanseite, auf seiner Clan-Hall-Karte und in der Suche; ein Platz über Clans ohne Boost in der Clan Hall und ihren Suchergebnissen; und der Clanname im Farbverlauf.',
        },
        {
          term: 'Stufe 2',
          body: 'ein Platz in der **Featured**-Reihe der Clan Hall; das animierte Banner des Clans spielt ab (unter Stufe 2 zeigt es sein stehendes Bild); eine Werbezeile für Besucher; und der Verlauf des Namens bewegt sich.',
        },
        {
          term: 'Stufe 3',
          body: 'das **Spotlight** ganz oben in der Clan Hall und ein Rekrutierungspost pro Monat im Anvil-Discord, vom Clan selbst geschrieben.',
        },
      ],
      note: {
        tag: 'Das Clan-Logo ist kein Vorteil',
        body: 'Ein animiertes Logo (ein GIF- oder WebP-Clanbild) spielt auf jeder Stufe. Nur das Banner wartet auf Stufe 2.',
      },
    },

    colours: {
      title: 'Die Namensfarben des Clans',
      intro:
        'Ab Level 1 trägt der Name des Clans Anvils Verlauf. Owner und Admins können unter Admin → **Settings** → **Boosts** → **Clan name colours** eigene wählen:',
      rows: [
        {
          term: 'Eine bis vier Farben',
          body: 'eine Farbe ergibt einen statischen Namen; zwei bis vier ergeben einen Verlauf. Ab Stufe 2 bewegt sich ein Verlauf.',
        },
        {
          term: 'Dunkle und helle Hintergründe',
          body: 'wie bei Supporter-Namen passt Anvil die Farben an, damit sie auf dunklen Hintergründen (die Seite, das Plugin-Panel, Discord) und hellen (die feste Chatbox des Spiels) lesbar bleiben. Schalte für einen davon einen eigenen Look ein, und er wird genau so gezeigt, wie gewählt.',
        },
        {
          term: 'Reset to Anvil',
          body: 'geht zurück zu Anvils Palette.',
        },
      ],
      outro:
        'Die Farben bleiben gespeichert, wenn der Clan unter Stufe 1 fällt, und kommen zurück, wenn er sie wieder erreicht. Das Plugin übernimmt eine Änderung beim nächsten Neuladen.',
    },

    staff: {
      title: 'Für das Clan-Team',
      intro:
        'Admin → **Settings** → **Boosts** ist für Owner und Admins. Staff kann keine Boosts für Mitglieder setzen; Mitglieder setzen ihre eigenen.',
      rows: [
        {
          term: 'Die Stufe',
          body: 'die Stufe des Clans, wie viele Boosts zählen, wie viele bis zur nächsten Stufe fehlen, und eine etwaige Schonwoche.',
        },
        {
          term: 'Recruiting line',
          body: 'Stufe 2. Ein Satz, bis zu 140 Zeichen, den Leute außerhalb des Clans auf eurer Clanseite und Clan-Hall-Karte sehen.',
        },
        {
          term: 'Recruitment post in the Anvil Discord',
          body: 'Stufe 3. Einmal pro Kalendermonat, 20 bis 500 Zeichen, von dir geschrieben und gepostet, wenn du **Post to the Anvil Discord** und dann zur Bestätigung **Post it** drückst, mit einem Link zu eurer Clanseite. Erwähnungen werden entfernt, und niemand wird gepingt. Bis zum nächsten Monat kannst du ihn weder bearbeiten noch einen weiteren senden.',
        },
        {
          term: 'Boosters',
          body: 'die Liste der Charaktere, die den Clan boosten.',
        },
      ],
      note: {
        tag: 'Geschenkte Boosts von Anvil',
        body: 'Das Anvil-Team kann einem Clan eine Stufe schenken, befristet oder ohne Ende. Das Geschenk fügt nur die Boosts hinzu, die dem Clan bis zu dieser Stufe fehlen, angezeigt als **Anvil gift** in der Boosters-Liste des Clans. Jeder echte Boost eines Mitglieds ersetzt einen geschenkten, und ein Clan, der schon über der geschenkten Stufe liegt, behält seine eigene. Endet das Geschenk, fällt der Clan auf die Stufe zurück, die ihm die Boosts seiner Mitglieder geben.',
      },
    },

    boosters: {
      title: 'Booster-Zeichen und Abzeichen',
      intro: 'Was ein Booster in dem Clan bekommt, den er boostet:',
      rows: [
        {
          term: 'Das Booster-Zeichen',
          body: 'ein kleiner Edelstein neben seinem Charakter in der Mitgliederliste, im Feed und in den Discord-Posts dieses Clans. Fahr mit der Maus darüber für „Boosts this clan“.',
        },
        {
          term: 'Die Booster-Wand',
          body: 'auf der Clanseite: eine Zeile pro Charakter, die meisten Boosts zuerst, dann die am längsten dabei sind.',
        },
        {
          term: 'Abzeichen',
          body: '**First booster** für den, der den allerersten Boost des Clans gesetzt hat; **1 month**, **3 months**, **6 months** und **1 year** Boosten ohne Unterbrechung; und **Level-up 1**, **2** oder **3** für den Boost, der den Clan auf diese Stufe gehoben hat.',
        },
      ],
      note: {
        tag: 'Verschieben startet die Uhr neu',
        body: 'Zeit-Abzeichen zählen ab dem frühesten Boost des Charakters, der noch zählt, also setzt Verschieben oder Entfernen eines Boosts sie zurück. Dein Profil listet die Clans, die du boostest, einmal pro Clan.',
      },
    },
  },

  profile: {
    metaTitle: 'Dein Profil, Wrapped und Vergleich — Anvil',
    metaDescription: 'Die Seiten, die Anvil über dich führt: dein Profil, die öffentliche Seite jedes Charakters, deine Personenseite, monatliches und jährliches Wrapped, Event-Wrapped-Karten und der Vergleich zweier Charaktere nebeneinander.',
    eyebrow: 'Anvil · für Spieler',
    title: 'Dein Profil, Wrapped und Vergleich',
    dek: 'Anvil führt eine Seite für **dich** und eine für **jeden Charakter**, den du spielst. Hier steht, was darauf zu finden ist, wer sie öffnen kann und welche Wrapped-Karten am Ende jedes Monats und jedes Events erscheinen.',
    facts: [
      {
        strong: 'Monatliches Wrapped',
        rest: 'erscheint am 1. des nächsten Monats',
      },
      {
        strong: 'Event-Wrapped',
        rest: 'erscheint, wenn das Event endet',
      },
    ],
    footnote: 'Jeder Schalter, der hier erwähnt wird, ist dort erklärt, wo er steht, in [Einstellungen, Seite für Seite]({settingsGuide}).',
    pages: {
      title: 'Deine Seiten',
      intro: 'Vier Seiten, die jeweils eine andere Frage beantworten:',
      rows: [
        {
          term: 'Dein Profil',
          body: '[/profile](/profile), nur du siehst sie. Wähle oben über die Chips einen Charakter aus, um seine Level, Bosse, sein Collection Log und seine Events zu sehen. Captains bekommen hier außerdem ein **Captain’s deck**.',
        },
        {
          term: 'Die Seite eines Charakters',
          body: '`/p/<name>`: ein Charakter, lesbar für jeden mit dem Link. Sie zeigt Skills, Bosse, das Collection Log und persönliche Bestzeiten und lässt bewusst deine Clan-Platzierungen, deine Event-Historie und deinen Discord-Namen weg.',
        },
        {
          term: 'Deine Personenseite',
          body: '`/u/…`: alle deine Charaktere auf einer Seite, mit deiner Vitrine und den Streaming-Konten, die du zeigen willst. Sie existiert nur, wenn du **Show that my characters are one person** einschaltest.',
        },
        {
          term: 'Die Mitgliederseite eines Clans',
          body: '`/c/<clan>/members/<name>`: derselbe Charakter so, wie ein Clan ihn sieht, erreichbar über die Liste **Members** dieses Clans.',
        },
      ],
    },
    sharing: {
      title: 'Wer was sehen kann',
      body: [
        'Jeder Charakter: Seine Seite öffnet sich für jeden mit dem Link, und er kann in Ranglisten und bei anderen Clans auftauchen.',
        'Die Seite eines Charakters hat **Copy link** unter dem Namen. Angemeldete Besucher, die eine Seite für missbräuchlich halten, können **Report this profile** drücken.',
      ],
    },
    wrapped: {
      title: 'Dein monatliches und jährliches Wrapped',
      body: [
        'Jeden Monat bekommt jeder Charakter eine Wrapped-Karte: **XP gained**, **Boss kills**, **New slots** im Collection Log, **Efficient**-Stunden, **PBs**, dazu Pets und der größte Drop. Sie erscheint am **1. des Folgemonats** (UTC). Bis dahin kannst nur du sie als Vorschau öffnen.',
        'Das Jahr bekommt auch eine, unter `/p/<name>/wrapped/<year>`, ab dem **1. Dezember**. `/p/<name>/wrapped` führt dich immer zur neuesten vorhandenen.',
        'Drücke **Copy link to your Wrapped**, um sie zu teilen. In Discord eingefügt wird daraus ein Bild der Karte.',
      ],
      note: {
        tag: 'Ein leerer Monat',
        body: 'Wenn in diesem Monat nichts bei Anvil ankam (keine XP, Kills, Log-Slots oder PBs), sagt die Karte das, statt Nullen zu zeigen. Spiele mit dem Plugin oder lass dich von den Hiscores erfassen, und der nächste Monat füllt sich.',
      },
    },
    events: {
      title: 'Event-Wrapped',
      body: [
        'Wenn ein Board endet, bekommt jeder Spieler und jedes Team eine Karte. Öffne die Seite **Wrapped** des Events: oben steht **Your card**, dann **Teams** (Rang, Punktzahl und Spieler) und **Players**. Drücke **Open and share your card** und dann **Copy share link**.',
        'Vor dem Ende siehst du **Cards aren’t out yet**. Staff kann früh eine Vorschau öffnen, damit es die Karten prüfen kann, bevor die Spieler sie sehen.',
        'Die Kartenbilder erscheinen nur bei einem Event eines öffentlichen Clans, das nicht nur auf Einladung war. Bei jedem anderen Event funktioniert der Link weiterhin für die Leute, die dieses Event sehen können, und zeigt in der Vorschau eine schlichte Anvil-Karte.',
      ],
    },
    compare: {
      title: 'Zwei Charaktere vergleichen',
      body: [
        'Öffne [Compare](/compare) und tippe zwei Namen ein. Du bekommst Skills, Bosse und Collection-Log-Seiten nebeneinander. Der Führende in jeder Zählung steht in Gold. Darunter folgen eine Analyse, XP pro Skill, jeder Boss, den einer von euch beiden getötet hat, und jede Log-Seite Gegenstand für Gegenstand: beide haben ihn, keiner oder nur einer von euch. **Swap sides** dreht die Seiten um.',
      ],
    },
    news: {
      title: 'Was ist neu und das Changelog',
      body: [
        '[Was ist neu](/whats-new) zeigt, was sich bei Anvil geändert hat, das Neueste zuerst. Wenn du angemeldet bist, beginnt es mit **For you**, den Neuigkeiten, die für deine Stufe und deinen Clan wichtig sind, dann folgt **Everything new**. Dinge, die ein Plugin-Update brauchen, sagen **Coming in the next plugin update**.',
        'Das [Changelog](/changelog) listet jede Version mit ihren Neuigkeiten, Highlights und dem, was **New**, **Improved** und **Fixed** ist.',
        'Wenn eine Version erscheint, werden ihre Neuigkeiten im Anvil-Discord und in den Anvil-Updates deines Clans gepostet, und das Plugin zeigt beim Anmelden eine Zeile. Kleine Fixes werden im nächsten Post gebündelt.',
      ],
    },
  },
  settings: {
    metaTitle: 'Einstellungen, Seite für Seite — Anvil',
    metaDescription: 'Jede Seite unter den Anvil-Einstellungen: Discord-Posts und Screenshot-Datenschutz, der Chat-Feed im Spiel, Plugin-Verbindung und Geräte, deine eigenen Webhooks, wer deine Charaktere sieht, Supporter- und Profil-Look, Streaming-Konten, jeder Charakter und Besitzansprüche.',
    eyebrow: 'Anvil · für Spieler',
    title: 'Einstellungen, Seite für Seite',
    dek: '[Settings](/settings) ist der Ort für deine eigenen Entscheidungen: was du postest, was du im Spiel siehst, wer deine Charaktere sehen kann. Was du hier wählst, begleitet dich auf jedem Computer, auf dem du spielst.',
    facts: [
      {
        strong: 'Suchfeld',
        rest: 'auf der ersten Seite findet jede Einstellung',
      },
      {
        strong: 'Eine Seite pro Charakter',
        rest: 'unter Characters',
      },
      {
        strong: '10 Webhooks',
        rest: 'eigene',
      },
    ],
    footnote: 'Deine Profilseiten werden in [Dein Profil, Wrapped und Vergleich]({profileGuide}) erklärt; die eigenen Einstellungen des Plugins in [RuneLite-Plugin einrichten]({pluginGuide}).',
    find: {
      title: 'Eine Einstellung finden',
      body: [
        'Die erste Seite, **Overview & search**, hat ein Suchfeld. Tippe ein, was du willst, in deinen eigenen Worten, etwa _private messages_, _rare drop value_, _death message_, _name colour_ oder _plugin token_, und es bringt dich zum richtigen Schalter.',
        'Das Menü an der Seite hat fünf Seiten: **Profile & look**, **Characters**, **In game**, **Posts & alerts** und **Account**. Unter **Characters** gibt es eine Seite pro Charakter, den du verknüpft hast (dein Haupt-Charakter ist mit **main** markiert), dann **Add character**. Eine Zahl bei **Add character** bedeutet, dass Anvil dich mit Charakteren spielen gesehen hat, die du noch nicht verknüpft hast.',
      ],
    },
    posts: {
      title: 'Discord-Posts & Screenshots',
      intro: 'Was das Plugin über dich in die Discord-Kanäle deiner Clans postet und was es in Screenshots verbirgt. Diese Entscheidungen liest das nächste Plugin-Update. Bis du es hast, entscheiden die gleichen Schalter in den eigenen Einstellungen des Plugins.',
      rows: [
        {
          term: 'Was dein Plugin postet',
          body: '**Rare drops**, **Pets**, **Deaths**, **Collection log slots**, **Level milestones** und **Diary completions** sind von Anfang an an; **PvP kills** ist zu Beginn aus.',
        },
        {
          term: 'Die Zahlen',
          body: '**Min drop value** (zu Beginn 1m, mindestens 1m, 0 schaltet es ab), **Min drop rarity (1 in N)** (zu Beginn 1 zu 1.000), **Wert und Seltenheit zusammen** (zu Beginn eins von beiden, oder **Beides erforderlich**), **Loot key value** (1m), eine **Death message** mit bis zu 200 Zeichen, in der `{name}` zu deinem Namen wird, sowie die niedrigste **Combat task tier** und **Quest tier**, die gepostet werden (zu Beginn Master). Wert, Seltenheit und die Wahl zwischen eins oder beidem folgen den Standards deines Clans, bis du eigene setzt; **Auf Clan-Standard zurücksetzen** bringt dich wieder dazu, ihnen zu folgen.',
        },
        {
          term: 'Wohin deine Posts gehen',
          body: '**Post my drops and levels in clans where I am a guest** (an, außer du schaltest es aus), und **Level posts in clan channels**: **Clan rules**, **Only 99s & max** oder **Off**. **Per character** listet jeden Charakter mit einem Link **Clans →**, um das Posten für einen einzelnen Clan abzuschalten.',
        },
        {
          term: 'Screenshots pro Art',
          body: 'wähle für jede Art (**Rare drops**, **Pets**, **Deaths**, **Collection log**, **Combat tasks**, **Achievement diaries**, **Levels**, **Player kills**), ob ihr Post einen Screenshot enthält. Alle sind zu Beginn an. Dein Clan kann einen Standard für seine Mitglieder festlegen; bis du eine Einstellung änderst, folgst du ihm, und **Reset** setzt auf ihn zurück. Bingo-Beweise werden immer aufgenommen, egal was du wählst: sie sind dein Nachweis.',
        },
        {
          term: 'Mehr zum Ankündigen',
          body: '**Slayer** (jede N. Aufgabe), **Clue scrolls** (ab der gewählten Stufe), **Speedruns** (nur persönliche Bestzeiten oder jedes Mal), **Kill count** (alle N Kills), **BA gambles** (alle N Gambles) und **Custom chat messages** (Spielnachrichten, die deinen eigenen Mustern entsprechen, wobei `*` für beliebigen Text und `#` für eine beliebige Zahl steht; bis zu 10). Alle sind zu Beginn aus. Dein Clan kann sie als Standard für seine Mitglieder einschalten, und du kannst jede davon für dich ein- oder ausschalten; **Reset to clan default** setzt dich zurück auf die Einstellung deines Clans. Sie werden in den Kanal **Milestones & more** deines Clans und in deine eigenen Webhooks gepostet, die sie annehmen; deine eigenen Muster werden nur in deine eigenen Webhooks gepostet.',
        },
        {
          term: 'Privat: Grand Exchange, Trades, Gruppenlager, andere Plugins',
          body: '**Grand Exchange** (abgeschlossene Angebote im Wert von mindestens dem Betrag, den du festlegst), **Player trades** (was du gegeben und bekommen hast), **Group storage** (was du eingelagert oder entnommen hast) und **Other plugins** (RuneLite-Plugins, die du benennst, dürfen über Anvil posten). Sie sind zu Beginn aus, nur du kannst sie einschalten, dein Clan kann sie nie für dich einschalten, und sie posten nur in deine eigenen Webhooks: setze den Haken bei der Art auf dem Webhook, in den sie sollen.',
        },
        {
          term: 'Nachrichtenvorlagen',
          body: 'ändert die erste Zeile jedes Beitrags: **Loot**, **Pet**, **Collection log**, **Combat tasks**, **Achievement diary**, **Quests**, **Levels**, **Death**, **Player kills**, **Slayer**, **Clue scrolls**, **Speedruns**, **Kill count**, **BA gambles** und nur für dich **Grand Exchange**, **Player trades** und **Group storage**. Klicke auf einen Platzhalter wie `{player}` oder `{item}`, um ihn einzufügen; die Vorschau füllt Beispielwerte ein. Jede Art hat eigene Platzhalter, und alles andere in geschweiften Klammern bleibt so, wie du es eingegeben hast. Bis zu 200 Zeichen; Erwähnungen und Links werden nie gepostet. Unverändert liest sich ein Beitrag wie immer; dein Clan kann eine eigene festlegen, und **Reset to clan default** setzt sie darauf zurück.',
        },
        {
          term: 'Screenshot-Datenschutz',
          body: 'hake den Chat an, der aus jedem Screenshot herausgelassen wird, den das Plugin macht, Beweise und Discord-Posts gleichermaßen: **Private messages** (zu Beginn angehakt), **Public chat**, **Clan chat: others’ messages**, **Clan chat: your own messages**, **Chat channel** und **Group chat**. Spielnachrichten und Anvils eigene Zeilen bleiben immer drin.',
        },
      ],
      note: {
        tag: 'Board-Kacheln sind nie betroffen',
        body: 'Einen Post abzuschalten stoppt nur den Discord-Post. Drops, Kills und Erfolge zählen weiterhin auf jedem Board, auf dem du spielst.',
      },
    },
    chat: {
      title: 'Chat-Feed im Spiel',
      intro: 'Was das Plugin in deine Chatbox schreibt, wenn die Plugin-Einstellung **Anvil messages in chat** an ist.',
      rows: [
        {
          term: 'Woher',
          body: '**Boards I play on**, und **Clans I’m guesting in, and my clan’s guests**.',
        },
        {
          term: 'Was',
          body: 'Drops, die mindestens einen Betrag wert sind, den du wählst, **Pets**, **New collection log slots**, **Other teams’ completed tiles**, **My team’s progress on item tiles**, **Leagues, Deadman and other game-mode unlocks** sowie Kampfaufgaben, Level, Quests und Tagebücher.',
        },
        {
          term: 'Wenn du dich einloggst',
          body: '**A short brief in chat**: was passiert ist, während du weg warst. Champions wählen, was es umfasst.',
        },
        {
          term: 'Farben',
          body: '**Anvil lines in chat**: **By type (Anvil colours)**, **One colour (the plugin’s own)** oder **My own colours** für Supporter.',
        },
      ],
    },
    login: {
      title: 'Plugin-Verbindung, Login & Geräte',
      intro: 'Wo das Plugin und die Website angemeldet sind und wie du sie abmeldest.',
      rows: [
        {
          term: 'Plugin-Verbindung',
          body: 'unter **In game**: dein Plugin-Token, für den seltenen Fall, dass du ihn von Hand einfügst. Er wird einmal erstellt und ist verborgen, bis du **Reveal** drückst, und **Revoke all** macht jeden Token ungültig. Normalerweise erledigt das **Sign in with Discord** im Seitenpanel für dich.',
        },
        {
          term: 'Login & Geräte',
          body: 'unter **Account**: jeder Computer, auf dem das Plugin angemeldet ist, als **RuneLite sign-in 1**, **2**… mit dem Datum der Erstellung und der letzten Nutzung. **Revoke** meldet einen ab, etwa einen Computer, den du verkauft hast. **Enter a code** verknüpft einen anderen Computer. **Sessions** meldet dich überall von der Website ab.',
        },
        {
          term: 'Clan-Abrechnung',
          body: 'unter **Account** bekommen Clan-Besitzer hier **Open portal →** für die Abrechnung des Clans.',
        },
      ],
    },
    webhooks: {
      title: 'Deine Discord-Webhooks',
      body: [
        'Deine Posts können auch an einen eigenen Discord-Server gehen: einen privaten Kanal, einen Freundesserver, überall, wo du einen Webhook anlegen kannst. Füge den Webhook-Link ein, markiere, was er erhält (**Rare drops**, **Pets**, **Deaths**, **Combat achievements**, **Levels & milestones**, **Quests**, **Achievement diaries**, **Collection log**, **PvP kills**), setze optional einen Mindestwert und eine Seltenheit nur für ihn und drücke **Add webhook**. Bei einem Webhook, der **Rare drops** erhält, kannst du das später ändern und **Value or rarity: my setting**, **either** oder **both** wählen. Was leer bleibt, folgt deinen eigenen Einstellungen, und ein Webhook darf lockerer sein als die harte Grenze deines Clans.',
        'Du kannst bis zu 10 haben. Es werden nur Discord-Webhook-Links akzeptiert, und ein gespeicherter wird maskiert angezeigt, damit ein Screenshot dieser Seite nichts verrät. **Level posts on my webhooks** legt deine eigenen Levelregeln für sie fest, getrennt von denen deines Clans.',
      ],
    },
    privacy: {
      title: 'Wer meine Charaktere sieht',
      intro: 'Jeder Charakter ist öffentlich. Zwei Schalter stellst du selbst ein:',
      rows: [
        {
          term: 'Show that my characters are one person',
          body: 'bei zwei oder mehr Charakteren erstellt das deine Personenseite, die deine Charaktere gemeinsam auflistet. Aus, kann niemand erkennen, dass sie alle dir gehören.',
        },
        {
          term: 'Show other clans’ boards',
          body: 'ob die Startseite offene Boards anderer Clans für dich zum Ansehen auflistet.',
        },
      ],
    },
    look: {
      title: 'Supporter, Profil-Look, Streaming und Boosts',
      intro: 'Wie du auf Anvil aussiehst und welche Konten und Vorteile dahinterstecken.',
      rows: [
        {
          term: 'Supporter & Namensfarben',
          body: 'unter **Account** → **Your plan & billing**: deine Stufe, deine Vorteile und dein Einladungslink: bring Freunde mit und verdiene kostenlose Monate. Die Stufen werden in [Anvil Supporter]({supporterGuide}) erklärt.',
        },
        {
          term: 'Profil-Look',
          body: 'unter **Profile & look**: Avatar und Banner (ab Champion animiert), auf Wunsch verschieden für jeden Charakter, und die **Display case**: 4, 8 oder 12 Pins je nach Stufe.',
        },
        {
          term: 'Streaming-Konten',
          body: '**Twitch**, **YouTube**, **Kick** und **Medal**. Jedes zeigt, ob es verifiziert ist, mit einem Schalter, um es auf deinem Profil zu zeigen. Verifizierte Konten sind es, die dich in Follower- und Abonnenten-Events lassen.',
        },
        {
          term: 'Clan-Boosts',
          body: 'unter **Profile & look**: deine Slots, wo sie platziert sind und welche Clans du boosten kannst. Ohne Champion- oder Patron-Mitgliedschaft zeigt es die Regeln. Siehe [Einen Clan boosten]({boostsGuide}).',
        },
      ],
    },
    characters: {
      title: 'Jeder Charakter',
      intro: 'Unter **Characters** hat jeder Charakter seine eigene Seite: seinen Typ, ob er verifiziert ist, und Links zu seiner öffentlichen Seite und dem vollständigen Profil.',
      rows: [
        {
          term: 'Clans',
          body: 'jeder Clan und jeder Space, in dem er ist, als **member** oder **guest**, mit **Announce drops & achievements** pro Clan und **Leave**. Hat Anvil ihn im falschen Clan, sagt **Which clan is it really in?** dem Staff Bescheid.',
        },
        {
          term: 'Charakter',
          body: '**Make main**, eine Umbenennung nach einem Namenswechsel anfordern oder ihn aus deinem Konto **Remove**n. Seine bisherigen Ergebnisse bleiben, wo sie sind.',
        },
        {
          term: 'Charakter hinzufügen',
          body: 'spiele einen Charakter einmal mit angemeldetem Plugin, dann verknüpft er sich selbst. Auf dem Handy oder dem offiziellen Client verknüpfe ihn über den Namen. **We noticed you playing** listet die, die Anvil gesehen hat; **Not mine** blendet eine aus.',
        },
      ],
    },
    claims: {
      title: 'Besitzansprüche',
      body: [
        'Wenn ein Charakter mit dem Anvil-Konto eines anderen verknüpft ist, aber wirklich dir gehört, drücke im Reiter **You** des Seitenpanels des Plugins auf **This is my account**. Du beweist, dass du ihn spielst, mit einer kurzen XP-Prüfung, dann wird der aktuelle Inhaber gefragt. Du erfährst nie, wer er ist, und er erfährt nie, wer du bist.',
        'Deine Ansprüche zeigen **XP check**, **open** und dann, wie sie endeten: **moved to you**, **with Anvil staff**, **withdrawn**, **check timed out** oder **closed**. **Withdraw** bricht einen ab.',
        'Wenn jemand einen deiner Charaktere beansprucht, erscheint er unter **Claims on your characters** mit **Approve** oder **Object — it’s mine**. Ein unverifizierter Charakter wechselt nach 7 Tagen, außer du widersprichst. Ein verifizierter wechselt nur, wenn du ihn genehmigst.',
      ],
    },
  },
  weekly: {
    metaTitle: 'Skill und Boss der Woche — Anvil',
    metaDescription: 'Einen Skill der Woche, Boss der Woche oder Effizienzrennen auf Anvil führen: einen planen, wiederholen und rotieren lassen, Startlinien, Personen hinzufügen und entfernen, Preise, vorzeitiges Beenden und was Spieler sehen.',
    eyebrow: 'Anvil · für Clan-Staff und Spieler',
    title: 'Skill und Boss der Woche',
    dek: 'Ein wöchentlicher Wettbewerb ist das Event mit wenig Aufwand: keine Kacheln zu schreiben, keine Teams und keine Anmeldungen. Jeder auf der Liste ist beim Start dabei, und der Sieger ist, wer vor dem Ende am meisten gewinnt.',
    facts: [
      {
        strong: 'Keine Kacheln, keine Teams',
        rest: 'eine Rangliste',
      },
      {
        strong: 'Beim Start dabei',
        rest: 'die ganze Liste, automatisch',
      },
      {
        strong: 'Bis zu 10 Preisplätze',
        rest: 'aus der Kasse bezahlt',
      },
    ],
    footnote: 'Boards (Bingo) stehen in [Dein erstes Event durchführen]({adminGuide}); Preise und die Kasse in [Die Clan-Kasse]({cofferGuide}).',
    schedule: {
      title: 'Einen planen',
      intro: 'Fünf Entscheidungen, und die Standardwerte passen für die meisten Clans:',
      steps: [
        'Öffne **Schedule** im Admin-Menü und drücke **+ Schedule event** (Moderatoren können **Schedule a competition** nutzen).',
        'Wähle die Art: **Skill of the Week** (gewonnene XP), **Boss of the Week** (gewonnene Kills) oder **Efficiency race** (gewonnene Spielstunden oder Bossstunden).',
        'Unter **What is measured** wählst du den Skill oder Boss. Um ihn jede Woche zu wechseln, füge unter **Then rotate through** weitere hinzu. Lass das leer, um denselben zu wiederholen.',
        'Wähle, wann er **Runs**: **This weekend**, **One week** oder eigene Termine. Er braucht immer ein Ende, weil er die Gewinne zwischen Start und Ende wertet.',
        'Hake **Start a new one when it ends** an, dann beginnt der nächste genau in dem Moment, in dem dieser endet, mit gleicher Dauer und gleichen Preisen. Hake **Guests race too** an, wenn die Gäste deines Clans auf dem Board stehen sollen.',
      ],
      outro: 'Mehr musst du nicht einrichten. Die Startwerte kommen beim Beginn aus den Hiscores.',
    },
    counting: {
      title: 'So wird gezählt',
      body: [
        'Der Gewinn jedes Spielers ist sein Wert jetzt minus sein Wert beim Start des Wettbewerbs (seine **starting line**). Der höchste Gewinn gewinnt; ein Gleichstand wird mit Namen aufgelistet, und Preise können unter gleichplatzierten aufgeteilt werden.',
        'Startlinien kommen aus den Hiscores. Danach halten die Live-Updates des Plugins das Board zwischen den Hiscore-Abfragen aktuell, sodass Spieler mit Plugin auf dem Board nach oben klettern, während sie spielen.',
        'Eine Zahl, die sinkt, wird ignoriert, und ein Gewinn, der unmöglich aussieht, wird für das Staff **markiert**, statt gezählt oder gekürzt zu werden.',
      ],
      note: {
        tag: 'Spieler: vor dem Start ausloggen',
        body: 'Die Hiscores speichern deine Werte nur, wenn du dich ausloggst. Wenn du bis kurz vor dem Start grindest, ohne dich auszuloggen, wird deine Startlinie von vor diesem Grind genommen, und der Grind zählt als Gewinn. Das Staff fängt es meist ab und korrigiert deine Startlinie, aber logge dich trotzdem einmal vor dem Start aus.',
      },
    },
    manage: {
      title: 'Den Wettbewerb führen',
      intro: 'Öffne den Wettbewerb über **Schedule** oder das Dashboard. Er hat eine Startseite und drei Reiter:',
      rows: [
        {
          term: 'Startseite',
          body: 'die **Leaderboard** (Top 25, mit der Anzahl derer, die punkten), **markierte** Gewinne, alle, die den **Clan verlassen** haben, und die Preise. Wenn er endet, die Gewinner und das **Final leaderboard**.',
        },
        {
          term: 'Startlinien',
          body: '**Started at**, **Now** und **Gained** jedes Spielers. Korrigiere eine Startlinie von Hand, wenn ein Grind vor dem Wettbewerb mitgezählt wurde, und die Rangliste folgt. **Pull current stats** aktualisiert alle; **Reset every baseline** startet alle neu aus ihren jetzigen Hiscores und löscht alle Gewinne.',
        },
        {
          term: 'Teilnehmer',
          body: 'die ganze Liste ist schon drin. **Add someone** nimmt einen Namen pro Zeile, für einen Gast oder ein Konto, das noch nicht auf der Liste steht. Einen Spieler zu entfernen löscht seine Wertung; ihn wieder hinzuzufügen gibt ihm eine neue Startlinie. **Leave one each** räumt eine Person auf, die auf mehreren Charakteren eingetragen ist. Du kannst außerdem alle Gäste auf einmal entfernen.',
        },
        {
          term: 'Einstellungen',
          body: 'Name, Termine, **Start a new one when it ends** und **Status** (nur um einen festhängenden zu lösen; er läuft von selbst weiter). Admins können ihn **Delete**n, zusammen mit seinen Teilnehmern und Wertungen.',
        },
      ],
    },
    prizes: {
      title: 'Preise und Ende',
      body: [
        'Lege Preise für bis zu 10 Plätze fest, bezahlt aus der Clan-Kasse. Du wählst, ob ein Spieler ohne Gewinn ausgezahlt werden kann und ob gleichplatzierte Plätze ihre Preise teilen. Wie sich das Geld bewegt, steht in [Die Clan-Kasse]({cofferGuide}).',
        'Er endet von selbst zu der Zeit, die du gesetzt hast. **End now** stoppt ihn früher: Gewinne zählen sofort nicht mehr, und die Ergebnisse werden auf Discord gepostet, wobei die Preise innerhalb von 15 Minuten beglichen werden.',
      ],
    },
    players: {
      title: 'Für Spieler',
      body: [
        'Du meldest dich nicht an. Wenn du beim Start auf der Clanliste stehst, bist du dabei. Finde ihn auf der Seite **Events** deines Clans, im Reiter **Clan** des Seitenpanels des Plugins mit deinem aktuellen Stand, und auf Discord, wenn er beginnt und endet.',
        'Jeder Wettbewerb hat eine eigene Seite mit der Live-Rangliste und dem Verlauf des Rennens Tag für Tag.',
        'Wenn du mit dem Plugin spielst, bleibt deine Zahl live. Ohne das Plugin zählst du trotzdem, nur im Tempo der Hiscores.',
      ],
    },
    teamsLine: "Möchtest du Teams oder Clans, die sich bei einer Fertigkeit oder einem Boss messen? Stelle das **Format** ein, wenn du es planst. Siehe [Team-Wettbewerbe]({teamCompsGuide}).",
  },
  teamComps: {
    "metaTitle": "Team-Wettbewerbe — Anvil",
    "metaDescription": "Eine Skill- oder Boss-Woche als Teams oder Clan gegen Clan auf Anvil durchführen: Spieler in Teams aufteilen, andere Clans einladen, wie Summen und Durchschnitte punkten, späte Teilnehmer und was Spieler sehen.",
    "eyebrow": "Anvil · für Clan-Staff und Spieler",
    "title": "Team-Wettbewerbe",
    "dek": "Jeder Fertigkeits- oder Boss-Wettbewerb hat ein Format. Solo ist der Standard und funktioniert wie immer. Wähle Teams, um deinen Clan in Seiten aufzuteilen, oder Clan vs clan, um gegen andere Clans in derselben Fertigkeit oder demselben Boss anzutreten.",
    "facts": [
      {
        "strong": "Drei Formate",
        "rest": "Solo, Teams, Clan vs clan"
      },
      {
        "strong": "Summen entscheiden",
        "rest": "mit einem Durchschnitt pro Spieler"
      },
      {
        "strong": "Ein Host bearbeitet",
        "rest": "Partner-Clans schauen zu"
      }
    ],
    "footnote": "Grundlagen zu Skill und Boss der Woche stehen unter [Skill and Boss of the Week]({weeklyGuide}). Möchtest du lieber, dass Clans auf Bingo-Boards antreten? Siehe [Einen Gast-Clan hosten]({clanVsClanGuide}).",
    "teams": {
      "title": "Teams einrichten",
      "intro": "Teams teilt deinen eigenen Clan in Seiten auf. Das dauert etwa eine Minute:",
      "steps": [
        "Plane einen Wettbewerb wie gewohnt. Stelle **Format** auf **Teams**.",
        "Gib deine Teamnamen ein. Alle Eingetragenen werden gleichmäßig nach aktuellem Level oder KC verteilt, damit die Seiten fair starten.",
        "Lass **Late joiners go into the smallest team** aktiviert, wenn Leute nach dem Start dazukommen dürfen. Schalte es aus, um die Teams festzuhalten.",
        "Um später etwas zu ändern, öffne den Wettbewerb und wähle **Teams** in seiner Admin-Seitenleiste. Dort kannst du:"
      ],
      "rows": [
        {
          "term": "Umbenennen und Farbe ändern",
          "body": "gib jedem Team einen Namen und eine Farbe, die Spieler wiedererkennen."
        },
        {
          "term": "Teams hinzufügen und löschen",
          "body": "starte mit zwei und füge ein drittes hinzu oder entferne eines, das du nicht mehr brauchst."
        },
        {
          "term": "Spieler verschieben",
          "body": "schicke jemanden in ein anderes Team. Praktisch für Freunde, die zusammen spielen wollen."
        },
        {
          "term": "Auto-Balance",
          "body": "drücke **Auto-balance by current level/KC**, um alle wieder gleichmäßig zu verteilen."
        },
        {
          "term": "Late joiners",
          "body": "schalte die Option für späte Teilnehmer ein oder aus. Ist sie aktiv, treten neue Spieler dem kleinsten Team bei."
        }
      ],
      "note": {
        "tag": "Kein Team, kein Problem",
        "body": "Ein Spieler ohne Team zählt weiterhin auf dem individuellen Board. Er fließt nur nicht in eine Teamsumme ein."
      },
      "outro": "Ein wiederkehrender Wettbewerb übernimmt seine Teams in die nächste Woche und verteilt sie erneut."
    },
    "clans": {
      "title": "Clan gegen Clan einrichten",
      "intro": "Clan vs clan lässt andere Clans an deinem Wettbewerb teilnehmen, so viele du willst. Du bist der Host, die anderen Clans sind Partner.",
      "steps": [
        "Als Admin oder höher im Host-Clan setzt du **Format** auf **Clan vs clan**.",
        "Lade die anderen Clans über ihre Adresse ein. Tu das im Erstellformular oder später auf der **Clans**-Seite des Wettbewerbs.",
        "Der Owner oder Admin des eingeladenen Clans nimmt auf seiner Seite **Manage members** oder in der Liste **Events** an oder lehnt ab. Ein Moderator kann das nicht. Niemand aus diesem Clan wird eingetragen, bis er annimmt.",
        "Bei Annahme wählt er, wer antritt: **All members** seines Rosters oder **Selected people**, die er auswählt. Das kann er später auf derselben Karte ändern.",
      ],
      "body": [
        "Der Partner-Clan kann die Rangliste auf seiner eigenen Seite unter `/c/<slug>/weekly/<id>` verfolgen. Sie ist nur lesbar. Nur der Host bearbeitet den Wettbewerb.",
        "Um einen Clan zu entfernen, nimm ihn auf der **Clans**-Seite heraus. Seine Spieler werden vom Board entfernt.",
        "Ein wiederkehrender Wettbewerb verschickt jede Woche neue Einladungen, daher muss jeder Clan erneut zusagen.",
        "Unerwünschte Einladungen? Wähle auf der Einladung **Decline & block this clan**. Spätere Einladungen dieses Clans werden still abgelehnt, und du kannst die Sperre unter **Settings → Blocked clans** wieder aufheben.",
      ],
      "note": {
        "tag": "Adresse teilen",
        "body": "Die Adresse eines Clans ist der kurze Name in seiner Webadresse. Frag den Admin des anderen Clans danach, bevor du ihn einlädst."
      }
    },
    "scoring": {
      "title": "So wird gewertet",
      "body": [
        "Eine Team- oder Clan-Summe ist die Summe der Gewinne seiner Mitglieder. Gewinne werden genauso gezählt wie auf dem individuellen Board.",
        "Neben jeder Summe siehst du außerdem einen **average per player**, sodass ein Team mit 8 und ein Team mit 12 Spielern trotzdem verglichen werden können.",
        "Bei gleicher Summe rangiert höher, wer sie zuerst erreicht hat."
      ]
    },
    "players": {
      "title": "Was Spieler sehen",
      "body": [
        "Die Wettbewerbsseite zeigt zuerst die Rangliste der Teams oder Clans. Öffne eine davon, um deren Spieler zu sehen. Dein eigenes Team oder Clan ist hervorgehoben.",
        "Discord-Posts zu Beginn, zur Halbzeit und am Ende zeigen die Rangliste. Bei Clan vs clan gehen sie an den Kanal jedes Clans, und deiner ist mit **← you** markiert.",
        "Im Seitenpanel des Plugins siehst du, wo dein Team steht.",
        "Du musst dich nicht anmelden. Wenn dein Clan alle Mitglieder einträgt und du auf dem Roster stehst, bist du dabei. Wenn er Personen auswählt, bist du dabei, sobald du ausgewählt wurdest.",
        "Du willst nicht teilnehmen? Drücke **Opt out** neben **You’re in** auf der Wettbewerbsseite, in der Events-Liste oder im Plugin. Du verlässt das Board nur für diesen einen Wettbewerb und kannst während er läuft wieder beitreten.",
      ]
    },
    "faq": {
      "title": "Fragen",
      "intro": "Die Fragen, die Clan-Staff und Spieler am häufigsten stellen:",
      "rows": [
        { term: "Unsere Teams haben unterschiedliche Größen. Ist das unfair?", body: "Nicht an sich. Die Summen entscheiden über das Ranking, aber jedes Team zeigt außerdem einen Durchschnitt pro Spieler, damit du siehst, wie ein kleineres Team wirklich abschneidet." },
        { term: "Was ist mit Spielern, die später dazukommen?", body: "Mit eingeschaltetem Schalter für späte Teilnehmer kommen sie ins kleinste Team. Ist er aus, zählen sie nur auf dem Einzel-Board. Du kannst sie jederzeit von Hand auf der **Teams**-Seite verschieben." },
        { term: "Kann der andere Clan unseren Wettbewerb bearbeiten?", body: "Nein. Partner-Clans sehen die Rangliste nur lesend. Nur der Host-Clan kann den Wettbewerb ändern." },
        { term: "Kann ich bei einem Wettbewerb aussetzen?", body: "Ja. Drücke **Opt out** auf der Wettbewerbsseite, in der Events-Liste oder im Plugin. Nur dieser Wettbewerb ist betroffen, und du kannst während er läuft wieder beitreten." },
        { term: "Wie viele Clans können antreten?", body: "So viele du einlädst, bis zu 50 in einem Wettbewerb. Jeder Clan sieht seine eigene Seite in der Rangliste und in seinen Discord-Posts markiert." },
        { term: "Ein anderer Clan lädt uns immer wieder ein. Können wir das stoppen?", body: "Ja. Ein Owner oder Admin wählt auf der Einladung **Decline & block this clan**. Spätere Einladungen werden abgelehnt, ohne dass der Clan etwas erfährt. Die Sperre kannst du jederzeit unter **Settings → Blocked clans** aufheben." },
        { term: "Wenn wir einmal zusagen, sind wir dann jede Woche dabei?", body: "Nein. Ein wiederkehrender Wettbewerb verschickt jede Woche neue Einladungen, und ein Owner oder Admin muss jede einzelne annehmen." },
      ]
    }
  },

  clanEvents: {
    metaTitle: 'Clan-Events und der Terminplan — Anvil',
    metaDescription: 'Clan-Events auf Anvil planen: Massen, Ausflüge und Treffen, wöchentliche Wiederholungen, „Ich bin dabei“ und Anmeldungen mit Plätzen, Fragen und Gebühren, Discord-Posts und Erinnerungen, Auszahlungen, Umfragen und der Terminplan, der Lücken zeigt.',
    eyebrow: 'Anvil · für Clan-Staff',
    title: 'Clan-Events und der Terminplan',
    dek: 'Nicht alles ist ein Board. Ein Clan-Event ist eine Masse, ein Raid-Abend, eine Drop-Party oder ein Treffen: eine Zeit und ein Ort, auf Discord gepostet und erinnert, mit so viel oder so wenig Anmeldung, wie du willst.',
    facts: [
      {
        strong: 'Einmal oder jede Woche',
        rest: 'mit optionalem Enddatum',
      },
      {
        strong: 'Drei Wege mitzumachen',
        rest: 'Info, „Ich bin dabei“ oder Anmeldungen',
      },
      {
        strong: 'Erinnerung',
        rest: '15 Minuten vorher, dann beim Start',
      },
    ],
    footnote:
      'Wöchentliche Wettbewerbe stehen unter [Skill and Boss of the Week]({weeklyGuide}); Gebühren und Preise unter [Fees and payouts]({feesGuide}). Erinnerungsposts nutzen die Nachrichtenvorlagen deines Clans, erklärt unter [Settings, page by page]({settingsGuide}).',
    create: {
      title: 'Einen planen',
      intro: 'Öffne **Clan events** im Admin-Menü und fülle das Formular aus:',
      rows: [
        {
          term: 'Name, Zeit, Dauer',
          body: '**Name**, **Starts (your time)** in deiner eigenen Zeitzone, und **Minutes**.',
        },
        {
          term: 'Wiederholungen',
          body: '**Just once** oder **Every week**, mit optionalem Datum **Until**.',
        },
        {
          term: 'Wo',
          body: '**Where**, **World** und **Host**, dazu ein Bild: wähle einen Boss oder Skill oder lade dein eigenes hoch.',
        },
        {
          term: 'Details',
          body: 'Ausrüstung, Anforderungen, was mitzubringen ist.',
        },
        {
          term: 'Wer kommt',
          body: '**Just information** (kein Button, keine Zählung), **„I’m going“** (ein Tippen, zeigt eine Zählung) oder **Sign-ups** (Plätze, Fragen und eine Gebühr).',
        },
        {
          term: 'Discord',
          body: '**Post to** einen Kanal (oder den Standardkanal des Clans), optional die Kanäle **Chat**, **Guide** und **Voice** zum Verlinken, und ob die Mitgliedsrolle bei der Ankündigung, der Erinnerung und dem Start angepingt wird.',
        },
      ],
      outro: 'Drücke **Schedule it**. Auszahlungen und eine Umfrage fügst du danach über die eigene Seite des Events hinzu.',
    },
    discord: {
      title: 'Was Discord sieht',
      body: [
        'Die Ankündigung erscheint, wenn du sie planst, und wird an Ort und Stelle bearbeitet, sobald du etwas änderst, damit es nie eine veraltete Kopie gibt. Ein sich wiederholendes Event ist mit **every week** markiert.',
        'Fünfzehn Minuten vorher postet es **Starting in 15 minutes**, und beim Start **Starting now**. Wenn du die Zeit verschiebst, wandern die Erinnerungen mit. Wird es abgesagt (**Cancel**), markiert der Post **Cancelled**, damit niemand auftaucht.',
      ],
    },
    manage: {
      title: 'Anmeldungen, Gebühren und Auszahlungen',
      intro: 'Öffne das Event, um zu ändern, was es nutzt. Alles beginnt ausgeschaltet:',
      rows: [
        {
          term: 'Anmeldungen',
          body: 'mit **Places** (leer für kein Limit), wann **Sign-ups close**, und **Sign-up questions**. **You approve each one** lässt jede Anmeldung auf das Staff warten.',
        },
        {
          term: 'Button „I’m going“',
          body: 'aus macht es zu reiner Information: kein Button oder keine Zählung auf der Seite, im Plugin oder auf Discord.',
        },
        {
          term: 'Teilnahmegebühr',
          body: 'schaltet Anmeldungen ein. Füge eigene Gold unter **Added to the pot** zum Topf hinzu.',
        },
        {
          term: 'Auszahlungen',
          body: 'der Topf sind die Gebühren plus alles, was du hinzugefügt hast. Benenne **Who** was bekommt und **For** wofür, und markiere jede als **Paid**. Anvil warnt dich, wenn du mehr auszahlst als im Topf ist.',
        },
        {
          term: 'Umfrage danach',
          body: 'öffnet sich, sobald es endet. Nur das Staff sieht die Antworten. Hatte es Anmeldungen, werden nur die Angemeldeten gefragt.',
        },
        {
          term: 'Ein wöchentliches Event',
          body: '**Every week is…** **Its own** (Anmeldungen, Topf und Umfrage jede Woche) oder **One run** (eine Anmeldung, ein Topf und eine Umfrage für die ganze Reihe).',
        },
      ],
    },
    players: {
      title: 'Was Mitglieder sehen',
      body: [
        'Die Eventseite zeigt **When**, **Where**, **Host**, **Discord**, **Entry** und **Prizes**, mit **Live now**, solange es läuft. Mitglieder drücken **I’m going** oder **Register**, oder **Ask to sign up**, wenn das Staff jede Anmeldung genehmigt. Es steht auch im Reiter **Clan** des Seitenpanels des Plugins, mit denselben Buttons.',
        'Nur Mitglieder des Clans können sagen, dass sie kommen, oder sich anmelden.',
      ],
    },
    calendar: {
      title: 'Der Terminplan',
      body: [
        '**Schedule** legt Boards, wöchentliche Wettbewerbe und Clan-Events auf einen Kalender, mit einem Filter für jeden.',
        'Jeder Zeitraum von zwei oder mehr Tagen ohne etwas darin wird als Lücke markiert, mit **Fill the gap**, um dort etwas zu planen. Nutze es, damit der Clan zwischen großen Events beschäftigt bleibt, statt dass eine ruhige Zeit von zwei Wochen verstreicht.',
      ],
    },
  },
  challenges: {
    metaTitle: 'Challenges und Friends-Events — Anvil',
    metaDescription: 'Duelle auf Anvil (wer zuerst einen Drop hat, die meisten Kills oder die meisten XP in 1 Stunde, 24 Stunden oder 7 Tagen) und Friends-Events für Supporter: private Boards für deine Freunde hinter einem Einladungslink.',
    eyebrow: 'Anvil · für Spieler',
    title: 'Challenges und Friends-Events',
    dek: 'Zwei Wege, gegen Leute zu spielen, die du kennst, ohne ein Clan-Event: eine **Challenge** ist ein Spieler gegen einen anderen, und ein **Friends-Event** ist ein privates Board für eine Gruppe, hinter einem Einladungslink.',
    facts: [
      {
        strong: '1 Stunde bis 7 Tage',
        rest: 'pro Challenge',
      },
      {
        strong: 'Prahlrechte',
        rest: 'kein Einsatz, kein Gold',
      },
      {
        strong: 'Bis zu 50 Freunde',
        rest: 'pro Friends-Event, je nach Stufe',
      },
    ],
    footnote: 'Stufen und was jede davon ausrichtet, stehen in [Anvil Supporter: Stufen und Vorteile]({supporterGuide}).',
    start: {
      title: 'Jemanden herausfordern',
      intro: 'Du brauchst einen verifizierten Charakter, und der andere ebenso.',
      steps: [
        'Öffne [Challenges](/challenges) oder drücke auf dem Profil eines Spielers auf **Challenge <name>**.',
        'Tippe unter **Who** seinen Namen ein und wähle unter **Playing as** deinen eigenen Charakter. Er muss verifiziert sein.',
        'Wähle das Rennen: **First to a drop** (bis zu 5 Gegenstände, alles Monster-Drops), **Most kills** eines Bosses oder **Most XP** in einem Skill oder insgesamt.',
        'Wähle das Zeitlimit: **1 hour**, **24 hours** oder **7 days**. Hake **OK to show the result publicly** an, wenn es dir nichts ausmacht, gesehen zu werden; öffentlich ist es nur, wenn ihr beide es anhakt.',
      ],
      outro: 'Sie bekommen eine Benachrichtigung und eine Discord-Nachricht und haben 24 Stunden, um **Accept**, **Decline** oder **Decline and block** zu wählen. Die Uhr startet, sobald sie annehmen.',
    },
    rules: {
      title: 'So wird entschieden',
      intro: 'Anvil entscheidet es selbst, innerhalb einer Minute nach dem Ende.',
      rows: [
        {
          term: 'Kills und XP',
          body: 'beide Startlinien werden genommen, wenn es angenommen wird; wer bis zum Ende mehr gewinnt, gewinnt, und gleiche Gewinne sind ein Unentschieden. Hiscores und das Plugin zählen beide, je nachdem, welcher höher ist.',
        },
        {
          term: 'Erster Drop',
          body: 'wer von euch zuerst einen der Gegenstände bekommt, gewinnt, sofort. Drops sieht nur das Plugin, also muss es bei euch beiden laufen. Wenn niemand rechtzeitig einen bekommt: ein Unentschieden.',
        },
        {
          term: 'Absagen',
          body: 'du kannst deine eigene Challenge zurückziehen, solange sie nicht beantwortet ist. Sobald sie läuft, endet sie nur, wenn ihr beide zustimmt.',
        },
      ],
    },
    limits: {
      title: 'Limits und Nein sagen',
      body: [
        'Offene Challenges (wartend oder laufend, gesendet oder empfangen) sind nach Stufe begrenzt: **1** kostenlos, **5** für Supporter, unbegrenzt für Champions und Patrons. Jeder kann bis zu 20 am Tag starten, und nur eine gleichzeitig mit derselben Person.',
        'Du willst keine? **Turn away all new challenges** ablehnen oder eine Person blockieren, wenn du ablehnst. Wer dich herausfordert, sieht in beiden Fällen dieselbe Absage, sodass er nicht erkennen kann, dass er blockiert wurde.',
        'Die Seite behält **Your record** (Siege, Niederlagen und Unentschieden), was **Open now** ist und dein **Your limit**.',
      ],
    },
    friends: {
      title: 'Ein Friends-Event ausrichten',
      body: [
        'Jeder Supporter, Champion oder Patron kann ein privates Board für Freunde über [Host](/host) → **Host for friends** → **New friends event** führen. Es ist ein vollständiges Board: Bingo oder ein Kachelrennen, vom Plugin erfasst, mit derselben Einrichtung wie beim Event eines Creators.',
        'Schicke den **Invite link**; er ist der einzige Zugang. Freunde öffnen ihn, melden sich mit Discord an und drücken **Open the event**. Beitreten ist immer kostenlos. Wenn der Link durchsickert, erstelle einen neuen: der alte hört auf zu funktionieren, und alle, die schon drin sind, bleiben drin.',
        'Ein Friends-Event wird nirgends auf Anvil gelistet und braucht keinen Clan.',
      ],
      table: {
        areaLabel: 'Stufe',
        columns: [
          'Spieler',
          'Gleichzeitig laufend',
        ],
        rows: [
          {
            area: 'Supporter',
            cells: [
              '10',
              '1',
            ],
          },
          {
            area: 'Champion',
            cells: [
              '25',
              '1',
            ],
          },
          {
            area: 'Patron',
            cells: [
              '50',
              '2',
            ],
          },
        ],
      },
      note: {
        tag: 'Wenn deine Stufe endet',
        body: 'Freunde, die schon drin sind, bleiben drin. Neue Freunde können nicht über dein neues Limit hinaus beitreten, und du kannst kein weiteres starten, bis du wieder darunter liegst.',
      },
    },
  },
  clanHall: {
    metaTitle: 'Clans, Events und Ranglisten finden — Anvil',
    metaDescription: 'Einen OSRS-Clan in der Clan Hall von Anvil finden, zwei Clans vergleichen, die wöchentlichen Spieler- und Clan-Ranglisten, die öffentliche Event-Liste und Ingame-Clan-Seiten für Clans, die nicht auf Anvil sind.',
    eyebrow: 'Anvil · für Spieler und Clans',
    title: 'Clans, Events und Ranglisten finden',
    dek: 'Anvils öffentliche Seiten zum Stöbern: die **Clan Hall**, um einen Clan zu finden, die Liste **Events**, um etwas zum Mitmachen zu finden, und das **Leaderboard**, um zu sehen, wer am meisten gewinnt.',
    facts: [
      {
        strong: 'Clan Hall',
        rest: 'nur öffentliche Clans',
      },
      {
        strong: 'Rangliste',
        rest: 'diese Woche, 30 Tage, insgesamt',
      },
      {
        strong: 'Events',
        rest: 'nur was der Gastgeber beworben hat',
      },
    ],
    footnote: 'Um deinen eigenen Clan eintragen zu lassen, siehe [Einen Clan gründen]({clanGuide}); geboostete Clans werden hervorgehoben, siehe [Einen Clan boosten]({boostsGuide}).',
    hall: {
      title: 'Die Clan Hall',
      body: [
        '[Clan Hall](/clans) listet jeden öffentlichen Clan. Suche nach Name oder Slogan und grenze dann auf **Taking members** oder **Open to challenges** ein. **Most active** (die Reihenfolge, in der sie sich öffnet) stellt Clans, deren Mitglieder diese Woche am meisten gewonnen haben, nach vorn; **Biggest** sortiert nach Mitgliederzahl.',
        'Jede Karte zeigt, ob der Clan **Recruiting** ist und wie er Gäste aufnimmt: **Guests welcome**, **Guests by approval** oder **No guests**. Geboostete Clans bekommen die hervorgehobenen Reihen oben, und Creators haben eine eigene Reihe.',
      ],
      note: {
        tag: 'Nicht gelistet?',
        body: 'Nur Clans, die auf öffentlich gestellt sind, erscheinen, und ein Clan kann seine Listung in seinen Einstellungen abschalten. Private Clans stehen nie in der Clan Hall, der Rangliste oder Vergleichen.',
      },
    },
    compare: {
      title: 'Zwei Clans vergleichen',
      body: [
        '[Compare clans](/compare/clans) stellt zwei beliebige gelistete Clans nebeneinander. Um stattdessen zwei Charaktere zu vergleichen, nutze [Compare](/compare).',
      ],
    },
    board: {
      title: 'Die Rangliste',
      body: [
        '[Leaderboard](/leaderboard) reiht Spieler und Clans nach Erfahrung, effizienten Stunden und Bossing über **This week**, **30 days** oder **All time**. Spieler lassen sich auf **Regular**-, **Ironman**-, **Hardcore**-, **Ultimate**- oder **Group**-Konten eingrenzen.',
        'Clans werden nach der XP gereiht, die ihre Mitglieder gewonnen haben. Nur verifizierte Clans, die in der Clan Hall gelistet sind, erscheinen. Die Gewinne eines Gasts zählen für seinen eigenen Clan, nicht für den, in dem er Gast ist.',
      ],
    },
    events: {
      title: 'Ein Event zum Mitmachen finden',
      body: [
        '[Events](/events) listet, was auf Anvil gerade läuft und bald kommt. Filtere nach **Live now**, **Open to join** oder **Starting this week**, nach Format oder **Solo**, nach **Anyone can join** oder **Ask or meet a rule**, und nach **Clans** oder **Creators**. **Join** bringt dich zur Anmeldung.',
        'Nur Events, deren Gastgeber **List on Anvil** eingeschaltet hat, erscheinen. Events nur für Mitglieder oder nur auf Einladung tauchen nie auf.',
      ],
    },
    ghost: {
      title: 'Ingame-Clans, die nicht auf Anvil sind',
      body: [
        'Die Seite eines Charakters nennt den Ingame-Clan, in dem er ist. Ist dieser Clan nicht auf Anvil, öffnet der Link eine schlichte Seite, die die Anvil-Spieler auflistet, die darin sind. Es ist nicht die Mitgliederliste dieses Clans, und nichts darauf macht jemanden zum Mitglied.',
        'Ist es dein Clan, richtet **Bring your clan to Anvil** einen ein. Sobald er ein öffentlicher Anvil-Clan ist, führt der Link direkt dorthin.',
      ],
    },
  },
  guideLibrary: {
    metaTitle: 'Ingame-Guides: lesen, vorschlagen und Clan-Kopien — Anvil',
    metaDescription: 'Die Guide-Bibliothek von Anvil: Raid-, Boss-, Skilling- und Geldmacher-Guides auf der Seite, im Spiel und auf Discord. Nach Level lesen, einen neuen Guide oder eine Änderung vorschlagen und wie ein Clan Bibliotheks-Guides kopiert und bearbeitet.',
    eyebrow: 'Anvil · für Spieler und Clan-Staff',
    title: 'Ingame-Guides',
    dek: 'Neben diesen Anleitungen führt Anvil eine Bibliothek mit Spiel-Guides: Raids, Bosse, Skilling und Geldmacher. Jeder kann sie lesen, jeder Angemeldete kann einen vorschlagen, und ein Clan kann eigene Kopien behalten.',
    facts: [
      {
        strong: 'Drei Level',
        rest: 'Beginner, Intermediate, Advanced',
      },
      {
        strong: 'Jeder kann vorschlagen',
        rest: 'das Staff prüft jeden',
      },
      {
        strong: '/guide',
        rest: 'postet einen auf Discord',
      },
    ],
    footnote: 'Slash-Befehle stehen in [Slash-Befehle]({commandsGuide}).',
    read: {
      title: 'Einen Guide lesen',
      body: [
        'Öffne den Reiter **In-game guides** auf der Guide-Seite oder [/guides](/guides) auf der Seite deines Clans. Die Liste eines Clans enthält seine eigenen Guides plus alle Bibliotheks-Guides, die er nicht kopiert hat.',
        'Viele Guides haben oben einen Level-Schalter: **Beginner**, **Intermediate** und **Advanced**. Die Teile für andere Level klappen zu, sodass ein Neuling und ein Speedrunner dieselbe Seite lesen.',
        'Auf Discord postet `/guide` und der Anfang eines Namens die Karte eines Guides mit einem Link zur vollständigen Seite.',
      ],
    },
    propose: {
      title: 'Einen Guide oder eine Änderung vorschlagen',
      body: [
        'Angemeldet, öffne [Propose a guide](/guides/propose), um einen neuen zu schreiben oder eine Änderung an einem bestehenden Bibliotheks-Guide vorzuschlagen. Sag dem Prüfer, was du geändert hast und warum; du kannst deine Änderungen vor dem Absenden gegen den aktuellen Guide vergleichen.',
        'Drücke **Send for review**. [My guide proposals](/guides/proposals) zeigt jeden als **pending**, **approved**, **rejected** oder **withdrawn**, mit der Notiz des Prüfers, sobald er antwortet. Solange er wartet, kannst du ihn bearbeiten oder **Withdraw**n. Du kannst 5 gleichzeitig wartend haben.',
        'Nichts geht live, bis die Guide-Editoren von Anvil es genehmigen. Eine genehmigte Änderung aktualisiert auch jede Clan-Kopie, die nicht verändert wurde.',
      ],
    },
    clan: {
      title: 'Die Guides deines Clans',
      intro: 'Admins und Moderatoren, die Guides schreiben dürfen, verwalten sie unter **Guides** im Admin-Menü.',
      rows: [
        {
          term: 'Bibliotheks-Guides auf unserer Seite zeigen',
          body: 'an: Bibliotheks-Guides, die du nicht kopiert hast, erscheinen auch auf deiner Seite Guides, immer aktuell.',
        },
        {
          term: 'In unsere Guides kopieren',
          body: 'erstellt eine Clan-Kopie. Sie **folgt der Bibliothek**, bis du sie bearbeitest, und übernimmt jede Änderung der Bibliothek.',
        },
        {
          term: 'Eine Kopie bearbeiten',
          body: 'macht sie **customised**, also eigen für den Clan. Ändert sich der Bibliotheks-Guide später, zeigt sie **update available**: nimm die neue Version oder behalte deine.',
        },
        {
          term: 'Neuer Guide',
          body: 'schreibt einen, den nur dein Clan hat, etwa eigene Raid-Regeln oder einen Massen-Guide.',
        },
      ],
      note: {
        tag: 'Sie posten',
        body: 'Guides können in einen Discord-Kanal gepostet werden, und diese Posts werden an Ort und Stelle bearbeitet, wenn sich der Guide ändert.',
      },
    },
  },
  luckRecords: {
    metaTitle: 'Drop-Chancen, Glück und Rekorde — Anvil',
    metaDescription:
      'Was die Chance-Zeile auf einem Drop-Feld bedeutet, wie Anvil das Glück berechnet (spooned, dry oder on rate), was effiziente Stunden sind und wo dein bester Tag, deine beste Woche, dein bester Monat und dein bestes Jahr gespeichert werden.',
    eyebrow: 'Anvil · für Spieler',
    title: 'Drop-Chancen, Glück und Rekorde',
    dek:
      'Anvil kann dir sagen, wie selten ein Drop ist, wie lange er meist dauert und wie viel Glück du hattest. Außerdem merkt es sich deine besten Tage. Diese Seite erklärt die Zahlen.',
    facts: [
      {
        strong: 'Raten',
        rest: 'stammen aus dem OSRS Wiki',
      },
      {
        strong: 'Glück',
        rest: 'erwartete Killzahlen gegen deine echten',
      },
      {
        strong: 'Rekorde',
        rest: 'enthalten den Verlauf ab dem Zeitpunkt, an dem Anvil dein Konto zu erfassen begann',
      },
    ],
    footnote:
      'Deine eigenen Seiten stehen unter [Your profile, Wrapped and Compare]({profileGuide}). Schalter stehen unter [Settings, page by page]({settingsGuide}).',
    odds: {
      title: 'Die Chancen auf einem Drop-Feld',
      intro:
        'Öffne ein Drop-Feld, und du siehst bis zu acht Zeilen, eine pro Item mit bekannten Chancen. Eine Zeile sieht so aus:',
      body: [
        '`Item: 1 in 512 from Boss · ~512 kills ≈ 9.4 h at 55/h`',
        'Kann das Item bei einem Kill mehr als einmal gewürfelt werden, steht außerdem **(×2 rolls)** dabei. Kennt Anvil das Tempo, in dem Spieler diesen Boss töten, fehlt der Stundenteil.',
      ],
      rows: [
        {
          term: '1 in N',
          body: 'die Chance auf den Drop bei einem Kill, aus der Quelle, über die er am schnellsten zu bekommen ist.',
        },
        {
          term: 'Erwartete Kills',
          body:
            'die durchschnittliche Anzahl an Kills, die er braucht. Sie wird aus den Chancen und der Anzahl der Würfe berechnet.',
        },
        {
          term: 'Stunden',
          body:
            'erwartete Kills geteilt durch die Kills pro Stunde, die Spieler üblicherweise schaffen. Es ist ein Anhaltspunkt, kein Versprechen.',
        },
      ],
      note: {
        tag: 'Durchschnitt, keine Grenze',
        body:
          'Die Hälfte aller Spieler bekommt ihn vor den erwarteten Kills, und manche brauchen weit mehr. Nutze es, um die Größe eines Tiles einzuschätzen, nicht um zu sagen, wann er kommt.',
      },
    },
    luck: {
      title: 'Glück: spooned, dry oder on rate',
      body: [
        'Glück vergleicht die Kills, die du gemacht hast, mit den Kills, die es hätte brauchen sollen. Hast du den Drop in weniger Kills als erwartet, bist du **spooned**. Hast du viele Kills gemacht und immer noch nichts, bist du **dry**. Dazwischen bist du **on rate**.',
        'Anvil markiert dich nur dann als **dry** oder **spooned**, wenn es ungewöhnlich ist: etwa eine Chance von eins zu zwanzig oder seltener. Es zeigt, wie viele du hast gegenüber wie vielen erwartet wurden, und wie weit du voraus oder im Rückstand bist.',
        'Der Tab **Luck** auf der Members-Seite listet die trockensten und glücklichsten Leute in deinem Clan. Plugin-Posts für seltene Drops können außerdem eine Glückszeile tragen, etwa einen Spitzenprozentsatz oder wie viele Spieler ihn inzwischen gehabt hätten.',
      ],
    },
    source: {
      title: 'Woher die Zahlen kommen',
      body: [
        'Drop-Raten stammen aus dem OSRS Wiki und werden jeden Tag aktualisiert. Killraten für die Stunden kommen aus den Geldmach-Guides des Wiki. Wo eine Rate eine sorgfältige Schätzung ist, behandelt Anvil sie auch so.',
        'Wenn eine Rate falsch aussieht, ist das Wiki der richtige Ort zur Korrektur. Anvil übernimmt die Änderung.',
      ],
    },
    records: {
      title: 'Rekorde und effiziente Stunden',
      body: [
        'Anvil speichert deinen besten **day**, deine beste **week**, deinen besten **month** und dein bestes **year** für XP, Bosskills und effiziente Stunden. Tage sind UTC, und Wochen beginnen am Montag.',
        'Rekorde reichen zurück bis zu dem Zeitpunkt, an dem Anvil dein Konto zu erfassen begann: Beim ersten Öffnen füllt Anvil sie aus deinem täglichen Verlauf auf und hält sie danach aktuell. Ein Rekord ändert sich nur, wenn du deine alte Bestleistung schlägst.',
        'Deine eigenen siehst du auf der Seite deines Charakters unter **Records**. Die Rekordhalter deines Clans findest du unter **Members → Records**.',
        '**Efficient hours played** ist, wie lange deine Gewinne mit guten Trainingsmethoden dauern würden, damit ein schneller Skill und ein langsamer verglichen werden können. **Efficient hours bossed** macht dasselbe für Kills. Die Raten stammen aus dem OSRS Wiki, und Ironman-Accounts nutzen ihre eigenen Raten.',
      ],
    },
  },

  clips: {
    metaTitle: 'Clips mit OBS — Anvil',
    metaDescription: 'Richte Anvil-Clips ein: OBS’ WebSocket-Server und Replay Buffer, die RuneLite-Einstellungen, Spielen auf mehreren Clients mit Source Record, Installation von Source Record unter Windows, macOS und Linux und was jede Warnung bedeutet.',
    eyebrow: 'Für Spieler',
    title: 'Clips mit OBS',
    dek: 'Clips kommen von Anvil Reel, einem zweiten RuneLite-Plugin. Wenn einer deiner gewählten Momente passiert, speichert es die letzten Sekunden aus OBS und postet das Video auf Discord. Diese Seite richtet das ein, auf einem Client oder auf mehreren.',
    facts: [
      {
        strong: 'Anvil Reel',
        rest: 'aus dem Plugin Hub, angemeldet über dessen Seitenleiste',
      },
      {
        strong: 'OBS 28 oder neuer',
        rest: 'hat alles eingebaut',
      },
      {
        strong: 'Source Record',
        rest: 'nur wenn du auf mehreren Clients spielst',
      },
      {
        strong: 'Posts',
        rest: 'in den Clips-Kanal deines Clans oder in deinen eigenen Webhook',
      },
    ],
    footnote: 'Die Installation des Plugins selbst steht im [Setup-Guide für Spieler]({pluginGuide}). Deine übrigen Post-Schalter findest du unter [Einstellungen, Seite für Seite]({settingsGuide}).',
    what: {
      title: 'Was ein Clip ist',
      body: [
        'OBS kann die letzten Sekunden des Aufgenommenen in seinem **Replay Buffer** behalten. Wenn einer deiner gewählten Momente passiert (ein Pet, ein wertvoller Drop, ein Level und so weiter) oder du deinen Clip-Hotkey drückst, sagt Anvil Reel OBS, dass es den Buffer speichern soll. Anvil postet das Video dann in den Clips-Kanal deines Clans oder in deinen eigenen Webhook.',
        '**Anvil Reel installieren.** Öffne in RuneLite den Plugin Hub, suche nach **Anvil Reel** und drücke **Install**. Drücke in dessen Seitenleiste **Sign in with Discord**. Angemeldet übernimmt es alle Clip-Einstellungen aus deinen Anvil-Einstellungen, du musst also nichts hineinkopieren. Es zeichnet außerdem deine Sessions und Raids auf und streamt sie live auf Anvil. Das ist schonend für deine Verbindung und braucht gar kein OBS.',
        '**Ohne Anmeldung** macht Anvil Reel nur OBS-Clips: Füge einen Discord-Webhook in seine Einstellungen **Without signing in** ein und hake die Momente an, die geclippt werden sollen. Es speichert den Clip und postet ihn selbst in diesen Webhook. Ein Clip, der für Discord zu groß ist, wird ohne Video gepostet, mit dem Hinweis, deine OBS-Bitrate zu senken. Aufnahme und Live erfordern eine Anmeldung.',
        'Aktiviere es unter [Settings → Posts & alerts → Clips](/settings/posts#posts-clips) und hake die Momente an, die du willst. Mit aktiviertem **Share my clips with my clan** gehen Clips in den Clips-Kanal deines Clans, sofern es einen gibt. Sonst gehen sie an deine eigenen Webhooks, die Clips annehmen. Ohne beides werden die Clips unter **Your clips** in deinem Anvil-Profil gespeichert.',
      ],
    },
    obs: {
      title: 'OBS einrichten',
      intro: 'Du brauchst OBS Studio 28 oder neuer auf demselben Computer wie RuneLite. Der WebSocket-Server, mit dem Anvil spricht, ist eingebaut.',
      steps: [
        'Öffne in OBS **Tools → WebSocket Server Settings**. Hake **Enable WebSocket server** an. Lass **Server Port** auf **4455**, hake **Enable Authentication** an und setze ein Passwort. Drücke **OK**.',
        'Öffne in RuneLite die Einstellungen des Anvil-Reel-Plugins und den Bereich **OBS**. Trage denselben Port und dasselbe Passwort in **OBS port** und **OBS password** ein. **OBS host** ist `localhost` oder die eigene Netzwerkadresse dieses Computers. OBS auf einem anderen Computer kann nicht verwendet werden, weil das Plugin die gespeicherte Clip-Datei lesen muss.',
        'Geh zurück zu OBS, öffne **Settings → Output** und hake **Enable Replay Buffer** an (im erweiterten Modus hat es einen eigenen Tab **Replay Buffer**). 30 Sekunden sind eine gute **Maximum Replay Time**. Drücke **OK**.',
        'Stell sicher, dass deine Szene das Spiel zeigt, zum Beispiel eine **Window Capture** oder **Game Capture** von RuneLite.',
      ],
      outro: 'Das war’s. Wenn Anvil sich mit OBS verbindet, startet es den Replay Buffer für dich. Willst du auch manuell clippen? Stelle den **Clip hotkey** im Bereich **Hotkeys** von Anvil Reel ein. Er clippt die letzten Sekunden, wenn Clips in deinen Einstellungen aktiv ist.',
    },
    clients: {
      title: 'Auf mehreren Clients spielen',
      body: [
        'OBS nimmt ein Bild auf. Wenn du zwei Clients spielst, könnte ein Clip von dem einen den anderen zeigen.',
        'Die Lösung ist **Source Record**, ein kostenloses OBS-Plugin von Exeldro ([so installierst du es](#install)). Installiere es und aktiviere dann **I play on more than one client** in denselben Clips-Einstellungen. Anvil fügt jedem Capture eines RuneLite-Fensters einen Source-Record-Filter **Anvil clips** hinzu, mit eingeschaltetem Replay Buffer und ausgeschalteter Aufnahme, sodass jeder Client sein eigenes Fenster clippt.',
      ],
      rows: [
        {
          term: 'Eine Aufnahme pro Client',
          body: 'jeder Client braucht seine eigene **Window Capture** in OBS, die auf sein eigenes Fenster zeigt.',
        },
        {
          term: 'Der Fenstertitel',
          body: 'jedes Fenster muss in seinem Titel **RuneLite - dein Name** anzeigen, das tut RuneLite standardmäßig. So findet Anvil die richtige Aufnahme.',
        },
        {
          term: 'Unter Windows',
          body: 'Anvil legt die Aufnahmen für dich an. Wenn OBS keine Aufnahme des Fensters eines Clients hat, erstellt Anvil eine Szene namens **Anvil captures** mit einer **Window Capture** namens **Anvil dein Name** für diesen Client. Du musst diese Szene nie anzeigen.',
        },
        {
          term: 'Unter Linux und macOS',
          body: 'füge die Aufnahmen selbst auf die gleiche Weise hinzu: Erstelle eine Szene, zu der du nie wechselst, und lege dort pro Client eine **Window Capture** an. Source Record nimmt sie weiterhin auf, auch wenn diese Szene nicht live ist, sodass dein Stream-Layout unverändert bleibt.',
        },
        {
          term: 'Wo Clips gespeichert werden',
          body: 'Clips pro Client landen in `.runelite/plugin-data/anvil-reel/clips/<Charaktername>/` in deinem Benutzerordner: `C:\\Users\\<du>\\.runelite\\…` unter Windows, `/Users/<du>/.runelite/…` unter macOS und `/home/<du>/.runelite/…` unter Linux. Anvil setzt dies bei jeder Verbindung für den Filter **Anvil clips**, daher stimmt es auf jedem Computer. Clips, die älter als 7 Tage sind, werden von dort automatisch gelöscht. Bei einem einzigen Client gehen die Clips in den eigenen Aufnahmeordner von OBS.',
        },
        {
          term: 'Ohne Source Record',
          body: 'ein Client wird nur geclippt, solange sein Fenster in OBS auf dem Bildschirm ist.',
        },
      ],
    },
    install: {
      title: 'Source Record installieren',
      intro: 'Lade es von der [Source-Record-Seite im OBS-Forum](https://obsproject.com/forum/resources/source-record.1285/) oder aus [den GitHub-Releases](https://github.com/exeldro/obs-source-record/releases). Schließe zuerst OBS und wähle dann die Datei für dein System.',
      rows: [
        {
          term: 'Windows',
          body: 'starte **source-record-…-windows-installer.exe** und folge den Schritten. Oder entpacke **source-record-…-windows.zip** und kopiere die Ordner in deinen OBS-Ordner, meist `C:\\Program Files\\obs-studio\\`, und führe sie mit dem Vorhandenen zusammen. Wenn OBS sagt, das Plugin konnte nicht geladen werden, installiere das neueste Microsoft Visual C++ Redistributable.',
        },
        {
          term: 'macOS',
          body: 'öffne die **.pkg** und folge den Schritten. **macos-universal** funktioniert auf jedem Mac. Es gibt auch **macos-arm64** (Apple Silicon) und **macos-x86_64** (Intel)-Builds.',
        },
        {
          term: 'Linux',
          body: 'entpacke **source-record-…-ubuntu-22.04.tar.gz** nach `~/.config/obs-studio/plugins/` (lege den Ordner an, falls er fehlt). Am Ende sollte `~/.config/obs-studio/plugins/source-record/bin/64bit/source-record.so` existieren. Kein sudo nötig.',
        },
        {
          term: 'Linux, OBS als Flatpak',
          body: 'Source Record gibt es auf Flathub als OBS-Erweiterung. Führe `flatpak install flathub com.obsproject.Studio.Plugin.SourceRecord` aus.',
        },
      ],
      outro: 'Starte OBS dann neu. Klicke eine beliebige Quelle mit der rechten Maustaste an, öffne **Filters** und drücke **+**: **Source Record** steht in der Liste.',
      note: {
        tag: 'Zur OBS-Version passend',
        body: 'Jedes Source-Record-Update ist für einen Bereich von OBS-Versionen gebaut, und die Forum-Seite sagt, welche. Halte beides aktuell. Wenn OBS nach der Installation nicht startet oder **Source Record** in der Liste fehlt, passt der Build nicht zu deinem OBS.',
      },
    },
    trouble: {
      title: 'Wenn das Plugin warnt',
      intro: 'Wenn Clips nicht funktionieren können, zeigt das Plugin eine kurze Zeile im Spiel. Hier steht, was jede bedeutet.',
      rows: [
        {
          term: 'Anvil clips: set the OBS host in RuneLite (Anvil Reel, OBS)',
          body: '**OBS host** ist in den **OBS**-Einstellungen von Anvil Reel leer. Trage dort `localhost` ein oder die eigene Netzwerkadresse dieses Computers.',
        },
        {
          term: 'Anvil clips: OBS isn\'t reachable',
          body: 'OBS läuft nicht, sein WebSocket-Server ist aus oder der Port in den **OBS**-Einstellungen von Anvil Reel stimmt nicht. Prüfe **Tools → WebSocket Server Settings** in OBS.',
        },
        {
          term: 'Anvil clips: OBS replay buffer is off',
          body: 'der Replay Buffer läuft nicht. Drücke in OBS unter **Controls** auf **Start Replay Buffer**. Anvil startet ihn beim Verbinden, aber wenn du ihn selbst stoppst, bleibt er gestoppt.',
        },
        {
          term: 'Anvil clips: turn on Replay Buffer in OBS (Settings, Output)',
          body: 'Anvil hat versucht, den Replay Buffer zu starten, aber OBS hat abgelehnt, weil er nicht aktiviert ist. Hake **Enable Replay Buffer** unter **Settings → Output** an.',
        },
        {
          term: 'Anvil clips: OBS refused the password',
          body: 'das Passwort in RuneLite ist nicht das, das OBS hat. **Show Connect Info** in den WebSocket-Einstellungen von OBS zeigt es, also kopiere es von dort.',
        },
        {
          term: 'Anvil clips: OBS has a password, put it in RuneLite (Anvil Reel, OBS)',
          body: 'Der WebSocket-Server von OBS braucht ein Passwort, und **OBS password** in RuneLite ist leer. Öffne in OBS **Tools → WebSocket Server Settings**, klicke auf **Show Connect Info** und kopiere das Passwort in RuneLite.',
        },
        {
          term: 'Anvil clips: install Source Record in OBS for per-client clips',
          body: '**I play on more than one client** ist an, aber OBS hat kein Source Record. [Installiere es](#install) und starte OBS neu oder schalte den Schalter aus.',
        },
      ],
      note: {
        tag: 'Große Clips',
        body: 'Discord nimmt Dateien bis 10 MB an. Ein größerer Clip wird auf den Moment gekürzt und vor dem Posten automatisch verkleinert.',
      },
    },
  },
};

export default de;
