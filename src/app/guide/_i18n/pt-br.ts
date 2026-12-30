import type { PartialGuideDict } from './en';

// Português (Brasil) — Brazilian Portuguese.
//
// Mesma convenção dos outros arquivos de idioma: fica em inglês tudo o que o leitor realmente vê na
// tela do Anvil, do RuneLite e do OBS —— os menus do RuneLite e do OBS, as linhas de chat que o
// próprio plugin imprime e os rótulos do painel administrativo do Anvil (em inglês enquanto aquelas
// telas não forem traduzidas). Traduzir “Tracked drop detected” faz com que quem procura aquela linha
// nunca mais a encontre. Os rótulos da interface do Discord (menus, configurações, nomes de
// permissões) seguem a tradução oficial do Discord em Português do Brasil: “Copiar ID do servidor”,
// “Configurações do servidor → Cargos”, “Gerenciar webhooks”.
// Todo o resto —— as explicações, a ordem, o porquê —— está em português.

const ptBr: PartialGuideDict = {
  common: {
    contents: 'Conteúdo',
    step: 'Passo',
    optional: 'opcional',
    minRead: 'leitura de {n} min',
    copyLink: 'Copiar um link para esta seção',
    linkCopied: 'Link copiado',
    language: 'Idioma',
    partialNotice:
      'Este guia está traduzido para {language} apenas em parte. O que ainda não foi traduzido aparece em inglês.',
    backToGuides: 'Todos os guias',
    unreviewedNotice:
      'Esta tradução para {language} ainda não foi revisada por um falante nativo. Se alguma frase soar errada, a [página em inglês]({englishHref}) é o original —— e [nos avisar](/feedback) é o que faz a correção acontecer.',
    support: {
      lead: 'Travou ou algo parece errado?',
      link: 'Pergunte no Discord de suporte do Anvil',
    },
    legalPaid: 'Dúvidas sobre dinheiro: [Reembolsos](/legal/refunds) e [Termos](/legal/terms).',
    legalPrivacy: 'Como seus dados são tratados: [Política de privacidade](/legal/privacy).',
    aboutLine: 'Quem está por trás da Anvil? Leia [Sobre](/about).',
  },

  index: {
    metaTitle: 'Ajuda — Anvil',
    metaDescription:
      'Guias de configuração do Anvil: o plugin do RuneLite para jogadores, como conduzir um evento para a staff do clã e como receber um clã visitante.',
    title: 'Ajuda',
    dek: 'Tudo o que você precisa para começar, escrito para a versão do Anvil que está rodando bem aqui.',
    groups: {
      playing: 'Jogando',
      running: 'Conduzindo um evento',
      clan: 'Tocando o clã',
      streamers: 'Streamers',
    },
    anvilTab: 'Usando o Anvil',
    ingame: {
      title: 'Guias do jogo',
      dek: 'Raids, chefes, skills e formas de ganhar dinheiro da biblioteca do Anvil — os mesmos guias que o plugin mostra no jogo e o bot publica no Discord.',
      browse: 'Ver todos os guias',
      language: 'Estes guias não são traduzidos: aparecem como foram escritos, seja qual for o idioma desta página.',
      empty: 'A biblioteca do Anvil ainda não tem guias publicados. Volte em breve.',
      placeholder: 'Busque nos guias do jogo — tente "zulrah", "raids" ou "money"',
      readTime: '{n} min de leitura',
      metaTitle: 'Guias de OSRS para o jogo — Anvil',
      metaDescription: 'Guias de raids, chefes, skills e dinheiro da biblioteca do Anvil, para ler no site, no jogo pelo plugin do RuneLite e no Discord.',
    },
    search: {
      placeholder: 'Busque nos guias — tente "webhook", "casas" ou "os drops não aparecem"',
      results: '{n} guias',
      empty: 'Nada encontrado. Tente uma palavra mais simples — "casas", "pagamento", "bot" — ou percorra a lista abaixo.',
      clear: 'Limpar a busca',
    },
    cards: {
      tiles: {
        eyebrow: 'Para jogadores',
        title: 'Regras e limites das casas',
        blurb: 'O que uma casa precisa de você antes de começar (uma configuração do jogo, o plugin, um log sincronizado, uma posição nos hiscores) e o que ela não consegue acompanhar.',
        minutes: '~4 min',
      },
      discord: {
        eyebrow: 'Para quem cuida do servidor',
        title: 'Anvil no Discord',
        blurb: 'Um convite, depois os canais em que cada feed posta, cargos, comandos de barra, e o que conferir quando para.',
        minutes: '~5 min',
      },
      switching: {
        eyebrow: 'Migrando para o Anvil',
        title: 'Migrando de outros plugins e rastreadores',
        blurb:
          'O Anvil publica seus drops no Discord e toca as competições semanais. Cinco passos para a equipe, dois para os jogadores.',
        minutes: '~3 min',
      },
      clan: {
        eyebrow: 'Para quem está começando um',
        title: 'Criar um clã',
        blurb: 'Dois nomes e um endereço, e está no ar. Depois Discord, sua lista de membros e o primeiro quadro.',
        minutes: '~4 min, grátis',
      },
      plugin: {
        eyebrow: 'Para jogadores',
        title: 'Configuração do plugin do RuneLite',
        blurb:
          'Instale o plugin, entre pelo painel lateral dele e deixe que ele envie seus drops. Cobre também as notificações do Discord e a consulta de jogadores.',
        minutes: '~3 min de configuração',
      },
      admin: {
        eyebrow: 'Para a staff do clã',
        title: 'Conduzindo seu primeiro evento',
        blurb:
          'Discord, sincronização do quadro de membros, tabuleiros, casas, times e draft, largada, e o que fazer quando o evento termina.',
        minutes: 'uma noite, uma vez só',
      },
      board: {
        eyebrow: 'Para quem monta tabuleiros',
        title: 'Um tabuleiro que se registra sozinho',
        blurb:
          'O que cada tipo de casa realmente enxerga, escrita em massa por planilha, e os erros que importam sem falha e depois nunca disparam.',
        minutes: '~8 min',
      },
      captain: {
        eyebrow: 'Para capitães',
        title: 'Guia do capitão',
        blurb:
          'Ler o pool antes de o relógio começar, o dia do draft em si, e as partes de tocar um time que só começam depois dele.',
        minutes: '~6 min',
      },
      formats: {
        eyebrow: 'Para a staff do clã',
        title: 'Formatos, e como as casas abrem',
        blurb:
          'Sete formatos de tabuleiro, cinco maneiras de uma casa virar jogável, e os três modificadores que decidem quanto vale uma conclusão.',
        minutes: '~5 min',
      },
      fees: {
        eyebrow: 'Para tesoureiros',
        title: 'Taxas e premiação',
        blurb:
          'Cobrar uma taxa de inscrição, recebê-la, a segunda assinatura que a encerra, e transformar o bolo em pagamentos feitos.',
        minutes: '~5 min',
      },
      coffer: {
        eyebrow: 'Para tesoureiros',
        title: 'O caixa do clã',
        blurb:
          'Um caixa para o gp do clã: o que entra, as três formas de pagar prêmios e quem pode mexer nele.',
        minutes: '~5 min',
      },
      moderator: {
        eyebrow: 'Para moderadores',
        title: 'De plantão',
        blurb:
          'A fila, verificar envios e contas, manter o quadro de membros honesto, e as decisões que chegam a uma pessoa.',
        minutes: '~5 min',
      },
      commands: {
        eyebrow: 'Para todos os membros',
        title: 'Comandos de barra',
        blurb:
          'Todos os comandos que o bot responde no Discord, o que cada opção faz, exemplos prontos e o que conferir quando um deles não aparece.',
        minutes: '~6 min',
      },
      creators: {
        eyebrow: 'Para streamers',
        title: 'Criando eventos para seus espectadores',
        blurb:
          'Sem clã. Crie um espaço, compartilhe um link, escolha quem pode entrar (seguidores, inscritos, cargos do Discord) e coloque o tabuleiro na stream.',
        minutes: '~6 min',
      },
      joiningStream: {
        eyebrow: 'Para espectadores',
        title: 'Entrando no evento de um streamer',
        blurb:
          'Recebeu um link de uma stream? Entre, adicione seu personagem e aperte Join. O que fazer em eventos só para seguidores ou inscritos.',
        minutes: '~2 min',
      },
      streamingClans: {
        eyebrow: 'Para clãs que fazem stream',
        title: 'Stream para clãs',
        blurb:
          'Deixe seus espectadores jogarem um evento sem entrar no clã. Ative o Streaming e abra um evento para os espectadores.',
        minutes: '~2 min',
      },
      people: {
        eyebrow: 'Para a staff do clã',
        title: 'Sua gente: quadro de membros, convidados e quem pode entrar',
        blurb:
          'De onde vêm os membros, o que significam os filtros da aba Roster, pedidos para entrar e Needs review, as três opções de Who can join, e como remover ou banir alguém.',
        minutes: '~6 min',
      },
      ranksPoints: {
        eyebrow: 'Para donos e admins',
        title: 'Patentes e pontos: cargos, promoções e pontos do clã',
        blurb: 'Dê cargos no Discord e no Anvil a partir das patentes do jogo, diga o que cada patente exige e veja quem já conquistou, e gerencie os pontos do clã e as divisões de drops.',
        minutes: '~5 min',
      },
      staffRoles: {
        eyebrow: 'Para donos e admins',
        title: 'Papéis da staff: quem pode fazer o quê',
        blurb:
          'Dono, admin, tesoureiro e moderador: o que cada um alcança, como tornar alguém moderador, quem pode dar qual papel, e as funções que valem para um único evento.',
        minutes: '~6 min',
      },
      supporter: {
        eyebrow: 'Para jogadores',
        title: 'Anvil Supporter: níveis e vantagens',
        blurb:
          'Supporter, Champion e Patron: cores de nome, a estrela, fotos de perfil, a vitrine, eventos entre amigos e boosts de clã, como funciona a cobrança e o que acontece se você parar.',
        minutes: '~6 min',
      },
      sidePanel: {
        eyebrow: 'Para jogadores',
        title: 'O painel lateral, aba por aba',
        blurb:
          'Clan, Feed, You, Lookup e a engrenagem: o que cada aba mostra, o chat do evento, as reações GZ e Sad, e as configurações que levam o feed e as cores de Supporter para dentro do seu jogo.',
        minutes: '~6 min',
      },
      clanBoosts: {
        eyebrow: 'Para Supporters e a staff do clã',
        title: 'Dando boost num clã',
        blurb:
          'Colocar e mover um boost, os três níveis e o que cada um libera, as cores do nome do clã, boosts de presente, e as marcas e selos de quem dá boost.',
        minutes: '~5 min',
      },
      clanVsClan: {
        eyebrow: 'Para quem recebe',
        title: 'Recebendo um clã visitante',
        blurb:
          'Clã contra clã sem coletar um único RSN na mão: um link de convite por time, e um assento que deixa o moderador deles tocar a própria metade.',
        minutes: '~5 min por time',
      },
      profile: {
        eyebrow: 'Para jogadores',
        title: 'Seu perfil, Wrapped e Compare',
        blurb: 'Seu perfil, a página pública de cada personagem e sua página de pessoa, quem pode vê-las, os cards Wrapped mensais e de eventos, e a comparação entre dois personagens.',
        minutes: '~4 min',
      },
      settings: {
        eyebrow: 'Para jogadores',
        title: 'Configurações, página por página',
        blurb: 'Posts no Discord e privacidade de screenshots, o feed de chat no jogo, dispositivos, seus próprios webhooks, quem vê seus personagens, cada personagem e as reivindicações de propriedade.',
        minutes: '~6 min',
      },
      challenges: {
        eyebrow: 'Para jogadores',
        title: 'Desafios e eventos entre amigos',
        blurb: 'Desafie um jogador em uma corrida de drop, de kills ou de XP, e hospede um tabuleiro privado para seus amigos atrás de um único link de convite.',
        minutes: '~4 min',
      },
      clanHall: {
        eyebrow: 'Para jogadores e clãs',
        title: 'Encontrando clãs, eventos e rankings',
        blurb: 'O Clan Hall, a comparação entre dois clãs, o ranking semanal, a lista pública de eventos e as páginas de clãs do jogo que não estão no Anvil.',
        minutes: '~3 min',
      },
      guideLibrary: {
        eyebrow: 'Para jogadores e staff do clã',
        title: 'Guias do jogo',
        blurb: 'Lendo a biblioteca de guias por nível, propondo um guia novo ou uma edição, e mantendo as cópias próprias do seu clã.',
        minutes: '~3 min',
      },
      weekly: {
        eyebrow: 'Para staff do clã e jogadores',
        title: 'Skill e Boss da Semana',
        blurb: 'Agendando uma competição semanal, repetindo e rotacionando, linhas de largada, prêmios, encerramento antecipado e o que os jogadores veem.',
        minutes: '~4 min',
      },
      teamComps: {
        "eyebrow": "Para a equipe do clã e jogadores",
        "title": "Competições em equipe",
        "blurb": "Competições de skill e de boss em equipes ou clã contra clã: como montar, convidar clãs, como funcionam os totais e as médias, e o que os jogadores veem.",
        "minutes": "~4 min"
      },
      clanEvents: {
        eyebrow: 'Para staff do clã',
        title: 'Eventos do clã e a agenda',
        blurb: 'Massas, noites de raid e encontros: repetições semanais, “I’m going” e inscrições, lembretes no Discord, pagamentos, pesquisas e como achar lacunas na agenda.',
        minutes: '~4 min',
      },
      luckRecords: {
        eyebrow: 'Para jogadores',
        title: 'Chances de drop, sorte e recordes',
        blurb:
          'O que significam as chances em um tile de drop, como a sorte é calculada e onde aparecem seu melhor dia, semana, mês e ano.',
        minutes: '~3 min',
      },
      clips: {
        eyebrow: 'Para jogadores',
        title: 'Clipes com OBS',
        blurb: 'Salve um vídeo curto dos seus pets, drops e outros momentos do OBS com o Anvil Reel e publique no Discord. Configuração do OBS, jogo em mais de um cliente e instalação do Source Record.',
        minutes: '~4 min',
      },
    },
  },

  switching: {
    metaTitle: 'Migrando de outros plugins e rastreadores — Anvil',
    metaDescription:
      'Leve seu clã para o Anvil: configure os canais do Discord, sincronize a lista do clã, comece uma Skill ou Boss of the Week e avise seus membros.',
    eyebrow: 'Migrando para o Anvil',
    title: 'Migrando de outros plugins e rastreadores',
    dek: 'O Anvil publica os drops e as conquistas do clã no Discord. Também mantém a lista do clã e toca as competições semanais.',

    staff: {
      title: 'Se você administra o clã',
      body: [
        '**Deixe o bot configurar seus canais.** Vá em Admin → Settings → Discord → **Set it up for me**. Escolha um canal ou alguns. Se outro plugin estava publicando em algum lugar, marque _Use the same channels_. Nada muda para seus membros.',
        '**Sincronize a lista do clã.** No RuneLite, abra as configurações do plugin do Anvil. Ative **Keep the clan roster in sync**. Um admin faz isso uma vez, dentro do jogo. Isso substitui qualquer lista do clã que você mantinha em outro lugar.',
        '**Comece uma Skill ou Boss of the Week.** Vá em Admin → All events → **+ New event** e escolha Skill of the Week ou Boss of the Week. Todo mundo da lista do clã entra automaticamente. Isso substitui as competições que você rodava em outro lugar.',
        '**Avise seus membros.** Vá em Admin → Settings → Discord → **Tell your members** → **Post it**. O bot publica os passos para os jogadores por você.',
        '**Uma semana depois, faça a limpeza.** Vá em Admin → Settings → Discord → **Remove old webhooks from other plugins**, marque os que devem sair, clique em **Remove … webhooks** e depois em **Yes, remove them**. Depois disso, nada pode publicar duas vezes. Clique em **Keep** nos que quiser deixar como estão.',
      ],
    },

    player: {
      title: 'Se você é jogador',
      body: [
        '**Instale o Anvil.** No RuneLite, abra o Plugin Hub, procure por Anvil e clique em **Install**. Depois entre com o Discord pelo painel lateral do Anvil.',
        '**Desligue as notificações do seu plugin antigo** para que nada seja publicado duas vezes. Ou desinstale-o, se você não o usa para mais nada.',
        '**Pronto.** Não há mais nada para configurar.',
      ],
    },

    questions: {
      title: 'Perguntas',
      intro: 'As que os clãs mais fazem:',
      rows: [
        {
          term: 'O Anvil acompanha kill counts, tarefas de slayer e recordes pessoais?',
          body: 'Sim. O Anvil acompanha kill counts, tarefas de slayer e recordes pessoais por conta própria, então não há mais nada para manter rodando.',
        },
        {
          term: 'Os jogadores colam um webhook em algum lugar?',
          body: 'Não. O clã define os canais no site.',
        },
        {
          term: 'Quer publicações no seu próprio servidor também?',
          body: 'Vá para [Settings → Posts & alerts](/settings/posts#webhooks) → _Your webhooks_.',
        },
      ],
    },
  },

  clan: {
    metaTitle: 'Criar um clã — Anvil',
    metaDescription: 'Crie um clã no Anvil: dê um nome, escolha o endereço, conecte o Discord, sincronize sua lista de membros e faça seu primeiro evento.',
    eyebrow: 'Anvil · começando',
    title: 'Criar um clã',
    dek: 'Dois nomes e um endereço, e seu clã está no ar — de graça, e não há nada para esperar. É isso, mais as quatro coisas que vale a pena fazer logo em seguida.',
    facts: [
      {
        strong: 'Grátis',
        rest: 'sem cartão para começar',
      },
      {
        strong: 'No ar',
        rest: 'no momento em que você envia',
      },
      {
        strong: '~4 min',
        rest: 'até um clã funcionando',
      },
    ],
    footnote: 'Você pode mudar todas essas opções depois em Admin → **Settings**, exceto o endereço — esse merece uma pausa para pensar agora.',
    before: {
      title: 'Antes de começar',
      body: [
        'Você precisa de uma conta do Discord, e a lista acaba aí. Entre primeiro em `{apex}`: um clã precisa de um dono, e o login é como o site sabe que é você. Comece por **Criar um clã** nas páginas da plataforma, ou vá direto para `{apex}/clans/new`.',
        'Começar não custa nada. Não há plano para escolher nem cartão para digitar. Um clã novo ganha um teste grátis do plano mais alto da Anvil. Quando o teste acaba, o clã passa para o plano grátis e mantém o quadro, o elenco e o histórico.',
        'Clãs grandes podem subir de plano depois em **Plan and billing**, no Admin. Tudo o que você paga no Anvil — um clã, um espaço de criador ou sua própria assinatura Supporter — fica na [sua página de cobrança](/portal).',
      ],
      note: {
        tag: 'Você será o dono',
        body: 'O dono é o único cargo que ninguém pode tirar de você, e ele vai para quem criar o clã. Adicione a equipe depois em Admin → **Manage members** → **Staff & roles**; veja [On the rota]({moderatorGuide}).',
      },
    },
    create: {
      title: 'Dê um nome e escolha o endereço',
      intro: 'Três campos, e só duas decisões de verdade. O formulário confere o endereço enquanto você digita e avisa antes de enviar.',
      fields: [
        {
          term: 'Nome do clã no jogo',
          body: 'Obrigatório, e precisa bater **exatamente** com o OSRS. Não é enfeite: a sincronização da lista compara por ele e recusa qualquer lista de membros informada com outro nome. É isso que impede a lista de outra pessoa de cair no seu site.',
        },
        {
          term: 'Nome do clã',
          body: 'Opcional. O que as pessoas veem — no site e em cada post do Discord. Deixe em branco e seu nome no jogo será usado para os dois.',
        },
        {
          term: 'Endereço',
          body: 'Seu clã fica em `{apex}/c/seu-slug`. Ele é sugerido a partir do nome que você digitou, dá para editar, e algumas palavras são reservadas. Escolha um de que você ainda goste daqui a um ano: é o link que vai acabar fixado no seu Discord.',
        },
      ],
      note: {
        tag: 'O nome no jogo é uma trava, não um rótulo',
        body: 'Se seu clã mudar de nome no jogo, mude aqui também — até lá a sincronização vai recusar o nome novo. É a verificação funcionando, não um defeito.',
      },
    },
    live: {
      title: 'Está no ar',
      body: [
        'Aperte **Criar clã** e ele existe. Sem provisionamento, sem fila, sem «estamos construindo seu site, volte em alguns minutos» — um clã é uma linha, então ele já está respondendo antes de a página terminar de mudar.',
        'Você cai numa escolha entre **Configurar**, que abre o assistente, e **Dar uma olhada antes**. Nada quebra se você sair e voltar amanhã; o assistente lembra quais passos você já fez.',
      ],
    },
    setup: {
      title: 'O assistente de configuração',
      intro: 'Três passos separam um clã novinho de um evento rolando, e o assistente passa por eles em ordem, pulando o que você já fez. O quadro vem logo depois.',
      steps: [
        {
          term: 'Seu clã',
          body: 'Seu nome de exibição, seu nome de clã no jogo e um link de convite para seu servidor. O convite é o que permite que páginas de inscrição e guias apontem as pessoas para você.',
        },
        {
          term: 'Conectar o Discord',
          body: 'Um bot compartilhado, então não há aplicativo para registrar nem token para colar. Aperte **Connect your bot** e aprove uma vez, depois escolha **A few channels** ou **Just one channel** e aperte **Set it up for me** — o bot cria os canais para você.',
        },
        {
          term: 'Traga seus membros',
          body: 'Instale o plugin, entre com o Discord, depois abra a janela do clã no jogo e aperte o botão **Anvil** na barra de título. Essa lista é de onde vêm os seus membros. Até ela estar lá, as pessoas ainda podem se inscrever nos seus eventos como convidados.',
        },
        {
          term: 'Faça um quadro',
          body: 'O assistente termina em **Create your first event →**. Escolha um formato, adicione casas, abra inscrições — isso é [Fazendo seu primeiro evento]({adminGuide}), e de longe o passo mais longo.',
        },
      ],
      after: [
        'Você pode pular o assistente por completo com **Skip setup** e fazer tudo depois em Admin → **Settings** e Admin → **Settings** → **Discord**. Ele existe porque a ordem importa quando você nunca fez isso: Discord antes dos canais, membros antes de um quadro para o qual eles precisam se inscrever.',
      ],
    },
    members: {
      title: 'Trazendo seus membros',
      body: [
        'Ninguém precisa se inscrever, se cadastrar nem ser convidado um a um. Sua lista de membros vem do jogo.',
      ],
      ways: [
        {
          term: 'Sincronização da lista (faça essa)',
          body: 'Abra a janela de clã no jogo com o plugin rodando e aperte o botão **Anvil** na barra de título. Sua lista inteira chega com os cargos intactos, e uma lista de um clã cujo nome não bate com o seu é recusada. Repita quando entrar ou sair gente — veja o [guia de instalação do jogador]({pluginGuide}).',
        },
        {
          term: 'Eles pedem para entrar',
          body: 'Os membros vêm só da lista de membros do seu clã no jogo. Se o plugin vê alguém jogando no seu clã do jogo antes de o seu quadro ter essa pessoa, ele abre um pedido para entrar em nome dela, e a staff responde no topo da aba **Roster**. Qualquer outra pessoa pode apertar **Apply** na página do seu clã com o nome dela no jogo: quem confirma o personagem com o plugin ou com a verificação de XP vira convidado na hora, e quem pede para a staff garantir segue **Who can join**: onde os convidados precisam de aprovação, é um pedido para entrar e não tem vaga até você aceitar; onde os convidados entram livremente, é adicionado como convidado. Nos dois casos, fica em **Needs review** até você garantir. Com **Who can join** fechado, nada disso acontece. Quem joga com um personagem que já está no seu quadro é confirmado em **Needs review**. Os detalhes estão em [Sua gente]({peopleGuide}).',
        },
        {
          term: 'Na mão',
          body: 'Admin → **Manage members** → **Add someone** adiciona nomes um de cada vez, para quem está no celular ou no cliente oficial e não consegue rodar o plugin de jeito nenhum.',
        },
      ],
      note: {
        tag: 'Convidados não são um problema a resolver',
        body: 'Um convidado joga nos seus eventos sem estar no seu clã do jogo: um jogador de um clã visitante, um amigo, um alt. Ele ganha uma vaga quando a staff aprova o pedido dele, ou na hora se **Who can join** estiver em **Let anyone in**. É acompanhado, pode entrar em eventos e não conta no seu plano. Quem entra no seu clã dentro do jogo vira membro na próxima sincronização do quadro.',
      },
    },
    first: {
      title: 'Seu primeiro evento',
      body: [
        'O caminho mais curto para algo acontecer: faça um quadro, adicione um punhado de casas que o plugin enxerga sozinho, abra inscrições e comece. Drops, contagens de kill e XP passam a se registrar sozinhos.',
        'Dois guias carregam o peso aqui. [Fazendo seu primeiro evento]({adminGuide}) vai do começo ao fim — Discord, times, largada, e o que fazer quando acabar. [Montando um quadro que se acompanha sozinho]({boardGuide}) trata especificamente de casas: o que cada tipo consegue mesmo detectar, e as que importam direitinho e depois nunca disparam.',
        'Se você preferir não montar quadro nenhum na primeira semana, faça um **Skill of the Week** ou um **Boss of the Week**. Todo mundo da lista entra automaticamente, a classificação sai dos hiscores, e não há nada para escrever.',
      ],
    },
    together: {
      title: 'Eventos entre vários clãs',
      body: [
        'Um evento não precisa pertencer a um só clã. Vários clãs podem tocar o mesmo quadro juntos — dois, ou uma dúzia — cada lado mantendo sua própria lista de membros, sua própria equipe e sua própria metade da moderação.',
        'Eles também podem dividir um único grupo de jogadores em vez de ficarem em lados opostos de uma classificação: um evento, todo mundo dentro, não importa como os times acabem sendo divididos. Clã contra clã é uma forma disso, não a única.',
        'Cada clã visitante recebe um link de convite por time, então você nunca coleta um único RSN na mão, e uma vaga que deixa o moderador deles aprovar as provas dos próprios membros. [Recebendo um clã visitante]({clanVsClanGuide}) cobre como organizar.',
      ],
      note: {
        tag: 'Nada para comprar',
        body: 'Participar do evento de outra pessoa é grátis, e organizar um também. Um clã que só aparece nos quadros dos outros nunca precisa de mais do que o próprio clã gratuito.',
      },
    },

    boosts: {
      title: 'Boosts de clã',
      body: [
        'Membros que pagam o Anvil Supporter no nível **Champion** (um boost) ou **Patron** (dois) podem dar boost no clã pelas próprias **Settings → Clan boosts**. Um boost passa a contar quando a vaga da pessoa no clã completa 14 dias, e no máximo dois contam vindos da mesma pessoa.',
        'Você vê sua situação em Admin → **Settings** → **Boosts**: o nível do clã, quantos boosts estão contando e quantos faltam para o próximo nível. O Nível 1 exige 3 boosts, o Nível 2 exige 8 e o Nível 3 exige 15. Se os boosts caírem abaixo de um nível, os benefícios dele ficam por uma semana antes de sumir.',
        'O nível 1 coloca um selo **Boosted** na página do clã, no cartão do Clan Hall e na busca, lista vocês acima dos clãs sem boost no Clan Hall e dá um gradiente ao nome. O nível 2 adiciona um lugar na fileira Featured do Clan Hall, ativa seu banner animado e libera uma **Recruiting line**: uma frase, de até 140 caracteres, mostrada aos visitantes. O nível 3 adiciona um Spotlight no topo do Clan Hall e um **Recruitment post in the Anvil Discord** por mês, de até 500 caracteres, enviado uma vez com **Post to the Anvil Discord**, com um link para a página do clã e sem marcar ninguém.',
      ],
      note: {
        tag: 'Só aparência',
        body: 'Boosts mudam a aparência do clã e onde ele aparece nas listas. Nunca mudam um rank, uma pontuação, suas vagas ou seu plano.',
      },
    },
    features: {
      title: 'Recursos e plano',
      intro: 'Admins podem ligar e desligar partes inteiras do Anvil em **Features**. Desligado, elas somem dos menus; nada é apagado.',
      rows: [
        {
          term: 'Eventos',
          body: '**Skill & Boss of the Week** (ligado), **formatos de tarefa surpresa** (desligado), **Missions** (desligado), **pesquisa pós-evento** (desligado).',
        },
        {
          term: 'Dinheiro',
          body: '**Taxas de inscrição** (ligado), **Clan coffer** (desligado).',
        },
        {
          term: 'Discord e plugin',
          body: '**Post to Discord** (ligado), **mensagens de morte e diversão** (desligado), **Clan Hall card**, mostrando quem está online no seu Discord na sua página pública de clã (ligado).',
        },
      ],
      outro: '**Plan and billing** mostra seu plano, quantos membros você tem em relação ao tamanho dele, e os planos maiores. Se você paga, **Manage subscription and invoices** também está lá.',
    },
  },

  discord: {
    metaTitle: 'Anvil no Discord — Anvil',
    metaDescription: 'Conecte o bot do Anvil ao seu servidor do Discord: um convite, os canais em que cada feed posta, sincronização de cargos e apelidos, comandos de barra, e o que conferir quando fica em silêncio.',
    eyebrow: 'Anvil · Discord',
    title: 'Anvil no Discord',
    dek: 'Um bot, um convite, e nenhum aplicativo para registrar. Isto é o que ele posta, onde posta, o que pode mudar no seu servidor — e o que olhar no dia em que ele parar.',
    facts: [
      {
        strong: 'Um bot',
        rest: 'compartilhado, nada para criar',
      },
      {
        strong: '~5 min',
        rest: 'do convite ao primeiro post',
      },
      {
        strong: 'Opcional',
        rest: 'cada feed fica desligado até você apontá-lo',
      },
    ],
    footnote: 'Tudo isso fica em Admin → **Settings** → **Discord**: a configuração rápida no topo, depois **More settings** — Connection, What goes where, Event posts, Roles & nicknames, Team channels, Commands e Post without a bot.',
    bot: {
      title: 'Um bot, já pronto',
      body: [
        'Não há aplicativo do Discord para criar, token para gerar nem segredo para colar. O Anvil roda um bot que todos os clãs compartilham, então conectar é um convite e nada além disso.',
        'Você ainda pode trazer o seu — cole um token em **Use your own bot instead (advanced)** e ele será usado no lugar. Só vale a pena se você quiser que o bot apareça com o nome e o avatar do seu clã na lista de membros; tudo neste guia funciona igual dos dois jeitos.',
      ],
      permissions: [
        {
          term: 'Ver canais, Enviar mensagens, Inserir links, Anexar arquivos',
          body: 'O básico. Sem isso ele fica no seu servidor e mudo.',
        },
        {
          term: 'Gerenciar webhooks',
          body: 'Para que **Set it up for me** e **Post here** possam criar webhooks para você, em vez de você copiar URLs do Discord na mão, e para que o Anvil possa encontrar webhooks antigos para você remover.',
        },
        {
          term: 'Gerenciar cargos',
          body: 'Só se você ligar a sincronização de cargos. Aí ele distribui os cargos que você mapear — e nunca consegue mexer num cargo acima do dele, o que é regra do Discord, não nossa.',
        },
        {
          term: 'Gerenciar apelidos',
          body: 'Só se você ligar a sincronização de apelidos, para que o apelido de servidor de um membro possa virar o RSN dele.',
        },
        {
          term: 'Gerenciar canais',
          body: 'Para canais privados dos times durante um draft e para guias publicados como uma nova categoria ou fórum. Sem ela, todo o resto continua funcionando.',
        },
        {
          term: 'Gerenciar tópicos, Enviar mensagens em tópicos',
          body: 'Para guias publicados em um fórum: escrever dentro da postagem e removê-la depois — sem isso o Discord não deixa um bot apagar nem a própria postagem.',
        },
        {
          term: 'Alterar apelido',
          body: 'Só se você der ao bot o nome do seu clã em **Connection → Bot appearance in your server**. Isso muda o nome do bot apenas no seu servidor.',
        },
      ],
      note: {
        tag: 'Ele pede tudo de uma vez',
        body: 'O Discord não tem como pedir uma permissão depois, então o link de convite solicita o conjunto inteiro, e os recursos que você nunca ligar nunca usam a deles. Reabrir o link de convite também é como se conserta uma permissão que alguém tirou.',
      },
    },
    connect: {
      title: 'Conectando',
      intro: 'Duas coisas, nesta ordem. O bot precisa estar no seu servidor, e o Anvil precisa saber qual servidor é o seu.',
      steps: [
        {
          term: 'Convide o bot',
          body: 'Admin → **Settings** → **Discord** → **Connect your Discord server** (ou **Add Anvil to Discord**). O Discord pergunta a qual servidor adicionar o Anvil e manda você de volta para cá, então você não consegue adicioná-lo ao servidor errado por acidente. Depois, **Invite / re-invite the bot** fica em **More settings → Connection**.',
        },
        {
          term: 'Defina o ID do servidor',
          body: 'Só se o botão não der conta: abra **Can’t use the button? Enter the server ID**, clique com o botão direito no ícone do seu servidor no Discord → **Copiar ID do servidor** (precisa do Modo desenvolvedor ativado, em Avançado, nas configurações do próprio Discord), cole em **Your Discord server’s ID** e aperte **Save**. É esse campo que torna a conexão especificamente sua.',
        },
      ],
      after: [
        'O painel então te diz a verdade em vez da sua intenção: se o bot é mesmo membro daquele servidor, e quais permissões faltam. Uma linha verde ali vale mais que um formulário salvo.',
      ],
      note: {
        tag: 'O ID do servidor é todo o vínculo',
        body: 'Um servidor pertence a exatamente um clã no Anvil, e comandos de barra vindos de um servidor que ninguém reivindicou são recusados em vez de adivinhados. Até você definir, o bot está convidado e ocioso.',
      },
    },
    channels: {
      title: 'Configurar webhooks',
      body: [
        'O Anvil posta por **webhooks**, um por canal, e cada um deles é opcional. Nada é postado em lugar nenhum até você apontar um feed para um canal — um clã recém-criado fica em silêncio de propósito, não por acidente.',
        'Com o bot do Anvil no seu servidor, **Set it up for me** no topo de **Admin → Settings → Discord** cria os canais e aponta cada feed para eles. Para fazer à mão, abra **More settings → What goes where** e comece pelo **Catch-all channel** em **Clan & events**, depois pelo **In-game catch-all** em **In-game (plugin)**: escolha um canal na lista suspensa e ele é salvo. Sem o bot, abra **Editar canal → Integrações → Webhooks** naquele canal do Discord, crie um, copie a URL, escolha **Paste a webhook…** na lista suspensa, cole e clique em **Save**. Uma URL de webhook pode publicar no canal dela, então trate-a como uma senha; se vazar, apague-a no Discord e crie outra. **Test**, e **Add another** para alternar publicações movimentadas entre dois webhooks, ficam em **Post without a bot**.',
      ],
      feeds: [
        {
          term: 'Canal geral',
          body:
            'O principal, na aba **Clan & events**. Início e fim de eventos, abertura de inscrições, classificações, resultados semanais: tudo que o site publica sem um canal próprio. Configure só este e você já tem um clã funcionando.',
        },
        {
          term: 'Geral do jogo',
          body:
            'Na aba **In-game (plugin)**: para onde vai tudo que vem do jogo quando não tem canal próprio. Configure este em segundo lugar.',
        },
        {
          term: 'Marcos e mais',
          body:
            'Na aba **In-game (plugin)**. Slayer, clues, speedruns, contagens de abates, apostas do BA e mensagens de chat personalizadas são publicados aqui, quando os jogadores ativarem. O botão **Filters** define o que seu clã dá aos membros por padrão. Os modelos próprios dos jogadores e os tipos privados estão em [Settings, page by page]({settingsGuide}).',
        },
        {
          term: 'Feeds divididos',
          body:
            'Posts de eventos, boards que você coapresenta, Skill & boss of the week e eventos do calendário do clã podem sair do canal geral; drops raros, pets, collection log, níveis, combat achievements, quests, diaries, mortes e abates de PvP podem sair do canal geral do jogo. Mudanças no roster, aprovações de inscrição e o livro-caixa do cofre ficam em **Staff only**. Feeds divididos em branco usam o canal geral correspondente. O cofre é a exceção: em branco significa que nenhum dinheiro é publicado. Leagues e outros modos têm sua própria aba **Game modes**.',
        },
      ],
      note: {
        tag: 'Separe as mortes primeiro',
        body: 'Mortes são o feed de maior volume na maioria dos quadros e o que soterra todo o resto. Se você separar só uma coisa, separe essa.',
      },
    },
    roles: {
      title: 'Cargos e apelidos',
      body: [
        'As duas sincronizações ficam desligadas até você ativá-las em **Admin → Settings → Discord → Roles & nicknames**, e ambas são guiadas pela lista de membros. Ligue **Enable Discord role sync**, deixe **Auto-match in-game rank → Discord role by name** ativado, selecione os **Member roles** gerais e os **Guest roles** que quiser, salve e depois clique em **Sync roles & nicknames now**. Os cargos vão para quem entrou no Anvil com o Discord. Um membro que ainda não entrou só recebe cargos se você também ativar **Also match members by Discord nickname**, que começa desligado em cada clã. O relatório de sincronização informa quem não pôde ser identificado.',
      ],
      ways: [
        {
          term: 'Sincronização de cargos',
          body: 'Para a correspondência automática de rank, o nome do cargo do Discord precisa ser igual ao rank do clã no jogo: `Owner`, `Deputy Owner`, `Coordinator`, `Overseer`, `General`, `Captain`, `Lieutenant`, `Sergeant`, `Corporal` ou `Recruit`. Ranks personalizados também funcionam quando o cargo do Discord usa esse mesmo nome. A correspondência ignora maiúsculas e minúsculas e trata sublinhados como espaços, mas palavras extras não combinam: `General` funciona; `OSRS General` não. Os cargos de membros e convidados são escolhidos à parte, então podem ter qualquer nome.',
        },
        {
          term: 'Sincronização de apelidos',
          body: 'Define o apelido de servidor de um membro como o RSN dele. Por padrão preenche um apelido vazio e pode ser instruída a sobrescrever um que a pessoa escolheu — essa é a configuração para pensar antes, não depois.',
        },
      ],
      note: {
        tag: 'O cargo do bot precisa ficar acima dos que ele gerencia',
        body: 'O Discord não deixa nenhum bot mexer num cargo igual ou acima do próprio, e recusa em silêncio do seu lado — a sincronização simplesmente não faz nada. Arraste o cargo do Anvil para cima em Configurações do servidor → Cargos e ele passa a funcionar; não precisa reconvidar nada.',
      },
    },
    commands: {
      title: 'Comandos de barra',
      body: [
        'O bot responde a `/bingo` no seu servidor (o tabuleiro, a classificação, as regras, a sua própria ficha) e também a comandos do clã como `/sotw`, `/stats` e `/coffer`. Eles leem o site ao vivo, então ninguém precisa sair do Discord para ver como está. [Todos os comandos e suas opções]({commandsGuide}) têm uma página própria.',
        'Eles aparecem cerca de um minuto depois de o bot entrar. Se não aparecerem nunca, o convite concedeu o bot mas não os comandos dele — são duas permissões separadas, e um link de convite mais antigo pedia só uma. Use de novo **Invite / re-invite the bot** em **Connection**, na página do Discord; isso não expulsa o bot nem zera nada.',
      ],
      note: {
        tag: 'Ele responde no idioma de cada pessoa',
        body: 'Por padrão o bot responde no idioma que aquele membro configurou no Discord, com inglês como reserva. Escolha um único idioma em **Idioma do bot** para valer para todo mundo — é também a única forma de ter árabe, já que o Discord não tem idioma de cliente árabe para detectar.',
      },
    },
    posts: {
      title: 'O que ele posta, e quando',
      body: [
        'Duas fontes, e vale saber qual é qual quando algo parece errado.',
        'O **site** posta eventos: um quadro abrindo, inscrições, uma largada, classificações, o resultado. Saem do próprio Anvil e funcionam tendo alguém o plugin ou não.',
        'O **plugin** posta o que acontece no jogo: drops, pets, mortes, níveis, casas do collection log, combat achievements. Só existem para os membros que o usam, então um canal de drops silencioso costuma significar um plugin silencioso, não um webhook quebrado.',
      ],
      note: {
        tag: 'Nada é postado duas vezes',
        body: 'Um drop que completa uma casa é um post, não um do plugin e outro do quadro.',
      },
    },
    modes: {
      title: 'Leagues, Deadman e outros modos',
      body: [
        'Leagues, Deadman, hardcore e outros modos rodam em mundos próprios, com personagens próprios. As publicações deles são sempre identificadas e nunca contam para quadros ou competições. Eles têm uma aba própria: **Admin → Settings → Discord → What goes where → Game modes**. Um modo aparece ali na primeira vez que um membro joga nele.',
        'Cada modo tem um interruptor e um canal **To**. Ative **Send game-mode posts to their own channels** para usar esses canais; se deixar desligado, todos os modos publicam nos canais normais, sempre identificados. O botão **Posts** na linha de um modo lista todos os tipos que ele envia (os habituais e os eventos do próprio modo), cada um com seu interruptor.',
        'Abaixo dessa lista, **Custom thresholds** fazem um modo publicar menos que o jogo principal. **Post drops rarer than 1 in…** (mínimo 2) e **Post drops worth at least (gp)** (mínimo 1,000) definem seus próprios limites (em branco = igual ao jogo principal). Depois pressione **Save drop thresholds**: itens de publicação obrigatória continuam sendo publicados, mas drops que só contam pelo valor não. **Use its own level milestones** publica um level-up somente se atender aos dois conjuntos de regras.',
      ],
      note: {
        tag: 'Mais rígido, nunca mais solto',
        body: 'Os filtros de um modo só podem tirar posts. O plugin já aplicou suas configurações do jogo principal, então nada que um filtro de modo faça consegue trazer um post de volta.',
      },
    },
    cleanup: {
      title: 'Webhooks antigos de outros plugins ou bots',
      body: [
        'Com o bot no seu servidor, a página do Discord lista todos os webhooks do servidor que não são do Anvil. **Coming from other plugins?** oferece **Use the same channels**, para que **Set it up for me** poste onde seus feeds antigos postavam e nada mude para seus membros.',
        'Quando seus membros já estiverem no Anvil, vá em **Remove old webhooks from other plugins**, marque os que devem sair e aperte **Remove … webhooks**, depois **Yes, remove them**. Isso os apaga no Discord de vez — não dá para desfazer.',
        'A lista mostra qualquer webhook que não seja do Anvil, não só os de outro plugin. Tem um que você quer manter, como o feed de outro bot? Aperte **Keep** e ele sai da lista; **Show kept** e **Put back** o trazem de volta. Manter só o esconde aqui — nada muda no Discord.',
      ],
      note: {
        tag: 'Precisa da permissão Gerenciar webhooks',
        body: 'O bot lê os webhooks do seu servidor para encontrá-los. Sem a permissão _Gerenciar webhooks_ no cargo dele, a página avisa que não consegue vê-los.',
      },
    },
    announce: {
      title: 'Publicar no Discord',
      body: [
        'Admins podem postar como o bot em **Post to Discord**, sob **Clan** no menu do admin. Escolha um **Channel**, escreva a **Message** e aperte **Send message**. Um texto longo, como um livro de regras, é dividido em várias mensagens sozinho.',
        '**Send as an embed** vem ligado por padrão e adiciona um **Title** opcional e uma **Accent colour**; desligue para texto simples. **Ping** escolhe um cargo, ou @everyone, para mencionar, e o Anvil pergunta antes de enviar.',
        'Cada post que você envia fica listado em **Sent from here**. **Edit** muda o post no Discord sem marcar ninguém de novo, e **Delete** o remove.',
      ],
      note: {
        tag: 'Só admins, com o bot',
        body: 'Ele publica como o bot do Anvil, então conecte seu servidor primeiro. Moderadores não o veem. É o switch **Post to Discord** em **Admin → Settings → Features**; desligado, ele sai do menu.',
      },
    },
    quiet: {
      title: 'Quando fica em silêncio',
      body: [
        'Em ordem, porque cada item descarta o seguinte:',
      ],
      checks: [
        {
          term: 'O bot está mesmo no servidor?',
          body: '**Connection**, na página do Discord, diz isso diretamente. «Token válido» e «no seu servidor» são fatos diferentes e o primeiro não implica o segundo — com um bot compartilhado o token é sempre válido.',
        },
        {
          term: 'O ID do servidor está certo?',
          body: 'Um ID errado mas real fica exatamente igual a um certo, até você reparar que os posts estão indo para outro lugar.',
        },
        {
          term: 'O webhook ainda existe?',
          body: 'Apagar um canal do Discord apaga o webhook dele, e o Anvil fica com a URL morta. Escolha de novo um canal para ele em **What goes where**.',
        },
        {
          term: 'O cargo do bot está alto o bastante?',
          body: 'Para a sincronização de cargos ou apelidos, coloque o bot acima de todos os cargos que ele gerencia, confira se cada pessoa entrou com o Discord (ou ligue **Also match members by Discord nickname** para o seu clã) e confira os nomes dos cargos de rank exatamente como listados acima. Salve primeiro e depois aperte **Sync roles & nicknames now**; a lista de ignorados mostra quem ainda precisa vincular.',
        },
      ],
      note: {
        tag: 'Ele não consegue dar boas-vindas a quem entra',
        body: 'O Discord só informa entradas por uma conexão gateway, que um bot compartilhado não mantém aberta para cada servidor. Por isso não existe post de boas-vindas — coloque o link de inscrição num canal #cargos ou #comece-aqui, que é onde as pessoas olham de qualquer jeito.',
      },
    },
    drops: {
      title: 'Limites de drop',
      body: [
        'Anvil começa em **1m gp** ou **1 in 1,000**. Um drop é publicado quando atende a qualquer um dos dois. Ninguém pode definir números abaixo desses, e 0 desativa um deles.',
        'Defina os padrões do seu clã em **Admin → Settings → Discord → What goes where → Drops**: **Default minimum drop value (gp)**, **Default: post drops rarer than 1 in…** e **Require both**. Ative **Require both** e um drop precisa atingir o valor **e** a raridade.',
        'Cada personagem segue o padrão do clã do qual é membro, e o padrão da Anvil se não tiver nenhum. Os jogadores podem escolher os próprios números em **Settings**. Aparece **Using clan default** ou **Custom**, e **Reset** volta ao padrão.',
        '**Hard floor: never post drops more common than 1 in…** é a regra estrita. Os membros não podem ir além dela nos canais do seu clã. Os webhooks próprios deles podem.',
      ],
      note: {
        tag: 'Mais sobre o lado do jogador',
        body: 'Os números, modelos e webhooks dos jogadores estão em [Settings, page by page]({settingsGuide}).',
      },
    },
    pools: {
      title: 'Mais webhooks para canais movimentados',
      body: [
        'Um webhook só consegue enviar até certa velocidade. Para um evento movimentado, adicione mais webhooks ao mesmo canal. Pressione **Busy channel? Let the bot add … more webhooks** (precisa de **Manage Webhooks**), ou cole vários links de webhook na caixa do canal. A Anvil sugere mais quando há 50 ou mais jogadores, muitas publicações por minuto, ou quando o Discord disse recentemente “slow down”. Até 10 é o suficiente.',
        'A Anvil alterna entre eles. Se o Discord disser “slow down” para um, esse webhook descansa por um momento e o próximo envia a publicação. Se um for apagado ou parar de funcionar, ele é ignorado por 10 minutos. As publicações continuam fluindo, desde que um webhook funcione.',
        'Todos devem apontar para o mesmo canal. A Anvil avisa se não apontarem. Use **Test** para verificar um, ou **Stop posting here** para removê-lo.',
      ],
      note: {
        tag: 'Mesmo canal, mesmas publicações',
        body:
          'Mais webhooks nunca publicam duas vezes. Eles apenas dividem o trabalho. A mesma ideia está em [Limites de drop](#drops) acima, e o lado do admin em [Running the event]({adminGuide}).',
      },
    },
  },

  plugin: {
    metaTitle: 'Configuração do plugin do RuneLite — Anvil',
    metaDescription:
      'Instale o plugin do RuneLite da Anvil, entre pelo painel lateral dele e configure as notificações do Discord.',
    eyebrow: 'Anvil · plugin do RuneLite',
    title: 'Guia de configuração para jogadores',
    dek: 'Instale, entre e jogue. O plugin envia seus drops de bingo, posta seus drops raros, mortes e marcos no Discord e deixa você consultar qualquer pessoa com um clique direito.',
    facts: [
      { strong: '1 botão', rest: 'para começar a rastrear' },
      { strong: '~3 min', rest: 'para a configuração básica' },
      { strong: 'Clique direito', rest: 'para consultar qualquer pessoa' },
    ],
    footnote:
      'As capturas vêm de uma instalação real —— o token da conta está borrado de propósito. O seu deve continuar igualmente privado.',

    install: {
      title: 'Instale o plugin',
      body: [
        'No RuneLite: **Configuration** (a chave inglesa) → **Plugin Hub** → procure **Anvil** → **Install**. O autor é `AhmedFathy2001`.',
        'Um único plugin atende todos os clãs —— ele sempre se conecta a `anvilosrs.com`, e é o login (próximo passo) que o vincula a você e aos seus clãs. Não há nada específico do clã para baixar nem endereço para digitar. Depois de instalado, um botão **Anvil** aparece na barra lateral do RuneLite, e as configurações ficam em **Configuration → Anvil**.',
      ],
      reel: '**Quer replays, lives e clipes também?** Eles vêm do **Anvil Reel**, o segundo plugin do Anvil. Procure **Anvil Reel** no Plugin Hub, instale e aperte **Sign in with Discord** no painel dele. Ele usa a mesma conta do Anvil e pega as configurações do site. O que ele faz, e o passo a passo, estão em [Settings → In game → Get more from Anvil](/settings/in-game#get-more); os clipes do OBS têm [um guia próprio](/guide/clips).',
    },

    connect: {
      title: 'Entre na sua conta',
      intro: 'Abra o painel **Anvil** pela barra lateral do RuneLite e clique em **Sign in with Discord**. O navegador abre em `anvilosrs.com`; aprove o código lá e o plugin entra sozinho —— nada para digitar, nada para copiar e nada para preencher nas configurações.',
      panelFigure: {
        caption: 'RuneLite → o botão Anvil',
        alt: 'A barra de ícones do RuneLite, com o botão Anvil no fim dela destacado',
        legend: [
          {
            label: 'O botão Anvil',
            body: 'na lateral da janela do RuneLite, no fim da barra de ícones. Clique nele para abrir o painel. Ele aparece assim que o plugin está instalado e ligado — e você pode arrastá-lo para cima na barra se preferir perto do topo.',
          },
        ],
      },
      signInFigure: {
        caption: 'O painel do Anvil',
        alt: 'O painel do Anvil com o botão Sign in with Discord e o site ao qual ele se conecta destacados',
        legend: [
          {
            label: 'Sign in with Discord',
            body: 'só aparece enquanto este computador está desconectado. Clique e o resto acontece no seu navegador.',
          },
          {
            label: 'Connects to',
            body: 'sempre `anvilosrs.com` —— o único site com que o plugin conversa, e aquele ao qual seu token pertence.',
          },
          {
            label: 'Paste a token instead',
            body: 'a alternativa, se a etapa no navegador não funcionar para você —— veja o fim deste passo.',
          },
        ],
      },
      easySteps: [
        'Clique em **Sign in with Discord**. O painel mostra um código curto e abre o navegador em `anvilosrs.com`.',
        'Entre com o Discord lá, se ainda não tiver entrado, confira se o código na página é o mesmo do RuneLite e clique em **Approve**.',
        'De volta ao RuneLite, o topo do painel diz _Signed in_ —— e, assim que você entra no jogo, qual personagem está sendo acompanhado. Pronto.',
      ],
      linkFigure: {
        caption: 'anvilosrs.com → /link-device',
        alt: 'A página “Link your RuneLite client”, com o campo do código e o botão Approve destacados',
        legend: [
          { label: 'O código', body: 'precisa bater com o que o plugin está mostrando neste exato momento.' },
          {
            label: 'Approve',
            body: 'só aprove um código que o _seu próprio_ cliente esteja exibindo. Se alguém te mandou um link ou um código, recuse —— aprovar entregaria sua conta.',
          },
        ],
      },
      directNote: {
        tag: 'Onde isso acontece',
        body: [
          'Todo esse fluxo fica em `anvilosrs.com` —— o código é emitido lá, você o aprova lá com o seu próprio login do Discord, e o token volta direto para o plugin. O plugin só abre páginas de login em `anvilosrs.com`, então um link de login que aponte para outro lugar não veio dele.',
        ],
      },
      federationAside:
        'Não confunda com **Connect clans** no painel lateral —— aquele é o botão separado e opcional que te liga a outros clãs Anvil, e só aparece depois que você já entrou aqui.',
      manualFallback:
        'Se o navegador não abrir sozinho, o painel imprime o endereço e o código para você abrir na mão. Os códigos expiram em dez minutos —— basta apertar o botão de novo.',
      manualHeading: 'Plano B: cole seu token à mão',
      manualIntro:
        'Se entrar pelo plugin não funcionar para você, crie um token em [Settings → In game → Plugin connection](/settings/in-game#plugin) (ele é gerado uma única vez, e você pode revogar todos os tokens ali), depois clique em **Paste a token instead** embaixo do botão de entrar no painel do Anvil e cole ali.',
      tokenFigure: {
        caption: 'Settings → In game → Plugin connection',
        alt: 'O cartão Plugin connection em Settings → In game, com o campo do token e os botões Reveal, Copy token e Revoke all destacados',
        legend: [
          {
            label: 'Seu token',
            body: 'gerado uma vez quando você aperta **Make a token**, e fica oculto até você apertar **Reveal**. Está borrado nesta captura de propósito; ele entra como você, então trate-o como uma senha e nunca o publique no Discord.',
          },
          {
            label: 'Reveal / Copy token / Revoke all',
            body: '**Copy token** funciona sem revelar o token. Copie e depois use **Paste a token instead** no painel do Anvil. Criar outro token não cancela os antigos; **Revoke all** cancela, então aperte se achar que algum token vazou.',
          },
        ],
      },
      goodToKnow: {
        tag: 'Use o painel lateral no dia a dia',
        body: ['O **painel lateral do Anvil é seu espaço de trabalho principal**: entre e saia por ele, veja seus clãs e eventos ao vivo, navegue e reivindique casas, acompanhe o progresso, tire capturas iniciais, execute sincronizações e abra as ferramentas de suporte. **Configuration → Anvil**, mostrado abaixo, serve apenas para preferências — não há token nenhum ali. Para desconectar este computador, abra o menu **⋯** ao lado do seu nome no topo do painel; isso também encerra o login deste computador no site, e seus outros computadores continuam conectados. Se um token pode ter vazado, use **Revoke all** em Settings → In game → Plugin connection. Um único login cobre todos os eventos em que você está inscrito — você nunca refaz isso a cada bingo.'],
      },
    },

    accounts: {
      title: 'Vincule suas contas',
      body: [
        'Com o token configurado, as contas em que você joga aparecem automaticamente no seu perfil. Uma conta nova pode ser vinculada na hora; uma que já está no roster de um clã precisa primeiro de uma verificação de propriedade, pois um nome público do RuneScape não prova quem é o dono.',
        'Para esse primeiro vínculo, use [a verificação rápida de XP](/settings/characters#link-account) ou peça a um moderador do clã para aprovar, começando por [We noticed you playing](/settings/characters#detected). Depois de comprovada, o plugin guarda a impressão digital estável da conta, acompanha as futuras trocas de nome e a reconhece automaticamente em todo login.',
      ],
      figure: {
        caption: 'Settings → Characters',
        alt: 'A página Characters em Settings, com a lista de personagens vinculados e o cartão We noticed you playing destacado',
        legend: [
          {
            label: 'Your linked characters',
            body: 'tudo listado aqui está vinculado e será reconhecido automaticamente.',
          },
          {
            label: 'We noticed you playing',
            body: 'personagens que o plugin viu você jogar e que ainda não estão vinculados. Pressione **Verify ownership** para vincular um (uma conta totalmente nova é vinculada na hora; uma que já está em um roster de clã pede antes uma verificação única de XP ou de moderador), ou **Not mine** para descartá-lo.',
          },
        ],
      },
      noPluginHeading: 'Não consegue usar o plugin?',
      noPluginIntro:
        'No celular ou no cliente oficial, use [Settings → Characters → Link a character](/settings/characters#link-account):',
      noPluginOptions: [
        '**Verify by XP** —— informe seu RSN, o site sorteia uma skill, ganhe 1.000 XP nela em até 30 minutos.',
        '**Manual review** — para Hiscores ocultos ou alts novas: na página de um clã, peça para a staff garantir o seu RSN. Se o clã aprova os convidados antes, você pode se inscrever nos eventos dele assim que a staff aceitar seu pedido. Sua inscrição fica retida até eles confirmarem o personagem.',
      ],
      signupNote: 'Você pode se inscrever num evento assim que nomear seu personagem. Com o plugin ou com uma verificação de XP aprovada, você já entra na hora. Se pediu para a staff garantir, você pode se inscrever assim que o clã tiver aceitado você como convidado, e sua inscrição fica retida até eles confirmarem o personagem.',
    },

    working: {
      title: 'Confirme que está funcionando',
      intro: 'Entre no jogo e leia o chat. O plugin te cumprimenta quando está conectado e há um evento rolando.',
      chat: [
        { text: 'Bingo running: Summer Bingo 2026.', tone: 'gold' },
        { text: 'Skill of the Week is live: Runecraft.', tone: 'gold' },
        { text: '…mais tarde, conforme as coisas acontecem…', tone: 'muted' },
        { text: 'Tracked drop detected: Dragon warhammer (1/1)', tone: 'plain' },
        { text: 'Tracked kill: Zulrah (7/10)', tone: 'plain' },
      ],
      outro:
        'Você também deve ver o **painel lateral do Anvil** se preencher com seus clãs, seus eventos em andamento, sua colocação e os botões de sincronização — e um botão **Anvil** aparecer na barra de título do seu Collection Log no jogo.',
      guestNote: {
        tag: 'Convidado x membro',
        body: 'Se o chat disser _Tracked as a guest_, você está sendo rastreado mas ainda não está no quadro de membros do clã. Um admin resolve isso sincronizando a lista do clã no jogo —— peça {discordLink}.',
        discordWord: 'no Discord',
      },
      panelHeading: 'O painel lateral',
      panelBody: [
        'Quatro abas e uma engrenagem. **Clan** são seus eventos e seu clã: cada bingo e competição semanal ao vivo ou por vir, com a sua posição. **Feed** são os grandes momentos do seu clã e dos seus tabuleiros na hora em que acontecem, com o chat do evento. **You** é o seu próprio perfil, e **Lookup** encontra o de qualquer outra pessoa, jogador ou clã. A engrenagem guarda a sincronização e os sons do seu banner.',
        'Cada aba, o chat do evento, as reações e as configurações que levam o feed e as cores de Supporter para dentro do seu jogo estão em [O painel lateral, aba por aba]({panelGuide}).',
      ],
      panelFigure: {
        caption: 'Clan · You · Lookup',
        alt: 'As três abas do painel lateral do Anvil lado a lado: a aba Clan com eventos e a semana do clã, a aba You com o seu collection log e a aba Lookup mostrando o card de outro jogador',
      },
      lookupHeading: 'Consulte qualquer pessoa',
      lookupBody:
        'Clique com o botão direito em um jogador —— do seu lado, ou pelo nome no chat, na lista de amigos ou no painel do clã —— e escolha **Anvil** para abrir o card dele na aba **Lookup** do painel lateral. O seu é a aba **You**.',
      lookupFigure: {
        caption: 'Botão direito em um nome → Anvil',
        alt: 'O menu de botão direito de um jogador no jogo com uma opção Anvil abaixo de Lookup',
      },
      lookupSettingNote:
        'Escolha onde a opção **Anvil** aparece em **Player lookup** nas configurações do plugin. Num nome no chat ela nunca é a opção do clique esquerdo, então clicar num nome continua fazendo o que o jogo faz.',
      lookupSettingFigure: {
        caption: 'Configuration → Anvil → Player lookup',
        alt: 'A seção Player lookup das configurações do Anvil com cada opção destacada e numerada',
        legend: [
          {
            label: 'Anvil lookup on players',
            body: 'o interruptor geral. Desligado, esconde a opção em todo lugar.',
          },
          {
            label: 'Players in the world',
            body: 'clique direito num jogador parado perto de você.',
          },
          {
            label: 'Chatbox and private messages',
            body: 'nomes na caixa de chat e no chat privado.',
          },
          {
            label: 'Clan panels / Friends chat / Friends, ignore and party lists',
            body: 'as listas de nomes: membros do seu clã e do clã convidado, o canal do friends chat, suas listas de amigos e de ignorados e o painel do grupo de raide.',
          },
        ],
      },
    },

    bingo: {
      title: 'Configurações do bingo',
      intro:
        'Só importam enquanto você está num evento. Os padrões estão bons —— aqui está o que cada um realmente faz.',
      figure: {
        caption: 'Configuration → Anvil → Bingo',
        alt: 'A seção Bingo da configuração do plugin com cada opção destacada e numerada',
        legend: [
          {
            label: 'Show Overlay',
            body: 'desenha um pequeno painel _Anvil / time / data UTC_ no canto superior esquerdo. Ele vira parte da imagem nas suas capturas de prova, e é isso que torna uma prova difícil de falsificar ou retroagir. Está desligado nesta captura —— ligue se o seu clã quer time e horário visíveis em toda prova.',
          },
          {
            label: 'Team completion popups',
            body: 'um banner quando qualquer pessoa do seu time completa uma casa. Várias de uma vez: a mais difícil leva o banner, o resto vai para o chat.',
          },
          {
            label: 'My tile popups',
            body: 'um popup quando o seu próprio drop avança ou completa uma casa. Desligado, continua rastreando —— só que em silêncio.',
          },
          {
            label: 'Banner sound + volume',
            body: 'toca um som junto com o banner. Nada toca até você adicionar pelo menos um .wav, em **Add clip** sob “Banner sounds” no painel lateral do Anvil. As missões têm uma pasta própria: adicione um clipe em **Mission sounds** e ele tocará no lugar do som embutido que as diferencia de uma casa concluída.',
          },
          {
            label: 'Auto starting shot',
            body: 'tira a foto de largada do evento por você no momento em que você pisa no local fixado. Desligado, você mesmo aperta **Take starting shot** no painel lateral.',
          },
        ],
      },
      teamsHeading: 'Times',
      teamsBody:
        'O botão **Teams** de um evento lista os times em ordem de classificação, com o seu no topo. Abra um para ver o elenco, capitão primeiro, ou procure um jogador em todos os times —— clique em um nome para consultá-lo.',
      teamsFigure: {
        caption: 'Evento → Teams',
        alt: 'A página Teams listando os times de um evento com pontos e número de membros, ao lado do elenco de um time com o capitão primeiro',
      },
      startHeading: 'Foto de largada',
      startBody: [
        'Alguns eventos pedem a todos uma **foto de largada**: uma captura tirada depois de o evento começar, num local sorteado no instante da largada. Isso impede que alguém passe a semana anterior estocando clues, baús e kills para despejar no primeiro dia.',
        'Se você usa o plugin, não há nada a preparar. Quando o evento começa você recebe uma linha no chat dizendo aonde ir, e o painel lateral do Anvil mostra um botão **Take starting shot**. Fique onde ele mandar, aperte uma vez e pronto —— o plugin captura o quadro, grava nele seu RSN, o time, o local e uma palavra-chave que só a sua conta recebe, e arquiva por você.',
        'Antes de arquivar qualquer coisa ele confere duas coisas, para você corrigir dentro do jogo e não numa discussão no Discord depois. Se o organizador fixou o ponto no mapa, o plugin sabe a que distância você está e te avisa, em vez de mandar uma foto do outro lado de Gielinor. E se o evento exige uma sessão nova, você precisa **sair e entrar de novo** antes de tirar: seus hiscores só são salvos quando você desloga, então um relog logo antes da foto é o que torna corretos seus totais iniciais —— e, portanto, toda casa de XP e de KC.',
        'No celular, ou sem o plugin: abra **My Team** neste site, leia sua palavra-chave no cartão da foto de largada, digite-a no chat do jogo, tire uma captura do jogo com seu personagem e a palavra-chave visíveis, e envie nesse mesmo cartão. O envio vale na hora —— você pode jogar assim que ele entra, e a staff revisa depois. Se o cartão pedir, saia e entre de novo antes.',
      ],
    },

    notifications: {
      title: 'Notificações no Discord',
      intro:
        'Elas disparam havendo ou não um bingo em andamento, e publicam nos canais do clã. Quais canais são configurados aqui pelos admins — você só escolhe _o que_ publicar. Essas escolhas ficam no site, em **Settings → Posts & alerts → What your plugin posts**, e acompanham você em qualquer computador; o próprio plugin não tem mais configurações para elas. Na mesma página, **Screenshot privacy** escolhe qual chat (mensagens privadas, chat público, chat do clã) fica oculto em toda captura de tela que o plugin tirar. O plugin mantém dois interruptores em **Notifications**: **Share clan posts** pausa todas as publicações do jogo principal de uma vez, e **Share seasonal activity** faz o mesmo em Leagues, Deadman e outros mundos sazonais.',
      examplesFigure: {
        caption: 'Como fica uma publicação',
        alt: 'Duas publicações do Anvil no Discord: uma combat task Grandmaster com pontos e o progresso até o próximo desbloqueio, e uma morte com a sua mensagem, cada uma com uma captura de tela do momento',
      },
      dropsFigure: {
        caption: 'Settings → Posts & alerts → What your plugin posts: Drops & pets · Deaths & PvP',
        alt: 'Os grupos Drops & pets e Deaths & PvP em What your plugin posts, na página de configurações Posts & alerts, com cada opção destacada e numerada',
        legend: [
          {
            label: 'Rare drops',
            body: 'o interruptor geral das publicações de drops. Ativado por padrão.',
          },
          {
            label: 'Min drop value / Min drop rarity (1 in N)',
            body: 'um drop é publicado quando vale pelo menos isto (GE ou high alch, o que for maior) ou é mais raro que 1 em N. Os padrões da Anvil são 1,000,000 gp e 1 em 1,000, e nenhum dos dois pode ser configurado de forma mais frouxa que isso. Defina um número como 0 para desativá-lo. Seu clã pode definir padrões próprios para os membros; a linha sob cada campo diz **Using your clan’s default** até você digitar um número, e **Reset to clan default** (ou **Reset to Anvil default**, se você não tiver clã) volta a seguir o clã. Um clã também pode definir um piso rígido de raridade, que só vale para publicações nos canais do próprio clã.',
          },
          {
            label: 'Require both (and)',
            body: 'por padrão, um drop é publicado quando atinge o valor **or** a raridade. Ative **Require both (and)** e ele precisa atingir o valor **and** a raridade. Seu clã pode escolher este padrão para os membros; até você escolher, a linha sob a caixa diz **Using your clan’s choice**, e sem clã vale um dos dois. Cada um dos seus webhooks também pode definir seu próprio valor mínimo, raridade e either/both; o que ficar em branco segue suas configurações.',
          },
          {
            label: 'Loot key value',
            body: 'uma loot key é publicada uma vez, como uma única notificação, quando todo o seu conteúdo atinge este valor. Começa em 1,000,000 gp; 0 a desativa.',
          },
          {
            label: 'Pets',
            body: 'pets são publicados no canal de drops do clã. Ativado por padrão.',
          },
          {
            label: 'Deaths',
            body: 'publica no canal de mortes do clã com uma captura do momento em que você morreu. Ativado por padrão.',
          },
          {
            label: 'Death message',
            body: 'sua própria mensagem. `{name}` é substituído pelo seu RSN. O padrão é `{name} just died!`.',
          },
          {
            label: 'PvP kills',
            body: 'uma captura do tick em que seu alvo chega a 0 HP, publicada no canal de PvP do clã. Desativado por padrão.',
          },
        ],
      },
      caFigure: {
        caption: 'Settings → Posts & alerts → What your plugin posts: Achievements',
        alt: 'O grupo Achievements em What your plugin posts, na página de configurações Posts & alerts, com cada opção destacada e numerada',
        legend: [
          {
            label: 'Collection log slots',
            body: 'cada novo slot do collection log, publicado no canal de conquistas do clã. Ativado por padrão.',
          },
          {
            label: 'Level milestones',
            body: 'subidas de nível que seu clã escolheu anunciar — por padrão, os 99, a cada 100 de nível total a partir de 1800, e o max. Os admins do clã definem as regras; você pode publicar menos (ou definir regras próprias para seus webhooks pessoais) nas configurações de Announcements.',
          },
          {
            label: 'Diary completions',
            body: 'tiers de achievement diary, com uma captura. Ativado por padrão.',
          },
          {
            label: 'Diary tier',
            body: 'o tier de diary mais baixo que publica. Começa em **Clan default**, que são todos os tiers, a menos que seu clã tenha escolhido outra coisa; você pode escolher um tier mais rigoroso, nunca mais frouxo que o do seu clã.',
          },
          {
            label: 'Combat task tier',
            body: 'o tier de tarefa de combate mais baixo que publica; conclusões de tier também publicam. Começa em **Clan default** (Master, a menos que seu clã tenha escolhido outro tier); Grandmaster publica só as mais raras, **Off** não publica nenhuma, e você não pode ser mais frouxo que o seu clã. Casas de CA no bingo contam de qualquer forma.',
          },
          {
            label: 'Quest tier',
            body: 'quests na dificuldade escolhida ou acima, de All (todas as quests) até Grandmaster; **Off** não publica nenhuma. Começa em **Clan default** (Master, a menos que seu clã escolha outra). Casas de quest no bingo contam de qualquer forma.',
          },
        ],
      },
      clips: 'Quer um vídeo com as suas publicações? **Clips** na mesma página salva um clipe curto pelo OBS quando um pet, drop ou outro momento acontece. A configuração do OBS, e jogar em mais de um cliente, está em [Clipes com OBS]({clipsGuide}).',
    },

    trouble: {
      title: 'Quando alguma coisa quebra',
      intro:
        'O plugin te avisa no chat quando o rastreamento parou —— ele espera uns 90 segundos antes de reclamar e repete no máximo a cada 5 minutos.',
      rows: [
        {
          term: '`Anvil: your Account Token was rejected — tracking is OFF.`',
          body: 'O token está errado ou foi rotacionado. Abra o menu **⋯** no topo do painel do Anvil, aperte **Sign out** e depois **Sign in with Discord** de novo — ou use **Paste a token instead** com um token novo de [Settings → In game → Plugin connection](/settings/in-game#plugin).',
        },
        {
          term: '`Anvil: can’t reach the site (anvilosrs.com) — tracking is OFF.`',
          body: 'O plugin não consegue alcançar `anvilosrs.com`. Verifique sua conexão com a internet e qualquer firewall ou VPN que possa estar bloqueando o RuneLite. Se estiver tudo certo, o site provavelmente caiu por um momento —— o plugin se reconecta sozinho.',
        },
        {
          term: '`…you’re logged in as "<RSN>" but isn’t linked… your drops won’t count.`',
          body: 'Essa conta ainda não está vinculada. Abra [Settings → Characters → We noticed you playing](/settings/characters#detected) para adicioná-la ou iniciar a verificação de propriedade.',
        },
        {
          term: '`Anvil: reconnected — tracking is back on.`',
          body: 'Nada. Ele se recuperou sozinho.',
        },
        {
          term: '“<RSN> belongs to another Anvil player”',
          body: 'Outra pessoa vinculou esse personagem no Anvil primeiro, então nada conta para ele a partir do seu login. Se ele é mesmo seu, aperte **This is my account** na aba **You** do painel e passe na verificação rápida por XP. Aí o dono atual é consultado, ou a staff do Anvil decide. Você nunca fica sabendo quem é. Acompanhe em [Settings → Ownership claims](/settings/characters#claims).',
        },
      ],
      logHeading: 'Ainda travado? Mande um log para um admin',
      logBody:
        'Mande seu log do RuneLite a um admin: `client.log` na pasta `.runelite/logs` dentro da sua pasta de usuário (no Windows, cole `%USERPROFILE%\\.runelite\\logs` na barra de endereço do Explorador de Arquivos). O plugin escreve nele o que viu e por quê, então o admin consegue ver exatamente o que deu errado.',
      missingNote: {
        tag: 'Faltando provas?',
        body: 'Pets e Champion’s scrolls repetidos precisam de uma captura manual. O plugin tira para você e salva em `.runelite/osrs-bingo-pending/` — **Copy folder path** no painel lateral do Anvil abre a pasta — então você anexa no site em vez de caçar uma imagem depois.',
      },
    },
    limits: {
      title: 'Limitações conhecidas',
      intro:
        'Algumas coisas não dá para rastrear perfeitamente — quase sempre por causa do que o próprio jogo informa, não do Anvil. A solução é sempre a mesma: tire uma captura de tela e envie manualmente.',
      rows: [
        {
          term: 'Barraging e outras mortes em vários alvos',
          body: 'As contagens de kills (KC) vêm do que o jogo informa a cada morte, e magias de vários alvos como Ice Barrage fazem ele perder algumas, então **o KC pode sair menor** do que você matou. O Loot Tracker do próprio RuneLite também conta a menos do mesmo jeito — é um limite do motor do jogo, não um bug do Anvil.',
        },
        {
          term: 'Combat achievements que você já fez antes',
          body: 'Ative **repeat completion** nas configurações de Combat Achievements do jogo. Sem isso, o jogo não anuncia uma tarefa que você já concluiu, e o plugin só consegue creditar o que o jogo anuncia.',
        },
        {
          term: 'O combat achievement do contrato do Yama',
          body: 'O jogo não anuncia essa de novo nem com repeat completion ativado, então o plugin nunca a vê. Tire uma captura de tela e envie manualmente.',
        },
        {
          term: 'Casas de coleta sem o plugin',
          body: 'Quantidades de itens — um número de peixes, minérios, toras — não estão nos hiscores, então só o plugin as rastreia. Sem ele, tire captura de cada inventário; ou, se o item aparece no Loot Tracker, uma captura zerado em 0 no início e outra no fim.',
        },
        {
          term: 'Implings, peixes, minérios e outros ganhos de itens',
          body: 'Capturar implings e coletar itens (peixes, minérios e qualquer outra coisa contada pelo que chega ao seu inventário) **às vezes não é rastreado corretamente, mesmo com o plugin**. Guarde capturas de tela ao longo do caminho, e se uma contagem parecer baixa, avise e envie a diferença manualmente.',
        },
        {
          term: 'Barris de peixe, cestos de toras e outros armazenamentos',
          body: 'Casas de itens obtidos contam só o que chega ao seu inventário **direto da fonte** — um ponto de pesca, uma rocha, uma árvore. Qualquer coisa tirada de um armazenamento (esvaziar um barril de peixe, cesto de toras, saco de carvão ou de gemas, saco de ervas), comprada em loja, sacada do banco ou pega do chão **não conta**. Isso mantém a casa honesta: senão o mesmo peixe poderia ser posto no barril e tirado de novo para sempre. O que você coleta direto num barril ou cesto não é contado.',
        },
        {
          term: "Pets e champion's scrolls duplicados",
          body: 'Quando você já tem o pet ou o scroll, o jogo só diz que você tem um **“funny feeling”** — nunca diz qual. O plugin deduz pelo que você acabou de matar ou treinar, credita o quadrado e **sinaliza para a staff conferir**. Quando não dá para saber — dois pets da mesma fonte, ou um pet sem kill ou skill por trás (Bloodhound de master clue, pet de Jad ou Zuk apostado, Chompy chick) — ele salva o print em **Saved proofs** para você enviar manualmente.',
        },
      ],
    },
    screen: {
      title: 'Na tela enquanto você joga',
      intro: 'O que o plugin desenha e imprime enquanto você joga, e a configuração por trás de cada coisa.',
      rows: [
        {
          term: 'Casas fixadas',
          body: 'abra uma casa no painel lateral e aperte **Track on screen** (até 3). Com **Pinned tiles in one panel** ligado, elas dividem um painel pequeno: o nome de cada casa, o progresso do seu time e linhas como _3/5 runs_ ou quais partes de uma combinação já estão feitas. Desligado, cada uma ganha um widget próprio, maior, com seus companheiros de time e os outros times. Alt + arraste para mover. Clique com o botão direito para **Unpin** ou **Unpin all**. Uma casa concluída mostra **Done** e se desafixa sozinha.',
        },
        {
          term: 'O card da starting shot',
          body: 'enquanto um evento espera sua starting shot, um card **Starting shot needed** no topo da tela diz para onde ir e mostra cada verificação em verde ou vermelho: o relog, há quanto tempo sua sessão está aberta, quantos quadrados você está do ponto. Uma seta de dica e um pino no mapa-múndi (**Anvil starting shot**) levam você até lá. Com **Auto starting shot** ligado, ela é dada no instante em que tudo fica verde; aí o card diz **You’re tracked** e some. Configuração: **Starting shot guide**.',
        },
        {
          term: 'Banners',
          body: '**Tile complete!** quando seu time termina uma casa, o progresso do seu próprio drop em uma casa, e **New mission!**. Configurações: **Team completion popups** e **My tile popups**.',
        },
        {
          term: 'Rolagens de vestígio',
          body: 'nos chefes do Desert Treasure II, cada único imprime uma linha dizendo em que ponto você está na rotação de vestígios, como _Roll 2 of 4_ ou _the next unique is the vestige_. Diz _(estimated)_ até ter visto você conseguir um vestígio. Não tem configuração; roda com ou sem evento.',
        },
        {
          term: 'Autocompletar da busca',
          body: 'digitar na caixa **Lookup** completa o nome para você, a partir das suas buscas recentes, amigos, clanmates online e jogadores próximos. **Enter** aceita. Lê apenas o seu próprio cliente; nada é enviado.',
        },
        {
          term: 'Cores do chat',
          body: '**[Anvil] tag colour** e **Message colour** em **Settings → In game → Chat colours** no site. Até você escolher, elas ficam dourado escuro e preto numa caixa de chat opaca, para continuarem legíveis. Passe o mouse sobre o nome de um Supporter no chat para ver o nível dele, como _Anvil Patron_.',
        },
      ],
    },
    sync: {
      title: 'Sincronização de perfil, e o que mais ela envia',
      intro: 'As configurações de **Profile sync** preenchem seu perfil no Anvil. As quatro estão ligadas para começar:',
      rows: [
        {
          term: 'Sincronizar o collection log',
          body: 'cada página do collection log que você abre é enviada para o seu perfil.',
        },
        {
          term: 'Sincronizar o log inteiro ao abrir',
          body: 'abrir o collection log envia tudo, não só a página que você está vendo. Para fazer sob demanda, aperte o botão **Anvil** na barra de título do collection log, ou **Sync profile** no painel lateral enquanto o log estiver aberto. O chat confirma: _Profile synced — N collection log slots._',
        },
        {
          term: 'Sincronizar melhores tempos pessoais',
          body: 'tempos de chefes e raids são enviados conforme você os registra.',
        },
        {
          term: 'Importar os melhores tempos existentes uma vez',
          body: 'uma vez por personagem, copia os melhores tempos pessoais que o RuneLite já salvou no seu computador: _Imported N personal best(s) from RuneLite._',
        },
        {
          term: 'Compartilhar destaques com o clã',
          body: 'seus pets, drops grandes, mortes, tarefas de combate, marcos de nível, novos slots do log, diários e quests aparecem no feed do site do seu clã, e no feed de chat dos jogadores que podem vê-los. Novos slots do log, diários e quests também aparecem no feed de todo quadro ao vivo em que você estiver.',
        },
      ],
      outro: 'Mais três coisas são enviadas sem configuração própria. **Quem te matou**: o monstro ou jogador que estava com você como alvo nos seus últimos 15 segundos é citado no feed. **Contadores do jogo**: algumas casas de kill contam um número que o jogo mantém, como pontos do Tithe Farm, reputação da Giants’ Foundry, delves do Doom ou sequências de slayer; só aumentos contam. **Leagues, Deadman e outros modos**: nesses mundos, as linhas do próprio jogo sobre relíquias, áreas e tarefas são enviadas para que seu clã possa postá-las no canal do modo.',
    },
  },

  admin: {
    metaTitle: 'Conduzindo seu primeiro evento — guia do admin do Anvil',
    metaDescription:
      'Configure um clã no Anvil e conduza um bingo de ponta a ponta: Discord, sincronização do quadro de membros, tabuleiros, casas, times e draft, largada, e o que acontece depois que o evento termina.',
    eyebrow: 'Anvil · para a staff do clã',
    title: 'Conduzindo seu primeiro evento',
    dek: 'O caminho inteiro, na ordem em que você vai realmente percorrê-lo: deixar {clanName} configurado, trazer o quadro de membros, montar um tabuleiro, formar os times, dar a largada e distribuir os prêmios. Grosso modo o trabalho de uma noite no primeiro bingo —— minutos no segundo.',
    facts: [
      { strong: '5 passos', rest: 'na lista de configuração' },
      { strong: 'Bingo to battleship', rest: 'e todos os formatos entre eles' },
      { strong: '1 botão', rest: 'para sincronizar a lista do clã' },
    ],
    footnote:
      'Este guia acompanha o app como ele está hoje. Se alguma tela aqui não bate com a que você está vendo, o app está certo e o guia está velho —— [nos avise](/feedback) e a gente corrige.',

    access: {
      title: 'Quem pode o quê',
      intro:
        'Todos entram com o Discord — não há senhas. O primeiro admin é o dono, quem criou o clã; depois disso, um admin promove pessoas em **Manage members → Staff & roles**. Os cargos se acumulam de cima para baixo: tudo que um moderador pode fazer, um tesoureiro e um admin também podem.',
      rows: [
        {
          term: 'Admin',
          body: 'acesso total —— eventos, casas, times, configurações, staff, premiação. Dê isso ao menor número de pessoas que o clã aguentar.',
        },
        { term: 'Tesoureiro', body: 'tudo o que um moderador pode, mais as taxas de inscrição e a premiação.' },
        {
          term: 'Moderador',
          body: 'o dia a dia: quadro de membros, verificações, provas para conferir, competições semanais, o calendário e os eventos do clã. Não pode criar nem editar eventos.',
        },
        {
          term: 'Editor',
          body: 'apenas a escrita das casas. Conceda de forma geral ou limite a tabuleiros específicos, para que um montador convidado só encoste no evento que você entregou a ele.',
        },
        { term: 'Membro', body: 'joga; nenhuma tela administrativa.' },
      ],
      seeAlso:
        'Dois desses papéis têm página própria: [De plantão]({moderatorGuide}) para o que um moderador realmente faz da noite dele, e [Taxas e premiação]({feesGuide}) para o tesoureiro.',
      ownerNote: {
        tag: 'Dono',
        body: 'Uma conta é a dona. Ninguém mais pode rebaixá-la e é o único papel que pode transferir a propriedade —— então perder uma discussão com um co-admin nunca pode custar seu clã.',
      },
    },

    setup: {
      title: 'Dê nome ao clã, conecte o Discord',
      intro:
        'Um clã novo abre numa página curta de configuração, e **To do** mantém a lista de cinco passos até ela ser concluída: dar nome ao clã, conectar o plugin, provar que o clã é seu, trazer seus membros e criar seu primeiro evento. O status é calculado a partir de dados reais, então um passo só é marcado quando está de fato concluído. O Discord é opcional e fica em **Settings** → **Discord** sempre que você quiser.',
      discord:
        'Para o Discord você tem dois caminhos, e eles se somam: dê ao Anvil um **bot** e ele poderá criar webhooks, sincronizar cargos e apelidos e montar canais privados de time; dê a ele uma única **URL de webhook** e ele poderá publicar anúncios e nada mais. Comece pelo webhook se quer estar no ar em dois minutos, e adicione o bot quando quiser a automação.',
      permsNote: {
        tag: 'Permissões do bot',
        body: 'O bot precisa das permissões _Gerenciar webhooks_, _Gerenciar cargos_, _Gerenciar canais_ e _Gerenciar apelidos_, e o cargo dele precisa ficar _acima_ dos cargos que administra na lista de cargos do seu servidor. Caso contrário o Discord recusa em silêncio.',
      },
      hosted:
        'Num plano hospedado você já viu essa tela uma vez: adicionar o bot durante a configuração foi como o Anvil descobriu qual servidor é o seu, então nunca houve um ID de servidor para copiar. O mesmo link está aqui sempre que você quiser mover o bot para outro servidor.',
    },

    channels: {
      title: 'Divida as publicações entre canais',
      body: [
        'Por padrão tudo cai num único canal geral (catch-all). Quando ele ficar barulhento, abra **Discord → What goes where** e dê às categorias ruidosas casas próprias —— posts de evento, competições semanais, drops raros, mortes, kills de PvP, combat achievements. Tudo que ficar em branco volta para o seu canal geral, então dá para separar uma categoria por vez.',
        'Com o bot conectado você nunca toca numa URL de webhook: escolha um canal na lista suspensa da linha e ele salva. Num evento movimentado dá para adicionar um segundo webhook com **Add another**, em **Post without a bot** —— o Anvil alterna entre eles para o limite de taxa do Discord não engolir publicações.',
      ],
      clipsNote: {
        tag: 'O canal de clipes é diferente',
        body: 'Os vídeos de clipe sobem direto do PC de cada jogador para o Discord —— nunca passam por este site. Então o webhook de clipes que você define aqui é o que você _distribui_: os membros colam no plugin deles. Todo o resto desta página é do lado do servidor e os membros nunca veem.',
      },
    },

    roster: {
      title: 'Traga seu quadro de membros',
      body: [
        'A participação no clã vem de um único lugar: uma sincronização da lista do clã no jogo. Instale o [plugin Anvil para RuneLite]({pluginGuide}) na conta de um _admin_, abra a janela do clã no jogo e aperte o botão **Anvil** na barra de título. Isso manda sua lista real do clã para o site num clique.',
        'Entrar, vincular um personagem ou jogar com o plugin nunca coloca ninguém na lista. Se o plugin vir alguém jogando no seu clã no jogo antes de a lista ter essa pessoa, ele registra um pedido de entrada; qualquer outra pessoa pode pedir com **Apply** na página do seu clã. A equipe responde aos pedidos em **Manage members → Joining**, e as configurações de **Guests** ali decidem se as pessoas esperam por um sim, ganham uma vaga de convidado na hora ou não podem pedir. Isso é intencional: ninguém entra no seu clã digitando o nome dele. O quadro completo está em [Your people]({peopleGuide}).',
        'Você também pode adicionar alguém manualmente em **Manage members → Add someone**, e inscrevê-lo em um evento em nome dele com **Add member** na página **Sign-ups** do evento quando ele não conseguir acessar o site.',
      ],
    },

    board: {
      title: 'Crie seu primeiro tabuleiro',
      intro:
        '**Events → All events → + New event**. Escolha primeiro um formato —— é ele que decide como o tabuleiro é pontuado e o que o resto do formulário vai te perguntar.',
      formats: {
        classic: { label: 'Bingo clássico', blurb: 'Uma grade quadrada N×N —— os times completam as casas em qualquer ordem, cada uma vale 1.' },
        leagues: { label: 'Point Hunt', blurb: 'Uma lista de tarefas em que cada casa carrega um valor em pontos —— qualquer quantidade de casas.' },
        race: { label: 'Corrida de casas', blurb: 'Um percurso ordenado —— os times alcançam as casas em sequência; vence quem chegar mais longe. O anfitrião pode ramificá-lo em rotas que se separam e se juntam — a casa que vocês concluem escolhe o caminho.' },
        showdown: {
          label: 'Showdown',
          blurb:
            'Os tiles ficam ocultos até o momento agendado. Defina o horário de revelação de cada um na aba **Board**, em **Edit**. Pontos marcados, no estilo DMM All Stars.',
        },
        luckydraw: {
          label: 'Sorteio',
          blurb: 'Um cantador de bingo: casas ocultas entram no ar em sorteios a intervalos fixos. Por pontos.',
        },
        bounty: {
          label: 'Caça à recompensa',
          blurb:
            'Uma casa aberta por vez —— o primeiro time a terminá-la leva os pontos e a próxima recompensa é sorteada.',
        },
        ladder: {
          label: 'Ranking',
          blurb:
            'Uma lista de tarefas por pontos organizada como um ranking individual (times opcionais). As tarefas giram —— progressivas, uma por vez ou numa janela rotativa —— e podem perder valor. No estilo ranking mensal.',
        },
      },
      outro:
        'Depois defina as datas, a janela de inscrição e se as inscrições têm taxa. Comece de um modelo se preferir não partir de uma grade vazia —— a galeria guarda tanto as predefinições embutidas quanto qualquer tabuleiro que você já tenha salvado como modelo.',
      seeAlso:
        'O formato é só metade da decisão —— a outra metade é como as casas viram jogáveis, e as duas se combinam. As duas por inteiro: [Formatos, e como as casas abrem]({formatsGuide}).',
      utcNote: {
        tag: 'As datas são em UTC',
        body: 'Todo horário no Anvil é guardado e comparado em UTC, e exibido no fuso local de quem visita. Defina o horário de término que você quer de verdade; o site vai mostrar a um britânico e a um australiano dois relógios diferentes para o mesmo instante.',
      },
    },

    tiles: {
      title: 'Preencha o tabuleiro',
      body: [
        'A aba **Board** do evento, com **Edit** selecionado, é onde um quadro vira bingo. Cada tile é um _tipo_ de tarefa, e o tipo decide o que o plugin observa: um drop, uma contagem de abates de chefe, XP de skill, um abate de NPC, uma limpeza cronometrada, um diário de conquistas, uma Combat Achievement, um desbloqueio do collection log, um abate em PvP, um ganho no inventário ou uma run sem morte. Tiles manuais — aqueles que uma pessoa verifica por captura de tela — também são sempre uma opção.',
        'Para um tabuleiro inteiro, escreva em massa: exporte a planilha, preencha num editor de planilhas e importe de volta. CSV e .xlsx fazem a volta completa, e as linhas correspondem às posições, então dá para reescrever uma grade inteira de 25 casas com um único colar.',
      ],
      rows: [
        {
          term: 'Faixas de dificuldade',
          body: 'valores de pontos são mapeados para faixas nomeadas (easy → elite). Edite as faixas em **Admin → Settings → Rules & scoring → Difficulty & balance** se o seu clã avalia de outro jeito.',
        },
        {
          term: 'Auditor de equilíbrio',
          body: 'confere um tabuleiro pronto em busca de problemas estruturais e esforço desequilibrado antes de os jogadores verem.',
        },
        {
          term: 'Oculto até a revelação',
          body: 'tabuleiros novos começam ocultos. A staff sempre vê; os jogadores não veem nada até você revelar —— então dá para montar um tabuleiro à vista de todos sem estragar a surpresa.',
        },
      ],
      seeAlso:
        'Que tipo escolher, como escrever duzentas casas numa planilha, e os erros que importam limpo e depois nunca disparam: [Um tabuleiro que se registra sozinho]({boardGuide}).',
    },

    teams: {
      title: 'Times e o draft',
      body: [
        'A página **Teams & draft** se adapta ao formato escolhido: um formato que não usa times passa direto por ela. Num bingo de times normal você cria os times, decide quem capitaneia e ou distribui os jogadores você mesmo ou conduz um draft ao vivo.',
        'Os capitães escolhem do pool de inscritos na ordem que você definiu, e cada capitão vê as respostas dadas no formulário de inscrição —— congeladas como foram enviadas, para ninguém editar suas “horas por semana” depois de ser escolhido.',
      ],
      placementIntro:
        'Você não precisa fazer draft. **Team placement**, no formulário de criação e na aba **Sign-ups**, decide onde cada nova inscrição cai:',
      placementRows: [
        {
          term: 'Even split',
          body: 'cada pessoa que se inscreve entra no time com menos jogadores, então os times ficam equilibrados. Vai pelo número de pessoas, não pela habilidade. Você só escolhe quantos times. Bom para eventos públicos grandes.',
        },
        {
          term: 'Players pick',
          body: 'você cria os times antes, e cada jogador escolhe um no formulário de inscrição. Nenhum time pode ficar com mais de dois jogadores à frente do menor, então ninguém se amontoa em um só. Defina um limite por time se quiser também um teto rígido.',
        },
        {
          term: 'Host drafts',
          body: 'todo mundo espera num pool. Seus capitães escolhem por turnos, em ordem de serpentina (1, 2, 3, depois 3, 2, 1), contra um relógio de escolha, vendo as respostas de inscrição de cada jogador, ou você coloca as pessoas na mão. Melhor quando você conhece os jogadores.',
        },
        {
          term: 'Solo',
          body: 'nenhum time. Cada jogador joga sozinho, com o nome do personagem, e a classificação ranqueia jogadores.',
        },
      ],
      lockNote: {
        tag: 'O draft trava a formação',
        body: 'Assim que um draft começa, o conjunto de times e a ordem de escolha ficam congelados. Adicione o time que você esqueceu _antes_ de apertar iniciar, não depois.',
      },
      seeAlso:
        'Mande aos seus capitães [o guia do capitão]({captainGuide}) antes da noite do draft —— a sala de guerra é mais útil nos dias anteriores, e ninguém lê uma tela nova com um relógio correndo.',
      visitingClans:
        'Vão jogar contra outro clã em vez de fazer draft interno? Um time visitante escala o próprio elenco por um único link, e o moderador deles toca isso sem uma conta de admin aqui —— veja [Recebendo um clã visitante]({clanVsClanGuide}).',
    },

    launch: {
      title: 'Dê a largada e conduza',
      body: [
        'Revele as casas e depois inicie o evento. O Anvil se recusa a iniciar um tabuleiro que não está pronto —— um draft ainda rolando, ou jogadores sem time —— e te diz qual é o caso. Se você sabe o que está fazendo (um amistoso, uma reprise, um tabuleiro de teste), dá para forçar.',
        'Daí em diante ele quase se conduz sozinho. O plugin credita automaticamente tudo o que enxerga e publica capturas de prova gravadas com o time e um horário UTC. O que sobra no seu colo é:',
      ],
      rows: [
        {
          term: 'Envios para verificar',
          body: 'casas manuais e tudo o que o plugin sinalizou. Aperte **Looks fine**, ou **Remove…** com um motivo, com a prova na sua frente.',
        },
        {
          term: 'Estatísticas',
          body: 'a aba Stats do evento mostra a contribuição de cada jogador —— útil quando um time discute quem carregou quem.',
        },
        {
          term: 'Anúncios',
          body: '**Post to Discord** (sob **Clan** no menu) publica uma mensagem em qualquer canal como o bot, no meio do evento, sem você escrever um webhook na mão.',
        },
      ],
      missionNote: {
        tag: 'Surpresas no meio do evento',
        body: 'Você pode soltar uma **missão** num bingo em andamento —— uma casa bônus oculta que é anunciada quando você a dispara, opcionalmente perdendo valor ou expirando. É o jeito mais barato de acordar um tabuleiro no quinto dia.',
      },
      startProofNote: {
        tag: 'Impedindo o estoque pré-evento',
        body: [
          'Ligue a **foto de largada** (evento → Home → **Extras**) e todo jogador terá de entregar uma captura tirada depois de o evento começar, num local que o Anvil sorteia no instante da largada —— assim ninguém chega no T0 sentado em cima de uma semana de clues e baús guardados. O local é anunciado junto com a largada; a palavra-chave de cada jogador é pessoal, deriva do sorteio e não existe antes de o evento começar, então ninguém consegue preparar isso com antecedência.',
          'Fixe os pontos no mapa-múndi (o editor do conjunto tem um) e o plugin confere se os jogadores estão mesmo ali, em vez de apenas mandar. Você também pode exigir uma **sessão nova** —— 15 minutos por padrão: os hiscores só são salvos quando o jogador desloga, então fazer todo mundo relogar logo antes da foto é o que torna honestos os totais iniciais por trás de cada casa de XP e de KC.',
          'Quem usa o plugin aperta um botão. Todos os outros digitam a palavra-chave no jogo e enviam em My Team. Você escolhe o que acontece com um crédito de quem não entregou: sinalizar para revisão (padrão) ou recusar até entregar. O mesmo painel na Home do evento é a lista de revisão —— capturas do plugin com palavra-chave verificada chegam já aceitas, então na prática você só olha os jogadores de celular.',
        ],
      },
    },

    after: {
      title: 'Depois da última casa',
      intro:
        'Quando o tempo acaba o tabuleiro congela e o evento é travado —— pontos, contribuições e quem-fez-o-quê ficam como estavam. Se você precisar corrigir algo depois, um admin pode destravá-lo deliberadamente.',
      rows: [
        {
          term: 'Premiação',
          body: 'a página **Prizes** do evento transforma o bolo numa lista de quem recebe o quê, marcada conforme você paga.',
        },
        {
          term: 'Retrospectiva',
          body: 'uma página pública com a classificação final e os prêmios de fim de evento —— maior drop, mais kills e o resto.',
        },
        {
          term: 'Pesquisa',
          body: 'pergunte ao clã o que acharam. Monte na aba Survey; os jogadores respondem depois do fim e só a staff vê os resultados.',
        },
        {
          term: 'Salvar como modelo',
          body: 'guarde o tabuleiro que você acabou de montar, em **Settings → More** do evento. O próximo bingo começa dele em vez de uma grade vazia.',
        },
      ],
      federation:
        'Com a federação ligada, os membros também podem se conectar a outros clãs Anvil pelo plugin —— útil para eventos entre clãs, e totalmente opcional para cada membro.',
      outro: 'Depois aponte seus membros para o [guia de configuração do jogador]({pluginGuide}) e comece a planejar o próximo.',
    },
    survey: {
      title: 'Pergunte aos jogadores',
      intro: 'Ligue **Post-event survey** em **Features**, depois abra a página **Survey** do evento.',
      body: [
        'Em **Build**, adicione perguntas: **Rating (1–5)**, **Free text**, **Choose one** ou **Choose many**, cada uma com a opção **Required**. Ou carregue um modelo: **Bingo wrap-up**, **Quick pulse**, **PvM mass**, **Raid team** ou **Skilling / social**. **Preview the participant view** mostra como um jogador a verá.',
        'Ela abre quando o evento termina, só para participantes aprovados, e eles podem mudar as respostas depois. **Results** mostra as respostas **By question** ou **By person**. Não é anônima: a staff vê quem disse o quê.',
      ],
    },
  },

  clanVsClan: {
    metaTitle: 'Recebendo um clã visitante — guia do anfitrião no Anvil',
    metaDescription:
      'Conduza um clã contra clã no Anvil: dê a cada clã visitante um link de convite que senta os jogadores dele num único time, e um assento de staff para o moderador deles tocar a própria metade.',
    eyebrow: 'Anvil · para quem recebe',
    title: 'Recebendo um clã visitante',
    dek: 'Você recebe o tabuleiro; eles escalam o elenco. Este é o caminho que evita coletar uma dúzia de RSNs no privado —— um link por time, e um assento que deixa o moderador deles tocar a metade deles do evento.',
    facts: [
      { strong: '1 link', rest: 'por time visitante' },
      { strong: '0 assentos de admin', rest: 'entregues a estranhos' },
      { strong: '~5 min', rest: 'por clã que você convida' },
    ],
    footnote:
      'As capturas vêm de uma instalação real num tabuleiro de teste —— os tokens de convite e os nomes do Discord estão borrados. Um link de verdade merece cuidado: quem estiver com ele pode ocupar um lugar naquele time enquanto ele viver.',

    teamCompsLine: "Quer que clãs disputem em skills ou bosses? Veja [Competições em equipe]({teamCompsGuide}).",

    shape: {
      title: 'O que você está preparando',
      body: [
        'Um clã contra clã é um evento comum com uma diferença: metade dos jogadores não é do seu clã e nunca será. Eles não podem entrar por sincronização da lista, você não quer promovê-los e certamente não quer inscrever vinte na mão e depois arrastar cada um para o time certo.',
        'Duas peças resolvem isso, e são independentes —— use uma, ou as duas.',
      ],
      rows: [
        {
          term: 'Um link de convite',
          body: 'uma URL que você gera uma vez para um time. Quem abrir entra, preenche o formulário normal de inscrição e cai naquele time já aprovado —— sem pool de draft, sem fila de aprovação.',
        },
        {
          term: 'Um assento na staff do time',
          body: 'uma pessoa nomeada que pode tocar _aquele único time_ —— o elenco dele, os envios e provas dele, as taxas dele —— sem uma conta de admin aqui, e sem tirar o posto de capitão de quem está de fato jogando.',
        },
      ],
      note: {
        tag: 'O que um convite não é',
        body: 'Não é um login e não é um atalho que pula a verificação. Quem abrir ainda entra com Discord e ainda informa o seu RSN, exatamente como qualquer outra inscrição. As únicas coisas que o link decide são _em qual time_ a inscrição entra e que ela não precisa da aprovação de ninguém. Um personagem que ainda espera a staff garantir entra no time assim que ela confirmar.',
      },
    },

    team: {
      title: 'Crie o time primeiro',
      body: [
        'Abra seu evento e vá até a página **Teams & draft**. Crie um time para cada clã convidado e dê o nome deles —— o nome é o que os jogadores deles veem no formulário de inscrição, então “Ironforge” é melhor que “Team 2”.',
        'Você _não_ precisa conduzir um draft. Links de convite e draft são alternativas: um draft distribui um pool comum de inscritos, um link senta as pessoas diretamente. Num clã contra clã puro a maioria dos anfitriões cria os times, entrega um link para cada e nunca abre o draft.',
        'Depois abra o time em si —— **Teams & draft → o time** —— que é onde moram os dois passos seguintes.',
      ],
      captainNote: {
        tag: 'Capitão primeiro',
        body: 'Nomeie o capitão do time visitante antes de entregar o link, para que a página do time tenha um responsável desde o começo. Nomear um capitão também o senta no time; se o cartão avisar que ele não está na lista, aceite a correção oferecida.',
      },
    },

    staff: {
      title: 'Dê um assento ao moderador deles',
      body: [
        'O painel **Team staff** na página do time é como o moderador do clã visitante começa a trabalhar sem você conceder nada a ele no seu site. Aperte **Add someone**, procure a pessoa, adicione uma observação tipo “mod do Ironforge” para o próximo admin saber por que ela está ali, e aperte **Add to team staff**.',
      ],
      figure: {
        caption: 'Evento → Teams & draft → o time → Team staff',
        alt: 'O painel Team staff com um assento concedido, com os botões Add someone e Remove e o assento com sua nota destacados',
        legend: [
          {
            label: 'Add someone',
            body: 'abre a busca. Só aparecem pessoas que já entraram aqui com Discord pelo menos uma vez —— veja a nota abaixo.',
          },
          {
            label: 'A observação',
            body: 'texto livre, 120 caracteres. Escreva de qual clã a pessoa é. Assentos sobrevivem ao evento na lista, e “quem é essa pessoa” é a pergunta que você vai ter daqui a três meses.',
          },
          {
            label: 'Remove',
            body: 'tira o assento na hora. Faça isso quando o evento acabar —— um assento não tem prazo automático.',
          },
        ],
      },
      canDo: 'O que um assento pode fazer, só naquele time:',
      canDoList: [
        'ver e administrar o elenco do time',
        'cuidar dos envios e provas dele',
        'marcar as taxas dos jogadores dele como pagas',
        'gerar links de convite para ele, se você habilitar (dois passos adiante)',
      ],
      cantDo: 'O que ele nunca pode fazer:',
      cantDoList: [
        'encostar em qualquer outro time',
        'editar o tabuleiro ou suas casas',
        'fazer escolhas no draft',
        'substituir alguém depois que o evento está no ar',
      ],
      note: {
        tag: 'Eles precisam entrar aqui uma vez antes',
        body: 'A busca só lista contas com um Discord vinculado —— um assento fica preso a uma pessoa que consegue de fato entrar. Então mande o moderador visitante a este site, peça que aperte **Login** uma vez, e _aí_ conceda o assento. Se ele não aparece na busca, esse login ainda não aconteceu.',
      },
    },

    link: {
      title: 'Gere o link de convite',
      body: [
        'Ainda na página do time, o painel **Invite links** cria o link. Dois campos decidem o que o link promete, e nos dois `0` quer dizer “não prometo nada”.',
      ],
      figure: {
        caption: 'Evento → Teams & draft → o time → Invite links',
        alt: 'O painel Invite links com os campos de vagas e validade, o botão Make a link e um link ativo listado',
        legend: [
          {
            label: 'Vagas e validade',
            body: 'quantas pessoas o link pode sentar (até 100) e por quanto tempo ele continua valendo (até 30 dias). Ponha as vagas no tamanho do elenco que eles prometeram e o link se fecha sozinho quando todos entrarem; ponha uma validade quando o link for para um Discord público. `0` em qualquer um dos campos significa sem limite.',
          },
          {
            label: 'Make a link',
            body: 'gera e já copia para a área de transferência. Cole para eles antes de fazer qualquer outra coisa.',
          },
          {
            label: 'A lista ativa',
            body: 'todo link que este time tem por aí, com quantos entraram e quantas vagas sobram. **Copy** pega de novo; **Turn off** o mata de vez.',
          },
        ],
      },
      shape: 'O link fica assim: `{origin}/c/{clan}/events/{eventId}/join/{token}` — uma linha só, seguro para colar numa mensagem do Discord.',
      note: {
        tag: 'Padrões sensatos',
        body: 'Para um clã contra clã em que você combinou o elenco com um único moderador, deixe os dois campos em `0` e deixe que ele toque. Recorra a vagas e validade quando o link for para um lugar que você não controla.',
      },
      revoke:
        'Desligar um link é imediato e não remove ninguém que já entrou —— eles agora são jogadores comuns daquele time. Para tirar alguém, use o elenco do time.',
    },

    captains: {
      title: 'Deixe que gerem os próprios links',
      body: [
        'Por padrão só um anfitrião pode criar links, e um capitão que tenta é avisado. Esse padrão é o certo para um evento normal de clã —— um capitão distribuindo vagas estaria preenchendo um elenco que ninguém aprovou —— e é errado para um clã contra clã, onde o lado visitante conhece o próprio elenco melhor que você.',
        'A chave está no mesmo painel **Invite links**: **Let captains make their own links**. Ela vale para _todo time deste evento_, não só o que você está olhando, que é justamente o que se quer quando os dois lados são clãs visitantes.',
        'Com ela ligada, o capitão do time e qualquer pessoa com assento de staff podem gerar links em **Your team → Invite links**. Eles recebem o mesmo painel que você, menos a chave.',
      ],
      figure: {
        caption: 'Your team → Invite links',
        alt: 'A aba Invite links do lado do capitão no hub do time, com os campos de vagas e validade e um link ativo',
        legend: [
          {
            label: 'Mesmo painel, visão do capitão',
            body: 'gerar, copiar, desligar. Se o anfitrião não ligou a chave, aparece “Only a host can make links for this event” e os campos somem.',
          },
          {
            label: 'A lista ativa',
            body: 'um capitão que não pode gerar ainda vê os links que o time dele tem por aí —— assim ele pode te pedir outro em vez de supor que não existe nenhum.',
          },
        ],
      },
    },

    player: {
      title: 'O que os jogadores deles veem',
      intro: 'Vale percorrer você mesmo uma vez antes de entregar o link, para saber responder às perguntas.',
      steps: [
        'Eles abrem o link. Se não estiverem logados, entram com Discord primeiro e voltam direto —— o link não se perde no caminho.',
        'Caem no formulário normal de inscrição, com uma faixa dizendo **You’re joining {teamExample} by invite**. Mesmas perguntas, mesmo seletor de conta, mesma taxa de qualquer outra pessoa.',
        'Ao enviar, estão naquele time, aprovados. Nenhuma ação do anfitrião, nenhum draft.',
      ],
      figure: {
        caption: 'O formulário de inscrição, aberto por um link de convite',
        alt: 'O formulário de inscrição do evento com uma faixa dizendo que o jogador está entrando num time nomeado por convite',
        legend: [
          {
            label: 'A faixa do convite',
            body: 'nomeia o time em que estão prestes a entrar. Se nomeia o time errado, o link é o errado —— pare e confira antes de enviar.',
          },
          {
            label: 'O resto do formulário',
            body: 'inalterado. Um RSN ainda é exigido, as perguntas de inscrição continuam sendo feitas, e a taxa de inscrição continua valendo.',
          },
        ],
      },
      note: {
        tag: 'Já se inscreveu?',
        body: 'Se alguém se inscreveu normalmente antes e está no pool, abrir o link move a pessoa para o time em vez de criar uma segunda inscrição. Quem já foi aprovado em outro time fica onde está —— mova pelo elenco.',
      },
    },

    dead: {
      title: 'Quando um link para de funcionar',
      intro:
        'Um link recusado se explica na página em vez de dar 404, então quem está com ele consegue te dizer qual destes é o caso.',
      rows: [
        {
          term: 'This invite has been turned off.',
          body: 'Alguém apertou **Turn off**. Gere um novo —— um link antigo nunca volta.',
        },
        {
          term: 'This invite has expired.',
          body: 'Bateu nas horas que você definiu. Gere outro, desta vez com `0` horas se a validade não está valendo a pena.',
        },
        {
          term: 'This invite is full.',
          body: 'Todas as vagas foram ocupadas. Aumente gerando um link novo com mais vagas —— o número de vagas é fixo assim que o link existe.',
        },
        {
          term: 'Sign-ups for this event aren’t open.',
          body: 'O único que pode se resolver sozinho. Confira a janela de inscrição do evento: já abriu, o prazo passou, ou o evento já começou.',
        },
        {
          term: 'That invite belongs to a different event.',
          body: 'Colaram um link de outro tabuleiro. Confira se o id do evento na URL é o que você queria.',
        },
      ],
      checklist: 'Antes do evento, percorra esta lista uma vez por clã visitante:',
      checklistItems: [
        'o time deles existe e leva o nome deles',
        'o capitão deles está nomeado e sentado no time',
        'o moderador deles entrou aqui e tem um assento de staff',
        'o link está gerado, copiado e entregue de fato a uma pessoa',
        'a janela de inscrição está aberta pelo tempo de que eles precisam',
      ],
      note: {
        tag: 'Quando acabar',
        body: 'Desligue os links e remova os assentos de staff. Nenhum dos dois expira sozinho, e um link vivo num evento encerrado é só uma ponta solta.',
      },
    },
    cohost: {
      title: 'Se você é o coanfitrião',
      intro: 'Tudo acima é o lado do anfitrião. A staff do clã visitante tem sua própria página do evento, **Co-hosted with <host>**. O anfitrião mantém as datas, o draft, os times e quem pode vê-lo.',
      rows: [
        {
          term: 'As inscrições do seu clã',
          body: '**Approve**, **Reject** ou **Withdraw** os jogadores do seu próprio clã. Você nunca vê nem mexe nos do anfitrião.',
        },
        {
          term: 'O tabuleiro',
          body: 'você só pode editar se o anfitrião tiver dado essa permissão à sua staff. Caso contrário, pode **Suggest a tile**: a casa, detalhes e pontos, até 25 aguardando ao mesmo tempo. Cada uma aparece como **waiting**, **accepted ✓** ou **turned down**, com o motivo do anfitrião.',
        },
        {
          term: 'Seu time',
          body: '**Manage** o time do seu clã.',
        },
        {
          term: 'Discord',
          body: 'seus admins escolhem o que chega ao seu próprio servidor: **Everything shared**, **Big moments** ou **Nothing**, qual canal, quem recebe menção e se seus jogadores ganham o cargo **@Bingo player**.',
        },
      ],
    },
  },

  board: {
    metaTitle: 'Montando um tabuleiro — guia de escrita de casas do Anvil',
    metaDescription:
      'Escreva casas de bingo que se creditam sozinhas: o que cada tipo de casa realmente enxerga, escrita em massa por planilha, e os erros que falham em silêncio.',
    eyebrow: 'Anvil · para quem monta tabuleiros',
    title: 'Um tabuleiro que se registra sozinho',
    dek: 'Uma casa é a promessa de que algo será notado. Isto é o que cada tipo realmente enxerga, como escrever duzentas sem perder sua noite, e o punhado de erros que falham em silêncio —— a casa simplesmente nunca dispara, e ninguém descobre até o quarto dia.',
    facts: [
      { strong: 'Um tipo', rest: 'por tile, e ele decide o que conta' },
      { strong: '1000 casas', rest: 'por tabuleiro, via planilha' },
      { strong: 'Em silêncio', rest: 'é como uma casa ruim falha' },
    ],
    footnote:
      'O formato da planilha está especificado por inteiro em `docs/tile-authoring.md`, escrito para quem (ou o que) estiver gerando as linhas. Esta página é a metade humana: que tipo escolher, e o que dá errado.',

    kinds: {
      title: 'Uma casa, um tipo',
      body: [
        'Toda casa é exatamente um _tipo_, e o tipo é a questão inteira: ele decide o que o plugin ou a varredura dos hiscores observa e, portanto, se a casa pode se completar sozinha. Misturar campos de dois tipos é recusado na porta, em vez de aceito e deixado quebrado.',
        'Os tipos se dividem em três famílias, e a família importa mais que o rótulo:',
      ],
      families: [
        {
          term: 'Manual',
          body: 'uma pessoa olha uma captura e diz que sim. Sempre disponível, sempre funciona, sempre custa a noite de alguém. Use para o que o software não consegue ver.',
        },
        {
          term: 'Lido dos hiscores',
          body: 'XP de skill e killcount de boss, lidos dos Hiscores oficiais numa varredura a cada 15 minutos. Não precisa de plugin, funciona para todo mundo na lista —— mas só enxerga o que os Hiscores rastreiam, e só depois que o jogador desloga.',
        },
        {
          term: 'Detectado pelo plugin',
          body: 'todo o resto: drops, mortes de NPC, conclusões cronometradas, diaries, combat tasks, voltas, valor de loot. Credita em segundos e grava uma captura de prova —— mas só para quem está de fato rodando o plugin.',
        },
      ],
      kindsIntro: 'A lista completa, na ordem em que o seletor os oferece:',
      kindLabels: {
        standard: { label: 'Padrão', blurb: 'Casa manual —— um capitão marca como feita. Sem rastreamento automático.' },
        skill: { label: 'Skill', blurb: 'Completa sozinha quando uma skill atinge uma meta de XP (lido dos hiscores).' },
        boss: { label: 'KC de boss', blurb: 'Completa sozinha quando um boss atinge uma meta de killcount (lido dos hiscores).' },
        drop: { label: 'Drop', blurb: 'N drops de um item (ou qualquer um de um conjunto) —— detectado pelo plugin, com captura gravada.' },
        collection: { label: 'Conjunto de itens', blurb: 'Vários itens, cada um com a própria quantidade exigida —— 1× de cada para o conjunto completo.' },
        kill: { label: 'Kills', blurb: 'N mortes de qualquer boss ou monstro. Contado pelos hiscores quando todo monstro da casa está neles; senão, pelo plugin enquanto você joga (galinhas, vacas, monstros de Slayer).' },
        lap: { label: 'Voltas de agility', blurb: 'N voltas numa pista de agility, ou N andares / runs completas do Hallowed Sepulchre —— contadas ao vivo pelo contador do jogo. Só valem as voltas feitas durante o evento.' },
        pvp: { label: 'Kill de PvP', blurb: 'Mate jogadores —— qualquer um, times rivais ou um alvo nomeado —— na Wild ou em mundos PvP. Minigames seguros nunca contam.' },
        gain: { label: 'Itens obtidos', blurb: 'Pesque/cozinhe/colete N de um item —— contados pelos ganhos de inventário. Detectado pelo plugin.' },
        timed: { label: 'Cronometrada', blurb: 'Conclua uma atividade dentro de um limite de tempo (Inferno, raids, Colosseum). O plugin cronometra.' },
        deathless: { label: 'Sem mortes', blurb: 'Conclua uma raid com ZERO mortes no grupo, N vezes. O plugin conta as mortes na instância.' },
        lms: { label: 'LMS', blurb: 'Fique entre os N primeiros no Last Man Standing (1 = vitória), M vezes. Detectado pelo plugin no fim da partida.' },
        value: { label: 'Valor do loot', blurb: 'Loot valendo X gp —— uma coleta só ou coletas somando até uma meta. O plugin precifica a coleta.' },
        diary: { label: 'Diary', blurb: 'Conclua tiers de achievement diary durante o evento. Detectado pelo plugin na mensagem de conclusão.' },
        ca: { label: 'Combat task', blurb: 'Conclua tarefas de Combat Achievement durante o evento. Detectado pelo plugin na mensagem de conclusão.' },
      },
      note: {
        tag: 'A pergunta do plugin, feita uma vez',
        body: 'Uma casa detectada pelo plugin é invisível para quem não roda o plugin. Isso não é um bug que se contorne com configuração —— não há nada observando. Se uma parte do seu clã joga no celular ou no cliente oficial, ou mantenha essas casas fora do caminho crítico para a vitória, ou combine-as com uma alternativa manual e conte com verificar capturas.',
      },
    },

    pick: {
      title: 'Escolha o tipo que vai realmente disparar',
      intro:
        'Quase toda casa mal-comportada é a ideia certa expressa no tipo errado. As quatro que pegam as pessoas:',
      rows: [
        {
          term: 'Uma lista de bosses mais um monstro fora dos hiscores',
          body: 'vira uma casa do plugin para **tudo**. Uma casa Kills só é contada pelos hiscores quando todo monstro nela está lá; junte uma galinha a quatro bosses de GWD e a casa inteira precisa do plugin. Se parte do clã joga sem ele, deixe os bosses dos hiscores numa casa própria.',
        },
        {
          term: 'Um slot do Collection Log',
          body: 'é uma casa de drop. Desbloquear a entrada no log credita, então a casa dispara mesmo numa repetida que o jogador já tinha —— que normalmente é o que você quis dizer.',
        },
        {
          term: '“Pegue um de cada”',
          body: 'é uma casa de drop com uma lista de itens e **sem** `requiredAmount`. Adicione um `requiredAmount` e ela vira, em silêncio, “pegue quaisquer N destes” —— a mesma linha, uma casa completamente diferente.',
        },
        {
          term: 'Um diary ou combat task',
          body: 'só credita pela mensagem de conclusão no jogo, que aparece no instante em que o tier ou a tarefa é concluída. O que o jogador já tem não pode disparar de novo —— exceto uma combat task, em que **Settings → Combat Achievements → Repeat completion** permite disparar outra vez.',
        },
      ],
      note: {
        tag: 'Casas de boss compostas',
        body: 'A estatística rastreada de uma casa de boss pode conter várias chaves dos Hiscores separadas por vírgula, e os ganhos se somam. `chambersOfXeric,chambersOfXericChallengeMode` é uma casa só que conta CoX e CM juntos, que é quase sempre o que uma casa de raid quer dizer.',
      },
    },

    drops: {
      title: "Drops: únicos, itens diferentes e sets",
      intro: "Três ajustes decidem o que uma casa de drop realmente pede. Cada um é um clique no editor, e o editor sugere quando a casa parece precisar.",
      rows: [
        { term: "Só itens diferentes", body: "numa casa de drop com vários itens, **Repetições contam** deixa o mesmo item completá-la: três Dharok’s helms completam “pegue 3”. **Só itens diferentes** conta cada item uma vez, por equipe numa casa de equipe e por jogador numa solo, então “4 peças diferentes de Barrows” são quatro peças diferentes." },
        { term: "Sets: Um set ou Todos os sets", body: "numa casa de **Set de itens**, escreva um nome de set em cada item. **Um set** termina no primeiro set completo; **Quantos sets** pede mais. **Todos os sets** exige todos, e **Itens por set** em 1 significa um de cada. Barrows por espaço: os seis elmos no set Helm, as partes de cima em Top, pernas e saias em Bottom e as armas em Weapon; escolha **Todos os sets** e coloque cada um em 1." },
        { term: "Só únicos", body: "adicionar uma página do registro de coleção marca os únicos e deixa de fora os itens menores: os bolt racks de Barrows, as joias, mortalhas e kits da ToA, os cosméticos de uma raid e os drops comuns e pergaminhos de teleporte de um chefe. Desligue **Só únicos** na página para contar a página inteira. Você ainda pode marcar ou desmarcar qualquer item; o interruptor mostra a página como escolha própria. Páginas sem itens menores não têm interruptor." },
      ],
      examplesIntro: "A adição rápida lê estas linhas como estão:",
      examples: [
        "`toa unique` / `any toa purple`: um drop entre os únicos da ToA",
        "`4 different barrows pieces`: quatro peças, cada uma contada uma vez",
        "`dharok set`, `2 barrows sets`: sets completos",
        "`one of each barrows slot` / `1 barrows helm, 1 top, 1 legs and 1 weapon`: um elmo, uma parte de cima, uma de baixo e uma arma",
        "`a unique from each dt2 boss`: um de cada um dos quatro",
      ],
      note: { tag: "Uma linha de drop que ele não entende", body: "nunca vira uma casa de kill count. A revisão pergunta o que você quis dizer e mostra como escrever." },
    },

    bulk: {
      title: 'Escreva em massa, não no navegador',
      body: [
        'Clicar para montar uma grade de 25 tiles é tranquilo. Clicar para montar um quadro de Point Hunt de 200 tarefas não é, e revisar depois também não. **Edit** na aba Board tem um ciclo de ida e volta feito exatamente para isso.',
      ],
      steps: [
        'Aba **Board** → **Edit** → **Add tiles** → **Download spreadsheet** no evento. Você recebe um .xlsx do quadro como está, com listas suspensas, a lista de itens e as instruções das colunas em abas próprias.',
        'Edite. Uma linha por casa; a ordem das linhas é a ordem das casas.',
        '**Upload CSV or Excel** no mesmo lugar. Só a aba **Tiles** é lida.',
      ],
      rules: [
        {
          term: 'A volta não perde nada',
          body: 'baixe e reenvie sem mudanças e nada acontece —— linhas iguais são relatadas como inalteradas e nem sequer regravadas. Isso torna a exportação segura como backup antes de uma edição grande.',
        },
        {
          term: 'As linhas se mapeiam por posição',
          body: 'a linha 1 é a casa 1. Casas existentes são atualizadas no lugar, e uma coluna que você omitir fica intocada em vez de apagada —— então dá para enviar uma planilha de duas colunas que só edita pontos.',
        },
        {
          term: 'Só tabuleiros dinâmicos crescem',
          body: 'linhas extras criam casas novas num tabuleiro Point Hunt ou numa corrida de casas, antes de o evento começar, até 1000. Uma grade clássica N×N tem formato fixo e as ignora. Para gerar centenas de tarefas, faça um evento Point Hunt.',
        },
        {
          term: 'Tudo ou nada',
          body: 'toda linha é validada primeiro. Um único nome de item irresolvível derruba a importação inteira, lista os culpados e não muda nada —— você nunca fica com meio tabuleiro.',
        },
        {
          term: 'Alguns campos travam na largada',
          body: 'rótulo, tipo, quantidade exigida e configuração de itens só são aplicados antes de o evento começar. Descrição, pontos, categoria e a marca de opcional continuam editáveis o tempo todo, então dá para corrigir um erro de digitação no meio do evento sem reabrir o tabuleiro.',
        },
      ],
    },

    traps: {
      title: 'Os erros que falham em silêncio',
      intro:
        'Cada um destes importa limpo, fica no tabuleiro com cara de correto, e nunca dispara. Vale lê-los antes de enviar, não depois.',
      rows: [
        {
          term: 'Casas de skill e de boss são `type=standard`',
          body: 'não existe `type=skill`. O tipo vem de `trackedStat` + `statType` + `statGoal` numa linha por outro lado padrão. Escrever `type=boss` é recusado; escrever `type=standard` e esquecer as colunas da estatística não é —— você fica com uma casa manual que ninguém jamais vai aprovar.',
        },
        {
          term: 'Os separadores mudam conforme a coluna',
          body: '`items` usa ponto e vírgula (a vírgula é o delimitador do CSV). `targetNpcs` usa barra vertical. Numa linha de combat task a barra vertical é a **única** opção, porque os nomes reais das tarefas contêm vírgulas —— `Nylocas, On the Rocks` é uma tarefa só.',
        },
        {
          term: 'Nomes de raid são comparados literalmente',
          body: 'uma casa de raid sem mortes ou cronometrada carrega o modo escrito como no jogo: `Chambers of Xeric: Challenge Mode`, `Theatre of Blood: Hard Mode`, `Tombs of Amascut: Expert Mode`. Uma grafia quase certa é uma casa que nunca se completa. Conclusões em Entry Mode nunca creditam uma casa da raid base; modos mais difíceis creditam.',
        },
        {
          term: 'Nomes de itens têm de ser exatos',
          body: 'grafia do jogo, ou a importação falha e lista o que não conseguiu resolver. Quando um nome é ambíguo, fixe como `Nome#id` e pare de adivinhar.',
        },
        {
          term: '`timeThresholdSeconds` significa quatro coisas',
          body: 'um limite de tempo numa casa cronometrada, um limite de colocação numa casa de LMS (1 = vitória), o tamanho exato do grupo numa casa sem mortes, e o tamanho exato do grupo de raid numa casa de drop. Mesma coluna, quatro sentidos —— confira se está preenchendo o que o seu tipo realmente lê.',
        },
        {
          term: 'Uma quantidade exigida no tipo errado',
          body: 'ela pertence às linhas de drop, kill, gain, lap, PvP, sem mortes e LMS. Numa linha de estatística ou cronometrada não faz nada, e numa linha de drop transforma um conjunto de itens num pool de “quaisquer N”.',
        },
      ],
      note: {
        tag: 'Teste uma antes de escrever duzentas',
        body: 'Escreva uma única casa do tipo sobre o qual você tem dúvida, revele num evento descartável e vá fazer a coisa. Cinco minutos ali valem mais do que descobrir, na noite do bingo do clã, que uma categoria inteira estava morta.',
      },
    },

    points: {
      title: 'Pontos, faixas e se está justo',
      body: [
        'Num tabuleiro pontuado cada casa carrega o próprio valor, e esses valores se mapeiam em faixas de dificuldade nomeadas —— de easy a elite —— que você pode editar em **Rules & scoring** se o seu clã classifica de outro jeito. A faixa é o que os jogadores leem; o número é o que pontua.',
        'Marque uma casa como **opcional** e ela deixa de contar para o total do tabuleiro —— é assim que se adicionam metas extras sem tornar o blackout impossível.',
        'Quando o quadro estiver completo, rode o **balance auditor** pela aba Board, em **Edit**. Ele verifica a estrutura e a distribuição de esforço e aponta onde o quadro está desequilibrado — uma categoria que ninguém consegue concluir, uma faixa que vale muito mais por hora do que as vizinhas — antes que os jogadores encontrem isso sozinhos e contornem o problema.',
      ],
    },

    reveal: {
      title: 'Ninguém vê até você mandar',
      body: [
        'Tabuleiros novos começam ocultos. A staff sempre vê; os jogadores não veem absolutamente nada até você revelar —— então um tabuleiro pode ser montado à vista, por dias, num canal que seus membros leem, sem estragar nada.',
        'Essa chave geral é o piso de todo o resto. Num tabuleiro com política de revelação —— agendada, por intervalo, por recompensa, rotativa —— o motor só começa a virar casas individuais depois que o próprio tabuleiro foi revelado, então armar um tabuleiro é sempre um ato deliberado. Qual política escolher tem página própria: [Formatos, e como as casas abrem]({formatsGuide}).',
        'As missões são a exceção que vale conhecer: casas escritas antes mas seguradas, anunciadas no meio do evento a partir do próprio conjunto enquanto o resto do tabuleiro segue visível.',
      ],
    },

    check: {
      title: 'Antes de revelar',
      intro: 'Vale percorrer uma vez por tabuleiro. Quase tudo são cinco minutos.',
      items: [
        'cada casa tem o tipo que você quis, não o tipo que importou limpo',
        'modos de raid, nomes de itens e nomes de tarefas batem com a grafia do jogo caractere por caractere',
        'as casas detectadas pelo plugin não são o único caminho para vencer, se parte do clã joga sem ele',
        'os pontos estão definidos e o auditor de equilíbrio está satisfeito —— ou você discorda dele de propósito',
        'as casas opcionais estão marcadas como opcionais',
        'você baixou a planilha uma vez, como um backup que dá para reenviar',
      ],
      note: {
        tag: 'Quem pode fazer isso',
        body: 'Escrever o tabuleiro é o único trabalho de admin com papel próprio. Um **editor** pode escrever casas e nada mais, e pode ser limitado a tabuleiros específicos —— então um montador convidado de outro clã recebe exatamente o evento que você entregou e nenhum acesso a mais nada do que você conduz.',
      },
    },
    library: {
      title: 'A biblioteca de tarefas e as sugestões',
      body: [
        'Editores de casas têm **Task library** no menu admin: as tarefas salvas do seu clã, e a biblioteca própria do Anvil para copiar. **⬇ Export pack** salva suas tarefas em um arquivo e **⬆ Import pack** carrega um, que é como um tabuleiro passa de um clã para outro.',
        'Achou um erro na biblioteca do Anvil, ou uma tarefa que falta? Aperte **Suggest a fix** na tarefa, ou **Suggest a new task**. O Anvil revisa e a resposta aparece em **Your suggestions**: **Waiting for review**, **Approved** ou **Not taken**, com uma nota. Você pode ter 5 aguardando. Uma correção aprovada chega a toda cópia do clã que ainda segue a biblioteca.',
      ],
    },
    stats: {
      title: 'Stats iniciais e quem entrou depois',
      intro: 'As casas de XP e de contagem de kills comparam os stats atuais de cada jogador com os **starting stats**, tirados quando o evento começa. A página **Stats** do evento é onde você confere e corrige:',
      rows: [
        {
          term: 'Capturar os stats iniciais',
          body: 'antes do início, só aquece os hiscores; a linha de largada em si é tirada no início. Depois do início, o botão vira **Capture late joiners**, para jogadores adicionados desde então. Pode rodar uma vez a cada 30 minutos.',
        },
        {
          term: 'Atualizar agora',
          body: 'atualiza a classificação com os números mais recentes. Ela também se atualiza sozinha a cada hora.',
        },
        {
          term: 'Corrigir a linha de base',
          body: 'por jogador: muda à mão um número inicial de uma skill ou boss. Use quando um grind feito antes do evento foi contado, porque o jogador não deslogou antes do início.',
        },
        {
          term: 'Resetar todos os stats iniciais',
          body: 'escondido em **Danger zone**: pega de novo a linha inicial de todos a partir dos stats atuais, apagando todos os ganhos até agora. Só para um evento que começou por engano.',
        },
      ],
      outro: 'Abaixo disso, **Member breakdown** mostra quem em cada time fez o quê, e **Stat tile standings** mostra o início e os números atuais de cada jogador em cada casa de XP ou kills.',
    },
    race: {
      title: 'Trilhas de corrida de tiles',
      intro:
        'Em um board de corrida de tiles, você monta uma trilha em vez de uma grade. Os tiles ficam em passos numerados, e um time avança por eles.',
      body: [
        'Abra a aba **Board** em **Edit** e use a seção **Route**. Escolha um modelo (**Diamond** é o padrão), adicione seus tiles aos passos e clique em **Save roads**. Cada tile que você vincular precisa estar no próximo passo.',
        'As estradas podem se dividir e se unir, mas há um só ponto de chegada. Em uma bifurcação, você escolhe se concluir um tile define a estrada, ou se o capitão a escolhe e a trava. A lista completa de opções, e o que os jogadores veem, está em [Formats, and how tiles open]({formatsGuide}).',
      ],
    },
  },

  captain: {
    metaTitle: 'Guia do capitão — Anvil',
    metaDescription:
      'O dia do draft e as semanas seguintes: ler o pool antes de o relógio começar, fazer as escolhas, e tocar o elenco, as provas e as taxas do seu time.',
    eyebrow: 'Anvil · para capitães',
    title: 'Guia do capitão',
    dek: 'Você recebe uma sala de guerra, um relógio e os formulários de inscrição de vinte e cinco desconhecidos. Isto é o que tudo isso faz, na ordem em que você encontra —— mais as partes de tocar um time que só começam depois que o draft acaba.',
    facts: [
      { strong: 'Ordem serpentina', rest: 'para as escolhas tardias se equilibrarem' },
      { strong: 'O relógio', rest: 'nunca escolhe por você' },
      { strong: 'Uma aba', rest: 'toca seu time o evento inteiro' },
    ],
    footnote:
      'Tudo aqui é o que um capitão vê. Taxas, elencos de outros times e o tabuleiro antes da revelação são da staff e continuam assim, então nada nesta página vai fazer você ser acusado de olhar o que não devia.',

    before: {
      title: 'O que você recebe, e quando',
      body: [
        'Um anfitrião te nomeia capitão, e isso faz duas coisas: te senta no time como jogador e abre as telas do time para você. Se a página do time avisar que você não está no elenco, aceite a correção oferecida —— um capitão fora do próprio time é um estado que confunde todas as telas seguintes.',
        'Daí em diante você tem dois lugares. **Your team** é o hub do seu time, e é onde você passa o evento. A **sala de guerra** é a tela do dia do draft, e abre assim que as inscrições abrem —— bem antes da noite do draft.',
      ],
      note: {
        tag: 'Entre cedo',
        body: 'A sala de guerra é mais útil nos dias _antes_ do draft, quando você consegue ler cada formulário direito. Na noite ela vira um cronômetro e você não terá tempo de ler nada.',
      },
    },

    warroom: {
      title: 'Leia o pool antes de o relógio começar',
      body: [
        'A sala de guerra mostra todo mundo que pode ser escolhido, com tudo o que o site sabe sobre cada um: o que jogam, os bosses em que têm killcounts reais, em quantos eventos passados apareceram, e as respostas que deram no formulário de inscrição.',
        'Essas respostas estão **congeladas como foram enviadas**. Ninguém edita suas “horas por semana” depois de ver quem foi escolhido primeiro, e é exatamente por isso que elas valem a leitura.',
        'Monte uma **lista curta** enquanto lê. Ela é sua, sobrevive até a noite do draft, e na noite é a diferença entre escolher de uma lista em que você já confia e escolher quem estiver no topo da tela.',
      ],
      rows: [
        {
          term: 'Nota e faixa',
          body: 'um resumo do que a pessoa realmente fez, derivado do histórico da conta e não do que ela te contou. Indicativo —— é o ponto de partida de uma conversa, não um veredito.',
        },
        {
          term: 'Áreas e marcadores',
          body: 'o que elas comprovadamente fazem: raids, PvM, skilling, PvP. Útil para achar o buraco no seu elenco em vez de pegar o número mais alto quatro vezes.',
        },
        {
          term: 'Presença',
          body: 'com que frequência terminaram eventos passados em que se inscreveram. O número mais discreto da página e muitas vezes o mais preditivo.',
        },
      ],
    },

    draft: {
      title: 'O dia do draft',
      body: [
        'As escolhas seguem a **ordem serpentina**: com quatro times a primeira rodada vai A, B, C, D e a segunda vai D, C, B, A, então escolher por último numa rodada significa escolher primeiro na seguinte. Quem tirou a primeira escolha paga por ela um minuto depois.',
        'Uma pessoa é uma escolha, não uma conta. Pegar alguém puxa junto todas as contas que ela registrou —— você nunca gasta uma segunda escolha na alt de alguém.',
      ],
      rows: [
        {
          term: 'O relógio de escolha',
          body: 'se o anfitrião definiu um, você tem aqueles segundos por vez. Quando ele estoura, ele **não** escolhe por você —— libera o anfitrião para escolher em seu nome, e diz isso nas duas telas. Nada acontece em silêncio.',
        },
        {
          term: 'Uma lista reduzida',
          body: 'alguns eventos rodam em modo de equilíbrio. Dependendo de qual, o time mais forte pode ficar impedido de pegar outro jogador da faixa mais alta enquanto um rival não tem nenhum, ou ter um teto de quanto o elenco dele pode ficar acima da média. Se alguém que você queria está cinza, é por isso, e vale para todo mundo.',
        },
        {
          term: 'Se você não puder estar lá',
          body: 'avise o anfitrião antes. Ele pode escolher por você na mesma tela, e a lista curta que você deixou é a instrução que ele vai seguir.',
        },
      ],
      note: {
        tag: 'O elenco trava quando o draft começa',
        body: 'Com um draft em andamento, o conjunto de times e a ordem de escolha ficam congelados. Se falta um time ou a ordem está errada, isso tem de ser corrigido antes da primeira escolha, não depois.',
      },
    },

    roster: {
      title: 'O hub do seu time, o evento inteiro',
      intro:
        'Em **Your team**, o cartão **Manage this team** guarda tudo o que você pode fazer pelo seu lado. Ele vem recolhido; abra uma vez e ele fica como você deixou.',
      rows: [
        {
          term: 'Roster',
          body: 'quem está no time e o que cada um contribuiu. O primeiro lugar para olhar quando alguém pergunta por que o drop dele não contou —— uma conta não vinculada aparece aqui.',
        },
        {
          term: 'Requests',
          body: 'gente pedindo para entrar, em eventos que deixam os jogadores escolherem o time. Só aparece quando há pedidos.',
        },
        {
          term: 'Proof',
          body: 'os envios do seu time e as capturas deles. Você não é quem aprova no fim —— a staff é —— mas você vê o que foi mandado e pode cobrar o que não foi.',
        },
        {
          term: 'Fees',
          body: 'quem no seu time ainda deve a taxa de inscrição. Você pode marcar uma como paga; confirmar é trabalho da staff, de propósito.',
        },
        {
          term: 'Invite links',
          body: 'aparece quando o anfitrião permitiu que capitães gerem os próprios. Um link senta quem o abrir direto no seu time. Veja [Recebendo um clã visitante]({clanVsClanGuide}) para o que o link realmente faz.',
        },
      ],
    },

    during: {
      title: 'Tocando depois da largada',
      body: [
        'A maior parte do evento se toca sozinha: o plugin credita o que enxerga e arquiva uma captura carimbada. O que sobra são as pessoas, e esse é o trabalho.',
        'As coisas que realmente precisam de um capitão: garantir que todo mundo do seu lado esteja com o plugin conectado e as contas vinculadas antes do apito, porque uma alt não vinculada não contribui para nada; perceber, na metade do caminho, quais casas ninguém encostou; e fazer com que as casas manuais sejam fotografadas antes da última hora, quando todo mundo tenta ao mesmo tempo.',
        'Se o evento pede foto de largada, essa é a única coisa que cada jogador precisa fazer sozinho nas primeiras horas. Cobre cedo —— quem não entregar tem todo crédito sinalizado, ou recusado de vez, dependendo de como o anfitrião configurou.',
      ],
      note: {
        tag: 'Substituições',
        body: 'Com o evento no ar, trocar alguém é só para admins, de propósito: as contribuições já estão presas a pessoas. Pergunte a um anfitrião em vez de dar um jeito por fora.',
      },
    },
  },

  formats: {
    metaTitle: 'Formatos e como as casas abrem — Anvil',
    metaDescription:
      'Todos os formatos de evento, as cinco formas de abrir tiles e os modificadores de pontuação — o que cada um faz com a sensação de jogar um evento.',
    eyebrow: 'Anvil · para a staff do clã',
    title: 'Formatos, e como as casas abrem',
    dek: 'Duas decisões moldam um evento mais do que qualquer casa dentro dele: qual é o formato do tabuleiro, e como as casas viram jogáveis. Elas são independentes —— qualquer formato aceita qualquer política de revelação —— e juntas são a diferença entre uma semana de moagem e uma corrida de uma noite.',
    facts: [
      { strong: 'Todos os formatos', rest: 'o formato do tabuleiro' },
      { strong: '5 políticas', rest: 'como as casas abrem' },
      { strong: '3 modificadores', rest: 'quanto vale uma conclusão' },
    ],
    footnote:
      'O formato é fixado na criação mas pode ser mudado depois na aba Settings → Event do evento; a política de revelação e os modificadores de pontuação podem ser mudados a qualquer momento antes de as casas afetadas serem reveladas.',

    shape: {
      title: 'O formato do tabuleiro',
      intro:
        'O formato decide como o tabuleiro é pontuado e o que o formulário de criação pergunta em seguida. Todo o resto desta página se monta em cima disso.',
      note: {
        tag: 'Grade fixa ou lista de tarefas',
        body: 'Um quadro **clássico** é uma grade fixa, quadrada ou de outro formato, então o tamanho é definido pelo formato escolhido. Todo o resto é uma lista de tarefas de qualquer tamanho, que também é o único tipo de quadro que uma importação por planilha consegue aumentar. Se você estiver gerando cem tarefas, essa decisão é tomada aqui.',
      },
    },

    reveal: {
      title: 'Como as casas abrem',
      intro:
        'Independente do formato. A chave de revelação no nível do evento continua sendo o portão principal —— enquanto o tabuleiro está oculto nada é visível e nenhum destes motores roda, então armar um tabuleiro é sempre deliberado.',
      rows: [
        {
          term: 'Tudo de uma vez',
          body: 'o clássico. Toda casa é jogável no instante em que você revela o tabuleiro, e os times escolhem a própria ordem. Escolha isto a menos que tenha um motivo para não.',
        },
        {
          term: 'Agendada',
          body: 'cada tile tem seu próprio horário de revelação, definido na aba **Board** em **Edit**, e fica disponível conforme esse horário passa. Um quadro de um tile por hora: ele define o ritmo para você e precisa dos horários definidos antecipadamente.',
        },
        {
          term: 'Por intervalo',
          body: 'o motor sorteia casas ocultas em intervalos fixos —— um lote a cada N minutos, aleatório ou na ordem do tabuleiro. Um cantador de bingo. Zero trabalho além das próprias casas, e o tabuleiro se revela enquanto você dorme.',
        },
        {
          term: 'Recompensa',
          body: 'exatamente uma casa aberta por vez, e o primeiro time a terminá-la fica com ela —— a casa fecha e a próxima é sorteada na hora. Impiedoso, ótimo de assistir, e sem dó com fusos horários.',
        },
        {
          term: 'Rotativa',
          body: 'uma janela deslizante com algumas casas abertas: cada sorteio abre novas e expira as mais antigas. Diferente da recompensa, todo mundo consegue concluir uma casa aberta antes de ela sumir. Feita para rankings individuais.',
        },
      ],
      note: {
        tag: 'A questão do fuso horário',
        body: 'Tabuleiros de recompensa e por intervalo premiam quem por acaso está acordado. Num clã espalhado pelo mundo, isso é uma vantagem real distribuída pelo relógio e não pelo jogo. Janelas rotativas suavizam isso —— uma casa aberta continua aberta por toda a janela, então quem está dormindo ainda tem chance.',
      },
    },

    scoring: {
      title: 'Quanto vale uma conclusão',
      intro:
        'Três modificadores, todos só no modo por pontos, todos congelados na conclusão no instante em que ela acontece —— então uma mudança posterior nunca reescreve o passado.',
      rows: [
        {
          term: 'Bônus de primeiro time',
          body: 'pontos extras para o primeiro time a terminar cada casa. O jeito mais barato de fazer um tabuleiro todo visível parecer uma corrida sem mudar mais nada.',
        },
        {
          term: 'Desvalorização',
          body: 'o valor de uma casa varia linearmente do cheio na revelação até uma porcentagem-alvo após N horas, e então se mantém. Abaixo de 100% ela cai e premia a corrida; acima de 100% ela **cresce**, o que premia limpar as tarefas velhas que todo mundo pulou. A direção crescente é a que as pessoas esquecem que existe.',
        },
        {
          term: 'Exclusividade',
          body: 'a primeira conclusão fecha a casa para todos os outros. Implícita no modo recompensa. Num tabuleiro com muita diferença de força entre times isso pode encerrar a disputa cedo —— funciona melhor quando os times estão parelhos.',
        },
      ],
    },

    missions: {
      title: 'Missões: surpresas no meio do evento',
      body: [
        'Missões são casas escritas antes e seguradas —— anunciadas a partir do próprio conjunto enquanto o resto do tabuleiro segue visível. Elas são independentes da política de revelação, então até um bingo comum todo visível pode ter.',
        'Solte-as na mão quando o tabuleiro esfriar, em intervalo fixo, ou numa agenda por missão. Cada missão carrega a própria pontuação: exclusividade, bônus, desvalorização e expiração próprios, definidos por casa e não pelo evento.',
        'São o jeito mais barato de acordar um tabuleiro no quinto dia, que é o dia em que todo evento longo precisa ser acordado.',
      ],
    },

    choose: {
      title: 'Escolhendo, em uma página',
      intro: 'Se você já sabe a sensação que quer, este é o caminho mais curto até ela.',
      rows: [
        { term: 'Um bingo de clã normal', body: 'Grade clássica, todas as casas visíveis. Adicione um bônus de primeiro time se quiser um pouco de pressa.' },
        { term: 'Centenas de tarefas, pontuadas por dificuldade', body: 'Point Hunt, tudo visível. É também o único formato em que uma importação grande de planilha consegue crescer.' },
        { term: 'Uma semana que vai crescendo', body: 'Point Hunt com revelação agendada ou por intervalo, para o tabuleiro abrir ao longo da semana em vez de tudo de uma vez.' },
        { term: 'Uma noite que as pessoas assistem ao vivo', body: 'Recompensa. Uma casa, o primeiro time leva, próxima casa na hora.' },
        { term: 'Uma disputa individual, não de times', body: 'Ranking com janela rotativa e desvalorização. As tarefas vêm e vão e ninguém consegue guardá-las.' },
        { term: 'Uma corrida com linha de chegada', body: 'Corrida de casas —— um percurso ordenado, e vence quem chegar mais longe.' },
      ],
      outro:
        'Escolha o que escolher, as casas em si são o mesmo trabalho: veja [Um tabuleiro que se registra sozinho]({boardGuide}).',
    },
    race: {
      title: 'Rotas de corrida de tiles',
      intro:
        'Uma corrida de tiles é uma trilha de passos numerados. Os times avançam de passo em passo, e quem chegar mais longe vence. O host pode transformar a trilha em um mapa com estradas que se dividem e se juntam.',
      body: [
        'Toda rota tem um início, estradas que podem se dividir e se juntar, e um fim. Todas as estradas têm o mesmo comprimento. O progresso de um time é a estrada que ele já percorreu.',
      ],
      rows: [
        {
          term: 'Por conquista',
          body:
            'todo tile depois do seu atual está aberto. O primeiro que um time concluir define a estrada dele, e os outros se fecham para aquele time.',
        },
        {
          term: 'Escolher e travar',
          body:
            'o capitão (ou a staff do time) escolhe o próximo tile com **Pick this road** antes que algo conte. Só a escolha fica aberta. Uma escolha não pode ser desfeita, exceto por um reset do admin.',
        },
        {
          term: 'Guardar conclusões antecipadas',
          body:
            'desligado por padrão, então só contam os tiles abertos na estrada do time. Ative e uma conclusão em um tile que o time ainda não alcançou é guardada. Ela é concluída quando a estrada chegar lá. Nunca pula um time à frente nem abre algo antecipadamente.',
        },
      ],
      steps: [
        'Abra a aba **Board** do evento, mude para **Edit** e encontre **Route**.',
        'Escolha um **Route template** e pressione **Apply template**. **Diamond** é o padrão: um início, duas estradas, um fim. **Two roads**, **Braid**, **Straight line** e **Free** (sem links) também estão disponíveis.',
        'Escolha **How a team’s road is set at a fork**: por conquista, ou escolher e travar.',
        'Adicione ou mova passos com **+ Empty step before**, **Move step earlier/later** e **Remove step**, depois aperte **Save roads**.',
        'Se o evento já estiver ao vivo, a Anvil pergunta o que fazer com as conclusões que a nova rota corta: **Keep** ou **Roll back**.',
      ],
      outro:
        'Os jogadores veem uma **Race track** na página do evento, com um marcador dourado **You** no tile do time deles. **Fullscreen board** deixa em tela cheia, e **Esc** fecha. No plugin, o painel lateral mostra **Your road** e **After that**.',
    },
  },

  fees: {
    metaTitle: 'Taxas e premiação — guia do tesoureiro do Anvil',
    metaDescription:
      'Cobrar uma taxa de inscrição, recebê-la, a segunda assinatura que a encerra, e transformar o bolo de prêmios em colocações pagas.',
    eyebrow: 'Anvil · para tesoureiros',
    title: 'Taxas e premiação',
    dek: 'Dinheiro é onde eventos de clã dão errado, e dão errado em silêncio: uma taxa que alguém jura ter pago, um bolo que ninguém consegue conciliar, uma divisão de prêmio discutida depois que os vencedores deslogaram. Este é o caminho que deixa registro em cada passo.',
    facts: [
      { strong: '2 assinaturas', rest: 'encerram uma taxa, por padrão' },
      { strong: 'Bolo = adicionado', rest: '+ taxa × inscrições aprovadas' },
      { strong: '1 linha', rest: 'por pessoa paga' },
    ],
    footnote:
      'Taxas e pagamentos são a área do tesoureiro, e ficam na página **Coffer** do clã. Um tesoureiro pode fazer tudo que um moderador pode, mais isso; um moderador comum nunca vê as ferramentas de taxa.',

    set: {
      title: 'Definindo a taxa',
      body: [
        'A taxa de entrada fica no evento, definida quando você o cria ou alterada depois em **Settings** → **Sign-ups and prizes** → **Entry fee** do evento. Taxa zero é uma resposta perfeitamente válida — muitos eventos rodam só com um pote adicionado pelo host.',
        'Duas configurações decidem o que a taxa realmente significa, e é fácil passar batido:',
      ],
      rows: [
        {
          term: 'Por pessoa ou por conta',
          body: 'num evento em que as pessoas podem inscrever várias contas, isto decide se pagam uma vez ou uma vez por conta. Erre e você vai estar devolvendo dinheiro.',
        },
        {
          term: 'Prazo de pagamento',
          body: 'quando ele passa, inscrições não pagas deixam de ser um problema para correr atrás e viram uma decisão. Coloque mais cedo do que você acha —— a véspera do evento é tarde demais para substituir alguém.',
        },
        {
          term: 'Guest fee',
          body: 'o que pagam os jogadores que não são membros de um clã que organiza o tabuleiro. Deixe em branco e os convidados pagam a taxa de membro. Para cobrar um valor diferente de um jogador, aperte **Change this player’s fee** na linha dele em **Sign-ups**.',
        },
      ],
      note: {
        tag: 'O bolo acompanha as inscrições',
        body: 'O bolo mostrado é o que você acrescentou na mão, mais a taxa de inscrição vezes o número de inscrições **aprovadas**. Ele se mexe conforme inscrições são aprovadas e excluídas, então o número na página é sempre o que você conseguiria pagar de fato.',
      },
    },

    collect: {
      title: 'Recebendo',
      body: [
        'As taxas são recebidas do jeito que seu clã já recebe dinheiro —— no jogo, no Discord, como vocês fizerem. O trabalho do Anvil começa no instante em que ela chega: alguém com acesso de staff marca como **paid**, e isso carimba quem diz ter recebido e quando.',
        'Os jogadores também têm voz. Um membro pode informar a quem pagou e anexar uma captura, e é isso que transforma “eu com certeza paguei” num registro com dois lados. Quando o relato do jogador e a alegação de quem recebeu apontam pessoas diferentes, isso é uma divergência que o site consegue te mostrar, em vez de uma que você descobre no meio de uma briga.',
        'Cobrar é um botão só. Todo quadro que ainda tenha taxas de entrada aparece em **Needs you** na página **Coffer**, e **Remind unpaid** ali envia uma DM no Discord para todos do evento que ainda devem. Quando o evento termina, **Close out** acerta o que foi arrecadado e dá baixa no que nunca entrou.',
      ],
      note: {
        tag: 'A prova é apagada de propósito',
        body: 'Uma captura de pagamento é guardada só até a taxa ser encerrada, e então removida. Ela existe para resolver um desacordo, não para ficar arquivada por um ano.',
      },
    },

    sign: {
      title: 'A segunda assinatura',
      body: [
        'Uma taxa fica em **collected** até que um membro da staff _diferente_ confirme que ela chegou. Quem mexeu no dinheiro não pode ser também quem assina que ele chegou —— esse é todo o controle, e é por isso que o site recusa a confirmação do próprio recebedor em vez de apenas desencorajá-la.',
        'A quantidade de assinaturas que uma taxa precisa é uma configuração do clã (**Admin → Settings → Rules & scoring → Fee sign-off**), de zero a cinco. Zero existe por um motivo real: em um clã onde o tesoureiro _é_ o dono, não há ninguém mais para assinar, e “34 taxas esperando uma segunda assinatura” viraria uma fila que nunca se esvazia e ficaria para sempre como o alerta mais barulhento do painel. Com zero, marcar uma taxa como paga **é** a assinatura.',
        'Coloque em um —— o padrão —— se vocês são duas pessoas. Coloque em zero se honestamente não são, e aumente só se o seu clã tem tanto a staff quanto o motivo.',
      ],
    },

    pay: {
      title: 'Pagando',
      body: [
        'Quando o evento termina, a página **Prizes** do evento transforma o bolo numa lista de pessoas. Gere-a e você tem uma linha por recebedor, não por time: o prêmio de um time vencedor se divide igualmente entre seus membros, para que pagar seja uma lista de nomes e números em vez de um problema de aritmética à meia-noite.',
        'Os valores partem de uma divisão sugerida —— pesada no topo, e quanto mais colocações pagas você define, mais plana ela fica —— e toda linha é editável. A sugestão é um ponto de partida, não uma política.',
        'Depois é pagar, marcando as linhas conforme avança. A questão é que uma semana depois qualquer um possa olhar a lista e ver quem recebeu quanto, em vez de reconstruir isso pelo histórico do Discord.',
      ],
      note: {
        tag: 'Anuncie uma vez, daqui',
        body: 'A premiação é publicada nos seus canais do Discord a partir do próprio evento, então o anúncio e o registro são a mesma coisa. Um prêmio anunciado na mão é um prêmio que alguém depois vai dizer que nunca chegou.',
      },
    },

    disputes: {
      title: 'Quando os números não batem',
      intro: 'Os quatro que você vai encontrar de verdade:',
      rows: [
        {
          term: 'Dizem que pagaram, ninguém marcou',
          body: 'peça que informem o pagamento com uma captura. Isso coloca no registro um recebedor nomeado e um horário, e a pessoa apontada pode confirmar ou negar.',
        },
        {
          term: 'Duas pessoas da staff acham que receberam',
          body: 'o relato do próprio jogador é o desempate —— ele diz a quem entregou. Corrija o recebedor e então encerre.',
        },
        {
          term: 'Uma taxa está parada esperando assinatura',
          body: 'ou ela está genuinamente esperando outra pessoa, ou seu clã tem menos staff do que a configuração de confirmações exigidas supõe. Baixe a configuração em vez de confirmar o próprio recebimento.',
        },
        {
          term: 'O bolo mudou depois que você avisou',
          body: 'ele acompanha as inscrições aprovadas, então aprovar ou excluir uma inscrição o move. Cite o bolo no momento em que as inscrições fecham, não no momento em que abrem.',
        },
      ],
    },
  },

  coffer: {
    metaTitle: 'O caixa do clã — guia Anvil para tesoureiros',
    metaDescription:
      'O caixa de gp do clã no Anvil: registrar doações e creditá-las a quem doou, as três formas de pagar um prêmio, quem pode mover o dinheiro e o que acontece quando o caixa não dá.',
    eyebrow: 'Anvil · para tesoureiros',
    title: 'O caixa do clã',
    dek: 'A maioria dos clãs guarda o gp no banco de alguém e a contabilidade na memória de alguém. O caixa é um único bolo com uma linha para cada movimento — quem deu, para que está prometido e quem de fato enviou.',
    facts: [
      { strong: '3 números', rest: 'Free to promise, won but not sent, held' },
      { strong: '3 saídas', rest: 'competições semanais, casas de missão, o bolo de um board' },
      { strong: 'Tesoureiro', rest: 'ou admin — nunca o cargo sozinho' },
    ],
    footnote:
      'Tudo isso fica em uma única página, **Coffer** no menu, exceto as escadas de prêmios, que ficam no item que está sendo pago. Os membros veem a mesma página sem as ferramentas da equipe: o saldo, os maiores doadores e as movimentações, além de um botão **I donated**. Tesoureiros e admins também recebem cards para **This month**, **Pot over 12 weeks** e **Runway**, uma lista **Needs you** (doações a confirmar, prêmios a enviar, quadros que ainda têm taxas de entrada), um livro-razão com os filtros **All**, **In**, **Out** e **Waiting**, e painéis laterais para **Record a donation**, **Correct the pot** e **Settings**.',

    what: {
      title: 'O que é',
      body: [
        'Um livro-caixa, não uma carteira. O Anvil nunca guarda o gp de vocês — ele fica onde o clã já o mantém — então o caixa é o registro do que entrou, do que foi prometido e do que realmente foi entregue. A utilidade está em a promessa e o pagamento serem duas linhas diferentes.',
        'A página começa pelo pote: um número grande e uma barra que o divide em duas partes. São três números porque respondem a três perguntas diferentes:',
      ],
      rows: [
        {
          term: 'Held',
          body: 'doações aprovadas e ajustes. O que o clã recebeu, menos o que deu como perdido.',
        },
        {
          term: 'Won, not sent yet',
          body: 'gp que um prêmio reivindicou — ganho mas ainda não enviado, mais qualquer bolo separado para um board. Reservado, mesmo que ainda esteja no banco de alguém.',
        },
        {
          term: 'Free to promise',
          body: 'o que está retido menos o que foi ganho e ainda não foi enviado. O número grande da página. É o único número contra o qual um novo prêmio é checado, porque a alternativa é prometer os mesmos 50m a dois vencedores enquanto um tesoureiro dorme.',
        },
      ],
      note: {
        tag: 'Uma doação pendente não conta em lugar nenhum',
        body: 'Alguém digitar «doei 100M» é uma afirmação sobre o passado, não gp num banco. Ela fica fora dos três números até a equipe reconhecê-la, de modo que nunca financia um prêmio que depois não se consegue pagar.',
      },
    },

    inbound: {
      title: 'Fazer gp entrar',
      body: [
        'O plugin do RuneLite cuida do caminho comum sozinho: abra o Clan Coffer dentro do jogo e o Anvil registra depósitos e saques a partir do saldo real de moedas. A primeira olhada serve só de base —— nunca finge que quem abriu doou tudo o que já estava lá dentro.',
        'Os registros manuais continuam valendo para tudo que aconteceu quando ninguém tinha o plugin aberto. Um membro informa a própria doação com **I donated** na página Coffer e ela fica esperando a equipe confirmar; um tesoureiro registra uma que já chegou, e digitá-la **é** a aprovação.',
        'De um jeito ou de outro, ela é creditada a uma **pessoa**. Isso pesa mais do que parece: a lista de maiores doadores na página pública é o único agradecimento que a maioria vai receber, e gp que chega como «o clã» não agradece a ninguém.',
      ],
      rows: [
        {
          term: 'Abra o caixa no jogo',
          body: 'com o Anvil ativado e logado (Profile sync → **Sync Clan Coffer** fica ligado por padrão). Uma mensagem correspondente no jogo credita a você a sua própria doação ou transferência do cofre para o banco; mudanças vistas depois de uma lacuna são reconciliadas sem nomear quem observou. Uma transferência para o seu banco permanece no saldo do Anvil até a equipe registrar um pagamento ou gasto efetivo. A página Coffer mostra para a equipe o último valor no jogo e quando foi visto.',
        },
        {
          term: 'Um membro declara',
          body: 'com **I donated** na página Coffer. Ela fica pendente e aparece em **Needs you**. Confirmá-la é o que a torna dinheiro de verdade.',
        },
        {
          term: 'Você registra',
          body: '**Record a donation** no topo da página Coffer abre um painel lateral. Pesquise no roster quem doou, coloque o valor no nome dessa pessoa, pronto. Convidados também podem ser creditados — alguém que não é membro completo pode ter contribuído para o pote.',
        },
        {
          term: 'Várias pessoas juntas',
          body: 'selecione todas, digite o total e aperte **Split … ways**, depois ajuste uma cota à mão se precisar. Ele escreve uma linha para cada uma em vez de uma linha com uma lista, então cada uma aparece na lista de doadores com o próprio nome.',
        },
      ],
      note: {
        tag: 'Um ajuste é outra coisa',
        body: '**Correct the pot** serve para gp que se moveu fora de tudo isso — dar o pontapé inicial no caixa, gastá-lo em algo que o Anvil nunca viu, corrigir um erro. De propósito não pertence a ninguém, e deliberadamente não é o jeito de registrar uma doação.',
      },
    },

    out: {
      title: 'As três formas de pagar',
      intro: 'Todo prêmio no Anvil sai desse mesmo bolo, e cada caminho decide os vencedores de um jeito. Configure a escada onde vive aquilo que se ganha — o caixa nunca pergunta quem ganhou o quê.',
      rows: [
        {
          term: 'Uma semanal, na própria página',
          body: 'um Skill ou Boss of the Week carrega uma escada de colocações: o primeiro leva isto, o segundo aquilo. É liquidada **uma vez**, quando a competição termina, pela classificação final — enquanto ela roda nada muda de mãos. Configure ao criar a competição, ou depois pela página dela.',
        },
        {
          term: 'Uma casa de missão, no board',
          body: 'missões pagam na ordem em que as pessoas terminam, então a escada é reivindicada em vez de liquidada: o primeiro time a fechá-la leva o gp do primeiro lugar. Configura-se na seção rewards da casa, em qualquer board que permita missões.',
        },
        {
          term: 'O bolo de prêmios de um board',
          body: 'um bingo divide o próprio bolo entre as colocações, então o caixa só lhe entrega um número. Event → **Prizes** → *From the clan coffer*. Ele soma às inscrições e ao que você acrescentou à mão, e a divisão entre colocações é definida nessa mesma página. Você também escolhe se o caixa **segura** esse gp já ou só registra a promessa — ele ainda não saiu, e um board daqui a seis semanas não precisa de metade do bolo congelada até lá.',
        },
      ],
      note: {
        tag: 'Quando dá empate',
        body: 'Uma escada semanal pode **dividir empates**: todos os empatados juntam as colocações que ocupam e levam uma parte igual, então três jogadores com 40 kc cada levam um terço do primeiro, segundo e terceiro em vez de o primeiro deles levar tudo. Deixe desligado e a ordem da tabela decide. As duas escolhas se defendem — decidir depois de sair o resultado, não.',
      },
    },

    who: {
      title: 'Quem pode mover',
      intro: 'Dinheiro é uma permissão à parte, não um cargo. Um moderador pode aprovar uma submissão e nunca tocar no caixa, e isso é proposital, não esquecimento.',
      rows: [
        {
          term: 'Tesoureiro ou admin',
          body: 'o livro inteiro: registrar e aprovar doações, ajustar o caixa, configurar escadas de prêmio, marcar um prêmio como enviado. O dono conta como admin aqui.',
        },
        {
          term: 'Um moderador',
          body: 'nada disso. Eles veem a página Coffer como um membro veria, sem ferramentas de equipe. Cobrar dinheiro é trabalho do tesoureiro, e o cargo, sozinho, nunca deu esse direito.',
        },
        {
          term: 'Um tesoureiro de board',
          body: 'o dinheiro de um evento: as taxas, os pagamentos, o bolo de prêmios. Concedido por board, é assim que um clã visitante toca a própria metade de um clã contra clã sem receber a sua contabilidade. No caixa do clã ele não mexe.',
        },
        {
          term: 'Qualquer membro',
          body: 'pode declarar uma doação e ler a página pública. É só isso.',
        },
      ],
      note: {
        tag: 'Conte ao clã, num canal',
        body: 'Aponte o **Coffer ledger** para um canal do Discord em Admin → Settings → Discord → What goes where → **Staff only** e cada movimentação é publicada com o saldo que deixa. É o único feed sem fallback: se ficar em branco, nada sobre o dinheiro é publicado em lugar nenhum. Veja [Anvil no Discord]({discordGuide}).',
      },
    },

    short: {
      title: 'Quando o caixa não dá',
      body: [
        'Um prêmio maior que o caixa não é recusado. É lançado como **devido e sem cobertura** — uma linha de verdade, com o nome de um vencedor — porque a alternativa é um vencedor sem nada e sem registro de que algo lhe foi prometido.',
        'A solução, então, é a de sempre: fazer gp entrar e depois pagar. O que não se deve fazer é alterar a escada em silêncio depois; o livro já diz o que foi anunciado, e vê-los se contradizer é pior do que estar curto.',
      ],
      note: {
        tag: 'O Anvil não envia nada',
        body: 'Todo prêmio termina com uma pessoa entregando gp no jogo e marcando uma linha. O trabalho do livro é garantir que essa linha exista, que diga quem e quanto, e que uma semana depois ninguém precise reconstruí-la pelo histórico do Discord.',
      },
    },
  },

  commands: {
    metaTitle: 'Comandos de barra do Discord — Anvil',
    metaDescription:
      'Todos os comandos de barra do Anvil — /bingo, /sotw, /botw, /eff, /coffer, /stats e /guide — com cada opção explicada, exemplos, quem pode usar o quê e soluções para comandos que não aparecem.',
    eyebrow: 'Anvil · no Discord',
    title: 'Comandos de barra',
    dek: 'Digite `/` no Discord do seu clã e o Anvil responde direto do site ao vivo: o tabuleiro, a classificação, a sua ficha, os semanais, o caixa e as estatísticas de qualquer um. Esta página é a lista completa, gerada a partir dos comandos que o bot realmente registra, então nunca fica desatualizada.',
    facts: [
      { strong: 'Privado', rest: 'respostas que só você vê, com um botão de compartilhar' },
      { strong: 'No seu idioma', rest: 'o mesmo em que o seu Discord estiver' },
      { strong: 'Só leitura', rest: 'exceto /coffer add e remove' },
    ],
    footnote:
      'Configurar o bot pela primeira vez é assunto do [guia do Discord](/guide/discord). Esta página é sobre usá-lo.',

    using: {
      title: 'Como um comando funciona',
      body: [
        'Digite `/` em qualquer canal que o bot enxergue e escolha um comando do Anvil na lista. O Discord então mostra as opções como caixas para preencher: aperte Tab ou clique em uma para adicioná-la. Opções entre `<sinais de menor e maior>` abaixo são obrigatórias; opções entre `[colchetes]` são opcionais e podem ficar de fora.',
        'Toda resposta é **privada**: só você vê, então conferir o tabuleiro dez vezes por dia não incomoda ninguém. Se valer a pena mostrar ao canal, aperte **Share to channel** embaixo da resposta. A cópia compartilhada é refeita naquele momento, então uma classificação compartilhada mais tarde é a classificação de então.',
      ],
      rows: [
        { term: 'Obrigatória', body: '`<amount>` — o Discord não envia o comando enquanto ela não for preenchida.' },
        { term: 'Opcional', body: '`[member]` — deixe de fora e o comando responde sobre você, o seu time ou o clã inteiro.' },
        { term: 'Uma lista', body: 'escolha um dos valores que o Discord oferece; não dá para digitar o seu.' },
        { term: 'Digite para buscar', body: 'comece a digitar e escolha entre as sugestões, como nomes de chefes ou as suas próprias contas.' },
        { term: 'Um membro', body: 'escolha alguém do servidor, igual a uma @menção.' },
      ],
      note: {
        tag: 'Os comandos só funcionam no servidor do seu clã',
        body: 'Toda resposta é sobre um clã, e uma DM não tem clã sobre o qual responder. Por isso os comandos não aparecem em DMs.',
      },
    },

    bingo: {
      title: 'Comandos do tabuleiro: /bingo',
      intro:
        '`/bingo` trata de um tabuleiro. Quando há vários ao vivo, **board** e **leaderboard** listam todos; os outros respondem sobre o tabuleiro em andamento, depois o próximo a começar, depois o que acabou de terminar.',
    },

    clan: {
      title: 'Comandos do clã',
      intro:
        'Estes respondem sobre o clã e não sobre um tabuleiro, então funcionam com ou sem bingo rolando: os semanais, eficiência, o caixa, as estatísticas de qualquer um e os guias de configuração.',
    },

    options: {
      title: 'Opções que você vai ver em todo lugar',
      intro: 'Algumas opções querem dizer a mesma coisa em todo comando que as tem:',
      rows: [
        {
          term: '`member`',
          body: 'outra pessoa do servidor. Deixe de fora para perguntar sobre você. Ela encontra a conta Anvil da pessoa pelo login do Discord usado no site, então só funciona com membros que já entraram no Anvil pelo menos uma vez.',
        },
        {
          term: '`account`',
          body: 'qual das contas de OSRS daquela pessoa, para quem tem alts. Digite para escolher; deixe de fora para a main.',
        },
        {
          term: '`page`',
          body: 'um chefe ou atividade, digitado para buscar: `Zulrah`, `Theatre of Blood`, `Tempoross`. Deixe de fora para a visão geral.',
        },
        {
          term: '`language`',
          body: 'responde só desta vez em outro idioma. Por padrão você recebe o idioma em que o seu Discord está, ou o idioma do bot escolhido pelo clã.',
        },
        {
          term: '`amount`',
          body: 'gp do jeito fácil: `5m`, `2.5b`, `500k`, ou um número simples como `2,500,000`.',
        },
      ],
    },

    who: {
      title: 'Quem pode usar o quê',
      body: [
        'Qualquer pessoa do servidor pode rodar todos os comandos de só leitura. O que você vê é o que um membro veria: um tabuleiro cujas casas ainda não foram reveladas continua escondido no Discord também, até para a equipe.',
        'Comandos que respondem sobre **você** (`/bingo me`, `/stats` sem member) precisam saber qual conta Anvil é a sua. Eles a encontram pelo login do Discord que você usou no site, então entre no Anvil com o Discord uma vez e daí em diante eles funcionam.',
        '`/stats` funciona com **qualquer jogador** e em **qualquer lugar**: no servidor do seu clã, em uma DM com o bot, ou em outro servidor ou DM depois que você adiciona o Anvil à sua própria conta do Discord. Para jogadores que o Anvil não acompanha, ele mostra níveis e kills de chefes dos hiscores oficiais. Todos os outros comandos precisam do servidor do seu clã.',
      ],
      rows: [
        { term: 'Todo mundo', body: 'todos os comandos, exceto `/coffer add` e `/coffer remove`.' },
        {
          term: 'Tesoureiros, admins, donos',
          body: '`/coffer add` e `/coffer remove`. Conferido pelo seu papel **no site do Anvil**, nunca pelo seu cargo no Discord, porque um cargo num servidor de chat nunca significou controle sobre o dinheiro do clã.',
        },
      ],
    },

    trouble: {
      title: 'Quando um comando não funciona',
      intro: 'As causas comuns, mais ou menos na ordem em que acontecem:',
      rows: [
        {
          term: 'Nenhum comando do Anvil na lista',
          body: 'o bot foi convidado sem os comandos dele — essa é uma permissão separada, e links de convite antigos pediam apenas uma. Um admin roda de novo **Invite / re-invite the bot** em Admin → Settings → Discord → **Connection**. Isso não expulsa o bot nem reseta nada. Comandos novos podem levar até uma hora para aparecer.',
        },
        {
          term: '«The application did not respond»',
          body: 'o Anvil ficou fora do ar por um instante, geralmente no meio de uma atualização. Rode de novo alguns segundos depois.',
        },
        {
          term: '«Not on this board» sobre você mesmo',
          body: 'ou você não entrou neste tabuleiro, ou o Anvil não consegue ligar o seu Discord à sua conta. Entre no site com esta conta do Discord e confira o seu perfil.',
        },
        {
          term: 'As estatísticas de um membro voltam vazias',
          body: 'collection log, recordes pessoais e sorte vêm do plugin do Anvil, então ficam vazios até esse jogador usá-lo. Níveis e kills de chefes vêm dos hiscores oficiais e funcionam para qualquer pessoa ranqueada lá.',
        },
        {
          term: '`/coffer add` diz que você não pode',
          body: 'o seu papel no site do Anvil não é tesoureiro, admin ou dono, ou este Discord não é a conta com que você entra no site.',
        },
      ],
    },

    labels: {
      options: 'Opções',
      noOptions: 'Sem opções — é só rodar.',
      example: 'Exemplo',
      examples: 'Exemplos',
      required: 'obrigatória',
      optional: 'opcional',
      choices: 'Valores',
      range: 'de {min} a {max}',
      kinds: {
        text: 'texto',
        number: 'número',
        member: 'um membro',
        choice: 'escolha numa lista',
        search: 'digite para buscar',
        yesno: 'sim ou não',
        file: 'uma imagem',
      },
    },

    examples: {
      'bingo board': {
        examples: ['/bingo board'],
        tip: 'O tabuleiro em andamento agora. Até o tabuleiro ser revelado, os nomes das casas também ficam escondidos aqui.',
      },
      'bingo leaderboard': {
        examples: ['/bingo leaderboard'],
        tip: 'A classificação dos times, em pontos ou casas conforme a pontuação do tabuleiro.',
      },
      'bingo rules': {
        examples: ['/bingo rules'],
        tip: 'Como este tabuleiro pontua (lido do próprio evento, então está sempre certo), e depois as regras da casa do seu clã.',
      },
      'bingo apply': {
        examples: ['/bingo apply'],
        tip: 'Como entrar: inscrições, a taxa e em que pé está a sua inscrição.',
      },
      'bingo next': {
        examples: ['/bingo next'],
        tip: 'O que vem a seguir: uma revelação de casas, uma missão ou um prazo.',
      },
      'bingo me': {
        examples: ['/bingo me'],
        tip: 'O seu time, a sua posição e as casas creditadas a você.',
      },
      'bingo help': {
        examples: ['/bingo help'],
        tip: 'Uma lista curta do que o bot responde, dentro do Discord.',
      },
      'bingo team': {
        examples: ['/bingo team', '/bingo team name:Iron Wolves'],
        tip: 'A ficha de um time: pontuação, elenco e casas recentes. Deixe o nome de fora para o seu próprio time.',
      },
      events: {
        examples: ['/events', '/events event:SOTW: Woodcutting'],
        tip: 'Tudo o que seu clã está rodando, tabuleiros e competições semanais. Com vários ativos você recebe um menu; escolha um e alterne com os botões entre a classificação, o tabuleiro, as regras e o seu próprio progresso.',
      },
      sotw: {
        examples: ['/sotw', '/sotw language:Deutsch'],
        tip: 'Todo Skill of the Week ativo, o topo de cada um e a sua posição.',
      },
      botw: {
        examples: ['/botw'],
        tip: 'Todo Boss of the Week ativo e a classificação ao vivo dele.',
      },
      eff: {
        examples: ['/eff', '/eff metric:Hours bossed'],
        tip: 'O ranking de eficiência do clã e a sua posição nele. horas jogadas por padrão; escolha horas de chefes para chefes.',
      },
      thanks: {
        examples: ['/thanks who:Iron Kev reason:taught 3 of us ToB tonight'],
        tip: 'Dá pontos de clã à pessoa, publicado no canal. Alguns agradecimentos por semana, a mesma pessoa uma vez por semana, nunca a você mesmo nem aos seus outros personagens.',
      },
      split: {
        examples: ['/split item:Twisted bow value:1.2b with:Iron Kev with2:Tidecaller'],
        tip: 'Para um drop que o plugin não pegou. Cada pessoa citada aperta Got my split, e só as partes confirmadas contam para as patentes. Anexe um print do drop em image: assim ele conta assim que cada pessoa confirmar; sem print, um moderador do clã também confere.',
      },
      'coffer balance': {
        examples: ['/coffer balance'],
        tip: 'O saldo do caixa, os maiores doadores e as movimentações mais recentes.',
      },
      'coffer add': {
        examples: ['/coffer add amount:5m', '/coffer add amount:250k note:Raffle proceeds'],
        tip: 'Só tesoureiros, admins e donos. Registra gp entrando; também é postado no canal de feed do caixa.',
      },
      'coffer remove': {
        examples: ['/coffer remove amount:20m note:SOTW prize'],
        tip: 'Só tesoureiros, admins e donos. Recusa deixar o caixa abaixo de zero; registre isso na página do caixa se for mesmo a intenção.',
      },
      'stats profile': {
        examples: ['/stats profile', '/stats profile player:Zezima'],
        tip: 'Uma conta num relance: nível de combate e total, horas jogadas e horas de chefes, contagem do collection log e recordes pessoais.',
      },
      'stats levels': {
        examples: ['/stats levels', '/stats levels player:My Iron'],
        tip: 'O nível e o XP de cada skill.',
      },
      'stats efficiency': {
        examples: ['/stats efficiency'],
        tip: 'Horas jogadas e horas de chefes, e de quais skills e chefes eles vêm.',
      },
      'stats clog': {
        examples: ['/stats clog', '/stats clog page:Zulrah'],
        tip: 'O progresso do collection log no geral, ou a página de um chefe.',
      },
      'stats pbs': {
        examples: ['/stats pbs', '/stats pbs page:Theatre of Blood mode:Hard size:3'],
        tip: 'Recordes pessoais. Raids guardam um tempo por modo e tamanho de time, então use `mode` e `size` para achar a run que você quer.',
      },
      'stats luck': {
        examples: ['/stats luck', '/stats luck player:Zezima'],
        tip: 'Quanta sorte a conta teve nos drops que o Anvil acompanha.',
      },
      'stats collectors': {
        examples: ['/stats collectors'],
        tip: 'Os maiores collection logs do clã.',
      },
      'stats luckboard': {
        examples: ['/stats luckboard'],
        tip: 'Os membros mais secos e os mais sortudos do clã.',
      },
      setup: {
        examples: ['/setup topic:Plugin setup', '/setup topic:Plugin setup step:5'],
        tip: 'Um guia de configuração dentro do Discord: a lista de passos, ou um passo com link direto para ele no site.',
      },
      guide: {
        examples: ['/guide guide:ToB 4-man gear'],
        tip: 'Um dos guias de jogo do clã (raids, bossing, money making…): comece a digitar o nome e escolha-o na lista.',
      },
    },
  },
  moderator: {
    metaTitle: 'De plantão — guia do moderador do Anvil',
    metaDescription:
      'O dia de um moderador num site de clã Anvil: a fila, verificar envios e contas, manter o quadro de membros honesto, e as decisões a tomar.',
    eyebrow: 'Anvil · para moderadores',
    title: 'De plantão',
    dek: 'Um moderador faz o trabalho que chega havendo ou não um evento rolando: provas para olhar, contas para verificar, um quadro de membros que desanda. Isto é do que a fila é feita, e como esvaziá-la sem virar o motivo pelo qual as pessoas esperam.',
    facts: [
      { strong: 'Nada de eventos', rest: 'um moderador não cria nem edita' },
      { strong: 'Uma página', rest: 'diz o que precisa de você' },
      { strong: 'Aprove rápido', rest: 'fila lenta parece site quebrado' },
    ],
    footnote:
      'Um moderador vê tudo o que um membro vê mais as telas de revisão. Criar e editar eventos, configurações, staff e premiação são trabalho de admin e de tesoureiro —— se um botão não está lá, é por isso, e é de propósito.',

    what: {
      title: 'O que o papel é',
      intro:
        'Os papéis se acumulam para baixo: tudo o que um moderador pode fazer, um tesoureiro e um admin também podem. O que é especificamente do moderador:',
      canList: [
        'o quadro de membros: adicionar e remover pessoas, e responder aos pedidos para entrar ([Sua gente]({peopleGuide}))',
        'verificações de conta —— o desafio de XP e a revisão manual',
        'envios e capturas de prova',
        'competições semanais e o calendário',
        'eventos do calendário do clã',
      ],
      cantIntro: 'O que ele não pode fazer, de propósito:',
      cantList: [
        'criar ou editar um evento, ou suas casas',
        'mudar configurações do clã ou a ligação com o Discord',
        'promover alguém, ou mexer na staff',
        'encerrar uma taxa ou rodar uma premiação',
      ],
    },

    queue: {
      title: 'Comece pelo que precisa de você',
      body: [
        'O painel administrativo não é um resumo do site —— é uma lista do que está esperando, ordenada pelo quanto importa, calculada a partir de dados reais e não de contadores que desandam. Se ele diz que nada precisa de você, nada precisa.',
        'Trabalhe de cima para baixo. Os itens que sobem ao topo são os que têm uma pessoa do outro lado: alguém que não consegue se inscrever porque a conta não está verificada, ou cujo drop não contou porque ninguém olhou ainda.',
      ],
    },

    submissions: {
      title: 'Envios e provas',
      body: [
        'A maior parte dos créditos nunca chega até você: o plugin vê o drop, arquiva uma captura carimbada com o time e um horário UTC, e a casa se completa. O que cai na fila são as casas manuais e o que o plugin sinalizou.',
        'É o carimbo que torna uma prova difícil de contestar. Uma captura do plugin traz o time e o instante gravados na imagem, e com a prova de dois quadros ligada um segundo quadro alguns segundos depois mostra o loot já no chão. Uma captura sem nada disso é uma captura de celular, e tudo bem —— só significa que quem confere é você.',
      ],
      rows: [
        {
          term: 'Aperte Looks fine quando for plausível',
          body: 'você não está auditando um banco. Se a imagem mostra a coisa, a conta está no quadro de membros e o horário cai dentro do evento, aperte **Looks fine** e siga em frente.',
        },
        {
          term: 'Remove com um motivo',
          body: '**Remove** pede um motivo, e a equipe o vê. Diga o que faltou para que a segunda tentativa saia certa.',
        },
        {
          term: 'Um envio sinalizado é uma pergunta, não uma acusação',
          body: 'o plugin sinaliza o que não conseguiu confirmar por inteiro —— na maioria das vezes um jogador que não entregou a foto de largada. Leia como “olhe este aqui”, e não como “alguém trapaceou”.',
        },
      ],
    },

    verify: {
      title: 'Verificando contas',
      intro:
        'Pessoas podem se inscrever na hora, mas quem pediu para você garantir espera por você: pelo pedido para entrar, onde os convidados precisam de aprovação, e depois fica retida aqui até você garantir, inscrita mas sem time. Então esta fila impede diretamente que gente jogue. É a que vale esvaziar todo dia.',
      rows: [
        {
          term: 'Verificada pelo plugin',
          body: 'depois da primeira confirmação de propriedade, o plugin reconhece a conta automaticamente e uma impressão digital estável mantém o vínculo após mudanças de nome. Uma conta do roster sem impressão conhecida usa uma vez a verificação por XP ou um moderador.',
        },
        {
          term: 'Verify by XP',
          body: 'para jogadores sem o plugin. O site sorteia uma skill e eles ganham 1.000 XP nela em trinta minutos. Ele mesmo confere o resultado, e quem passa é adicionado automaticamente ao seu clã como convidado, marcado em **Needs review** para você conferir quando puder (remova ali se estiver errado), porque XP mostra que alguém treinou, não quem é. Uma verificação que falha é a que vale olhar com mais atenção.',
        },
        {
          term: 'Revisão manual',
          body: 'Hiscores ocultos, ou uma alt nova demais para aparecer neles. Alguém pede para você garantir um RSN e você decide. Onde os convidados precisam de aprovação, essa pessoa envia um pedido para entrar antes e não tem vaga até você aceitar; onde os convidados entram livremente, ela é adicionada como convidada na hora. Depois de convidada, pode se inscrever, mas as inscrições dela ficam retidas, sem time, até você aprovar. Aprovar completa o cadastro, e **Not our member** retira a pessoa. Peça uma captura da tela de login se não tiver certeza.',
        },
      ],
      note: {
        tag: 'Verificado não é membro',
        body: 'Verificar uma conta diz “esta é mesmo dela”. Não coloca a pessoa no clã. A participação vem só de uma sincronização da lista do clã no jogo ou da staff adicionando na mão, e uma vaga de convidado só de um pedido para entrar que a staff aprova (ou na hora, se o clã deixa qualquer um entrar). Isso é de propósito, e é o que impede qualquer um de entrar no seu clã digitando um nome.',
      },
    },

    roster: {
      title: 'Mantendo o quadro de membros fiel',
      body: [
        'O quadro de membros vem de um único lugar: um admin roda uma sincronização da lista do clã no jogo, pelo botão **Anvil** na barra de título da janela do clã (ou **Sync clan roster** no painel lateral do plugin). Todo o resto —— verificações, vínculos, inscrições —— pende disso.',
        'Então a manutenção é pequena mas real: peça a um admin para rodar a sincronização depois de cada rodada de recrutamento (ela transforma em membros os convidados que entraram no jogo), responda aos pedidos para entrar no topo da aba **Roster** e resolva o **Needs review** em vez de esperar que as pessoas reclamem. Veja [Sua gente]({peopleGuide}).',
      ],
      note: {
        tag: 'Visto por último não é jogou por último',
        body: 'O horário de “visto por último no clã” de um membro registra a última sincronização que o encontrou, não o último login. Para “ele ainda joga?”, olhe o horário das estatísticas ao vivo —— é o que se move sozinho.',
      },
    },

    startshot: {
      title: 'Revisando fotos de largada',
      body: [
        'Num evento que a exige, todo jogador precisa entregar uma captura tirada depois de o evento começar, num local sorteado no instante da largada. Capturas do plugin com palavra-chave verificada chegam já aceitas, então na prática você só olha os jogadores que enviaram na mão pelo celular.',
        'O que você confere é pouco: o personagem está na imagem, a palavra-chave está no chat, e é a palavra-chave que aquele jogador realmente recebeu. Os envios contam na hora e a revisão é depois, então ninguém fica impedido de jogar enquanto espera por você.',
      ],
    },

    judgement: {
      title: 'As decisões que você vai ter de tomar',
      intro:
        'Nenhuma delas tem resposta certa em software, e é por isso que chegam a uma pessoa.',
      rows: [
        {
          term: 'A prova é real mas atrasada',
          body: 'o drop aconteceu dentro do evento e a captura veio depois do fim. Normalmente aprove —— olhe o carimbo na imagem, não o horário do envio.',
        },
        {
          term: 'A conta ainda não está vinculada',
          body: 'o drop é legítimo, a conta é da pessoa, só não foi adicionada antes de ela jogar. Faça vincular e então aprove. Não faça ninguém refazer uma raid por causa de papelada.',
        },
        {
          term: 'Parece armado',
          body: 'leve a um admin em vez de recusar você mesmo. Uma recusa dentro de um clã pequeno é uma acusação pública, e nunca deveria ser a decisão apressada de uma pessoa só.',
        },
        {
          term: 'Você está no evento',
          body: 'quase certamente está. Passe qualquer coisa que envolva seu próprio time para outro moderador —— não porque você seria injusto, mas porque você não deveria ter de provar que não foi.',
        },
      ],
    },
  },

  tiles: {
    metaTitle: 'Regras e limites das casas — Anvil',
    metaDescription:
      'O que cada tipo de casa do bingo precisa de você (configurações do jogo, o plugin do RuneLite, um collection log sincronizado, uma posição nos hiscores) e os limites do que ela consegue acompanhar.',
    eyebrow: 'Anvil · para jogadores',
    title: 'Regras e limites das casas',
    dek: 'Cada casa mostra o que precisa de você e o que não consegue fazer. Esta página explica cada linha; os links **Why?** de uma casa levam para cá.',
    needs: 'Precisa',
    limit: 'Bom saber',
    checked: 'A casa confere isso para você',
    englishOnly: 'As regras abaixo estão em inglês por enquanto, para sempre baterem com o que o site realmente faz.',
  },

  // /guide/creators — guia do anfitrião para um espaço de criador.
  creators: {
    metaTitle: 'Crie um bingo de OSRS para seus espectadores — Anvil',
    metaDescription:
      'Conduza um bingo ou uma corrida de casas de Old School RuneScape para sua stream, sem clã: crie um espaço, compartilhe um link, escolha quem pode entrar (Twitch, Kick, YouTube ou Discord) e coloque o tabuleiro na stream com o OBS.',
    eyebrow: 'Para streamers e criadores',
    title: 'Criando eventos para seus espectadores',
    dek: 'Um espaço de criador deixa você conduzir um bingo para sua stream. Você não precisa de um clã no jogo. Você cria um evento, compartilha um link e seus espectadores entram.',
    facts: [
      { strong: 'Sem clã', rest: 'necessário' },
      { strong: 'Grátis', rest: 'para começar' },
      { strong: 'Um link', rest: 'para o seu chat' },
    ],

    what: {
      title: 'O que é um espaço de criador',
      body: [
        'É a sua própria página no Anvil, em `{apex}/c/seu-nome`. Lá você conduz eventos para seus espectadores.',
        'Não é um clã. Não tem lista de clã, nem patentes, nem competições semanais. Quem entra no seu evento joga aquele evento. Só isso.',
        'Os espectadores entram com o Discord, adicionam o personagem de RuneScape e apertam **Join**. Depois o plugin do Anvil para RuneLite conta os drops sozinho.',
      ],
    },

    create: {
      title: 'Crie seu espaço',
      body: [
        'Vá para [{apex}/host](/host) e entre com o Discord.',
        'Digite um nome para o seu espaço. O nome do seu canal é uma boa ideia. Seu link é feito a partir do nome. Aperte **change link** se quiser outro.',
        'Aperte **Create my space**. Você tem um espaço por conta do Discord.',
      ],
    },

    first: {
      title: 'Crie seu primeiro evento',
      body: [
        'Logo depois de criar o espaço, você cai em **Create your first event**. Depois, use **+ New event** no topo de **Your events**.',
        '**Name.** O que seus espectadores vão ver.',
        '**What kind?** Escolha um cartão. **Team bingo** é uma grade 5×5 e o Anvil divide os jogadores em times para você. **Solo bingo** é a mesma grade, cada jogador por si. **Team race** são tarefas em ordem: vence o time que chegar mais longe.',
        '**Ready-made tiles** dá uma mistura de tarefas fáceis e difíceis que você pode mudar depois. **Blank, I’ll write my own** começa vazio.',
        '**Who can join?** Deixe em **Anyone**, ou escolha quem pode entrar. Veja o passo 5.',
        '**When?** Escolha as datas de início e fim. Ou deixe vazio e comece o evento você mesmo quando estiver pronto.',
        'Aperte **Create event**. Depois aperte **Copy invite link**.',
      ],
    },

    share: {
      title: 'Compartilhe o link',
      body: [
        'Cole o link de convite no chat da sua stream, no seu Discord ou nas suas redes. Esse link é tudo de que seus espectadores precisam.',
        'Você pode copiar de novo quando quiser: **Your events** → **Copy invite link** ao lado do evento.',
        'Quer que o bot responda `!join` no chat com o link? Veja o passo 9.',
      ],
    },

    who: {
      title: 'Escolha quem pode entrar',
      body: [
        'Todo evento começa aberto para **Anyone**. Para deixar só para a sua comunidade, abra **Settings** → **Viewers** → **Who can join?** do evento e escolha uma ou mais opções. As mesmas opções estão na tela do primeiro evento.',
        'Se escolher mais de uma, **basta cumprir uma**. Entra um seguidor OU um booster do servidor.',
      ],
      intro: 'Cada opção, e o que o espectador precisa fazer:',
      rows: [
        {
          term: 'Anyone',
          body: 'Qualquer pessoa com o link entra na hora.',
        },
        {
          term: 'Twitch followers',
          body: 'O espectador aperta **Link Twitch** na página do evento e entra com a Twitch. O Anvil confere se ele segue você.',
        },
        {
          term: 'Twitch subs',
          body: 'Igual aos seguidores, mas precisa estar inscrito. Escolha o nível mínimo: **Tier 1 or higher**, **Tier 2 or higher** ou **Tier 3**. Inscrições Prime contam como nível 1. Seu canal precisa ser afiliado ou parceiro da Twitch.',
        },
        {
          term: 'Kick followers',
          body: 'A Kick não conta aos apps quem segue você, então o Anvil conta quem segue _depois_ que você conecta a Kick. Já seguia antes? O espectador deixa de seguir e segue de novo. Seu chat da Kick é só para seguidores? Ative **My Kick chat is followers-only** na caixa **Kick channel**. Aí um espectador que digita o código do Anvil dele no seu chat conta como seguidor.',
        },
        {
          term: 'Kick subs',
          body: 'Inscritos que o Anvil viu depois que você conectou a Kick contam sozinhos. Os outros apertam **Get Kick code** e digitam o código (parecido com `ANVIL-7F3K9Q`) no seu chat da Kick, e o Anvil vê o selo de inscrito. A Kick não tem níveis de inscrição.',
        },
        {
          term: 'YouTube subscribers',
          body: 'O espectador aperta **Check my YouTube subscription** e entra com o Google. As inscrições dele precisam ser públicas no YouTube.',
        },
        {
          term: 'YouTube members',
          body: 'O espectador digita o código do Anvil no chat ao vivo do seu YouTube. Por isso os membros só entram **enquanto você está ao vivo**.',
        },
        {
          term: 'Discord role',
          body: 'Pessoas com um cargo que você escolher no seu servidor do Discord (até 5 cargos). Conecte seu servidor antes: **Discord (optional)** no menu.',
        },
        {
          term: 'Server boosters',
          body: 'Pessoas que dão boost no seu servidor do Discord. Também precisa do servidor conectado.',
        },
      ],
      note: {
        tag: 'Bom saber',
        body: 'Conecte seu canal antes (passo 7), ou as opções de Twitch, Kick e YouTube ficam em cinza. Uma conta de Twitch, Kick ou YouTube só coloca um jogador em cada evento. Sua staff, e as pessoas que você convida pelo nome, pulam as conferências.',
      },
    },

    approve: {
      title: 'Aprove cada jogador (opcional)',
      body: [
        'Quer escolher quem joga? Abra **Settings** → **Viewers** → **Who can enter** do evento e escolha **Ask me about everyone**. Aperte **Save changes**.',
        'Agora os espectadores apertam **Ask to join** em vez de **Join**. Eles ainda precisam passar pelas suas opções de **Who can join?** antes.',
        'Os pedidos aparecem em **Your events** como **N waiting for you**. Clique ali, ou abra a aba **Sign-ups** do evento. A lista no topo se chama **Waiting for your yes**. Aceite ou recuse cada um.',
      ],
    },

    channels: {
      title: 'Conecte sua Twitch, Kick ou YouTube',
      body: [
        'Abra **Settings** no menu. Na caixa **Twitch channel**, **YouTube channel** ou **Kick channel**, aperte **Connect Twitch**, **Connect YouTube** ou **Connect Kick**, e entre como o seu canal.',
        'Cada canal que você conecta aparece na sua página como um link **verified**. Você não pode digitar um link à mão: entrar é como o Anvil sabe que o canal é seu.',
        'Um canal só pode ficar conectado em um lugar no Anvil. Se ele já está em outro espaço ou clã seu, o Anvil pergunta se você quer movê-lo.',
      ],
    },

    overlay: {
      title: 'Coloque o tabuleiro na stream (OBS)',
      body: [
        'Em **Your events**, aperte **Stream overlay** ao lado do evento e depois **Make overlay links**.',
        'Você recebe três links. **Standings**: os melhores times e o quanto avançaram. **Feed**: os últimos drops e casas concluídas. **Board**: o tabuleiro, com as casas concluídas marcadas.',
        'Escolha um **Text size** (S, M, L ou XL) antes de copiar. Depois aperte **Copy** ao lado do que você quer.',
      ],
      stepsTitle: 'Adicione ao OBS',
      steps: [
        'No OBS, em **Sources**, aperte **+** e escolha **Browser**.',
        'Cole o link em **URL**.',
        'Defina um tamanho, por exemplo 800 × 600. Deixe **Custom CSS** vazio.',
        'Aperte **OK**. Ele se atualiza sozinho a cada poucos segundos.',
      ],
      tipsTag: 'Bom saber',
      tips: [
        'Adicione `&limit=10`, `&title=0` ou `&align=right` no fim de um link para mudá-lo.',
        'O overlay mostra o mesmo que a página pública do seu evento. Classificações e casas escondidas continuam escondidas na stream também.',
        '**Reset link** cria links novos e para os antigos. Use se um link vazar. Você vai precisar colar os links novos no OBS de novo.',
        'Uma pequena marca “Anvil” fica no canto. No plano Gold você pode escondê-la em **Settings** → **Anvil mark on your overlay**.',
      ],
    },

    chatjoin: {
      title: '!join no seu chat',
      body: [
        'Abra **Settings** → **!join in Twitch chat** e ative.',
        'Quando um espectador digita `!join`, o bot do Anvil (Anvil_OSRS) responde com o link do seu evento aberto. Ele responde no máximo uma vez a cada 30 segundos, não importa quantas pessoas digitem.',
        'Ele só responde em um canal que você conectou no passo 7. Para a Kick, ative **!join in Kick chat** na caixa **Kick channel**.',
        'Nenhum evento aberto? Ele avisa: “No event is open to join right now — keep an eye on the stream!”',
      ],
      tips: [
        'Se o seu chat bloqueia links (**Block hyperlinks** da Twitch ou AutoMod), a resposta do bot fica retida. Digite uma vez `/vip anvil_osrs` ou `/mod anvil_osrs` no seu chat para o link passar.',
        'Mexendo num evento? **Space settings** no menu do evento leva de volta a essas opções. **Switch it on in your settings**, embaixo de **Who can join?**, também.',
      ],
    },

    page: {
      title: 'Deixe sua página com a sua cara',
      body: [
        'Sua página é o que as pessoas veem em `{apex}/c/your-name`, junto com seus eventos. Abra **Settings** → **Your page**. Cada parte tem seu próprio botão de salvar.',
      ],
      items: [
        '**Bio.** Algumas linhas sobre você e suas lives. Links que começam com `https://` são clicáveis.',
        '**Logo and banner.** Aperte **Upload a logo** ou **Upload a banner**. O banner atravessa o topo da sua página, então faça ele largo (3:1, por exemplo 1500 × 500). PNG, JPEG, GIF ou WebP. Os dois podem ser animados.',
        '**Panels.** Até 8 cartões embaixo dos seus eventos, como os painéis embaixo de um canal da Twitch. Aperte **+ Add a panel** e dê um título e um texto. Imagem e link são opcionais. Use as setas para mudar a ordem.',
        '**Schedule.** Quando você costuma entrar ao vivo, no seu fuso horário. Os visitantes veem cada horário no relógio deles.',
        '**Featured.** Um clipe fixado no topo da sua página. Escolha um dos destaques da sua stream (próximo passo) ou cole um link de clipe da Twitch, YouTube, Kick ou Medal.',
        'Aperte **Preview your page** para ver a página como os visitantes veem.',
      ],
      note: {
        tag: 'Regras da Jagex',
        body: 'Tudo na sua página precisa seguir as regras da Jagex: nada de venda de gold ou de contas, nada de apostas, nada de bots e nada de servidores privados. O Anvil confere seus textos e links quando você salva. Se a staff do Anvil esconder sua página depois de uma denúncia, suas configurações avisam. Pergunte no Discord do Anvil se achar que foi um engano.',
      },
    },

    highlights: {
      title: 'Destaques da stream',
      body: [
        'Com seu canal da Twitch ou do YouTube conectado, o Anvil captura os grandes momentos dos seus eventos enquanto você está ao vivo. As opções ficam em **Settings** → **Stream highlights**.',
        '**Auto-clip big moments on my stream** já fica ligado assim que você conecta. Enquanto você está ao vivo na Twitch, o Anvil faz um clipe quando um dos seus eventos começa, quando um time limpa o tabuleiro ou vence, e quando o seu próprio personagem pega um drop raro ou um pet. No YouTube, ele salva um link para aquele segundo da sua stream. A Kick ainda não tem destaques.',
        'Os clipes aparecem em **Highlights** na página do evento e na sua página. Você pode fixar um como seu clipe **Featured** (passo 10).',
        '**Let Anvil feature clips from my events in its own promotion** fica desligado até você ligar. Aí o Anvil pode compartilhar um clipe nas próprias páginas e redes sociais, sempre dando o crédito a você.',
        'Seus jogadores também podem clipar os grandes momentos deles. Eles ativam **Clip my stream when I hit a big moment** embaixo da conta da Twitch em **Settings** → **Connected accounts**.',
      ],
    },

    listing: {
      title: 'Apareça na lista do Anvil',
      body: [
        'Seu espaço não fica listado quando você o cria. Só quem tem o seu link consegue achar.',
        'Abra **Settings** → **Advertise on Anvil** e ative. Seu espaço aparece no diretório de clãs do Anvil, e seus novos eventos aparecem em `{apex}/events`.',
        'Para listar só um evento, abra o **Settings** → **Viewers** → **List on Anvil** dele. Ele aparece enquanto o evento está por vir ou ao vivo.',
        'Um evento sem datas aparece em **Open to join**, marcado “Open now · starts when the host starts it”.',
      ],
    },

    plans: {
      title: 'Planos e limites',
      body: [
        'Seu plano define quantos jogadores podem estar nos seus eventos ao mesmo tempo. Eventos com datas que se sobrepõem dividem esse número; eventos em datas diferentes recebem o número cada um. Um jogador em dois eventos sobrepostos conta duas vezes. Todo o resto é igual em todos os planos: o tabuleiro, o registro do plugin, o overlay e o Discord.',
        'O cartão do seu plano fica em **Your events**. Para comparar planos, veja os [preços](/pricing#creators). Para mudar ou cancelar o que você paga, vá para [sua página de cobrança](/portal).',
      ],
      rows: [
        { term: 'Free', body: 'Até 50 jogadores ao mesmo tempo em todos os seus eventos. Um evento por vez. Conferências de cargo e booster do Discord.' },
        { term: 'Bronze', body: 'Até 150 jogadores ao mesmo tempo em todos os seus eventos. Conferências de Twitch, Kick e YouTube.' },
        { term: 'Silver', body: 'Até 300 jogadores ao mesmo tempo em todos os seus eventos. Mais de um evento por vez. `!join` no chat. Aparece primeiro na lista.' },
        { term: 'Gold', body: 'Até 1.000 jogadores ao mesmo tempo em todos os seus eventos. Esconda a marca do Anvil no seu overlay.' },
        { term: 'Partner', body: 'Sem limite de jogadores. Configurado direto com o Anvil — entre em contato.' },
      ],
      note: {
        tag: 'O cartão do seu plano',
        body: 'O cartão do seu plano mostra o quanto você está perto dos números do seu plano e qual nível dá mais espaço.',
      },
    },

    faq: {
      title: 'Perguntas',
      intro: 'As que os streamers mais fazem:',
      rows: [
        {
          term: 'Meus espectadores precisam de um clã?',
          body: 'Não. Eles precisam de uma conta do Discord e de um personagem de OSRS. Mande o [guia para espectadores]({joiningGuide}).',
        },
        {
          term: 'Eles precisam do plugin do RuneLite?',
          body: 'Para drops e kills, sim. O plugin envia tudo sozinho. Algumas casas leem os hiscores no lugar.',
        },
        {
          term: 'Um espectador diz “The host’s Twitch connection isn’t working”.',
          body: 'A Twitch parou de aceitar a sua conexão. Abra **Settings** e aperte **Reconnect Twitch**. O mesmo vale para Kick e YouTube.',
        },
        {
          term: 'Outra pessoa pode me ajudar a conduzir?',
          body: 'Pode. Abra **Players** → **Staff & roles**, adicione a pessoa e escolha o que cada uma pode fazer.',
        },
        {
          term: 'Eu também tenho um clã no jogo.',
          body: 'Então talvez você não precise de um espaço. Um clã público pode ativar o **Streaming**. Veja [stream para clãs]({streamingGuide}).',
        },
        {
          term: 'Posso criar um segundo espaço?',
          body: 'Por enquanto, um espaço por conta do Discord. Entre em contato se precisar de outro.',
        },
        {
          term: 'Onde ficam as configurações do meu espaço?',
          body: 'Aperte **Settings** no menu. De dentro de um evento, aperte **Space settings** no menu do evento.',
        },
        {
          term: 'O que o botão **Report** da minha página faz?',
          body: 'Qualquer pessoa logada pode denunciar sua página, um painel, um evento ou um destaque para a staff do Anvil. As denúncias vão só para a staff. Se a staff esconder sua bio, painéis, agenda ou clipe em destaque, suas configurações avisam.',
        },
      ],
    },
  },

  // /guide/joining-a-streamer-event — para o espectador que clicou no link de um streamer.
  joiningStream: {
    metaTitle: 'Entrando no bingo de OSRS de um streamer — Anvil',
    metaDescription:
      'Recebeu um link de um streamer? Entre com o Discord, adicione seu personagem de OSRS e aperte Join. O que fazer em eventos só para seguidores ou inscritos da Twitch, Kick ou YouTube, e como seus drops contam.',
    eyebrow: 'Para espectadores',
    title: 'Entrando no evento de um streamer',
    dek: 'Um streamer compartilhou um link. Veja como entrar no tabuleiro. Você não precisa de um clã.',
    facts: [
      { strong: '~2 min', rest: 'para entrar' },
      { strong: 'Sem clã', rest: 'necessário' },
    ],

    join: {
      title: 'Entre em quatro passos',
      body: [
        '**Abra o link** que o streamer compartilhou. Ou digite `!join` no chat dele e o bot posta o link.',
        '**Entre com o Discord.** Essa é a sua conta do Anvil. Nada para preencher.',
        '**Adicione seu personagem.** Aperte **Add my character** e digite seu nome de RuneScape. Se aparecer **Prove it’s mine**, siga os passos no seu perfil. O [guia do plugin]({pluginGuide}) mostra como.',
        '**Aperte Join.** Escolha seu personagem se tiver mais de um. Você vê **You’re in!** quando deu certo.',
      ],
    },

    gated: {
      title: 'Eventos para seguidores ou inscritos',
      body: [
        'Alguns eventos são só para a comunidade do streamer. O cartão de entrada diz para quem, por exemplo “Open to followers of somename on Twitch”.',
        'Aperte **Join** mesmo assim. Se você ainda não pode entrar, o cartão lista o que fazer. Faça uma dessas coisas e aperte **Join** de novo.',
      ],
      intro: 'O que fazer em cada caso:',
      rows: [
        {
          term: 'Seguir ou se inscrever na Twitch',
          body: 'Aperte **Link Twitch** e entre com a Twitch. O Anvil não pede permissões. Depois aperte **Join** de novo.',
        },
        {
          term: 'Seguir ou se inscrever na Kick',
          body: 'Aperte **Get Kick code**. Digite o código (como `ANVIL-7F3K9Q`) no chat da Kick do streamer em até 10 minutos. Cada código vale uma vez. Depois aperte **Join** de novo.',
        },
        {
          term: 'Inscrito no YouTube',
          body: 'Aperte **Check my YouTube subscription** e entre com o Google. Escolha a conta com que você assiste. Suas inscrições precisam ser públicas nas configurações de privacidade do YouTube.',
        },
        {
          term: 'Membro do YouTube',
          body: 'Aperte **Link my YouTube account**, depois digite seu código no chat ao vivo do YouTube e aperte **check the chat**. Só funciona enquanto o streamer está ao vivo.',
        },
        {
          term: 'Cargo do Discord ou booster',
          body: 'Entre no servidor do Discord do streamer e pegue o cargo (ou dê boost). O Anvil confere com a conta do Discord com que você entrou.',
        },
      ],
      note: {
        tag: 'Aprovação',
        body: 'Alguns streamers aprovam cada jogador. Então o botão diz **Ask to join**, e você vê **Waiting for the host** até eles responderem.',
      },
    },

    plugin: {
      title: 'Instale o plugin do Anvil',
      body: [
        'Seus drops e kills contam pelo plugin do Anvil para RuneLite. Instale pelo Plugin Hub e entre com o Discord no painel lateral dele.',
        'O [guia do plugin]({pluginGuide}) leva você por isso em cerca de três minutos.',
      ],
    },

    play: {
      title: 'Jogue',
      body: [
        'É só isso. Jogue como sempre. Quando você conseguir um drop ou uma kill que o tabuleiro precisa, o plugin envia sozinho.',
        'Abra o link do evento quando quiser para ver o tabuleiro e a classificação. Você joga só este evento: não está entrando em um clã.',
      ],
    },

    accounts: {
      title: 'Suas contas conectadas',
      body: [
        'As contas de Twitch, YouTube e Kick que você vinculou estão em [Settings → Connected accounts](/settings/account#streaming). Você também pode vinculá-las lá antes de entrar.',
        'Desvincule quando quiser. Os eventos em que você já entrou continuam com você. Um evento com requisitos em que você entrar depois pede para vincular de novo.',
        'Contas da Twitch, YouTube e Kick vinculadas aparecem no seu perfil com um selo de verificado: você provou que são suas. Desligue **Show on my profile** para esconder uma. Um link do Medal é diferente. Você mesmo cola o link, então ele não tem selo.',
        'Também faz live na Twitch? Ative **Clip my stream when I hit a big moment** embaixo da sua conta da Twitch. Enquanto você está ao vivo no evento de um streamer, o Anvil clipa seus drops raros, pets e casas concluídas.',
      ],
    },

    faq: {
      title: 'Perguntas',
      intro: 'Quando algo diz não:',
      rows: [
        {
          term: '“This event is full”',
          body: 'Não há lugar para mais jogadores. Só o streamer pode abrir vagas — avise ele.',
        },
        {
          term: 'Sou inscrito, mas não me deixa entrar.',
          body: 'Confira se você vinculou a mesma conta com que se inscreve. Na Twitch, olhe **Your Twitch** no cartão de entrada. Na Kick, digite um código novo no chat dele: o Anvil lê o selo de inscrito naquela mensagem. No YouTube, deixe suas inscrições públicas e confira de novo.',
        },
        {
          term: 'Eu segui na Kick, mas diz que não.',
          body: 'O Anvil só vê os follows feitos depois que o streamer conectou a Kick. Deixe de seguir e siga de novo, depois aperte **Join**.',
        },
        {
          term: '“That Twitch account was already used to join this event”',
          body: 'Uma conta de Twitch (ou Kick, ou YouTube) coloca um jogador. Outra pessoa já entrou com ela.',
        },
        {
          term: '“Twitch didn’t answer just now”',
          body: 'A Twitch, Kick, YouTube ou o Discord deu uma falha. Espere um minuto e aperte **Join** de novo.',
        },
        {
          term: '“The host’s … connection isn’t working”',
          body: 'Essa é com o streamer. Peça para ele reconectar o canal dele no Anvil.',
        },
        {
          term: 'Meus drops não aparecem.',
          body: 'Confira se o plugin está instalado e com login feito, e se você entrou com o personagem que está jogando. Veja o [guia do plugin]({pluginGuide}).',
        },
        {
          term: 'Onde acho mais eventos assim?',
          body: '[A página de eventos](/events) lista eventos em que qualquer um pode entrar, incluindo eventos de streamers abertos agora.',
        },
        {
          term: 'Algo na página de um streamer quebra as regras.',
          body: 'Aperte **Report** na página, no evento ou no destaque. Escolha o que está errado e aperte **Send**. Vai só para a staff do Anvil. O streamer nunca fica sabendo quem denunciou.',
        },
      ],
    },
  },

  // /guide/streaming-for-clans — um clã público ativando o Streaming.
  streamingClans: {
    metaTitle: 'Fazendo stream dos eventos do seu clã — Anvil',
    metaDescription:
      'Deixe os espectadores da sua stream entrarem em um evento de OSRS do seu clã sem entrar no clã: ative o Streaming, abra um evento para os espectadores e escolha quais deles entram.',
    eyebrow: 'Para clãs que fazem stream',
    title: 'Stream para clãs',
    dek: 'Seu clã faz stream dos eventos? Deixe os espectadores jogarem um evento sem entrar no clã.',

    on: {
      title: 'Ative o Streaming',
      body: [
        'Vá em Admin → **Settings** → **Profile** e ative **Streaming**.',
        'Depois de ativar, conecte seu canal da Twitch, YouTube ou Kick logo abaixo.',
      ],
    },

    event: {
      title: 'Abra um evento para os espectadores',
      body: [
        'Todo evento continua **Members only** até você dizer o contrário. Era assim que funcionava antes.',
        'Abra **Settings** → **Entry & co-hosts** → **Who can join?** do evento e escolha **Members and viewers**. Depois escolha **Which viewers?**: qualquer um, ou seguidores, inscritos, um cargo do Discord e assim por diante. Aperte **Save**.',
        'Essas conferências são só para espectadores. Os membros do seu clã sempre entram, como antes.',
      ],
    },

    viewers: {
      title: 'O que são os espectadores',
      body: [
        'Um espectador que entra é um **event player**. Ele joga apenas aquele evento.',
        'Ele não é membro do clã nem convidado. Nunca aparece na sua lista de clã e não recebe rank.',
        'Você pode ver todos que entraram assim em **Manage members** → **Past viewers**.',
        'Um frequentador que você quer manter? **Make guest** na linha dele o transforma em convidado do clã, para que ele possa entrar em qualquer evento seu aberto a convidados, não só neste. **Make a guest a viewer again** transforma um convidado de volta em espectador de um só evento.',
      ],
    },

    tools: {
      title: 'Suas ferramentas de stream',
      body: [
        'As ferramentas de streamer funcionam igual a um espaço de criador: links de canal verificados, conferências de **Who can join?**, o overlay do OBS e `!join` no chat.',
        'Os links de overlay de um evento do clã ficam em **Settings** → **Stream** → **Stream overlay** do evento. `!join` e a marca do overlay ficam em Admin → **Settings** → **Profile** → **Streaming**.',
        'O [guia para criadores]({creatorsGuide}) explica cada um passo a passo.',
        'Os destaques da stream funcionam aqui também: com Twitch ou YouTube conectado, o Anvil clipa os grandes momentos de eventos abertos a espectadores. O `!join` no chat da Kick tem sua própria opção na caixa **Kick channel**.',
      ],
    },

    faq: {
      title: 'Perguntas',
      intro: 'As respostas curtas:',
      rows: [
        {
          term: 'Os espectadores contam no nosso limite de membros?',
          body: 'Não. Eles são jogadores do evento, não membros. Os limites do streamer contam jogadores ao mesmo tempo em todos os eventos que você organiza (veja o [guia para criadores]({creatorsGuide})).',
        },
        {
          term: 'O `!join` manda as pessoas para um evento só de membros?',
          body: 'Não. Ele só aponta para um evento aberto a espectadores.',
        },
        {
          term: 'Devo criar um espaço de criador no lugar?',
          body: 'Só se você não tem clã. Um espaço é para streamers sem clã no jogo.',
        },
      ],
    },
  },

  people: {
    metaTitle: 'Sua gente: quadro de membros, convidados e quem pode entrar — Anvil',
    metaDescription:
      'De onde vem o quadro de membros de um clã no Anvil, o que significam Members, Guests, No Anvil account, Left e Quiet, como funcionam os pedidos para entrar e o Needs review, as três opções de Who can join, e como remover ou banir alguém.',
    eyebrow: 'Anvil · para a staff do clã',
    title: 'Sua gente: quadro de membros, convidados e quem pode entrar',
    dek: 'Todos em Admin → **Manage members** chegaram por uma de quatro formas: a lista de clã do jogo os nomeou, a equipe os aprovou, o clã deixa qualquer um entrar, ou alguém os adicionou manualmente. Aqui está como cada uma funciona, o que a aba Roster está mostrando e o que verificar quando alguém está no lugar errado.',
    facts: [
      { strong: 'Lista do jogo', rest: 'o único caminho automático para virar membro' },
      { strong: 'Fazer login', rest: 'nunca coloca ninguém no quadro' },
      { strong: 'Duas filas', rest: 'em duas abas diferentes' },
    ],
    footnote:
      'Tudo isto fica em Admin → **Manage members**. Roster, Joining e os pontos em **Ranks & points** são trabalho de moderador. As configurações de **Guests** em Joining, as regras de promoção e de cargo em **Ranks & points**, e **Staff & roles** são exclusivos de admin. Para ver quem pode fazer o quê em toda a área admin, veja [Staff roles: who can do what]({staffGuide}).',

    roster: {
      title: 'De onde vem o quadro de membros',
      body: [
        'O quadro de membros é a lista do seu clã no jogo, copiada para o site. Um admin envia a lista pelo RuneLite com o plugin Anvil: aperte o botão **Anvil** na barra de título da janela do clã, ou **Sync clan roster** no painel lateral do plugin. Todo mundo da lista chega como **membro**, com seu rank do jogo. Só quem tem o papel Admin no site pode enviar. Qualquer outra pessoa recebe um aviso no jogo.',
        'A sincronização é a única coisa que torna alguém membro sozinha. Quem sai do clã no jogo é marcado como saiu na próxima sincronização, e quem volta reaparece na seguinte. O histórico fica nos dois casos.',
        'Toda outra vaga é uma vaga de **convidado**: alguém que joga nos seus eventos sem estar no seu clã no jogo. Convidados são rastreados e podem entrar em eventos. Não são membros e não contam para o seu plano.',
      ],
      note: {
        tag: 'Fazer login nunca coloca ninguém no quadro',
        body: 'Entrar com o Discord, vincular um personagem ou jogar com o plugin não dá vaga a ninguém. Se o plugin vê alguém que está no seu clã no jogo mas ainda não está no quadro, ele faz um pedido por essa pessoa (veja o passo 3). Qualquer outra pessoa só tem uma conta Anvil sem clã. É isso que impede um estranho de entrar no seu clã digitando o nome dele.',
      },
    },

    filters: {
      title: 'Lendo a aba Roster',
      intro:
        'A barra no topo divide o quadro em **Members**, **Guests** e **Left**. Clique num trecho para filtrar por ele. Os filtros logo abaixo cortam a lista ainda mais:',
      rows: [
        {
          term: 'Members',
          body: 'membros que ainda estão no quadro. Convidados e quem saiu ficam de fora.',
        },
        {
          term: 'Quiet 7d+',
          body: 'membros que o plugin não vê jogar há sete dias ou mais. Quem nunca usou o plugin não entra aqui, porque não há nada para julgar. O **Last played** dessa pessoa mostra **no plugin data**.',
        },
        {
          term: 'Guests',
          body: 'as vagas de convidado atuais: gente que joga nos seus eventos mas não está no seu clã no jogo.',
        },
        {
          term: 'No Anvil account',
          body: 'membros e convidados atuais que ainda não têm uma conta no site. É normal para quem nunca entrou com o Discord. Continuam no quadro; entram e vinculam o personagem quando quiserem se inscrever em algo.',
        },
        {
          term: 'Left',
          body: 'quem saiu no jogo, ou quem a staff removeu. Os resultados e o histórico ficam.',
        },
        {
          term: 'All',
          body: 'todos os anteriores.',
        },
      ],
      outro:
        'Clique em um nome para abrir os detalhes. **How they got here** diz como cada vaga começou: **Clan sync**, **Added manually** ou **Applied or self-reported**. O **Last played** vem do plugin, não da sincronização do quadro.',
      note: {
        tag: 'Rank e papel são coisas diferentes',
        body: 'Os dois menus suspensos ao lado dos chips filtram por cargo no jogo e por cargo no site. O cargo no jogo é o que o jogo informa. O cargo no site é definido por um admin em **Staff & roles**, ou por uma regra em **Ranks & points** → **Ranks**. Uma regra pode dar um cargo no site a todos com um determinado cargo no jogo, seja automaticamente, seja como uma sugestão que um admin aprova. Os automáticos são retirados quando o cargo cai ou a pessoa sai. Cargos dados manualmente nunca são alterados por uma regra, e nenhuma regra torna alguém dono.',
      },
    },

    review: {
      title: 'Pedidos para entrar e Needs review',
      intro: 'Dois tipos de gente esperam por um sim, e esperam em abas diferentes.',
      rows: [
        {
          term: 'Pedindo para entrar',
          body: 'no topo da aba **Roster**, aparece só quando alguém está esperando. O pedido vem do site (a pessoa apertou **Apply** na página do seu clã, ou tentou entrar num dos seus eventos) ou do plugin (ele a viu jogando no seu clã no jogo antes de o quadro tê-la). Cada linha diz de onde veio e se a pessoa é membro de outro clã. **Approve** dá a ela uma vaga de convidado. **Decline** avisa a pessoa, por DM no Discord quando o seu bot consegue alcançá-la. Marque vários para responder de uma vez.',
        },
        {
          term: 'Aguardando confirmação',
          body: 'no **Needs review**. Gente que vinculou um dos personagens do seu quadro ganhando XP nele, pedindo, ou jogando com ele pelo plugin. Já podem jogar enquanto esperam. Confira se o nome no Discord bate com o personagem e aperte **Approve**. **Not our member** tira o personagem da sua lista e o deixa com o dono. **Report to Anvil** é para um personagem que não é da pessoa.',
        },
        {
          term: 'Pedidos de reivindicação',
          body: 'também no **Needs review**. Alguém jogou com um personagem que já é membro estabelecido aqui, então o Anvil não o vinculou sozinho. Se você sabe que é a pessoa, aperte **Yes, that’s them**; se não, **Not them**. Um personagem que só esteve no seu clã é vinculado na hora. Um que também está em outro clã vai para o Anvil decidir.',
        },
      ],
      note: {
        tag: 'O contador não conta pedidos para entrar',
        body: 'O número no **Needs review**, e em **People** na barra lateral, conta Awaiting confirmation e Claim requests. Os pedidos para entrar não estão nele, então olhe também o topo da aba Roster.',
      },
    },

    policy: {
      title: 'Quem pode entrar',
      intro:
        'Admin → People → **Who can join** tem três opções, e só admins veem a aba. A que decide como gente de fora entra é **Players from other clans**:',
      rows: [
        {
          term: 'Ask first',
          body: 'o padrão. Quem pede para entrar, ou quem o plugin pega no seu clã no jogo, espera como pedido até a staff aprovar. Ninguém ganha vaga sem um sim.',
        },
        {
          term: 'Let anyone in',
          body: 'pedir basta. A pessoa ganha uma vaga de convidado na hora e nenhum pedido é criado. Bom para um evento aberto, barulhento no resto do tempo.',
        },
        {
          term: 'No guests',
          body: 'só os seus membros jogam. Jogadores de outros clãs não podem entrar nos seus eventos nem pedir para entrar, e o plugin não cria nada por eles.',
        },
      ],
      outro:
        '**List in the Clan Hall** coloca o clã na lista pública de clãs. Desligar isso não torna o clã privado.',
      note: {
        tag: 'Nada disso afeta seus membros',
        body: 'A sincronização do quadro dá vaga aos membros não importa o que essas opções digam. A sua staff também nunca é tratada como convidada: o personagem de alguém da staff ganha vaga de membro sem pedido.',
      },
    },

    manual: {
      title: 'Adicionando alguém na mão',
      body: [
        'Roster → **Add someone** coloca um personagem no quadro. Preencha o **RSN** e, se quiser, o **Discord ID** e o **Rank**. Marque **Add as guest** para quem não está no seu clã no jogo. Moderadores e admins podem fazer isso.',
        'Use para alguém que a sincronização ainda não enxerga, como um recruta que entrou depois da última sincronização. A vaga fica marcada como **Added manually**, e a sincronização trata isso como decisão sua: se depois você remover uma vaga adicionada na mão, a próxima sincronização não a traz de volta.',
        'Adicionar alguém ao quadro não inscreve a pessoa num evento. Para isso, abra a aba **Sign-ups** do evento e use **Add member**. Essa é só de admin.',
      ],
    },

    removing: {
      title: 'Remover e banir',
      intro: 'Cada linha do quadro tem um menu de ações. Cada uma faz uma coisa diferente:',
      rows: [
        {
          term: 'Demote to guest',
          body: 'a pessoa continua na lista e ainda pode ser colocada em eventos, mas deixa de contar como membro. **Promote to member** desfaz isso.',
        },
        {
          term: 'Remove from roster',
          body: 'marca a pessoa como saiu. O histórico e os resultados ficam. Se ela ainda estiver no seu clã no jogo, a próxima sincronização pode trazê-la de volta.',
        },
        {
          term: 'Not our member',
          body: 'no Needs review, para um personagem que alguém vinculou e que não está no seu clã. Ele sai da sua lista e fica com o dono.',
        },
        {
          term: 'Ban from this clan',
          body: 'encerra todas as vagas da pessoa aqui, alts incluídas, tira qualquer papel de staff e funções de tabuleiro que ela tenha neste clã, e impede que ela volte: a sincronização do quadro, o plugin e os pedidos para entrar a recusam até o banimento ser retirado. A conta Anvil dela e os outros clãs não são tocados. Só admins, para alguém com conta no site e papel abaixo de admin, pelo menu da linha, pelo **Staff & roles** ou para várias pessoas de uma vez. Retirar um banimento não a traz de volta; ela volta ao clã no jogo ou você a adiciona.',
        },
      ],
      note: {
        tag: 'Banir também tira o papel de staff',
        body: 'Banir alguém encerra as vagas e tira o papel de staff da pessoa e qualquer função de editor ou tesoureiro de tabuleiro nos tabuleiros deste clã. Retirar o banimento não devolve nada disso: defina o papel de novo em Staff & roles se a pessoa deve tê-lo.',
      },
    },

    faq: {
      title: 'Perguntas comuns',
      intro: 'O que costuma explicar alguém no lugar errado.',
      rows: [
        {
          term: 'Falta alguém que está no clã',
          body: 'Rode uma sincronização do quadro primeiro: a lista só muda quando um admin a envia. Depois confira **Left**, caso a pessoa tenha sido removida, e se ela está banida; a sincronização pula quem está banido aqui e informa quem pulou. Se o clã passou do plano e o período de carência acabou, a sincronização para de adicionar membros novos até você fazer upgrade ou enxugar o quadro.',
        },
        {
          term: 'Alguém aparece como convidado mas está no clã',
          body: 'Geralmente a pessoa ainda é membro de outro clã no Anvil. Um personagem só pode ser membro de um clã por vez, então a sincronização dá a ela uma vaga de convidado aqui e a torna membro na primeira sincronização depois que ela sai do outro clã. Se não for isso, ela entrou por um pedido, ou alguém a rebaixou ou a adicionou como convidada. Rode uma sincronização ou use **Promote to member**.',
        },
        {
          term: 'Alguém fez login mas não está no quadro',
          body: 'É o esperado. Fazer login cria uma conta Anvil, não uma vaga. A pessoa aparece quando a sincronização a lista, quando você aprova o pedido dela, ou quando você a adiciona na mão.',
        },
        {
          term: 'Nomes como #Player1234',
          body: 'O RuneLite mostra um nome provisório assim por um instante enquanto o jogador entra, e para membros do clã que ele não consegue nomear. O Anvil agora ignora esses nomes: a sincronização os pula, o plugin não cria pedido para eles, e pedidos antigos com um deles ficam ocultos. Se ainda houver um no seu quadro, é uma linha antiga. **Remove from roster** a apaga.',
        },
        {
          term: 'Um membro removido sempre volta',
          body: 'Remover alguém não muda o clã no jogo, então a próxima sincronização o traz de volta enquanto o jogo ainda o listar. Remova a pessoa no jogo, ou bana aqui.',
        },
        {
          term: 'Um moderador não vê o Who can join',
          body: 'É uma aba só de admin, como Staff & roles. Veja [Papéis da staff: quem pode fazer o quê]({staffGuide}).',
        },
      ],
    },
  },

  ranksPoints: {
    metaTitle: 'Patentes e pontos: cargos, promoções e pontos do clã — Anvil',
    metaDescription: 'Como dar cargos no Discord e no Anvil a partir das patentes do clã no jogo, definir o que cada patente exige, ver quem está pronto para subir de patente e usar os pontos do clã no Anvil.',
    eyebrow: 'Anvil · para donos e admins',
    title: 'Patentes e pontos: cargos, promoções e pontos do clã',
    dek: 'A página fica em Admin → Manage members → **Ranks & points**. Ela tem duas abas. **Ranks** é uma lista só com as suas patentes do jogo: o que cada uma ganha e como conquistá-la. **Points** serve para recompensar quem aparece e ajuda.',
    facts: [
      {
        strong: 'Uma lista só',
        rest: 'cada patente, o que ela ganha e como conquistá-la',
      },
      {
        strong: 'Mesma ordem do jogo',
        rest: 'depois que o quadro de membros for sincronizado',
      },
      {
        strong: 'Você aprova',
        rest: 'as promoções esperam a staff, a menos que você diga o contrário',
      },
    ],
    footnote: 'Moderadores veem só **Points**. Para os cargos em si, veja [Papéis da staff: quem pode fazer o quê]({staffGuide}). Para o quadro de membros, veja [Sua gente]({peopleGuide}).',
    which: {
      title: 'O que você quer fazer?',
      intro: 'Comece pelo que você quer que aconteça:',
      rows: [
        {
          term: '“Nossos Generals deveriam receber o cargo General no Discord”',
          body: 'abra **Ranks**, clique em General e escolha o **Role in Discord**.',
        },
        {
          term: '“Avisem quem conquistou a próxima patente”',
          body: 'abra **Ranks**, clique em uma patente e adicione o que ela exige. O Anvil confere todo mundo uma vez por semana.',
        },
        {
          term: '“Recompensem quem aparece e ajuda”',
          body: 'ligue os pontos do clã em **Points**. Assim, uma patente pode pedir um número de pontos.',
        },
      ],
    },
    roles: {
      title: 'O que uma patente ganha',
      intro: 'Clique em uma patente da lista. O lado esquerdo mostra o que a pessoa recebe quando tem essa patente no jogo.',
      steps: [
        'Escolha o **Role in Discord**, um **Role on Anvil**, ou os dois.',
        'Em **Given to**, escolha se as patentes acima dela também recebem, ou só esta patente.',
        'Para um role no Anvil, escolha **Ask me first** para aprovar cada pessoa, ou **Give it automatically**.',
        'Salve a patente. A lista agora mostra o que ela ganha.',
        'O Discord muda na próxima sincronização do quadro de membros. Pressione **Update them now** se não quiser esperar.',
      ],
      outro: 'Patentes mais altas também recebem o que as patentes abaixo delas recebem, a menos que a lista diga **this rank only**. Quando alguém cai de patente, o cargo do Discord é tirado, a menos que você tenha escolhido **Let them keep it** nessa patente.',
      note: {
        tag: 'Sem cargos no Discord?',
        body: 'Os cargos do Discord só são dados enquanto a sincronização de cargos estiver ligada. Veja [Cargos e apelidos]({discordGuide}#roles).',
      },
    },
    order: {
      title: 'A ordem das suas patentes',
      body: [
        'A lista tem a mesma ordem do jogo. Isso importa porque patentes mais altas recebem o que as mais baixas recebem. A ordem chega quando um admin sincroniza o quadro de membros do RuneLite com o plugin do Anvil.',
        'O plugin envia todas as patentes configuradas no jogo, inclusive as que ninguém tem. Se uma patente estiver faltando ou no lugar errado, atualize o plugin do Anvil no RuneLite e sincronize o quadro de novo. Até lá, abra a patente e use **Move up** e **Move down**.',
        'Renomeou uma patente no jogo? Sincronize o quadro e depois configure o nome novo. O antigo só fica na lista se algo tiver sido configurado nele, para você ver o que ele tinha.',
      ],
    },
    rankups: {
      title: 'Como conquistar uma patente',
      intro: 'Clique em uma patente. O lado direito mostra o que a pessoa precisa para consegui-la.',
      steps: [
        'Pressione **+ Add something they need** e escolha na lista: nível total, abates de chefes, tempo no clã, eventos jogados, pontos do clã e mais. Preencha o número.',
        'Abaixo da lista você vê quantas pessoas atendem a exigência hoje.',
        'Precisa de uma escolha, como quaisquer 2 de 3 coisas? Abra **More settings** abaixo das exigências.',
        'Em **To stay an Officer**, escolha **They have to keep something up** se a patente puder ser perdida de novo. Se não, ela fica para sempre.',
        'Salve a patente. Uma patente que não exige nada diz **Staff decide**, e ninguém aparece nela.',
      ],
      outro: 'Os membros veem o que a próxima patente exige e o que já fizeram até agora, na página inicial do clã.',
    },
    review: {
      title: 'Quem conquistou uma patente nova',
      intro: 'Uma vez por semana, o Anvil confere todo mundo e coloca o resultado no topo de **Ranks**. Para cada pessoa, você decide:',
      rows: [
        {
          term: 'Atende a tudo',
          body: 'pressione **Approve** ou **Not yet**.',
        },
        {
          term: 'Você confere',
          body: 'O Anvil não consegue ver essa parte, então confira você mesmo antes de aprovar.',
        },
        {
          term: 'Não mantém mais a patente',
          body: 'ela deixou de atender o que a patente exige por tantas checagens quantas você escolheu. Pressione **Drop them** ou **Keep them**.',
        },
        {
          term: 'Perto da próxima patente',
          body: 'ainda não, com o que ainda falta. Nada a fazer.',
        },
      ],
      outro: 'Aprovar não muda a patente no jogo: promova a pessoa lá, e ela sai da lista depois da próxima sincronização do quadro. No dia da checagem, um canal do Discord para a staff e **Look up one member** ficam em **More settings**, abaixo da lista.',
    },
    points: {
      title: 'Pontos do clã',
      intro: 'Abra **Points** e ligue os pontos do clã. Os pontos vêm de:',
      rows: [
        {
          term: 'Jogando',
          body: 'eventos do clã, um time vencedor, casas de bingo, semanas ativas e um top 10 em Skill ou Boss of the Week. Pressione **Change** para definir seus próprios números. 0 desliga um deles.',
        },
        {
          term: 'Membros',
          body: '`/thanks` no Discord dá pontos a alguém por ajudar. Cada membro tem alguns por semana.',
        },
        {
          term: 'Staff',
          body: '**Give points**, sempre com um motivo. O membro vê o motivo.',
        },
        {
          term: 'Divisões',
          body: 'não rendem pontos, mas uma patente pode exigi-los. Quem recebeu o drop diz quem dividiu, e ele conta quando essas pessoas confirmam.',
        },
      ],
      outro: 'As patentes contam os pontos dos últimos 90 dias, a menos que você mude isso, para mostrar quem está ativo agora. O total acumulado continua aparecendo.',
    },
    faq: {
      title: 'Perguntas comuns',
      intro: 'O que os clãs mais perguntam:',
      rows: [
        {
          term: 'O Anvil pode mudar patentes no jogo?',
          body: 'Não. Só quem tem permissão no clã dentro do jogo pode.',
        },
        {
          term: 'A pessoa errada recebe um cargo',
          body: 'abra a patente que dá o cargo e veja **Given to**. Depois compare a ordem da lista com o jogo. Se for diferente, peça a um admin para sincronizar o quadro pelo RuneLite.',
        },
        {
          term: 'Alguém tem vários personagens',
          body: 'os cargos seguem a patente mais alta que qualquer um deles tenha no clã.',
        },
        {
          term: 'Uma patente pode tornar alguém dono?',
          body: 'Não. Só o dono pode configurar uma patente que dá Admin automaticamente, e nada dá o cargo de Owner.',
        },
        {
          term: 'Podemos ter patentes que não estão no jogo?',
          body: 'Podem. Em **More settings**, pressione **Add Discord ranks**. Elas ganham a própria lista, e o Anvil dá o cargo do Discord quando você aprova alguém.',
        },
      ],
    },
  },

  staffRoles: {
    metaTitle: 'Papéis da staff: quem pode fazer o quê — Anvil',
    metaDescription:
      'Os papéis de clã no Anvil (dono, admin, tesoureiro, moderador, membro), o que cada um alcança, como tornar alguém moderador, quem pode dar qual papel, e as funções que valem para um único evento.',
    eyebrow: 'Anvil · para donos e admins',
    title: 'Papéis da staff: quem pode fazer o quê',
    dek: 'Cinco cargos, definidos por clã em Admin → Manage members → **Staff & roles**. Um cargo aqui não dá nada em nenhum outro clã, e ninguém pode conceder um cargo igual ou acima do próprio. Esta página é o mapa completo: o que cada cargo alcança, como entregar um e as tarefas que cobrem um único evento.',
    facts: [
      { strong: 'Por clã', rest: 'um papel aqui não vale em outro lugar' },
      { strong: 'Abaixo do seu', rest: 'é tudo o que você pode dar' },
      { strong: 'Dono', rest: 'só muda por transferência' },
    ],
    footnote:
      'Os papéis são conferidos de novo a cada carregamento de página, então uma mudança vale no próximo clique da pessoa; ela não precisa sair da conta. Para o quadro de membros em si, veja [Sua gente]({peopleGuide}). Para o dia de um moderador, veja [De plantão]({moderatorGuide}).',

    roles: {
      title: 'Os papéis',
      intro: 'Todo mundo que entra com o Discord começa como um simples **Member**. Acima disso:',
      rows: [
        {
          term: 'Dono',
          body: 'quem criou o clã, até passá-lo adiante. Tudo o que um admin faz, mais transferir a posse e apagar o clã. Existe exatamente um, e ninguém pode rebaixar, remover ou banir o dono.',
        },
        {
          term: 'Admin',
          body: 'tudo, menos passar o clã adiante: eventos e tabuleiros, configurações, Discord, staff e o dinheiro do clã.',
        },
        {
          term: 'Tesoureiro',
          body: 'taxas, o caixa e os prêmios, além de tudo o que um moderador faz: o quadro de membros, provas, competições, a agenda (Schedule) e Needs review.',
        },
        {
          term: 'Moderador',
          body: 'novatos, o quadro de membros, provas, competições semanais e eventos do clã. Nada de eventos ou tabuleiros, configurações, staff ou dinheiro.',
        },
        {
          term: 'Membro',
          body: 'nenhuma função de staff. Joga, se inscreve, e pode registrar uma doação ao caixa.',
        },
      ],
      outro:
        'Quatro caixas ficam abaixo do cargo em Staff & roles, para quem está abaixo de admin, inclusive membros comuns. **Can edit board tiles** libera **Edit** na aba Board de todo quadro e a Task library. **Can create events** adiciona **New event**: criam um quadro e preenchem as casas, enquanto configurações, times e inscrições ficam com os admins. **Can change event settings** libera as configurações de cada evento: aparência, datas, inscrições, times, regras e chat. Taxas, prêmios, co-hosts, staff, o tipo de evento e encerrar ou excluir ficam com os admins. **Can write guides** permite escrever os guias do clã. Admins já têm as quatro.',
    },

    assign: {
      title: 'Tornando alguém moderador',
      intro:
        'A pessoa precisa ter entrado com o Discord e vinculado um personagem que esteja no seu quadro, como membro ou convidado. Então:',
      steps: [
        'Abra Admin → **Manage members** → **Staff & roles**.',
        'A lista abre em **Staff**. Troque para **Members** ou **All accounts** e procure o nome da pessoa.',
        'Na coluna **Role**, escolha **Moderator: newcomers, roster, sign-ups, proofs**. Salva assim que você escolhe.',
        'Se ela também deve montar tabuleiros, marque **Can edit board tiles**.',
      ],
      outro:
        'Ainda não entrou? Encontre o personagem dele na aba **Roster**, abra o menu e escolha **Set role**. Isso salva o cargo no personagem. Ele recebe o cargo na primeira vez que entrar e vincular, ou, se estiver esperando em Joining, quando um moderador aprovar. Você também pode deixar os cargos do jogo entregarem cargos no site. Em **Ranks & points** → **Ranks**, uma regra como “quando o cargo for Captain ou superior” pode definir um **Role on Anvil**, seja **Give it automatically** ou **Ask me first**. Cargos automáticos voltam quando o cargo cai ou a pessoa sai, cargos que você deu manualmente nunca são alterados, e nenhuma regra torna alguém dono.',
      note: {
        tag: 'Tirando o papel',
        body: 'Mude o papel de volta para **Member**. Mudar o papel de alguém também remove as funções que a pessoa tinha nos tabuleiros deste clã (veja o passo 5), então adicione-as de novo depois se ela deve mantê-las.',
      },
    },

    who: {
      title: 'Quem pode dar o quê',
      intro:
        'Staff & roles é uma aba só de admin, e toda mudança nela passa por duas regras: você só pode dar um papel abaixo do seu, e só pode mudar alguém cujo papel esteja abaixo do seu.',
      rows: [
        {
          term: 'O dono',
          body: 'pode dar ou tirar os papéis de admin, tesoureiro e moderador.',
        },
        {
          term: 'Um admin',
          body: 'pode dar ou tirar os papéis de tesoureiro e moderador. Um admin não pode criar outro admin, mudar outro admin, nem mudar o próprio papel.',
        },
        {
          term: 'Tesoureiros e moderadores',
          body: 'não podem mudar o papel de ninguém. A aba fica escondida para eles.',
        },
        {
          term: 'Ninguém',
          body: 'pode mudar o papel do dono, removê-lo ou bani-lo. O clã também sempre mantém um admin: o último não pode ser rebaixado.',
        },
      ],
      note: {
        tag: 'Passando o clã adiante',
        body: 'Só o dono pode, e só para alguém que já é admin: a linha desse admin ganha a ação **Make owner**. Por segurança leva 3 dias, como trocar o PIN do banco: um aviso em todas as páginas de administração diz quando acontece, até lá você pode cancelar com **Cancel**, a pessoa pode recusar com **Decline**, e a equipe do Anvil é avisada e pode impedir. Depois dos 3 dias ele vira o dono e você vira um admin comum. Só o novo dono pode transferir de volta.',
      },
    },

    table: {
      title: 'Quem pode fazer o quê',
      intro:
        'O que cada papel alcança na área administrativa. “Se marcado” quer dizer a caixa **Can edit board tiles**, **Can create events**, **Can change event settings** ou **Can write guides** em Staff & roles.',
      areaLabel: 'Área',
      columns: ['Dono', 'Admin', 'Tesoureiro', 'Moderador', 'Membro'],
      rows: [
        { area: 'Painel', cells: ['Sim', 'Sim', 'Sim', 'Sim', 'Não'] },
        { area: 'Criar um novo evento', cells: ['Sim', 'Sim', 'Se marcado', 'Se marcado', 'Se marcado'] },
        { area: 'Eventos: editar, times, inscrições, lançar', cells: ['Sim', 'Sim', 'Não', 'Não', 'Não'] },
        { area: 'Configurações do evento: aparência, datas, inscrições, times, regras, chat', cells: ['Sim', 'Sim', 'Se marcado', 'Se marcado', 'Se marcado'] },
        { area: 'Casas do tabuleiro e a Task library', cells: ['Sim', 'Sim', 'Se marcado', 'Se marcado', 'Se marcado'] },
        { area: 'Provas para conferir', cells: ['Sim', 'Sim', 'Sim', 'Sim', 'Não'] },
        { area: 'Competições semanais', cells: ['Sim', 'Sim', 'Sim', 'Sim', 'Não'] },
        { area: 'Eventos do clã', cells: ['Sim', 'Sim', 'Sim', 'Sim', 'Não'] },
        { area: 'Agenda (Schedule)', cells: ['Sim', 'Sim', 'Sim', 'Sim', 'Não'] },
        { area: 'Quadro de membros: ver, adicionar, remover', cells: ['Sim', 'Sim', 'Sim', 'Sim', 'Não'] },
        { area: 'Pedidos para entrar e Needs review', cells: ['Sim', 'Sim', 'Sim', 'Sim', 'Não'] },
        { area: 'Banir alguém do clã', cells: ['Sim', 'Abaixo de admin', 'Não', 'Não', 'Não'] },
        { area: 'Staff & roles', cells: ['Sim', 'Abaixo de admin', 'Não', 'Não', 'Não'] },
        { area: 'Who can join', cells: ['Sim', 'Sim', 'Não', 'Não', 'Não'] },
        { area: 'Caixa e escadas de prêmios', cells: ['Sim', 'Sim', 'Sim', 'Não', 'Não'] },
        { area: 'Taxas: marcar como recebida', cells: ['Sim', 'Sim', 'Sim', 'Não', 'Não'] },
        { area: 'Taxas: confirmar (a segunda assinatura)', cells: ['Sim', 'Sim', 'Não', 'Não', 'Não'] },
        { area: 'Configurações do Discord', cells: ['Sim', 'Sim', 'Não', 'Não', 'Não'] },
        { area: 'Postar no Discord', cells: ['Sim', 'Sim', 'Não', 'Não', 'Não'] },
        { area: 'Settings: Profile, Features, Rules & scoring, Boosts', cells: ['Sim', 'Sim', 'Não', 'Não', 'Não'] },
        { area: 'Plano e cobrança', cells: ['Sim', 'Sim', 'Não', 'Não', 'Não'] },
        { area: 'Guias', cells: ['Escrever', 'Escrever', 'Ler; escrever se marcado', 'Ler; escrever se marcado', 'Escrever se marcado'] },
        { area: 'Activity log', cells: ['Sim', 'Sim', 'Sim', 'Sim', 'Não'] },
        { area: 'Sincronizar o quadro pelo RuneLite', cells: ['Sim', 'Sim', 'Não', 'Não', 'Não'] },
        { area: 'Transferir a posse, apagar o clã', cells: ['Sim', 'Não', 'Não', 'Não', 'Não'] },
      ],
      note: {
        tag: 'Escondido não é o mesmo que permitido',
        body: 'A barra lateral só lista o que o seu papel pode usar, mas a checagem que vale roda no servidor. Digitar o endereço de uma página que o seu papel não pode usar te manda de volta para o painel, e a ação por trás dela é recusada.',
      },
    },

    event: {
      title: 'Funções num único evento',
      intro:
        'Algumas funções valem para um único evento em vez do clã. Um admin as dá no próprio evento, e elas alcançam aquele evento e nada mais, então é seguro dá-las a um membro simples.',
      rows: [
        {
          term: 'Editor do tabuleiro',
          body: 'monta e edita as casas daquele tabuleiro. Dada em **Settings** do evento → **Staff** → **Board staff**, ou com **Boards…** nas ações da pessoa em Staff & roles. Um membro com essa função só vê os tabuleiros dele na área administrativa.',
        },
        {
          term: 'Editor de configurações',
          body: 'monta e edita a aparência, as datas, as inscrições, os times, as regras e o chat daquele evento, e nada sobre o dinheiro, os co-hosts ou o staff. Dada no mesmo lugar, sozinha ou junto com **Board editor**.',
        },
        {
          term: 'Tesoureiro do tabuleiro',
          body: 'recolhe as taxas daquele tabuleiro e faz as premiações dele, sem alcançar o caixa do clã. Na área administrativa vê só os próprios tabuleiros, e de cada um só as abas **Sign-ups** e **Prizes**. Também dada em **Board staff**.',
        },
        {
          term: 'Staff do time',
          body: 'cuida de um time: o elenco, os envios e as provas, e marcar as taxas dos jogadores como pagas. Não pode mexer em outro time, editar o tabuleiro, fazer escolhas do draft nem substituir ninguém depois que o evento começou. Adicionada na página do time em **Team staff**. É assim que o moderador de um clã visitante toca a metade dele num clã contra clã.',
        },
        {
          term: 'Capitão',
          body: 'escolhido pelo anfitrião para um time. Tudo o que a staff do time faz, mais as escolhas do draft do time.',
        },
      ],
      note: {
        tag: 'Um papel no clã substitui as funções de tabuleiro',
        body: 'Dar um papel no clã a alguém, ou mudá-lo, remove as funções de editor e tesoureiro de tabuleiro que a pessoa tinha nos tabuleiros deste clã. O Staff & roles avisa antes quando essas funções são tudo o que ela tem. Adicione-as de novo depois se ela deve mantê-las.',
      },
    },

    safety: {
      title: 'Mantendo tudo seguro',
      intro: 'Isto vale seja qual for a configuração dos papéis.',
      rows: [
        {
          term: 'O dono é protegido',
          body: 'a linha dele em Staff & roles mostra **Protected**. O papel dele não pode ser mudado e ele não pode ser banido. A posse só muda quando ele a transfere.',
        },
        {
          term: 'Admins não removem uns aos outros',
          body: 'um admin não pode rebaixar nem banir outro admin, nem um de cada vez nem vários de uma vez. Quando dois admins discordam, o dono decide. Um banimento também tira da pessoa o papel de staff e as funções de tabuleiro neste clã.',
        },
        {
          term: 'Dinheiro exige duas pessoas',
          body: 'quando uma taxa precisa de confirmação, a confirmação tem de vir de um admin diferente de quem a marcou como cobrada. Quantas confirmações uma taxa precisa, de zero a cinco, é definido em Admin → **Settings** → **Rules & scoring** → **Fee sign-off**. Um admin que é o único a lidar com dinheiro ainda pode forçar o fechamento de uma taxa, com um botão separado.',
        },
        {
          term: 'O que um moderador não pode fazer',
          body: 'criar ou editar eventos, mudar configurações ou o Discord, dar um papel a alguém (inclusive a si mesmo), ou mexer no dinheiro do clã.',
        },
        {
          term: 'Tudo fica registrado',
          body: 'mudanças de papel, transferências de posse, banimentos e pedidos para entrar respondidos são gravados no **Activity log**, que toda a staff pode ler.',
        },
        {
          term: 'Cargos do Discord são outra coisa',
          body: 'a sincronização de cargos do Anvil liga cargos do Discord a **ranks do jogo**, não a papéis do site. Tornar alguém moderador aqui não lhe dá nada no seu servidor do Discord, e um cargo de moderador que você deu na mão no Discord fica como está. O único comando do bot que muda alguma coisa, adicionar ao caixa com `/coffer`, confere o papel no site: tesoureiro, admin ou dono.',
        },
      ],
    },
    log: {
      title: 'O log de atividades',
      body: [
        '**Activity log**, uma aba em **Settings**, lista as 200 alterações mais recentes, e qualquer membro da equipe pode lê-la: entradas, saídas, renomeações e verificações, transferências de propriedade, capitães criados e removidos, inscrições aprovadas ou recusadas, taxas confirmadas, recursos ligados e configurações alteradas. **Filter by event type** restringe a lista.',
        'É também onde as duplicatas são arrumadas. **Merge two members** junta um duplicado ao verdadeiro, e **Suspected renames** lista mudanças de nome que o Anvil percebeu para você confirmar ou rejeitar.',
      ],
    },
  },

  supporter: {
    metaTitle: 'Anvil Supporter: níveis e vantagens — Anvil',
    metaDescription:
      'O que cada nível do Anvil Supporter, Champion e Patron recebe: cores de nome e a estrela, GZ dourado, avatar e banner animados, a vitrine, eventos entre amigos, desafios mano a mano, chat do evento e boosts de clã. Como funciona a cobrança pelo Gumroad e o que acontece quando você cancela.',
    eyebrow: 'Anvil · para jogadores',
    title: 'Anvil Supporter: níveis e vantagens',
    dek: 'O Anvil Supporter é uma assinatura pessoal que paga os servidores do Anvil. Ele tem três níveis, e cada um tem tudo o que o anterior tem. Toda vantagem é visual ou espaço para organizar: rastreamento, eventos, pontuação e as suas próprias estatísticas continuam grátis para todo mundo, e nada aqui muda o que um evento conta.',
    facts: [
      { strong: 'A partir de $1 por mês', rest: 'ou $10 por ano' },
      { strong: 'Só visual', rest: 'nunca uma pontuação, um rank ou um item' },
      { strong: 'Nada é apagado', rest: 'quando você para' },
    ],
    footnote:
      'Tudo aqui é configurado no site, em **Settings**: **Account** → **Your plan & billing**, e **Profile & look** com seus **Name colours** e **Clan boosts**. Para os boosts em detalhe, veja [Dando boost num clã]({boostsGuide}). Para onde suas cores aparecem no RuneLite, veja [O painel lateral, aba por aba]({panelGuide}).',

    tiers: {
      title: 'Os três níveis',
      intro: 'Os preços estão na página **Anvil Supporter**, `/supporter`. Um plano anual custa dez meses.',
      rows: [
        {
          term: 'Supporter',
          body: '$1 por mês ou $10 por ano. Um nome dourado e uma estrela, um GZ dourado, uma vitrine com 4 espaços, e você pode organizar um evento entre amigos.',
        },
        {
          term: 'Champion',
          body: '$2 por mês ou $20 por ano. Um nome em gradiente entre nossas predefinições (ou uma cor sua), seu próprio avatar e banner (animados, se quiser), 8 espaços na vitrine, chat do evento mais rápido e 1 boost de clã.',
        },
        {
          term: 'Patron',
          body: '$5 por mês ou $50 por ano. Seu próprio gradiente de até 4 cores, que se move, 12 espaços na vitrine, nenhuma espera no chat do evento, 2 eventos entre amigos ao mesmo tempo e 2 boosts de clã.',
        },
      ],
      note: {
        tag: 'Tempo por convites',
        body: 'Em Settings → Account → Your plan & billing você ganha um link de convite. Quando um amigo que você convidou paga, você ganha meses grátis; a recompensa chega duas semanas depois do primeiro pagamento dele. O tempo ganho assim dá todas as vantagens do nível, menos os boosts de clã.',
      },
    },

    compare: {
      title: 'O que cada nível recebe',
      intro: 'A mesma tabela da página do Supporter, mais as vantagens de chat.',
      table: {
        areaLabel: 'Vantagem',
        columns: ['Grátis', 'Supporter', 'Champion', 'Patron'],
        rows: [
          { area: 'Cores do nome', cells: ['—', 'Dourado', 'Predefinidas ou uma cor sua', 'Predefinidas ou até quatro cores, em movimento'] },
          { area: 'Estrela ao lado do nome', cells: ['—', 'Sim', 'Sim', 'Sim'] },
          { area: 'GZ dourado', cells: ['—', 'Sim', 'Sim', 'Sim'] },
          { area: 'Avatar e banner próprios, animados', cells: ['—', '—', 'Sim', 'Sim'] },
          { area: 'Vitrine', cells: ['—', '4 espaços', '8 espaços', '12 espaços'] },
          { area: 'Eventos entre amigos (ao mesmo tempo · jogadores)', cells: ['Só participar', '1 · 10', '1 · 25', '2 · 50'] },
          { area: 'Desafios mano a mano', cells: ['1 ativo', '5 ativos', 'Ilimitados', 'Ilimitados'] },
          { area: 'Chat do evento: espera entre linhas', cells: ['5 s', '3 s', '1 s', 'Nenhuma'] },
          { area: 'Boosts de clã', cells: ['—', '—', '1', '2'] },
        ],
      },
      outro:
        'Em **Settings** → **In-game chat** há mais três: cores próprias para o feed no chat (Supporter), escolher o que o seu resumo de login cobre (Champion) e uma estrela ao lado do seu nome no feed de chat dos outros jogadores (Patron).',
    },

    names: {
      title: 'Cores do nome',
      intro:
        'Configure em **Settings** → **Profile & look** → **Name colours**. A prévia mostra seu nome num fundo escuro e num claro.',
      rows: [
        {
          term: 'Supporter',
          body: 'dourado sólido. Não há nada para escolher.',
        },
        {
          term: 'Champion',
          body: 'um dos gradientes predefinidos (**Classic**, o padrão, **Ember**, **Ocean**, **Aurora**, **Rose gold** ou **Toxic**), ou **Your own**: uma cor estática. Somando todos os seus personagens, você pode usar no máximo duas cores próprias diferentes.',
        },
        {
          term: 'Patron',
          body: 'todos os predefinidos mais **Prism**, o padrão do Patron, ou **Your own** com uma a quatro cores. Uma cor fica parada; de duas a quatro formam um gradiente que se move da esquerda para a direita.',
        },
      ],
      outro:
        '**Your Anvil display name** é o nome da sua conta vinculada ao Discord. Em **Your RuneScape characters**, escolha **Same for all** ou **Customize each** para dar a cada personagem o próprio visual. Aperte **Save** (ou **Save for all characters**); **Reset to default** volta para as cores do seu nível.',
      note: {
        tag: 'Fundos escuros e claros',
        body: 'O site, o painel do plugin e o Discord são escuros; a chatbox sólida do jogo é clara. O Anvil ajusta suas cores para continuarem legíveis em cada um. Se quiser um visual diferente num deles, ative **Set a separate look for dark backgrounds** ou **for light backgrounds**. Esse visual aparece exatamente como você escolheu, sem correção de contraste, e a prévia avisa quando ele fica difícil de ler.',
      },
    },

    where: {
      title: 'Onde seu destaque aparece',
      intro: 'Suas cores e a estrela vão para onde o seu nome for:',
      rows: [
        {
          term: 'No site',
          body: 'tabuleiros, quadros de membros, perfis, o seu próprio nome na barra do topo e os nomes dos seus personagens. A estrela usa as suas cores.',
        },
        {
          term: 'No painel do plugin',
          body: 'o Feed, o chat do evento, os cards e a linha **Tracking**. O gradiente de um Patron desliza; cada jogador pode pará-lo com **Animated names**.',
        },
        {
          term: 'No jogo',
          body: 'para outros jogadores que usam o plugin do Anvil: chat público, de clã, de amigos e privado, anúncios do clã, avisos de login, listas de amigos e do clã, e o menu do clique direito (nunca em mundos PvP nem na Wilderness). No chat do jogo, a estrela é do Patron.',
        },
        {
          term: 'No Discord',
          body: 'uma estrela ao lado do seu nome nos posts do Anvil, desenhada com as suas cores se você escolheu alguma.',
        },
        {
          term: 'GZ dourado',
          body: 'no drop de um colega de clã, no feed do seu clã no site, o seu GZ pode ser dourado. Só Supporters podem dar um.',
        },
      ],
      note: {
        tag: 'Só em personagens comprovadamente seus',
        body: 'As cores só aparecem em personagens que o plugin confirmou que são seus, no site e no jogo. Para tirá-las dos seus nomes no chat do jogo dos outros, desmarque **Show my colours on my characters’ names in game chat** em Settings → Account → Your plan & billing.',
      },
    },

    profile: {
      title: 'Avatar, banner e vitrine',
      intro: 'Os três ficam em **Settings** → **Profile & look**.',
      rows: [
        {
          term: 'Avatar e banner',
          body: 'Champion e Patron. Envie os seus; um GIF ou WebP continua animado. Eles aparecem no seu card, no seu perfil e em todos os seus personagens, no site e no plugin. Um banner pode ter até 6 MB e no mínimo 600×150; um avatar, até 2 MB.',
        },
        {
          term: 'Por personagem',
          body: 'dê a um personagem o próprio banner ou avatar, ou os dois. Isso substitui o seu padrão só nas páginas daquele personagem e no card dele no plugin.',
        },
        {
          term: 'Vitrine',
          body: 'seus melhores drops, kill counts e tempos fixados no perfil: 4 espaços no Supporter, 8 no Champion, 12 no Patron.',
        },
      ],
    },

    hosting: {
      title: 'Eventos entre amigos, mano a mano e chat',
      intro: 'As vantagens que dão mais espaço para jogar, em vez de um visual:',
      rows: [
        {
          term: 'Eventos entre amigos',
          body: 'organize seu próprio bingo, bingo solo ou corrida para amigos em **Host an event for your friends**, rastreado pelo plugin como um evento de clã. Os amigos entram com o seu link de convite. Supporter: 1 evento ao vivo, 10 jogadores. Champion: 1 evento, 25 jogadores. Patron: 2 ao mesmo tempo, 50 jogadores somando os dois. Qualquer um pode participar de um.',
        },
        {
          term: 'Mano a mano',
          body: 'desafie um amigo pelo perfil dele: quem pega um drop primeiro, ou mais kills ou XP em 1 hora, 24 horas ou 7 dias. Só pelo direito de se gabar. Jogadores sem nível podem ter 1 aberto por vez, Supporters 5, Champions e Patrons quantos quiserem.',
        },
        {
          term: 'Chat do evento',
          body: 'quanto você espera entre uma linha e outra: 5 segundos sem nível, 3 para Supporters, 1 para Champions, nenhum para Patrons. Quando o chat de um tabuleiro fica movimentado, todo mundo espera 10 segundos, Patrons também.',
        },
        {
          term: 'Boosts de clã',
          body: 'Champion 1, Patron 2, enquanto você paga. Veja [Dando boost num clã]({boostsGuide}).',
        },
      ],
    },

    billing: {
      title: 'Pagar, trocar e cancelar',
      intro: 'O Anvil Supporter é cobrado pelo Gumroad, mensal ou anualmente.',
      steps: [
        'Entre no Anvil e abra `/supporter`.',
        'Aperte **Choose Supporter**, **Choose Champion** ou **Choose Patron**. O checkout do Gumroad abre, com cobrança mensal ou anual.',
        'Pague. Suas vantagens ligam assim que o Gumroad avisa o Anvil, e o seu nível aparece na página do Supporter como **Your tier**.',
      ],
      outro:
        'Para trocar de nível, use **Change tier** em Settings → Account → Your plan & billing. Para cancelar ou atualizar o cartão, use **Manage on Gumroad** ali mesmo. Uma assinatura cancelada mantém todas as vantagens até o fim do período que você pagou.',
      note: {
        tag: 'Comece sempre por /supporter',
        body: 'O botão **Choose** leva um código que diz ao Anvil qual conta pagou. O Anvil nunca associa um pagamento pelo e-mail, então comprar direto no Gumroad, sem esse botão, deixa o pagamento sem vínculo. Se isso aconteceu, pergunte no Discord do Anvil e a staff pode vinculá-lo à sua conta na mão.',
      },
    },

    lapse: {
      title: 'Descer de nível ou parar',
      intro:
        'Nada do que você configurou é apagado. Cada vantagem é conferida contra o nível que você tem agora, então ela desliga sozinha e volta assim que você renova.',
      rows: [
        {
          term: 'Cores do nome',
          body: 'sua escolha salva continua guardada. Você usa as cores do novo nível, ou nenhuma, até voltar um nível que permita aquela escolha.',
        },
        {
          term: 'Avatar e banner',
          body: 'abaixo do Champion, mostram o primeiro quadro parado em vez de se mexer.',
        },
        {
          term: 'Vitrine',
          body: 'mostra os primeiros itens fixados que o seu nível permite e esconde o resto. Sem nível, ela fica oculta; os itens esperam por você.',
        },
        {
          term: 'Boosts de clã',
          body: 'seus boosts mais antigos continuam contando e o resto fica pausado, não removido.',
        },
      ],
      note: {
        tag: 'Um upgrade temporário da staff do Anvil',
        body: 'A staff pode dar a alguém um nível mais alto por um tempo, por exemplo como agradecimento. Ele fica por cima do que você paga e nunca muda a sua assinatura. Settings → Account → Your plan & billing mostra **A gift from Anvil** e quando acaba; depois disso você volta para o seu nível pago. A staff também pode acrescentar tempo a um nível que você já tem. Se você paga por esse nível, o tempo acrescentado começa quando a sua assinatura termina, e as suas cobranças não mudam. Um presente só dá espaços de boost de clã quando a staff os inclui.',
      },
    },
  },

  sidePanel: {
    metaTitle: 'O painel lateral do Anvil, aba por aba — Anvil',
    metaDescription:
      'O que cada aba do painel lateral do Anvil no RuneLite mostra (Clan, Feed, You, Lookup e a engrenagem), como funcionam o chat do evento e as reações no Feed, e as configurações do plugin para o feed no chat do jogo, as cores de Supporter e os nomes animados.',
    eyebrow: 'Anvil · para jogadores',
    title: 'O painel lateral, aba por aba',
    dek: 'O botão do Anvil na barra lateral do RuneLite abre um painel com quatro abas e uma engrenagem: **Clan**, **Feed**, **You**, **Lookup** e ⚙. Quase tudo o que ele mostra vem do site, então fica atualizado sem precisar atualizar o plugin. Algumas coisas abaixo estão marcadas como parte da próxima atualização do plugin.',
    facts: [
      { strong: 'Quatro abas', rest: 'e uma engrenagem para sincronizar e configurar' },
      { strong: 'Chat do evento', rest: 'na aba Feed' },
      { strong: 'GZ, Sad, Sit', rest: 'nas linhas do Feed' },
    ],
    footnote:
      'Instalar o plugin e entrar está no [guia de configuração do plugin do RuneLite]({pluginGuide}). As cores de Supporter, a estrela e as vantagens de chat estão explicadas em [Anvil Supporter: níveis e vantagens]({supporterGuide}).',

    header: {
      title: 'O topo do painel',
      intro: 'Acima das abas ficam o título, **Refresh** e a linha da conta.',
      rows: [
        {
          term: 'Refresh',
          body: 'recarrega o painel, incluindo a aba Feed. Mostra **Refreshing…** enquanto trabalha. Na próxima atualização do plugin ele também recarrega You e Lookup, para que um avatar ou banner novo apareça na hora, e não deixa mais a aba Feed em branco.',
        },
        {
          term: 'Tracking',
          body: 'a linha embaixo do título mostra o personagem que está sendo rastreado, com as cores de Supporter dele, se tiver. **Not my account…** para de rastrear um personagem que outra pessoa joga neste computador; **Track again** desfaz isso.',
        },
        {
          term: 'O menu da conta',
          body: 'o link ⋯ abre **View my profile on Anvil**, **Not my account…** e **Sign out…**. Na próxima atualização do plugin ele também tem **Become a Supporter**, ou **Your Supporter perks** se você já for um.',
        },
        {
          term: 'Progresso da temporada',
          body: 'na próxima atualização do plugin, em Leagues, Deadman e outros mundos sazonais, uma linha mostra **Sharing season progress · Turn off**. Ela envia suas relíquias, áreas e tarefas (com um print) para o seu clã; o seu clã escolhe no site o que é postado. **Turn on** volta a compartilhar. A mesma chave é **Share seasonal activity** nas configurações do plugin.',
        },
      ],
    },

    clan: {
      title: 'Clan',
      intro:
        'Seus eventos e seu clã. No espaço de um criador, a aba se chama **Space**.',
      rows: [
        {
          term: 'O seletor de clã',
          body:
            'aparece quando você joga em mais de um clã ou espaço. **All clans** (o padrão) mostra tudo que você joga, com o evento ao vivo primeiro. Escolher um clã restringe o painel a ele e registra suas submissões ali.',
        },
        {
          term: 'A seguir',
          body:
            'um cartão dourado no topo que aponta para a coisa mais útil a fazer agora, como entrar em um evento, responder a uma pesquisa ou dar seu tiro inicial.',
        },
        {
          term: 'Eventos',
          body:
            'todo board ao vivo e futuro, Skill ou Boss of the Week e evento do clã, com a sua posição. Depois **Running**, **Coming up**, **Also live** e **Your clan**.',
        },
        {
          term: 'Um board',
          body:
            'abra um para ver suas classificações (os três primeiros e suas próprias linhas, com **View all** para o resto), times, missões, atividade recente, os tiles mais próximos e **View all tiles**. Os botões **Feed** e **Chat** abrem esse board na aba Feed.',
        },
        {
          term: 'Movimento no ranking',
          body:
            'um **▲** verde ou **▼** coral com um número ao lado de um nome mostra quanto ele subiu desde o início do dia.',
        },
        {
          term: 'Um evento do clã',
          body: '**I’m going**, **Register** (ou **Register on Anvil** quando o anfitrião tem perguntas) ou **Answer the survey**, dependendo do evento.',
        },
        {
          term: 'Discover',
          requires: 'recording',
          body: 'uma pequena dica no pé da aba, sobre o Anvil Reel ou uma parte do Anvil que você ainda não experimentou. **Hide** esconde essa dica, **Next tip** mostra outra, e com o botão direito você desliga as dicas. O mesmo botão fica em [Settings → In game](/settings/in-game#get-more).',
        },
      ],
    },

    feed: {
      title: 'Feed',
      intro:
        'Os grandes momentos do seu clã e dos seus tabuleiros, ao vivo: drops, pets, conquistas, quests, mortes e casas concluídas.',
      rows: [
        {
          term: 'De quem é o feed',
          body:
            'o seletor no topo lista **Clan ·** cada clã do qual você é membro e **Event ·** cada board ao vivo do qual você participa. Ele abre no seu board se você tiver um, senão no seu clã.',
        },
        {
          term: 'Filtros',
          body:
            '**All**, **Tiles** (só boards), **Drops**, **Pets**, **Achievements**, **Deaths**, **Milestones** (slayer, clues, contagens de abates e similares, quando os jogadores ativarem) e **My team** em um board onde você está em um time. Um feed de clã também tem um botão de atividade de modo de jogo para Leagues e outros modos.',
        },
        {
          term: 'Novas linhas',
          body: 'chegam sozinhas. Se você tiver rolado para longe, uma pílula **↑ N new** leva você de volta a elas.',
        },
      ],
      note: {
        tag: 'Não é o mesmo que o feed no chat do jogo',
        body: 'A aba Feed funciona seja qual for a configuração do seu plugin. **Anvil messages in chat** (passo 8) é a configuração separada que também o imprime na sua chatbox.',
      },
    },

    reactions: {
      title: 'Reações',
      intro: 'Cada linha do Feed tem a sua reação embaixo:',
      rows: [
        {
          term: 'GZ',
          body: 'em drops, pets e conquistas. A contagem aparece ao lado, como **GZ 3**.',
        },
        {
          term: 'Sad e Sit',
          body: 'em mortes, no lugar do GZ. Sit é o jeito do jogo de mandar quem morreu sentar.',
        },
        {
          term: 'Quem pode reagir',
          body: 'no feed de um clã, os colegas de clã. Num tabuleiro, os jogadores dele e a staff do anfitrião; quando um tabuleiro esconde a classificação, os jogadores só podem reagir às linhas do próprio time.',
        },
        {
          term: 'Quem reagiu',
          body: 'passe o mouse sobre uma reação para ver os nomes, como “GZ · Mossy and 3 others”. Clique de novo para retirar a sua.',
        },
      ],
      note: {
        tag: 'Na próxima atualização do plugin',
        body: 'As reações viram botões em pílula, coloridos quando uma é sua, e as reações dos outros atualizam ao vivo para todo mundo que está olhando, inclusive nos seus outros clientes abertos. Hoje a contagem muda quando você reage ou quando o Feed recarrega. O GZ dourado, a reação de Supporter, é dado nos feeds do site; a aba Feed tem GZ, Sad e Sit.',
      },
    },

    chat: {
      title: 'Chat do evento',
      intro:
        'Um tabuleiro com chat ligado tem uma chave **Feed / Chat** no topo da aba Feed, para os jogadores daquele tabuleiro e a staff do anfitrião. A página do tabuleiro na aba Clan também tem um botão **Chat**.',
      rows: [
        {
          term: 'Todos ou seu time',
          body:
            'Escolha um canal com os chips no topo: **All teams** para o board inteiro, **My team** só para o seu time, e **Announcements**, onde apenas o host e os mods podem publicar. Cada chip mostra uma contagem de linhas que você ainda não leu. Linhas do host e dos mods são marcadas como **HOST** ou **MOD**.',
        },
        {
          term: 'Enviar',
          body:
            'digite na caixa e pressione Enter. Linhas têm até 80 caracteres (uma mais longa é recusada), e só o host e os mods podem enviar links.',
        },
        {
          term: 'Frequência',
          body:
            'a espera entre suas linhas segue sua faixa de Supporter: 5 segundos sem uma, 3 para Supporters, 1 para Champions, nenhuma para Patrons. A linha abaixo da caixa informa a sua. A staff nunca espera.',
        },
        {
          term: 'Modo lento',
          body:
            'quando o chat de um board fica muito movimentado, todos esperam pelo menos 10 segundos por um minuto, inclusive os Patrons. Ninguém pode enviar mais de 10 linhas em 10 segundos.',
        },
        {
          term: 'Moderação',
          body:
            'o host e os mods podem clicar com o botão direito em uma linha para **Delete message** ou **Mute** alguém, e pausar o chat com **Pause chat**. Uma pausa impede todos, exceto a staff, de publicar, exceto em **Announcements**. **Mute** no painel é um banimento que dura até ser suspenso na página de moderação. Lá você também pode aplicar um timeout de 5 minutos, 1 hora ou 24 horas (ou qualquer tempo de 1 minuto a 30 dias), que fecha todos os canais para aquela pessoa, e filtrar o chat por canal.',
        },
      ],
      outro:
        'Uma sequência de linhas da mesma pessoa divide um nome e um horário, até haver um intervalo de 5 minutos. O chat fica guardado por 7 dias depois do fim do evento.',
    },

    you: {
      title: 'You e Lookup',
      intro: 'Duas abas para cards de jogador: o seu e o de qualquer outra pessoa.',
      rows: [
        {
          term: 'Você',
          body:
            'seu próprio cartão para o personagem em que você está logado: banner e avatar, **Display case**, e as abas **Stats**, **Bosses** e **Log** (o collection log até os itens de cada página, além de clues, tempos e combat achievements). Abaixo, qualquer desafio **Head-to-head** esperando por você (**Accept** ou **Decline**) e suas **Goals**, com **+ Add goal**.',
        },
        {
          term: 'Busca',
          body:
            'alterne entre **Players** e **Clans**, digite um nome e pressione Enter. **Recent** lista suas últimas buscas. Clique com o botão direito em qualquer pessoa no jogo e escolha **Anvil** para chegar aqui.',
        },
        {
          term: 'Comparar',
          body:
            'no cartão de outra pessoa, **Compare with me** alinha os dois de vocês habilidade por habilidade, boss por boss e página por página. O cartão de um clã tem **Compare with my clan**.',
        },
      ],
    },

    gear: {
      title: 'A aba da engrenagem',
      intro: 'Sincronização e configurações, em vez de coisas para olhar:',
      rows: [
        {
          term: 'Sync profile',
          body: 'envia o seu collection log e os seus melhores tempos para o Anvil.',
        },
        {
          term: 'Sync clan roster',
          body: 'só para admins do clã: envia a lista de membros do clã no jogo para o site. Se o plugin não conseguir ler o seu clã, ele mostra **Join your clan channel to sync the roster** no lugar.',
        },
        {
          term: 'Sons do banner',
          body: '**Add clip** para o som que um banner toca, **Copy folder path** para gerenciá-los, e **Add mission clip** para as missões.',
        },
        {
          term: 'Become a Supporter',
          body: 'na próxima atualização do plugin, um link ★ no fim abre a página do Supporter, ou mostra **Your Supporter perks** se você já for um.',
        },
      ],
    },

    settings: {
      title: 'Configurações que mudam o que você vê',
      intro:
        'Na configuração do Anvil no RuneLite, em **General**. Todas começam ligadas.',
      rows: [
        {
          term: 'Anvil messages in chat',
          body: 'também imprime o feed na sua chatbox na hora em que acontece: drops grandes, pets e conquistas dos tabuleiros cujo anfitrião ligou isso e dos clãs em que você é convidado, o progresso de casas dos seus colegas de time e as casas concluídas de outros times.',
        },
        {
          term: 'Supporter names in chat',
          body: 'as cores dos Supporters (e a estrela de um Patron) no chat público, de clã, de amigos e privado, e na sua lista de amigos e nas listas de membros de canal. A lista de nomes é baixada do Anvil; nada sobre quem você vê é enviado. Escolha **Animated** (o degradê de um Patron desliza), **Still colours** ou **Off**.',
        },
        {
          term: 'Supporter & clan looks in game (outside chat)',
          body: 'as cores dos Supporters no nome deles quando você clica neles com o botão direito e nas listas de amigos e de membros de canal, e o nome de um clã com boost no painel do clã. Nunca em mundos PvP nem na Wilderness.',
        },
      ],
    },
  },

  clanBoosts: {
    metaTitle: 'Dando boost num clã — Anvil',
    metaDescription:
      'Como funcionam os boosts de clã no Anvil: quem tem, como colocar e mover um boost, os três níveis de boost e o que cada um libera, as cores do nome do clã, boosts de presente, e as marcas e selos de quem dá boost.',
    eyebrow: 'Anvil · para Supporters e a staff do clã',
    title: 'Dando boost num clã',
    dek: 'Um Champion ou Patron pagante pode colocar um boost num clã do qual é membro. Boosts suficientes dos membros de um clã sobem o nível dele, e cada nível muda a aparência do clã e onde ele aparece nas listas. Boosts são só visual: nunca mudam um rank, uma pontuação, uma vaga ou o plano do clã.',
    facts: [
      { strong: 'Champion 1, Patron 2', rest: 'boosts enquanto você paga' },
      { strong: 'Níveis com 3, 8 e 15', rest: 'boosts contando' },
      { strong: 'Uma vez por semana', rest: 'um boost pode mudar de lugar' },
    ],
    footnote:
      'Membros colocam boosts em **Settings** → **Profile & look** → **Clan boosts**. A equipe do clã vê o nível e suas opções em Admin → **Settings** → **Boosts**. Para os níveis em si, veja [Anvil Supporter: tiers and perks]({supporterGuide}).',

    what: {
      title: 'Quem tem boosts',
      intro: 'Os boosts vêm com uma assinatura paga:',
      rows: [
        { term: 'Champion', body: '1 boost.' },
        { term: 'Patron', body: '2 boosts.' },
        {
          term: 'Supporter',
          body: 'nenhum. O tempo ganho por convites também não. Um upgrade temporário da staff do Anvil só dá espaços quando a staff os inclui.',
        },
      ],
      outro:
        'Boosts pertencem a você, não a um personagem: três personagens em três clãs continuam dividindo um único conjunto. **Settings** → **Profile & look** → **Clan boosts** sempre aparece, mas só uma assinatura Champion ou Patron dá slots; sem uma delas você vê as regras e um link para Supporter.',
    },

    place: {
      title: 'Colocar e mover um boost',
      intro: 'Você coloca os seus próprios boosts; ninguém pode colocar um por você.',
      steps: [
        'Abra **Settings** → **Clan boosts**. **Your boosts** lista o que você colocou e qualquer **Free slot**.',
        'Em **Clans you can boost**, aperte **Boost** ao lado de um clã. Você também pode apertar **Boost this clan** na seção Boosters da própria página do clã.',
        'Para mover um, aperte **Move** na linha dele e escolha outro clã em **Move to…**. **Remove** o retira.',
      ],
      rows: [
        {
          term: 'Uma vaga de membro com 14 dias',
          body: 'cada boost fica apoiado numa vaga de membro que um dos seus personagens tem no clã do jogo. Uma vaga de convidado não pode carregar um. A vaga conta a partir do que vier primeiro: quando o Anvil a viu pela primeira vez, ou quando o jogo diz que o personagem entrou. Até lá, a linha do clã diz quantos dias faltam.',
        },
        {
          term: 'Uma linha por clã',
          body: 'a lista mostra cada clã uma vez, e o Anvil escolhe o personagem em que o boost fica: o seu main quando dá, senão a vaga mais antiga. O clã vê só esse personagem, nunca os outros.',
        },
        {
          term: 'Uma vez por semana',
          body: 'um boost colocado pode mudar de lugar 7 dias depois de colocado. O espaço de um boost removido reabre na mesma data, então remover e colocar de novo não é atalho. Se o personagem em que ele ficava saiu do clã, você pode movê-lo na hora.',
        },
      ],
      note: {
        tag: 'O que os rótulos significam',
        body: '**counting**: conta para o nível do clã. **paused**: a sua assinatura agora tem menos espaços do que você colocou, então os seus boosts mais antigos continuam contando e o resto espera. **seat gone**: o personagem em que ele ficava não é mais membro ali; mova-o. **over the 2-per-person cap**: o clã já conta dois seus.',
      },
    },

    levels: {
      title: 'Níveis',
      intro:
        'O nível de um clã vem dos boosts que contam. No máximo dois boosts de uma mesma pessoa contam para um clã, então um nível sempre quer dizer que vários membros o escolheram.',
      rows: [
        { term: 'Nível 1', body: '3 boosts contando.' },
        { term: 'Nível 2', body: '8 boosts contando.' },
        { term: 'Nível 3', body: '15 boosts contando.' },
      ],
      outro:
        'Os membros veem o progresso na página do clã, por exemplo “5 of 8 to Level 2”. Um clã que sobe ganha o novo nível na hora.',
      note: {
        tag: 'Uma semana de carência',
        body: 'Quando os boosts caem abaixo de um nível, o clã mantém os benefícios desse nível por 7 dias. Admin → Settings → Boosts mostra quando eles terminam. Se os membros derem boost de volta a tempo, nada muda.',
      },
    },

    perks: {
      title: 'O que cada nível libera',
      intro: 'Cada nível mantém tudo do anterior.',
      rows: [
        {
          term: 'Nível 1',
          body: 'um selo **Boosted** na página do clã, no cartão do Clan Hall e na busca; um lugar acima dos clãs sem boost no Clan Hall e nos resultados de busca dele; e o nome do clã em gradiente.',
        },
        {
          term: 'Nível 2',
          body: 'um lugar na fileira **Featured** do Clan Hall; o banner animado do clã passa a tocar (abaixo do nível 2 ele mostra o quadro parado); uma linha de recrutamento para visitantes; e o gradiente do nome se move.',
        },
        {
          term: 'Nível 3',
          body: 'o **Spotlight** bem no topo do Clan Hall, e um post de recrutamento por mês no Discord do Anvil, escrito pelo clã.',
        },
      ],
      note: {
        tag: 'O logo do clã não é uma vantagem',
        body: 'Um logo animado (uma imagem de clã em GIF ou WebP) toca em qualquer nível. Só o banner espera o nível 2.',
      },
    },

    colours: {
      title: 'As cores do nome do clã',
      intro:
        'A partir do Nível 1, o nome do clã usa o gradiente do Anvil. Donos e admins podem escolher o próprio em Admin → **Settings** → **Boosts** → **Clan name colours**:',
      rows: [
        {
          term: 'De uma a quatro cores',
          body: 'uma cor dá um nome estático; de duas a quatro formam um gradiente. A partir do nível 2, o gradiente se move.',
        },
        {
          term: 'Fundos escuros e claros',
          body: 'como nos nomes de Supporter, o Anvil ajusta as cores para continuarem legíveis em fundos escuros (o site, o painel do plugin, o Discord) e claros (a chatbox sólida do jogo). Ative um visual separado para qualquer um deles e ele aparece exatamente como foi escolhido.',
        },
        {
          term: 'Reset to Anvil',
          body: 'volta para a paleta do Anvil.',
        },
      ],
      outro:
        'As cores continuam salvas se o clã cair abaixo do nível 1, e voltam quando ele voltar. O plugin pega a mudança na próxima atualização dele.',
    },

    staff: {
      title: 'Para a staff do clã',
      intro:
        'Admin → **Settings** → **Boosts** é para donos e admins. A equipe não pode colocar boosts pelos membros; os membros colocam os próprios.',
      rows: [
        {
          term: 'O nível',
          body: 'o nível do clã, quantos boosts estão contando, quantos faltam para o próximo nível e qualquer semana de carência.',
        },
        {
          term: 'Recruiting line',
          body: 'nível 2. Uma frase, de até 140 caracteres, mostrada para quem não está no clã na página do seu clã e no cartão do Clan Hall.',
        },
        {
          term: 'Recruitment post in the Anvil Discord',
          body: 'nível 3. Uma vez por mês do calendário, de 20 a 500 caracteres, escrito por você e postado quando você aperta **Post to the Anvil Discord** e depois **Post it** para confirmar, com um link para a página do seu clã. As menções são removidas e ninguém é marcado. Não dá para editar nem mandar outro até o mês seguinte.',
        },
        {
          term: 'Boosters',
          body: 'a lista de personagens que dão boost no clã.',
        },
      ],
      note: {
        tag: 'Boosts de presente do Anvil',
        body: 'A staff do Anvil pode dar a um clã um nível de presente, por um tempo definido ou sem fim. O presente adiciona só os boosts que faltam para o clã chegar àquele nível, mostrados como **Anvil gift** na lista de Boosters do clã. Cada boost real de um membro substitui um boost de presente, e um clã que já está acima do nível presenteado fica com o próprio. Quando o presente acaba, o clã volta para o nível que os boosts dos membros dão.',
      },
    },

    boosters: {
      title: 'Marcas e selos de quem dá boost',
      intro: 'O que quem dá boost ganha no clã em que dá boost:',
      rows: [
        {
          term: 'A marca de Booster',
          body: 'uma pequena gema ao lado do personagem no quadro de membros, no feed e nos posts do Discord daquele clã. Passe o mouse para ver “Boosts this clan”.',
        },
        {
          term: 'O mural de Boosters',
          body: 'na página do clã: uma linha por personagem, primeiro quem tem mais boosts, depois quem está há mais tempo.',
        },
        {
          term: 'Selos',
          body: '**First booster** para quem colocou o primeiríssimo boost do clã; **1 month**, **3 months**, **6 months** e **1 year** de boost sem interrupção; e **Level-up 1**, **2** ou **3** para o boost que levou o clã àquele nível.',
        },
      ],
      note: {
        tag: 'Mover recomeça a contagem',
        body: 'Os selos de tempo contam a partir do boost mais antigo do personagem que ainda está contando, então mover ou remover um boost recomeça a contagem. O seu perfil lista os clãs em que você dá boost, uma vez por clã.',
      },
    },
  },

  profile: {
    metaTitle: 'Seu perfil, Wrapped e Compare — Anvil',
    metaDescription: 'As páginas que o Anvil mantém sobre você: seu perfil, a página pública de cada personagem, sua página de pessoa, Wrapped mensal e anual, cards Wrapped de eventos e a comparação lado a lado de dois personagens.',
    eyebrow: 'Anvil · para jogadores',
    title: 'Seu perfil, Wrapped e Compare',
    dek: 'O Anvil mantém uma página para **você** e uma para **cada personagem** que você joga. Aqui está o que há nelas, quem pode abri-las e os cards Wrapped que saem no fim de cada mês e de cada evento.',
    facts: [
      {
        strong: 'Wrapped mensal',
        rest: 'sai no dia 1 do mês seguinte',
      },
      {
        strong: 'Wrapped de evento',
        rest: 'sai quando o evento termina',
      },
    ],
    footnote: 'Toda chave mencionada aqui é explicada onde fica em [Configurações, página por página]({settingsGuide}).',
    pages: {
      title: 'Suas páginas',
      intro: 'Quatro páginas, cada uma respondendo a uma pergunta diferente:',
      rows: [
        {
          term: 'Seu perfil',
          body: '[/profile](/profile), visto só por você. Escolha um personagem nas fichas no topo para ver seus níveis, bosses, collection log e eventos. Capitães também ganham um **Captain’s deck** aqui.',
        },
        {
          term: 'A página de um personagem',
          body: '`/p/<name>`: um personagem, legível por qualquer um com o link. Mostra skills, bosses, o collection log e os melhores tempos pessoais, e deliberadamente deixa de fora sua classificação no clã, seu histórico de eventos e seu nome no Discord.',
        },
        {
          term: 'Sua página de pessoa',
          body: '`/u/…`: todos os seus personagens em uma página só, com sua vitrine e as contas de streaming que você escolheu mostrar. Ela só existe se você ligar **Show that my characters are one person**.',
        },
        {
          term: 'A página de membro de um clã',
          body: '`/c/<clan>/members/<name>`: o mesmo personagem como um clã o vê, acessada pela lista de **Members** daquele clã.',
        },
      ],
    },
    sharing: {
      title: 'Quem pode ver o quê',
      body: [
        'Todo personagem: sua página abre para qualquer um com o link, e ele pode aparecer nos rankings e para outros clãs.',
        'A página de um personagem tem **Copy link** sob o nome. Visitantes logados que acharem uma página abusiva podem apertar **Report this profile**.',
      ],
    },
    wrapped: {
      title: 'Seu Wrapped mensal e anual',
      body: [
        'Todo mês, cada personagem ganha um card Wrapped: **XP gained**, **Boss kills**, **New slots** no collection log, horas **Efficient**, **PBs**, além de pets e o maior drop. Ele sai no **dia 1 do mês seguinte** (UTC). Até lá, só você pode abri-lo, como uma prévia.',
        'O ano também ganha um, em `/p/<name>/wrapped/<year>`, a partir de **1 de dezembro**. `/p/<name>/wrapped` sempre leva ao mais novo que existir.',
        'Aperte **Copy link to your Wrapped** para compartilhar. Colado no Discord, ele vira uma imagem do card.',
      ],
      note: {
        tag: 'Um mês vazio',
        body: 'Se nada chegou ao Anvil naquele mês (nenhum XP, kill, slot do log ou PB), o card diz isso em vez de mostrar zeros. Jogue com o plugin, ou deixe os hiscores te pegarem, e o próximo mês se preenche.',
      },
    },
    events: {
      title: 'Wrapped de eventos',
      body: [
        'Quando um tabuleiro termina, cada jogador e cada time ganha um card. Abra a página **Wrapped** do evento: **Your card** fica no topo, depois **Teams** (rank, pontuação e jogadores) e **Players**. Aperte **Open and share your card** e depois **Copy share link**.',
        'Antes do fim você vê **Cards aren’t out yet**. A staff pode abrir uma prévia antes, para conferir os cards antes que os jogadores os vejam.',
        'As imagens dos cards só aparecem para um evento de clã público que não fosse só por convite. Para qualquer outro evento, o link continua funcionando para quem pode ver aquele evento, e aparece como um card simples do Anvil.',
      ],
    },
    compare: {
      title: 'Comparar dois personagens',
      body: [
        'Abra [Compare](/compare) e digite dois nomes. Você recebe páginas de skills, bosses e collection log lado a lado. O líder em cada contagem aparece em dourado. Abaixo, há uma análise, o XP por skill, cada boss que algum dos dois já matou, e cada página do log item por item: os dois têm, nenhum tem, ou só um de vocês tem. **Swap sides** inverte os lados.',
      ],
    },
    news: {
      title: 'Novidades e registro de alterações',
      body: [
        '[What’s new](/whats-new) mostra o que mudou na Anvil, das mais recentes para as mais antigas. Quando você está logado, começa com **For you**, as novidades que importam para sua faixa e seu clã, depois **Everything new**. Coisas que exigem atualização do plugin dizem **Coming in the next plugin update**.',
        'O [registro de alterações](/changelog) lista cada versão com suas novidades, destaques e o que é **New**, **Improved** e **Fixed**.',
        'Quando uma versão é lançada, suas novidades são publicadas no Discord da Anvil e nas atualizações da Anvil do seu clã, e o plugin mostra uma linha ao você fazer login. Pequenas correções são agrupadas na próxima publicação.',
      ],
    },
  },
  settings: {
    metaTitle: 'Configurações, página por página — Anvil',
    metaDescription: 'Toda página das Configurações do Anvil: posts no Discord e privacidade de screenshots, o feed de chat no jogo, conexão do plugin e dispositivos, seus próprios webhooks, quem vê seus personagens, aparência de Supporter e de perfil, contas de streaming, cada personagem e as reivindicações de propriedade.',
    eyebrow: 'Anvil · para jogadores',
    title: 'Configurações, página por página',
    dek: '[Settings](/settings) é onde ficam suas escolhas: o que você posta, o que vê no jogo, quem pode ver seus personagens. As escolhas feitas aqui acompanham você em todo computador em que jogar.',
    facts: [
      {
        strong: 'Caixa de busca',
        rest: 'na primeira página encontra qualquer configuração',
      },
      {
        strong: 'Uma página por personagem',
        rest: 'em Characters',
      },
      {
        strong: '10 webhooks',
        rest: 'próprios',
      },
    ],
    footnote: 'Suas páginas de perfil são explicadas em [Seu perfil, Wrapped e Compare]({profileGuide}); as configurações do próprio plugin, em [Configuração do plugin do RuneLite]({pluginGuide}).',
    find: {
      title: 'Encontrando uma configuração',
      body: [
        'A primeira página, **Overview & search**, tem uma caixa de busca. Digite o que quer com suas próprias palavras, como _private messages_, _rare drop value_, _death message_, _name colour_ ou _plugin token_, e ela leva à chave certa.',
        'O menu ao lado tem cinco páginas: **Profile & look**, **Characters**, **In game**, **Posts & alerts** e **Account**. Em **Characters** há uma página por personagem que você vinculou (o principal aparece marcado como **main**), seguida de **Add character**. Um número em **Add character** significa que o Anvil viu você jogar personagens que você ainda não vinculou.',
      ],
    },
    posts: {
      title: 'Posts no Discord e screenshots',
      intro: 'O que o plugin posta sobre você nos canais de Discord dos seus clãs, e o que ele oculta em screenshots. Essas escolhas são lidas pela próxima atualização do plugin. Até você tê-la, valem as mesmas chaves nas configurações do próprio plugin.',
      rows: [
        {
          term: 'O que o seu plugin posta',
          body: '**Rare drops**, **Pets**, **Deaths**, **Collection log slots**, **Level milestones** e **Diary completions** começam ligados; **PvP kills** começa desligado.',
        },
        {
          term: 'Os números',
          body: '**Min drop value** (1m para começar, no mínimo 1m; 0 desliga), **Min drop rarity (1 in N)** (1 em 1,000 para começar), **Valor e raridade juntos** (um dos dois para começar, ou exigir ambos), **Loot key value** (1m), uma **Death message** de até 200 caracteres, onde `{name}` vira o seu nome, e o menor **Combat task tier** e **Quest tier** que são postados (Master para começar). Valor, raridade e a escolha entre um ou ambos seguem os padrões do clã até você definir os seus; **Redefinir para o padrão do clã** volta a segui-los.',
        },
        {
          term: 'Para onde vão os seus posts',
          body: '**Post my drops and levels in clans where I am a guest** (ligado até você desligar), e **Level posts in clan channels**: **Clan rules**, **Only 99s & max** ou **Off**. **Per character** lista cada personagem com um link **Clans →** para desligar as postagens em um só clã.',
        },
        {
          term: 'Capturas por tipo',
          body: 'escolha, para cada tipo (**Rare drops**, **Pets**, **Deaths**, **Collection log**, **Combat tasks**, **Achievement diaries**, **Levels**, **Player kills**), se a sua postagem leva uma captura de tela. Todas começam ativadas. Seu clã pode definir um padrão para os membros; até você mudar algum, você segue o padrão, e **Reset** volta a ele. Provas de bingo são sempre capturadas, seja qual for a sua escolha: elas são a sua evidência.',
        },
        {
          term: 'Mais para anunciar',
          body: '**Slayer** (a cada N tarefas), **Clue scrolls** (a partir do nível que você escolher), **Speedruns** (apenas recordes pessoais, ou todas as vezes), **Kill count** (a cada N abates), **BA gambles** (a cada N gambles) e **Custom chat messages** (mensagens do jogo que correspondem aos seus próprios padrões, em que `*` é qualquer texto e `#` qualquer número; até 10). Todas começam desativadas. Seu clã pode ativá-las como padrão para os membros, e você pode ativar ou desativar qualquer uma delas para si; **Reset to clan default** volta a seguir o clã. Elas são postadas no canal **Milestones & more** do clã e nos seus próprios webhooks que as aceitam; os seus padrões próprios são postados apenas nos seus webhooks.',
        },
        {
          term: 'Privado: Grand Exchange, trocas, armazenamento de grupo, outros plugins',
          body: '**Grand Exchange** (ofertas concluídas valendo pelo menos o valor que você definir), **Player trades** (o que você deu e recebeu), **Group storage** (o que você colocou ou retirou) e **Other plugins** (plugins do RuneLite que você indicar podem postar pela Anvil). Começam desativados, só você pode ativá-los, seu clã nunca pode ativá-los por você, e eles só são postados nos seus próprios webhooks: marque o tipo no webhook onde os quer.',
        },
        {
          term: 'Modelos de mensagem',
          body: 'altera a primeira linha de qualquer post: **Loot**, **Pet**, **Collection log**, **Combat tasks**, **Achievement diary**, **Quests**, **Levels**, **Death**, **Player kills**, **Slayer**, **Clue scrolls**, **Speedruns**, **Kill count**, **BA gambles** e, só para você, **Grand Exchange**, **Player trades** e **Group storage**. Clique em um marcador como `{player}` ou `{item}` para adicioná-lo; a prévia preenche valores de exemplo. Cada tipo tem os próprios marcadores, e qualquer outra coisa entre chaves permanece como você digitou. Até 200 caracteres; menções e links nunca são publicados. Sem alterações, o post segue como sempre; seu clã pode definir o próprio, e **Reset to clan default** volta a ele.',
        },
        {
          term: 'Privacidade de screenshots',
          body: 'marque o chat que fica de fora de toda screenshot que o plugin tira, provas e posts do Discord incluídos: **Private messages** (marcado para começar), **Public chat**, **Clan chat: others’ messages**, **Clan chat: your own messages**, **Chat channel** e **Group chat**. Mensagens do jogo e as linhas do próprio Anvil sempre continuam.',
        },
      ],
      note: {
        tag: 'Casas de tabuleiro nunca são afetadas',
        body: 'Desligar uma postagem só interrompe o post no Discord. Drops, kills e conquistas continuam contando em qualquer tabuleiro que você esteja jogando.',
      },
    },
    chat: {
      title: 'Feed de chat no jogo',
      intro: 'O que o plugin imprime na sua caixa de chat quando a configuração do plugin **Anvil messages in chat** está ligada.',
      rows: [
        {
          term: 'De onde',
          body: '**Boards I play on**, e **Clans I’m guesting in, and my clan’s guests**.',
        },
        {
          term: 'O quê',
          body: 'drops que valem pelo menos um valor que você escolhe, **Pets**, **New collection log slots**, **Other teams’ completed tiles**, **My team’s progress on item tiles**, **Leagues, Deadman and other game-mode unlocks**, e conquistas de combate, níveis, quests e diários.',
        },
        {
          term: 'Quando você loga',
          body: '**A short brief in chat**: o que aconteceu enquanto você estava fora. Champions escolhem o que ele cobre.',
        },
        {
          term: 'Cores',
          body: '**Anvil lines in chat**: **By type (Anvil colours)**, **One colour (the plugin’s own)**, ou **My own colours** para Supporters.',
        },
      ],
    },
    login: {
      title: 'Conexão do plugin, login e dispositivos',
      intro: 'Onde o plugin e o site estão logados, e como desconectá-los.',
      rows: [
        {
          term: 'Conexão do plugin',
          body: 'Em **In game**: seu token do plugin, para o raro caso de colá-lo à mão. Ele é gerado uma vez e fica oculto até você apertar **Reveal**, e **Revoke all** cancela todos os tokens. Normalmente **Sign in with Discord** no painel lateral faz isso para você.',
        },
        {
          term: 'Login e dispositivos',
          body: 'Em **Account**: cada computador em que o plugin está logado, como **RuneLite sign-in 1**, **2**… com quando foi criado e quando foi usado por último. **Revoke** desconecta um, por exemplo um computador que você vendeu. **Enter a code** vincula outro computador. **Sessions** desconecta você do site em todos os lugares.',
        },
        {
          term: 'Cobrança do clã',
          body: 'Em **Account**, donos de clã encontram aqui **Open portal →**, para a cobrança do clã.',
        },
      ],
    },
    webhooks: {
      title: 'Seus webhooks do Discord',
      body: [
        'Suas publicações também podem ir para um servidor de Discord seu: um canal privado, um servidor de amigos, qualquer lugar onde você possa criar um webhook. Cole o link do webhook, marque o que ele recebe (**Rare drops**, **Pets**, **Deaths**, **Combat achievements**, **Levels & milestones**, **Quests**, **Achievement diaries**, **Collection log**, **PvP kills**), opcionalmente defina um valor mínimo de drop e raridade só para ele, e pressione **Add webhook**. Em um webhook que recebe **Rare drops**, você pode mudar isso depois e escolher **Value or rarity: my setting**, **either** ou **both**. O que ficar em branco segue suas próprias configurações, e um webhook pode ser mais frouxo que o piso rígido do seu clã.',
        'Você pode ter até 10. Só são aceitos links de webhook do Discord, e um salvo aparece mascarado, para que um print desta página não vaze o link. **Level posts on my webhooks** define suas próprias regras de nível para eles, separadas das do seu clã.',
      ],
    },
    privacy: {
      title: 'Quem vê meus personagens',
      intro: 'Todos os personagens são públicos. Dois interruptores ficam por sua conta:',
      rows: [
        {
          term: 'Show that my characters are one person',
          body: 'com dois ou mais personagens, isso cria sua página de pessoa, que reúne seus personagens. Desligada, ninguém consegue saber que são todos você.',
        },
        {
          term: 'Show other clans’ boards',
          body: 'se a página inicial lista para você os tabuleiros abertos de outros clãs.',
        },
      ],
    },
    look: {
      title: 'Supporter, aparência de perfil, streaming e boosts',
      intro: 'Como você aparece no Anvil, e as contas e vantagens por trás disso.',
      rows: [
        {
          term: 'Supporter e cores de nome',
          body: 'Em **Account** → **Your plan & billing**: seu nível, suas vantagens e seu link de convite: traga amigos e ganhe meses grátis. Os níveis são explicados em [Anvil Supporter]({supporterGuide}).',
        },
        {
          term: 'Aparência de perfil',
          body: 'Em **Profile & look**: avatar e banner (animados a partir de Champion), diferentes por personagem se quiser, e a **Display case**: 4, 8 ou 12 pins conforme o nível.',
        },
        {
          term: 'Contas de streaming',
          body: '**Twitch**, **YouTube**, **Kick** e **Medal**. Cada uma mostra se está verificada, com uma chave para exibi-la no seu perfil. Contas verificadas são o que libera eventos para seguidores e inscritos.',
        },
        {
          term: 'Boosts de clã',
          body: 'Em **Profile & look**: seus slots, onde estão posicionados e os clãs que você pode impulsionar. Sem uma assinatura Champion ou Patron, aparecem as regras. Veja [Boosting a clan]({boostsGuide}).',
        },
      ],
    },
    characters: {
      title: 'Cada personagem',
      intro: 'Em **Characters**, cada personagem tem sua própria página: o tipo, se está verificado, e links para a página pública e o perfil completo.',
      rows: [
        {
          term: 'Clãs',
          body: 'cada clã e espaço em que ele está, como **member** ou **guest**, com **Announce drops & achievements** por clã e **Leave**. Se o Anvil o colocou no clã errado, **Which clan is it really in?** avisa a staff.',
        },
        {
          term: 'Personagem',
          body: '**Make main**, pedir uma renomeação depois de uma troca de nome, ou **Remove** da sua conta. Os resultados anteriores ficam onde estão.',
        },
        {
          term: 'Add character',
          body: 'jogue um personagem uma vez com o plugin logado e ele se vincula sozinho. No celular ou no cliente oficial, vincule pelo nome. **We noticed you playing** lista os que o Anvil viu; **Not mine** descarta um.',
        },
      ],
    },
    claims: {
      title: 'Reivindicações de propriedade',
      body: [
        'Se um personagem está vinculado à conta Anvil de outra pessoa, mas é realmente seu, aperte **This is my account** na aba **You** do painel lateral do plugin. Você prova que joga com ele com uma checagem rápida de XP, e aí o titular atual é consultado. Você nunca descobre quem ele é, e ele nunca descobre quem é você.',
        'Suas reivindicações mostram **XP check**, **open** e depois como terminaram: **moved to you**, **with Anvil staff**, **withdrawn**, **check timed out** ou **closed**. **Withdraw** cancela uma.',
        'Quando alguém reivindica um dos seus, ela aparece em **Claims on your characters** com **Approve** ou **Object — it’s mine**. Um personagem não verificado se transfere após 7 dias, a menos que você conteste. Um verificado só se transfere se você aprovar.',
      ],
    },
  },
  weekly: {
    metaTitle: 'Skill e Boss da Semana — Anvil',
    metaDescription: 'Como rodar uma Skill of the Week, Boss of the Week ou corrida de eficiência no Anvil: agendar, repetir e rotacionar, linhas de largada, adicionar e remover pessoas, prêmios, encerrar antecipadamente e o que os jogadores veem.',
    eyebrow: 'Anvil · para staff do clã e jogadores',
    title: 'Skill e Boss da Semana',
    dek: 'Uma competição semanal é o evento de pouco esforço: sem casas para escrever, sem times e sem inscrições. Todo mundo da lista do clã entra quando começa, e o vencedor é quem mais ganhar antes do fim.',
    facts: [
      {
        strong: 'Sem casas, sem times',
        rest: 'um ranking só',
      },
      {
        strong: 'Entram no início',
        rest: 'a lista inteira, automaticamente',
      },
      {
        strong: 'Até 10 colocações com prêmio',
        rest: 'pagas do coffer',
      },
    ],
    footnote: 'Tabuleiros (bingo) estão em [Rodando seu primeiro evento]({adminGuide}); prêmios e o coffer em [O coffer do clã]({cofferGuide}).',
    schedule: {
      title: 'Agende uma',
      intro: 'Cinco escolhas, e os padrões servem para a maioria dos clãs:',
      steps: [
        'Abra **Schedule** no menu admin e aperte **+ Schedule event** (moderadores podem usar **Schedule a competition**).',
        'Escolha o tipo: **Skill of the Week** (XP ganho), **Boss of the Week** (kills ganhos) ou **Efficiency race** (horas jogadas ou horas de chefes ganhos).',
        'Em **What is measured**, escolha a skill ou o boss. Para mudar toda semana, adicione mais em **Then rotate through**. Deixe vazio para repetir o mesmo.',
        'Escolha quando ela **Runs**: **This weekend**, **One week** ou suas próprias datas. Sempre precisa de um fim, porque pontua os ganhos entre início e fim.',
        'Marque **Start a new one when it ends** e a próxima começa no instante em que esta termina, com a mesma duração e prêmios. Marque **Guests race too** se os convidados do seu clã devem estar no ranking.',
      ],
      outro: 'Não há mais nada para configurar. Os números iniciais vêm dos hiscores quando ela começa.',
    },
    counting: {
      title: 'Como conta',
      body: [
        'O ganho de cada jogador é o stat atual dele menos o stat quando a competição começou (a sua **starting line**). Maior ganho vence; empate aparece com os nomes, e os prêmios podem ser divididos entre colocações empatadas.',
        'As linhas iniciais são tiradas dos hiscores. Depois disso, as atualizações ao vivo do plugin mantêm o ranking em dia entre as checagens dos hiscores, então quem tem o plugin sobe no ranking enquanto joga.',
        'Um número que cai é ignorado, e um ganho que parece impossível é **flagged** para a staff, em vez de ser contado ou cortado.',
      ],
      note: {
        tag: 'Jogadores: deslogue antes de começar',
        body: 'Os hiscores só salvam seus stats quando você desloga. Se você grindar até o início sem deslogar, sua linha inicial é tirada de antes desse grind, e o grind conta como ganho. A staff costuma perceber e corrigir sua linha inicial, mas deslogue uma vez antes de começar.',
      },
    },
    manage: {
      title: 'Rodando',
      intro: 'Abra a competição a partir de **Schedule** ou do painel. Ela tem uma página inicial e três abas:',
      rows: [
        {
          term: 'Início',
          body: 'o **Leaderboard** (top 25, com quantos estão pontuando), os ganhos **flagged**, quem **left the clan**, e os prêmios. Quando termina, os vencedores e o **Final leaderboard**.',
        },
        {
          term: 'Linhas iniciais',
          body: 'o **Started at**, o **Now** e o **Gained** de cada jogador. Corrija uma linha inicial à mão quando um grind de antes da competição foi contado, e o ranking acompanha. **Pull current stats** atualiza todos; **Reset every baseline** começa todos de novo a partir dos hiscores de agora e apaga todos os ganhos.',
        },
        {
          term: 'Participantes',
          body: 'a lista inteira já está dentro. **Add someone** aceita um nome por linha, para um convidado ou uma conta que ainda não está na lista. Remover um jogador remove a colocação dele; adicioná-lo de volta dá a ele uma nova linha inicial. **Leave one each** limpa uma pessoa inscrita em vários personagens. Você também pode remover todos os convidados de uma vez.',
        },
        {
          term: 'Configurações',
          body: 'nome, datas, **Start a new one when it ends**, e **Status** (só para destravar uma; ela avança sozinha). Admins podem **Delete** a competição, junto com seus participantes e classificações.',
        },
      ],
    },
    prizes: {
      title: 'Prêmios e encerramento',
      body: [
        'Defina prêmios para até 10 colocações, pagos do coffer do clã. Você escolhe se um jogador sem ganho pode receber e se colocações empatadas dividem os prêmios. Como o dinheiro se move está em [O coffer do clã]({cofferGuide}).',
        'Ela termina sozinha no horário que você definiu. **End now** a encerra antes: os ganhos param de contar na hora, e os resultados são postados no Discord com os prêmios pagos em até 15 minutos.',
      ],
    },
    players: {
      title: 'Para jogadores',
      body: [
        'Você não se inscreve. Se estiver na lista do clã quando ela começar, você entra. Encontre-a na página **Events** do seu clã, na aba **Clan** do painel lateral do plugin, com sua posição, e no Discord quando começa e termina.',
        'Cada competição tem sua própria página com o ranking ao vivo e como a disputa foi dia a dia.',
        'Jogar com o plugin mantém seu número ao vivo. Sem ele você ainda conta, só que na velocidade dos hiscores.',
      ],
    },
    teamsLine: "Quer equipes, ou clãs disputando entre si, em um skill ou boss? Defina o **Format** ao agendar. Veja [Competições em equipe]({teamCompsGuide}).",
  },
  teamComps: {
    "metaTitle": "Competições em equipe — Anvil",
    "metaDescription": "Rode um Skill ou Boss da Semana em equipes ou clã contra clã no Anvil: dividindo jogadores em equipes, convidando outros clãs, como os totais e as médias pontuam, quem entra atrasado e o que os jogadores veem.",
    "eyebrow": "Anvil · para a equipe do clã e jogadores",
    "title": "Competições em equipe",
    "dek": "Toda competição de skill ou boss tem um Format. Solo é o padrão e funciona como sempre funcionou. Escolha Teams para dividir seu clã em lados, ou Clan vs clan para disputar com outros clãs no mesmo skill ou boss.",
    "facts": [
      {
        "strong": "Três formatos",
        "rest": "Solo, Teams, Clan vs clan"
      },
      {
        "strong": "Os totais decidem",
        "rest": "com uma média por jogador"
      },
      {
        "strong": "Um anfitrião edita",
        "rest": "clãs parceiros acompanham"
      }
    ],
    "footnote": "Os básicos de Skill e Boss da Semana estão em [Skill e Boss da Semana]({weeklyGuide}). Quer que clãs disputem em tabuleiros de bingo? Veja [Recebendo um clã visitante]({clanVsClanGuide}).",
    "teams": {
      "title": "Montar equipes",
      "intro": "Teams divide o seu próprio clã em lados. Leva cerca de um minuto:",
      "steps": [
        "Agende uma competição como de costume. Defina **Format** como **Teams**.",
        "Digite os nomes das equipes. Todos os inscritos são divididos igualmente pelo nível atual ou pelo número de abates, para que os lados comecem equilibrados.",
        "Deixe **Late joiners go into the smallest team** ligado se as pessoas puderem chegar depois do início. Desligue para manter as equipes fixas.",
        "Para mudar algo depois, abra a competição e escolha **Teams** na barra lateral de admin. Lá você pode:"
      ],
      "rows": [
        {
          "term": "Renomear e mudar a cor",
          "body": "dê a cada equipe um nome e uma cor que os jogadores reconheçam."
        },
        {
          "term": "Adicionar e excluir equipes",
          "body": "comece com duas e adicione uma terceira, ou remova uma que não precise mais."
        },
        {
          "term": "Mover um jogador",
          "body": "envie alguém para outra equipe. Útil para amigos que querem jogar juntos."
        },
        {
          "term": "Auto-balance",
          "body": "pressione **Auto-balance by current level/KC** para redistribuir todos igualmente."
        },
        {
          "term": "Late joiners",
          "body": "ligue ou desligue a opção de quem chega depois. Com ela ligada, novos jogadores entram na menor equipe."
        }
      ],
      "note": {
        "tag": "Sem equipe, sem problema",
        "body": "Um jogador sem equipe continua contando no tabuleiro individual. Ele só não soma no total de nenhuma equipe."
      },
      "outro": "Uma competição recorrente leva suas equipes para a próxima semana e as equilibra de novo."
    },
    "clans": {
      "title": "Montar clã contra clã",
      "intro": "Clã contra clã permite que outros clãs entrem na sua competição, quantos quiserem. Você é o anfitrião, e os outros clãs são parceiros.",
      "steps": [
        "Como admin ou superior no clã anfitrião, defina **Format** como **Clan vs clan**.",
        "Convide os outros clãs pelo endereço deles. Faça isso no formulário de criação, ou depois, na página **Clans** da competição.",
        'O dono ou o admin do clã convidado aceita ou recusa na página **Manage members** ou na lista **Events** dele. Um moderador não pode. Ninguém desse clã entra até que ele aceite.',
        "Ao aceitar, ele escolhe quem disputa: **All members** do seu roster, ou **Selected people** que ele mesmo indicar. Ele pode mudar isso depois, pelo mesmo card.",
      ],
      "body": [
        "O clã parceiro pode acompanhar a classificação no próprio site, em `/c/<slug>/weekly/<id>`. A visualização é somente leitura. Só o anfitrião edita a competição.",
        "Para remover um clã, exclua-o na página **Clans**. Os jogadores dele saem do tabuleiro.",
        "Uma competição recorrente envia convites novos toda semana, então cada clã precisa aceitar de novo.",
        "Recebendo convites indesejados? Escolha **Decline & block this clan** no convite. Os convites seguintes desse clã são recusados silenciosamente, e você pode desbloqueá-lo em **Settings → Blocked clans**.",
      ],
      "note": {
        "tag": "Compartilhe o endereço",
        "body": "O endereço de um clã é o nome curto no endereço web dele. Peça ao admin do outro clã antes de convidá-lo."
      }
    },
    "scoring": {
      "title": "Como pontua",
      "body": [
        "O total de uma equipe ou clã é a soma dos ganhos dos membros. Os ganhos são contados do mesmo jeito que no tabuleiro individual.",
        "Ao lado de cada total você também vê uma **average per player**, para que uma equipe de 8 e uma de 12 ainda possam ser comparadas.",
        "Se dois totais empatarem, quem chegou lá primeiro fica em posição mais alta."
      ]
    },
    "players": {
      "title": "O que os jogadores veem",
      "body": [
        "A página da competição mostra primeiro a classificação das equipes ou clãs. Abra qualquer uma para ver os jogadores. A sua equipe ou clã fica em destaque.",
        "As postagens no Discord no início, na metade e no fim mostram a classificação. Em clã contra clã elas vão para o canal de cada clã, e o seu é marcado com **← you**.",
        "No painel lateral do plugin, você pode ver em que posição sua equipe está.",
        "Não há inscrição. Se o seu clã incluir todos os membros e você estiver no roster, você está dentro. Se ele escolher pessoas, você entra assim que for escolhido.",
        "Não quer participar? Pressione **Opt out** ao lado de **You’re in**, na página da competição, na lista de Events ou no plugin. Você sai do tabuleiro só dessa competição, e pode voltar enquanto ela estiver em andamento.",
      ]
    },
    "faq": {
      "title": "Perguntas",
      "intro": "As que a staff do clã e os jogadores mais perguntam:",
      "rows": [
        { term: "Nossas equipes têm tamanhos diferentes. Isso é injusto?", body: "Não por si só. Os totais decidem o ranking, mas cada equipe também mostra uma média por jogador, para você ver como uma equipe menor está realmente indo." },
        { term: "E as pessoas que entram tarde?", body: "Com a opção de quem entra tarde ligada, elas vão para a menor equipe. Com ela desligada, contam apenas no ranking individual. Você sempre pode movê-las manualmente na página **Teams**." },
        { term: "O outro clã pode editar nossa competição?", body: "Não. Os clãs parceiros veem a classificação somente para leitura. Só o clã anfitrião pode alterar a competição." },
        { term: "Posso ficar de fora de uma competição?", body: "Pode. Pressione **Opt out** na página da competição, na lista de Events ou no plugin. Só essa competição é afetada, e você pode voltar enquanto ela estiver em andamento." },
        { term: "Quantos clãs podem disputar?", body: "Quantos você convidar, até 50 em uma competição. Cada clã vê o próprio lado marcado na classificação e nas postagens do Discord." },
        { term: "Outro clã não para de nos convidar. Dá para impedir?", body: "Dá. Um dono ou admin escolhe **Decline & block this clan** no convite. Os convites seguintes são recusados sem avisá-los. Desbloqueie a qualquer momento em **Settings → Blocked clans**." },
        { term: "Se concordarmos uma vez, ficamos inscritos toda semana?", body: "Não. Uma competição recorrente envia novos convites toda semana, e um dono ou admin precisa aceitar cada um." },
      ]
    }
  },

  clanEvents: {
    metaTitle: 'Eventos do clã e a agenda — Anvil',
    metaDescription: 'Como agendar eventos de clã no Anvil: massas, viagens e encontros, repetições semanais, “I’m going” e inscrições com vagas, perguntas e taxas, posts e lembretes no Discord, pagamentos, pesquisas e a agenda que mostra as lacunas.',
    eyebrow: 'Anvil · para staff do clã',
    title: 'Eventos do clã e a agenda',
    dek: 'Nem tudo é um tabuleiro. Um evento de clã é uma massa, uma noite de raid, uma festa de drops ou um encontro: um horário e um lugar, postados no Discord e com lembrete, com quanta inscrição você quiser, ou nenhuma.',
    facts: [
      {
        strong: 'Uma vez ou toda semana',
        rest: 'com uma data final opcional',
      },
      {
        strong: 'Três formas de entrar',
        rest: 'informação, “I’m going” ou inscrições',
      },
      {
        strong: 'Lembrete',
        rest: '15 minutos antes, e depois no início',
      },
    ],
    footnote:
      'As competições semanais estão em [Skill and Boss of the Week]({weeklyGuide}); taxas e prêmios em [Fees and payouts]({feesGuide}). Os lembretes usam os modelos de mensagem do seu clã, explicados em [Settings, page by page]({settingsGuide}).',
    create: {
      title: 'Agende um',
      intro: 'Abra **Clan events** no menu admin e preencha o formulário:',
      rows: [
        {
          term: 'Nome, horário, duração',
          body: '**Name**, **Starts (your time)** no seu próprio fuso horário, e **Minutes**.',
        },
        {
          term: 'Repetição',
          body: '**Just once** ou **Every week**, com uma data **Until** opcional.',
        },
        {
          term: 'Onde',
          body: '**Where**, **World** e **Host**, mais uma imagem: escolha um boss ou skill, ou envie a sua.',
        },
        {
          term: 'Detalhes',
          body: 'equipamento, requisitos, o que trazer.',
        },
        {
          term: 'Quem vem',
          body: '**Just information** (sem botão, sem contagem), **“I’m going”** (um toque, mostra uma contagem) ou **Sign-ups** (vagas, perguntas e uma taxa).',
        },
        {
          term: 'Discord',
          body: '**Post to** um canal (ou o padrão do clã), **Chat**, **Guide** e **Voice** opcionais para vincular, e se deve mencionar o cargo de membro no anúncio, no lembrete e no início.',
        },
      ],
      outro: 'Aperte **Schedule it**. Pagamentos e uma pesquisa são adicionados depois, na própria página do evento.',
    },
    discord: {
      title: 'O que o Discord vê',
      body: [
        'O anúncio sobe quando você agenda e é editado no lugar sempre que você muda algo, então nunca há uma cópia desatualizada. Um evento que se repete é marcado como **every week**.',
        'Quinze minutos antes, ele posta **Starting in 15 minutes**, e no início **Starting now**. Se você mudar o horário, os lembretes acompanham. Cancelar (**Cancel**) marca o post como **Cancelled**, para que ninguém apareça.',
      ],
    },
    manage: {
      title: 'Inscrições, taxas e pagamentos',
      intro: 'Abra o evento para mudar o que ele usa. Tudo começa desligado:',
      rows: [
        {
          term: 'Inscrições',
          body: 'com **Places** (em branco para sem limite), quando as **Sign-ups close**, e **Sign-up questions**. **You approve each one** faz cada inscrição esperar pela staff.',
        },
        {
          term: 'Botão “I’m going”',
          body: 'desligado, vira só informação: sem botão nem contagem no site, no plugin ou no Discord.',
        },
        {
          term: 'Taxa de entrada',
          body: 'liga as inscrições. Adicione gp seu ao pote em **Added to the pot**.',
        },
        {
          term: 'Pagamentos',
          body: 'o pote são as taxas mais o que você adicionou. Informe **Who** recebe e **For** o quê, e marque cada um como **Paid**. O Anvil avisa se você pagar mais do que o pote.',
        },
        {
          term: 'Pesquisa depois',
          body: 'abre quando o evento termina. Só a staff vê as respostas. Se teve inscrições, só quem se inscreveu é perguntado.',
        },
        {
          term: 'Um evento semanal',
          body: '**Every week is…** **Its own** (inscrições, pote e pesquisa a cada semana) ou **One run** (uma inscrição, pote e pesquisa para a série inteira).',
        },
      ],
    },
    players: {
      title: 'O que os membros veem',
      body: [
        'A página do evento mostra **When**, **Where**, **Host**, **Discord**, **Entry** e **Prizes**, com **Live now** enquanto estiver ativo. Membros apertam **I’m going** ou **Register**, ou **Ask to sign up** quando a staff aprova cada um. Também fica na aba **Clan** do painel lateral do plugin, com os mesmos botões.',
        'Só membros do clã podem dizer que vão ou se inscrever.',
      ],
    },
    calendar: {
      title: 'A agenda',
      body: [
        '**Schedule** coloca tabuleiros, competições semanais e eventos de clã em um só calendário, com um filtro para cada um.',
        'Qualquer intervalo de dois dias ou mais sem nada é marcado como lacuna, com **Fill the gap** para agendar algo ali. Use para manter o clã ocupado entre os grandes eventos, em vez de deixar uma quinzena vazia passar.',
      ],
    },
  },
  challenges: {
    metaTitle: 'Desafios e eventos entre amigos — Anvil',
    metaDescription: 'Desafios um contra um no Anvil (o primeiro a um drop, mais kills ou mais XP em 1 hora, 24 horas ou 7 dias) e eventos entre amigos para Supporters: tabuleiros privados para seus amigos atrás de um único link de convite.',
    eyebrow: 'Anvil · para jogadores',
    title: 'Desafios e eventos entre amigos',
    dek: 'Duas formas de jogar contra pessoas que você conhece sem um evento de clã: um **desafio** é um jogador contra outro, e um **evento entre amigos** é um tabuleiro privado para um grupo, atrás de um link de convite.',
    facts: [
      {
        strong: '1 hora a 7 dias',
        rest: 'por desafio',
      },
      {
        strong: 'Só para se gabar',
        rest: 'sem apostas, sem gp',
      },
      {
        strong: 'Até 50 amigos',
        rest: 'por evento entre amigos, conforme o nível',
      },
    ],
    footnote: 'Os níveis e o que cada um hospeda estão em [Anvil Supporter: níveis e vantagens]({supporterGuide}).',
    start: {
      title: 'Desafie alguém',
      intro: 'Você precisa de um personagem verificado, e a outra pessoa também.',
      steps: [
        'Abra [Challenges](/challenges), ou aperte **Challenge <name>** no perfil de um jogador.',
        'Em **Who**, digite o nome dele, e em **Playing as**, escolha seu próprio personagem. Ele precisa estar verificado.',
        'Escolha a corrida: **First to a drop** (até 5 itens, todos drops de monstros), **Most kills** de um boss, ou **Most XP** em uma skill ou no total.',
        'Escolha o limite de tempo: **1 hour**, **24 hours** ou **7 days**. Marque **OK to show the result publicly** se não se importar em ser visto; só fica público se os dois marcarem.',
      ],
      outro: 'Eles recebem uma notificação e uma mensagem no Discord, e têm 24 horas para **Accept**, **Decline** ou **Decline and block**. O relógio começa quando aceitam.',
    },
    rules: {
      title: 'Como é decidido',
      intro: 'O Anvil resolve sozinho, em até um minuto após o fim.',
      rows: [
        {
          term: 'Kills e XP',
          body: 'as duas linhas iniciais são tiradas quando é aceito; quem ganhar mais até o fim vence, e ganhos iguais são empate. Hiscores e o plugin contam, o que for maior.',
        },
        {
          term: 'O primeiro a um drop',
          body: 'o primeiro de vocês a conseguir um dos itens vence, ali mesmo. Drops só são vistos pelo plugin, então os dois precisam dele rodando. Se ninguém conseguir a tempo: empate.',
        },
        {
          term: 'Cancelar',
          body: 'você pode retirar o seu próprio desafio até ele ser respondido. Depois que estiver rodando, só para se os dois concordarem.',
        },
      ],
    },
    limits: {
      title: 'Limites e como recusar',
      body: [
        'Desafios abertos (aguardando ou rodando, enviados ou recebidos) são limitados pelo nível: **1** grátis, **5** para Supporters, ilimitado para Champions e Patrons. Qualquer um pode iniciar até 20 por dia, e só um de cada vez com a mesma pessoa.',
        'Não quer nenhum? **Turn away all new challenges**, ou bloqueie uma pessoa ao recusar. Quem te desafia vê a mesma recusa de qualquer forma, então não consegue perceber que foi bloqueado.',
        'A página mostra **Your record** (vitórias, derrotas e empates), o que está **Open now** e o **Your limit**.',
      ],
    },
    friends: {
      title: 'Hospede um evento entre amigos',
      body: [
        'Qualquer Supporter, Champion ou Patron pode rodar um tabuleiro privado para amigos em [Host](/host) → **Host for friends** → **New friends event**. É um tabuleiro completo: bingo ou uma corrida de casas, acompanhado pelo plugin, com a mesma configuração do evento de um criador.',
        'Envie o **Invite link**; é a única forma de entrar. Os amigos abrem, entram com o Discord e apertam **Open the event**. Entrar é sempre grátis. Se o link vazar, gere um novo: o antigo para de funcionar e quem já está dentro continua dentro.',
        'Um evento entre amigos nunca aparece em lugar nenhum do Anvil, e não precisa de clã.',
      ],
      table: {
        areaLabel: 'Nível',
        columns: [
          'Jogadores',
          'Rodando ao mesmo tempo',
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
        tag: 'Se o seu nível acabar',
        body: 'Os amigos que já estão dentro continuam. Novos amigos não podem entrar além do seu novo limite, e você não pode iniciar outro até voltar abaixo dele.',
      },
    },
  },
  clanHall: {
    metaTitle: 'Encontrando clãs, eventos e rankings — Anvil',
    metaDescription: 'Como encontrar um clã de OSRS no Clan Hall do Anvil, comparar dois clãs, os rankings semanais de jogadores e clãs, a lista pública de eventos e as páginas de clãs do jogo que não estão no Anvil.',
    eyebrow: 'Anvil · para jogadores e clãs',
    title: 'Encontrando clãs, eventos e rankings',
    dek: 'As páginas públicas do Anvil para dar uma olhada: o **Clan Hall** para achar um clã, a lista de **Events** para achar algo para entrar, e o **Leaderboard** para ver quem mais está ganhando.',
    facts: [
      {
        strong: 'Clan Hall',
        rest: 'só clãs públicos',
      },
      {
        strong: 'Ranking',
        rest: 'esta semana, 30 dias, todo o tempo',
      },
      {
        strong: 'Eventos',
        rest: 'só o que o anfitrião divulgou',
      },
    ],
    footnote: 'Para listar o seu próprio clã, veja [Iniciar um clã]({clanGuide}); clãs impulsionados ficam em destaque, veja [Boosting a clan]({boostsGuide}).',
    hall: {
      title: 'O Clan Hall',
      body: [
        'O [Clan Hall](/clans) lista todos os clãs públicos. Pesquise por nome ou slogan, depois filtre para **Taking members** ou **Open to challenges**. **Most active** (a ordem em que abre) coloca primeiro os clãs cujos membros mais ganharam nesta semana; **Biggest** ordena por número de membros.',
        'Cada card diz se o clã está **Recruiting** e como aceita convidados: **Guests welcome**, **Guests by approval** ou **No guests**. Clãs impulsionados ganham as fileiras em destaque no topo, e criadores têm uma fileira própria.',
      ],
      note: {
        tag: 'Não aparece?',
        body: 'Só aparecem clãs marcados como públicos, e um clã pode desligar a listagem nas suas configurações. Clãs privados nunca aparecem no Clan Hall, no ranking ou nas comparações.',
      },
    },
    compare: {
      title: 'Comparar dois clãs',
      body: [
        '[Compare clans](/compare/clans) coloca quaisquer dois clãs listados lado a lado. Para comparar dois personagens, use [Compare](/compare).',
      ],
    },
    board: {
      title: 'O ranking',
      body: [
        '[Leaderboard](/leaderboard) classifica jogadores e clãs por experiência, horas eficientes e bossing em **This week**, **30 days** ou **All time**. Jogadores podem ser filtrados para contas **Regular**, **Ironman**, **Hardcore**, **Ultimate** ou **Group**.',
        'Clãs são classificados pelo XP que seus membros ganharam. Só aparecem clãs verificados listados no Clan Hall. Os ganhos de um convidado contam para o próprio clã, não para aquele em que ele é convidado.',
      ],
    },
    events: {
      title: 'Encontre um evento para entrar',
      body: [
        '[Events](/events) lista o que está acontecendo e o que vem por aí em todo o Anvil. Filtre por **Live now**, **Open to join** ou **Starting this week**, por formato ou **Solo**, por **Anyone can join** ou **Ask or meet a rule**, e por **Clans** ou **Creators**. **Join** leva você para se inscrever.',
        'Só aparecem eventos cujo anfitrião ativou **List on Anvil**. Eventos só para membros e só por convite nunca aparecem.',
      ],
    },
    ghost: {
      title: 'Clãs do jogo que não estão no Anvil',
      body: [
        'A página de um personagem diz em qual clã do jogo ele está. Se esse clã não estiver no Anvil, o link abre uma página simples listando os jogadores do Anvil que estão nele. Não é a lista daquele clã, e nada ali torna ninguém membro.',
        'Se é o seu clã, **Bring your clan to Anvil** monta um. Quando for um clã público do Anvil, o link vai direto para ele.',
      ],
    },
  },
  guideLibrary: {
    metaTitle: 'Guias do jogo: leitura, propostas e cópias de clã — Anvil',
    metaDescription: 'A biblioteca de guias do Anvil: guias de raids, bosses, skilling e dinheiro no site, no jogo e no Discord. Leitura por nível, propostas de um guia novo ou de uma edição, e como um clã copia e edita os guias da biblioteca.',
    eyebrow: 'Anvil · para jogadores e staff do clã',
    title: 'Guias do jogo',
    dek: 'Além destas páginas de como fazer, o Anvil mantém uma biblioteca de guias do jogo: raids, bosses, skilling e formas de ganhar dinheiro. Qualquer um pode lê-los, qualquer pessoa logada pode sugerir um, e um clã pode manter as próprias cópias.',
    facts: [
      {
        strong: 'Três níveis',
        rest: 'Beginner, Intermediate, Advanced',
      },
      {
        strong: 'Qualquer um pode propor',
        rest: 'a staff revisa todos',
      },
      {
        strong: '/guide',
        rest: 'posta um no Discord',
      },
    ],
    footnote: 'Os comandos de barra estão em [Comandos de barra]({commandsGuide}).',
    read: {
      title: 'Lendo um guia',
      body: [
        'Abra a aba **In-game guides** na página de guias, ou [/guides](/guides) no site do seu clã. A lista de um clã tem os próprios guias mais os da biblioteca que ele ainda não copiou.',
        'Muitos guias têm uma chave de nível no topo: **Beginner**, **Intermediate** e **Advanced**. As partes para outros níveis se recolhem, então um iniciante e um speed-runner leem a mesma página.',
        'No Discord, `/guide` e o início de um nome postam o card de um guia com um link para a página completa.',
      ],
    },
    propose: {
      title: 'Sugira um guia ou uma edição',
      body: [
        'Logado, abra [Propose a guide](/guides/propose) para escrever um novo, ou sugerir uma edição de um guia existente da biblioteca. Diga ao revisor o que mudou e por quê; você pode mostrar suas mudanças em relação ao guia atual antes de enviar.',
        'Aperte **Send for review**. [My guide proposals](/guides/proposals) mostra cada uma como **pending**, **approved**, **rejected** ou **withdrawn**, com a nota do revisor quando houver resposta. Enquanto estiver pendente, você pode editar ou **Withdraw**. Você pode ter 5 aguardando por vez.',
        'Nada vai ao ar até os editores de guias do Anvil aprovarem. Uma edição aprovada também atualiza toda cópia de clã que não tenha sido alterada.',
      ],
    },
    clan: {
      title: 'Os guias do seu clã',
      intro: 'Admins, e moderadores autorizados a escrever guias, os gerenciam em **Guides** no menu admin.',
      rows: [
        {
          term: 'Mostrar guias da biblioteca no nosso site',
          body: 'ligado: guias da biblioteca que você não copiou também aparecem na sua página de Guias, sempre atualizados.',
        },
        {
          term: 'Copiar para os nossos guias',
          body: 'cria uma cópia do clã. Ela **follows library** até você editá-la, recebendo cada mudança da biblioteca.',
        },
        {
          term: 'Editando uma cópia',
          body: 'a torna **customised**, do próprio clã. Quando o guia da biblioteca mudar depois, ela mostra **update available**: pegue a nova versão ou mantenha a sua.',
        },
        {
          term: 'Novo guia',
          body: 'escreve um que só o seu clã tem, como as regras de raid do seu clã ou um guia de massa.',
        },
      ],
      note: {
        tag: 'Postando',
        body: 'Guias podem ser postados em um canal do Discord, e esses posts são editados no lugar quando o guia muda.',
      },
    },
  },
  luckRecords: {
    metaTitle: 'Chances de drop, sorte e recordes — Anvil',
    metaDescription:
      'O que a linha de chance em um tile de drop significa, como a Anvil calcula a sorte (spooned, dry ou on rate), o que são horas eficientes e onde ficam guardados seus melhores dia, semana, mês e ano.',
    eyebrow: 'Anvil · para jogadores',
    title: 'Chances de drop, sorte e recordes',
    dek:
      'A Anvil pode dizer quão rara é uma drop, quanto tempo ela costuma levar e quão sortudo você tem sido. Ela também pode guardar seus melhores dias. Esta página explica os números.',
    facts: [
      {
        strong: 'Taxas',
        rest: 'vêm da OSRS Wiki',
      },
      {
        strong: 'Sorte',
        rest: 'abates esperados contra os seus abates reais',
      },
      {
        strong: 'Recordes',
        rest: 'incluem o histórico desde que a Anvil começou a acompanhar você',
      },
    ],
    footnote:
      'Suas páginas próprias estão em [Your profile, Wrapped and Compare]({profileGuide}). As chaves estão em [Settings, page by page]({settingsGuide}).',
    odds: {
      title: 'As chances em um tile de drop',
      intro:
        'Abra um tile de drop e você verá até oito linhas, uma por item com chances conhecidas. Uma linha fica assim:',
      body: [
        '`Item: 1 in 512 from Boss · ~512 kills ≈ 9.4 h at 55/h`',
        'Se o item puder ser rolado mais de uma vez por abate, também aparece **(×2 rolls)**. Se a Anvil não souber a velocidade com que as pessoas matam aquele boss, a parte das horas é omitida.',
      ],
      rows: [
        {
          term: '1 em N',
          body: 'a chance da drop em um abate, a partir da fonte mais rápida para obtê-la.',
        },
        {
          term: 'Abates esperados',
          body: 'o número médio de abates necessários. É calculado a partir das chances e do número de rolls.',
        },
        {
          term: 'Horas',
          body:
            'abates esperados divididos pelo número de abates por hora que as pessoas costumam conseguir. É um guia, não uma promessa.',
        },
      ],
      note: {
        tag: 'Média, não um limite',
        body:
          'Metade dos jogadores consegue antes dos abates esperados, e alguns precisam de muito mais. Use para julgar o tamanho de um tile, não para prever quando ele vai cair.',
      },
    },
    luck: {
      title: 'Sorte: spooned, dry ou on rate',
      body: [
        'A sorte compara os abates que você fez com os abates que deveriam ser necessários. Se você conseguiu a drop em menos abates do que o esperado, está **spooned**. Se fez muitos abates e ainda não tem nada, está **dry**. No meio-termo, está **on rate**.',
        'A Anvil marca você como **dry** ou **spooned** apenas quando é incomum: cerca de uma chance em vinte ou mais rara. Mostra quantos você tem contra quantos eram esperados, e quanto você está à frente ou devendo.',
        'A aba **Luck** na página Members lista as pessoas mais secas e mais sortudas do seu clã. As publicações do plugin para drops raros também podem trazer uma linha de sorte, como uma porcentagem de topo ou quantos jogadores já teriam conseguido até agora.',
      ],
    },
    source: {
      title: 'De onde vêm os números',
      body: [
        'As taxas de drop vêm da OSRS Wiki e são atualizadas todo dia. As taxas de abate usadas nas horas vêm dos guias de dinheiro da Wiki. Quando uma taxa é uma estimativa cuidadosa, a Anvil a trata como tal.',
        'Se uma taxa parecer errada, a Wiki é o lugar para corrigi-la. A Anvil capta a mudança.',
      ],
    },
    records: {
      title: 'Recordes e horas eficientes',
      body: [
        'A Anvil guarda seu melhor **day**, **week**, **month** e **year** de XP de skill, abates de boss e horas eficientes. Os dias são em UTC e as semanas começam na segunda-feira.',
        'Os recordes voltam até o momento em que a Anvil começou a acompanhar sua conta: na primeira vez que você os abre, a Anvil os preenche com seu histórico diário e depois os mantém atualizados. Um recorde só muda quando você supera seu antigo melhor.',
        'Você vê os seus na página do seu personagem, em **Records**. Os detentores de recordes do seu clã estão em **Members → Records**.',
        '**Efficient hours played** é quanto tempo seus ganhos levariam com bons métodos de treino, para que uma skill rápida e uma lenta possam ser comparadas. **Efficient hours bossed** faz o mesmo para abates. As taxas vêm da OSRS Wiki, e contas ironman usam taxas próprias.',
      ],
    },
  },

  clips: {
    metaTitle: 'Clipes com OBS — Anvil',
    metaDescription: 'Configure os clipes do Anvil: servidor WebSocket e replay buffer do OBS, as configurações do RuneLite, jogar em mais de um cliente com o Source Record, instalar o Source Record no Windows, macOS e Linux, e o que cada aviso significa.',
    eyebrow: 'Para jogadores',
    title: 'Clipes com OBS',
    dek: 'Os clipes vêm do Anvil Reel, um segundo plugin do RuneLite. Quando um dos momentos que você escolheu acontece, ele salva os últimos segundos do OBS e publica o vídeo no Discord. Esta página configura isso, em um cliente ou em vários.',
    facts: [
      {
        strong: 'Anvil Reel',
        rest: 'do Plugin Hub, conectado pelo painel lateral dele',
      },
      {
        strong: 'OBS 28 ou mais recente',
        rest: 'já tem tudo embutido',
      },
      {
        strong: 'Source Record',
        rest: 'só se você joga em mais de um cliente',
      },
      {
        strong: 'Publicações',
        rest: 'no canal de clipes do seu clã ou no seu próprio webhook',
      },
    ],
    footnote: 'A instalação do próprio plugin está no [guia de configuração do jogador]({pluginGuide}). Suas outras opções de publicação estão em [Configurações, página por página]({settingsGuide}).',
    what: {
      title: 'O que é um clipe',
      body: [
        'O OBS pode manter os últimos segundos do que grava no **Replay Buffer**. Quando um dos momentos que você escolheu acontece (um pet, um drop notável, um nível e assim por diante), ou você aperta sua tecla de clipe, o Anvil Reel manda o OBS salvar esse buffer. Depois, o Anvil publica o vídeo no canal de clipes do seu clã ou no seu próprio webhook.',
        '**Instale o Anvil Reel.** No RuneLite, abra o Plugin Hub, procure por **Anvil Reel** e aperte **Install**. Aperte **Sign in with Discord** no painel lateral dele. Conectado, ele usa todas as configurações de clipes das suas configurações do Anvil, então não há nada para colar. Ele também grava suas sessões e raids e transmite ao vivo no Anvil, o que é leve para a sua conexão e não precisa do OBS.',
        '**Sem entrar na conta**, o Anvil Reel faz apenas clipes do OBS: cole um webhook do Discord nas configurações **Without signing in** e marque os momentos que quer clipar. Ele salva o clipe e o publica nesse webhook por conta própria. Um clipe grande demais para o Discord é publicado sem o vídeo, com um aviso para reduzir o bitrate do OBS. Gravação e ao vivo exigem entrar na conta.',
        'Ative em [Settings → Posts & alerts → Clips](/settings/posts#posts-clips) e marque os momentos que quiser. Com **Share my clips with my clan** ativado, os clipes vão para o canal de clipes do seu clã quando ele tem um. Caso contrário, vão para os seus webhooks que aceitam clipes. Sem nenhum dos dois, são salvos em **Your clips** no seu perfil do Anvil.',
      ],
    },
    obs: {
      title: 'Configurar o OBS',
      intro: 'Você precisa do OBS Studio 28 ou mais recente, no mesmo computador do RuneLite. O servidor WebSocket com o qual o Anvil conversa já vem embutido.',
      steps: [
        'No OBS, abra **Tools → WebSocket Server Settings**. Marque **Enable WebSocket server**. Deixe **Server Port** em **4455**, marque **Enable Authentication** e defina uma senha. Clique em **OK**.',
        'No RuneLite, abra as configurações do plugin Anvil Reel e a seção **OBS**. Coloque a mesma porta e senha em **OBS port** e **OBS password**. **OBS host** é `localhost`, ou o endereço de rede deste próprio computador. Não dá para usar o OBS em outro computador, porque o plugin precisa ler o arquivo do clipe salvo.',
        'De volta ao OBS, abra **Settings → Output** e marque **Enable Replay Buffer** (no modo Avançado ele tem sua própria aba **Replay Buffer**). 30 segundos é um bom valor para **Maximum Replay Time**. Clique em **OK**.',
        'Confirme que a sua cena mostra o jogo, por exemplo uma **Window Capture** ou **Game Capture** do RuneLite.',
      ],
      outro: 'Pronto. Quando o Anvil se conecta ao OBS, ele inicia o buffer de repetição para você. Quer clipar manualmente também? Configure o **Clip hotkey** na seção **Hotkeys** do Anvil Reel. Ele clipa os últimos segundos sempre que Clips estiver ativado nas suas configurações.',
    },
    clients: {
      title: 'Jogar em mais de um cliente',
      body: [
        'O OBS grava uma imagem só. Se você joga com dois clientes, um clipe de um deles pode mostrar o outro.',
        'A solução é o **Source Record**, um plugin gratuito do OBS feito por Exeldro ([como instalar](#install)). Instale e ative **I play on more than one client** nas mesmas configurações de Clips. O Anvil adiciona um filtro **Anvil clips** do Source Record à captura de cada janela do RuneLite, com o replay buffer ligado e a gravação desligada, para que cada cliente clipe a própria janela.',
      ],
      rows: [
        {
          term: 'Uma captura por cliente',
          body: 'cada cliente precisa do seu próprio **Window Capture** no OBS, apontado para a sua própria janela.',
        },
        {
          term: 'O título da janela',
          body: 'cada janela precisa mostrar **RuneLite - seu nome** no título, que é o que o RuneLite faz por padrão. É assim que o Anvil encontra a captura certa.',
        },
        {
          term: 'No Windows',
          body: 'o Anvil adiciona as capturas para você. Se o OBS não tiver uma captura da janela de um cliente, o Anvil cria uma cena chamada **Anvil captures** com um **Window Capture** chamado **Anvil seu nome** para aquele cliente. Você nunca precisa exibir essa cena.',
        },
        {
          term: 'No Linux e no macOS',
          body: 'adicione as capturas você mesmo, do mesmo jeito: crie uma cena para a qual você nunca troca e coloque nela um **Window Capture** por cliente. O Source Record continua gravando todas, mesmo que essa cena não esteja ao vivo, então o layout da sua transmissão continua igual.',
        },
        {
          term: 'Onde os cortes são salvos',
          body: 'os cortes de cada cliente vão para `.runelite/plugin-data/anvil-reel/clips/<nome do personagem>/` na sua pasta de usuário: `C:\\Users\\<você>\\.runelite\\…` no Windows, `/Users/<você>/.runelite/…` no macOS e `/home/<você>/.runelite/…` no Linux. O Anvil define isso no filtro **Anvil clips** toda vez que se conecta, então funciona em qualquer computador. Cortes com mais de 7 dias são apagados dali automaticamente. Com um só cliente, os cortes vão para a própria pasta de gravação do OBS.',
        },
        {
          term: 'Sem o Source Record',
          body: 'um cliente só gera cortes enquanto a sua janela estiver na tela do OBS.',
        },
      ],
    },
    install: {
      title: 'Instalar o Source Record',
      intro: 'Baixe na [página do Source Record no fórum do OBS](https://obsproject.com/forum/resources/source-record.1285/) ou nas [releases no GitHub](https://github.com/exeldro/obs-source-record/releases). Feche o OBS primeiro e depois escolha o arquivo para o seu sistema.',
      rows: [
        {
          term: 'Windows',
          body: 'execute **source-record-…-windows-installer.exe** e siga o passo a passo. Ou descompacte **source-record-…-windows.zip** e copie as pastas para a sua pasta do OBS, geralmente `C:\\Program Files\\obs-studio\\`, mesclando com o que já está lá. Se o OBS disser que o plugin não carregou, instale o Microsoft Visual C++ Redistributable mais recente.',
        },
        {
          term: 'macOS',
          body: 'abra o **.pkg** e siga o passo a passo. O **macos-universal** funciona em qualquer Mac. Também existem as versões **macos-arm64** (Apple Silicon) e **macos-x86_64** (Intel).',
        },
        {
          term: 'Linux',
          body: 'extraia **source-record-…-ubuntu-22.04.tar.gz** em `~/.config/obs-studio/plugins/` (crie a pasta se ela não existir). No fim, você deve ter `~/.config/obs-studio/plugins/source-record/bin/64bit/source-record.so`. Não precisa de sudo.',
        },
        {
          term: 'Linux, OBS como Flatpak',
          body: 'o Source Record está no Flathub como complemento do OBS. Execute `flatpak install flathub com.obsproject.Studio.Plugin.SourceRecord`.',
        },
      ],
      outro: 'Depois, abra o OBS de novo. Clique com o botão direito em qualquer fonte, abra **Filters** e pressione **+**: o **Source Record** está na lista.',
      note: {
        tag: 'Combine com a versão do OBS',
        body: 'Cada atualização do Source Record é feita para uma faixa de versões do OBS, e a página do fórum informa quais. Mantenha os dois atualizados. Se o OBS não abrir depois que você instalar, ou o **Source Record** não aparecer na lista, a versão não combina com o seu OBS.',
      },
    },
    trouble: {
      title: 'Quando o plugin avisa',
      intro: 'Quando os clipes não conseguem funcionar, o plugin mostra uma linha curta no jogo. Veja o que cada uma significa.',
      rows: [
        {
          term: 'Anvil clips: set the OBS host in RuneLite (Anvil Reel, OBS)',
          body: '**OBS host** está vazio nas configurações **OBS** do Anvil Reel. Coloque ali `localhost` ou o endereço de rede deste próprio computador.',
        },
        {
          term: 'Anvil clips: OBS isn\'t reachable',
          body: 'O OBS não está rodando, o servidor WebSocket dele está desligado ou a porta nas configurações **OBS** do Anvil Reel não confere. Verifique **Tools → WebSocket Server Settings** no OBS.',
        },
        {
          term: 'Anvil clips: OBS replay buffer is off',
          body: 'o replay buffer não está rodando. Clique em **Start Replay Buffer** em **Controls** no OBS. O Anvil o inicia quando se conecta, mas se você parar manualmente, ele continua parado.',
        },
        {
          term: 'Anvil clips: turn on Replay Buffer in OBS (Settings, Output)',
          body: 'o Anvil tentou iniciar o replay buffer e o OBS recusou porque ele não está ativado. Marque **Enable Replay Buffer** em **Settings → Output**.',
        },
        {
          term: 'Anvil clips: OBS refused the password',
          body: 'a senha no RuneLite não é a que o OBS tem. **Show Connect Info** nas configurações de WebSocket do OBS mostra a senha, então copie dali.',
        },
        {
          term: 'Anvil clips: OBS has a password, put it in RuneLite (Anvil Reel, OBS)',
          body: 'O servidor WebSocket do OBS precisa de uma senha, e **OBS password** no RuneLite está vazio. No OBS, abra **Tools → WebSocket Server Settings**, clique em **Show Connect Info** e copie a senha para o RuneLite.',
        },
        {
          term: 'Anvil clips: install Source Record in OBS for per-client clips',
          body: '**I play on more than one client** está ativado, mas o OBS não tem o Source Record. [Instale](#install) e reinicie o OBS, ou desative a opção.',
        },
      ],
      note: {
        tag: 'Clipes grandes',
        body: 'O Discord aceita arquivos de até 10 MB. Um clipe maior é cortado no momento e reduzido automaticamente antes de ser publicado.',
      },
    },
  },
};

export default ptBr;
