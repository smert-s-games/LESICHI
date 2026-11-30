(function () {
  "use strict";

  const { sections, clips: originalClips } = globalThis.LesichiLevelTest;
  const [reading, listening] = sections.map(section => section.questions);
  const levels = ["A1", "A2", "B1", "B2", "C1", "C2"];

  function question(prompt, options, correct, explanation) {
    return { prompt, options, correct, explanation };
  }

  function written(type, prompt, options, correct, explanation, context) {
    return { ...question(prompt, options, correct, explanation), type, context };
  }

  const readingTiers = [
    [
      ...reading.slice(0, 3),
      written("Грамматика", "___ she like tea?", ["Do", "Is", "Does", "Are"], 2,
        "Перед she в вопросе о привычках ставим does. Основной глагол остаётся в форме like."),
      written("Словарь", "I’m hungry. Can I have a ___?", ["sandwich", "chair", "ticket", "coat"], 0,
        "Hungry значит «голодный». Из вариантов подойдёт еда — sandwich."),
      written("Чтение", "When can you visit the shop?", ["On Sunday afternoon", "At ten on Monday", "At eight on Monday", "At seven on Friday"], 1,
        "В будни магазин открыт с девяти до шести. Понедельник в десять подходит.",
        "Shop hours: Monday to Friday, 9 a.m. to 6 p.m. Closed at weekends."),
      written("Грамматика", "This is Mia. ___ bag is blue.", ["His", "She", "Her", "Their"], 2,
        "Her перед существительным показывает, что сумка принадлежит Мие."),
      written("Словарь", "I put my shoes on my ___.", ["hands", "head", "arms", "feet"], 3,
        "Shoes надевают на feet — ступни."),
      written("Грамматика", "There ___ two chairs in the kitchen.", ["is", "are", "be", "am"], 1,
        "С двумя предметами употребляем there are."),
      written("Чтение", "Where is the key?", ["On the table", "Under the chair", "In the kitchen bag", "By the front door"], 0,
        "В записке прямо сказано The key is on the table.",
        "Hi, Jo. I’m at work. The key is on the table. The door is closed. — Lena"),
      written("Грамматика", "Leo ___ breakfast at seven every day.", ["have", "haves", "has", "having"], 2,
        "Для he в Present Simple нужна форма has."),
      written("Словарь", "Where do you buy a train ticket?", ["At the cinema", "At the station", "At the library", "At the bank"], 1,
        "Station — станция или вокзал, где покупают билет на поезд.")
    ],
    [
      reading[3], reading[6],
      written("Грамматика", "We need ___ milk for the cake.", ["many", "any", "a few", "some"], 3,
        "В утвердительном предложении с неисчисляемым milk здесь подходит some."),
      written("Словарь", "The bus is full. Let’s wait for the ___.", ["next one", "first one", "other day", "last stop"], 0,
        "Next one в этой ситуации означает следующий автобус."),
      written("Грамматика", "My room is ___ than yours.", ["small", "smaller", "the smallest", "more small"], 1,
        "Than вводит сравнение. Для small сравнительная форма — smaller."),
      written("Чтение", "What should you do when you arrive after eight?", ["Call the café", "Use the front door", "Ring the bell by the side door", "Wait until the next morning"], 2,
        "После восьми нужно позвонить в звонок рядом с боковой дверью.",
        "The front door is open until 8 p.m. If you arrive later, ring the bell by the side door. Someone will let you in."),
      written("Грамматика", "Look at those clouds! It’s ___ rain.", ["going to", "go to", "will to", "raining to"], 0,
        "Be going to подходит для прогноза по тому, что видно сейчас."),
      written("Словарь", "Can you ___ me when the food is ready?", ["look", "call", "watch", "hear"], 1,
        "Call me — «позвони мне». Остальные глаголы не передают просьбу связаться."),
      written("Чтение", "Which course can Tom still join?", ["The Monday course", "Both courses", "Neither course", "The Thursday course"], 3,
        "Группа понедельника заполнена, а на четверг есть место.",
        "Tom is free on Mondays and Thursdays. The Monday conversation class is full. The Thursday class has two places left."),
      written("Грамматика", "I ___ to music when you called me.", ["listened", "am listening", "was listening", "will listen"], 2,
        "Was listening описывает действие, которое уже шло в момент звонка.")
    ],
    [
      reading[4], reading[5],
      written("Грамматика", "If the train is late, we ___ you a message.", ["send", "would send", "will send", "sent"], 2,
        "В условии о реальном будущем используем Present Simple после if и will в главной части."),
      written("Чтение", "What do volunteers need to arrange themselves?", ["An induction session", "Getting to the centre", "The gloves", "A fixed weekly timetable"], 1,
        "Центр выдаёт перчатки и проводит вводное занятие. Дорогу нужно организовать самим.",
        "Volunteers can choose one morning a month. The centre provides gloves and a short induction. There’s no bus stop nearby, so arrange your own transport."),
      written("Словарь", "We’ll have to put off the picnic until next week.", ["Cancel it for good", "Move it to a later date", "Start it earlier", "Invite fewer people"], 1,
        "Put off означает «отложить». Новая дата может быть на следующей неделе."),
      written("Грамматика", "I didn’t expect ___ so many people at the first meeting.", ["see", "that see", "seeing", "to see"], 3,
        "В этой конструкции после expect ставим инфинитив с to."),
      written("Чтение", "What has changed about the payment?", ["The payment is due sooner.", "Jo must pay the full fee again.", "Part of the money will cover the next trip.", "The next trip has no fee."], 2,
        "Организатор переносит уже внесённый задаток на следующую поездку.",
        "We’ve moved your booking to June at your request. The deposit you paid in April will still count towards the price, so please pay the rest by Friday."),
      written("Грамматика", "This cake tastes great. Did you make it ___?", ["yourself", "you", "yours", "your"], 0,
        "Yourself подчёркивает, что человек приготовил торт сам.")
    ],
    [
      ...reading.slice(7, 10),
      written("Грамматика", "I’d rather you ___ the invitation until we’ve chosen a date.", ["don’t send", "not send", "didn’t send", "hadn’t sent"], 2,
        "После I’d rather you форма прошедшего времени выражает пожелание о настоящем или будущем."),
      written("Чтение", "What is the author asking the reader to distinguish?", ["Popularity and actual impact", "Costs and revenue", "Small events and large ones", "Online comments and private emails"], 0,
        "Заполняемость показывает спрос. Из неё нельзя автоматически вывести, что формат принёс пользу.",
        "A packed workshop is good news, though attendance alone says little about what people took away. Before we repeat the format, I’d like to know whether anyone used the techniques afterwards."),
      written("Словарь", "Her first suggestion met with a lukewarm response.", ["It was warmly endorsed.", "People were only mildly interested.", "People were openly angry.", "It was approved without discussion."], 1,
        "Lukewarm response — сдержанная реакция, в которой мало интереса или энтузиазма.")
    ],
    [
      written("Чтение", "Why does the writer call the silence ‘convenient’?",
        ["It gave staff a welcome break.", "It supported a conclusion the managers already wanted to reach.", "It proved that written feedback works.", "It showed that the complaints had been resolved."], 1,
        "Руководителям было выгодно трактовать отсутствие жалоб как одобрение. Автор подрывает эту трактовку, напоминая о неудобном способе оставить отзыв.",
        "The managers took the lack of complaints as proof that the new rota had settled in. A convenient silence, given that staff could only raise an objection by requesting a meeting with the person who had written it."),
      written("Словарь", "The statement stops short of an apology. What does this imply?",
        ["It offers a full apology in indirect language.", "It prevents someone else from apologising.", "It neither addresses nor refers to the issue.", "It approaches an apology without actually making one."], 3,
        "Stop short of означает «приблизиться к действию, но так и не совершить его»."),
      written("Грамматика", "Only after the trial ended ___ why the figures looked so encouraging.",
        ["we understood", "we had understood", "did we understand", "we did understand"], 2,
        "Когда ограничительное Only after вынесено вперёд, в главной части нужна инверсия did we understand."),
      written("Чтение", "What is the author’s position on the new measure?",
        ["It should be kept while its effects are examined more carefully.", "Its apparent benefits justify making it permanent now.", "Its value depends solely on reducing costs.", "It has already been shown to make matters worse."], 0,
        "Автор допускает реальную пользу и предлагает продолжать временно, одновременно проверяя альтернативное объяснение.",
        "It would be premature to scrap the measure on the grounds that its benefits might be overstated. It would be equally rash to make it permanent. Keep it in place for one more cycle and ask whether the same gains appear where the original bottleneck has already been removed.")
    ],
    [
      written("Чтение", "What is the main effect of the phrase ‘generous reading’?",
        ["It endorses the committee’s explanation as the most charitable and most likely.", "It grants the committee a plausible defence while implying the defence is hard to sustain.", "It accuses the committee of inventing facts to conceal the budget cut.", "It suggests that the committee’s mistake was primarily a failure of tone."], 1,
        "Фраза допускает доброжелательное объяснение. Продолжение иронично ослабляет его: ссылаясь на сложность решения, комитет выборочно игнорировал одно из последствий.",
        "A generous reading of the committee’s report is that it mistook a difficult choice for a straightforward one. Generosity, however, has its limits. The report invokes the complexity of the decision on every page except the one on which it counts the people who will bear the cost."),
      written("Чтение", "Which interpretation best captures the writer’s final qualification?",
        ["People should keep formal records of all disputes.", "The rule is sound as long as exceptions remain infrequent.", "The rule may look fair because the evidence excludes people who cannot challenge it.", "Written objections generally make existing rules fairer."], 2,
        "Отсутствие зафиксированных возражений выдаётся за согласие. Автор указывает, что данные исключают людей, которым сам порядок мешает возразить.",
        "The policy treats any unchallenged decision as evidence that the rule is working. There is a quiet sleight of hand in that inference. It would make sense if everyone affected had the same opportunity to object. But the rule is most visible to those who can contest it and most binding on those who cannot. What looks like consent may simply be the footprint of a procedure that records only certain voices.")
    ]
  ];

  function recording(id, label, lines, questions) {
    return { id, label, lines, questions };
  }

  function original(id, offset) {
    return { id, ...originalClips[id], questions: listening.slice(offset, offset + 2) };
  }

  const listeningTiers = [
    [
      original("club-room", 0), original("cafe-order", 2),
      recording("home-call", "Звонок домой", [
        ["Nina", "Hi, Ben. I'm at the supermarket. We have eggs, but we need bread. I'll be home at seven."]
      ], [
        question("What does Nina need to buy?", ["Eggs", "Bread", "Milk", "Rice"], 1, "Дома есть яйца, но нужно купить хлеб."),
        question("When will Nina get home?", ["At five", "At six", "At seven", "At eight"], 2, "Нина говорит I'll be home at seven.")
      ]),
      recording("lost-phone", "Телефон", [
        ["Sam", "Where's your phone? Is it in your bag?"],
        ["Nina", "No, it's on the desk. My book is in the bag."]
      ], [
        question("Where is Nina’s phone?", ["On the desk", "In her bag", "On the chair", "In the car"], 0, "Телефон лежит на столе — on the desk."),
        question("What’s in the bag?", ["A phone", "A key", "A wallet", "A book"], 3, "Нина говорит My book is in the bag.")
      ]),
      recording("day-ticket", "Билет на выставку", [
        ["Nina", "One ticket for the afternoon exhibition, please."],
        ["Sam", "That's five pounds. It starts at two."]
      ], [
        question("How much is the ticket?", ["Two pounds", "Five pounds", "Ten pounds", "Fifteen pounds"], 1, "Билет стоит пять фунтов."),
        question("What time does the exhibition start?", ["At two", "At three", "At five", "At ten"], 0, "Сэм говорит It starts at two.")
      ]),
      recording("kitchen-note", "Записка на кухне", [
        ["Sam", "The soup is in the fridge. There's some bread on the table. Please close the window when you leave."]
      ], [
        question("Where is the soup?", ["On the table", "By the window", "In the fridge", "On the stove"], 2, "Суп в холодильнике — in the fridge."),
        question("What does Sam ask the listener to do?", ["Buy more bread", "Warm the soup", "Open the window", "Close the window"], 3, "Перед уходом Сэм просит закрыть окно.")
      ])
    ],
    [
      original("tram-plan", 4),
      recording("cinema-swap", "Билеты в кино", [
        ["Sam", "The film we wanted is sold out at six. We can get seats for the eight o'clock show."],
        ["Nina", "Eight is fine. Let's eat near the cinema at seven and walk there together."]
      ], [
        question("When will they see the film?", ["At six", "At seven", "At half past seven", "At eight"], 3, "На шесть билетов нет, поэтому они выбирают сеанс в восемь."),
        question("What will they do before the film?", ["Have a meal", "Go home", "Buy another ticket", "Meet at the station"], 0, "Нина предлагает поесть рядом с кинотеатром.")
      ]),
      recording("weather-ride", "Планы на прогулку", [
        ["Nina", "It's still raining this morning, so the bike ride will start at two instead of ten. Meet at the park gate, as planned. Bring a jacket because it may be windy."]
      ], [
        question("What has changed?", ["The route", "The starting time", "The meeting place", "The day of the ride"], 1, "Велопрогулку перенесли с десяти на два. Место встречи прежнее."),
        question("What should people bring?", ["A jacket", "An extra bike", "Some lunch", "A map"], 0, "Нина просит взять куртку, потому что может быть ветрено.")
      ]),
      recording("book-returns", "Библиотека", [
        ["Sam", "Can I bring these books back on Sunday?"],
        ["Nina", "We're closed then. The return box outside is open. If you want to borrow something else, come on Monday."],
        ["Sam", "I'll use the box this weekend and come in next week."]
      ], [
        question("Where will Sam leave the books?", ["At the front desk", "At home", "In the return box", "At another library"], 2, "Сэм оставит книги в уличном ящике для возврата."),
        question("Why would Sam need to come back on Monday?", ["To borrow more books", "To pay for the box", "To find the lost books", "To open the library"], 0, "Чтобы взять новые книги, нужно прийти после открытия в понедельник.")
      ]),
      recording("birthday-plan", "День рождения", [
        ["Nina", "I booked a table for six people at the café. Ella can't come, but she asked if we could send her a photo of the cake."],
        ["Sam", "Of course. Let's take it before we cut the cake."]
      ], [
        question("Why won’t Ella be at the café?", ["She dislikes the cake.", "She can’t come.", "She forgot the date.", "She is bringing the photo."], 1, "Нина сообщает, что Элла не сможет прийти."),
        question("When will they take the photo?", ["Tomorrow", "After leaving the café", "After eating the cake", "Before cutting the cake"], 3, "Сэм предлагает сфотографировать торт до того, как его разрежут.")
      ])
    ],
    [
      original("library-slot", 6),
      recording("guest-switch", "Гость клуба", [
        ["Sam", "Our guest won't make it to the club tonight. She could join online next week, but we already promised members a discussion this evening."],
        ["Nina", "Let's keep tonight's meeting and use those questions about travel we prepared. We can save the guest interview for next week."]
      ], [
        question("Why do they still want to meet tonight?", ["The travel guest has arrived.", "They have already promised members a discussion.", "It is too late to make an online booking.", "The club will be closed next week."], 1, "Участникам уже пообещали обсуждение сегодня вечером."),
        question("What will they do with the travel questions?", ["Give them to the guest next week", "Replace them with a written test", "Use them for tonight’s discussion", "Send them to members after the interview"], 2, "Нина предлагает провести сегодняшнюю встречу по заготовленным вопросам о путешествиях.")
      ]),
      recording("market-route", "Прогулка по городу", [
        ["Nina", "The street market gets crowded after lunch. The museum café is closed this month, though, so the market is our best chance to eat."],
        ["Sam", "Then let's go to the market first and visit the museum in the afternoon. We can book museum tickets on our phones while we eat."]
      ], [
        question("Why is the market a good place to go first?", ["They can get food before it gets crowded.", "The museum tickets are sold there.", "It closes in the morning.", "The museum cannot take bookings today."], 0, "В музее кафе закрыто, а днём на рынке обычно многолюдно. Поэтому лучше поесть на рынке раньше."),
        question("How will they book the museum tickets?", ["By calling the museum from home", "At the museum entrance", "Through the market organiser", "On their phones during lunch"], 3, "Сэм предлагает купить билеты с телефона, пока они едят.")
      ]),
      recording("swap-shift", "Обмен дежурствами", [
        ["Sam", "Would you mind taking my Saturday shift at the club? I could do your Sunday one in return."],
        ["Nina", "Sunday isn't a problem. It's the Saturday morning slot I can't do. If you can start it and I take over at noon, we might be able to make it work."],
        ["Sam", "That gives me enough time to catch my train. Thanks."]
      ], [
        question("What makes the original swap difficult for Nina?", ["She cannot work on Sunday.", "She cannot do Saturday morning.", "She does not know the club.", "She needs to catch a train."], 1, "Нина может работать в воскресенье. Ей не подходит утро субботы."),
        question("What is their solution for Saturday?", ["Cancel the shift", "Ask a third person to cover it", "Have Sam start and Nina take over at noon", "Let Nina work the whole shift"], 2, "Сэм начнёт дежурство, а Нина сменит его в полдень.")
      ])
    ],
    [
      original("club-news", 8),
      recording("quiet-voices", "Обсуждение формата встреч", [
        ["Sam", "People seem to like the open discussions. We ran over time again because nobody wanted to stop."],
        ["Nina", "A few people didn't, anyway. I was keeping an eye on who actually spoke. Several newcomers hardly got a word in. I'd keep the open discussion, but I'd give pairs five minutes to talk first."],
        ["Sam", "So the ideas that reach the whole group won't always come from the quickest speakers. All right, let's try it."]
      ], [
        question("What is Nina challenging about Sam’s interpretation?", ["Whether the meeting ran over time", "Whether the enthusiasm represented the whole group", "Whether any newcomers attended", "Whether paired work would take longer"], 1, "Она уточняет, что интерес нескольких активных людей ещё не означает участие всей группы."),
        question("What is the intended effect of paired discussion?", ["To shorten every contribution", "To let newcomers skip the discussion", "To give more people time to form and share an idea", "To make the most confident people lead"], 2, "Работа в парах даст время подумать и высказаться тем, кто медленнее вступает в общий разговор.")
      ]),
      recording("trial-rooms", "Пробный запуск", [
        ["Sam", "The new evening rooms filled up in a day. I'd say we've solved the problem with attendance."],
        ["Nina", "It's encouraging, but most bookings came from people who already attend on Thursdays. Let's see whether overall attendance grows or whether we just moved the same people to a different day."],
        ["Sam", "Right. I'll compare the number of different people over the month, not just how many seats are taken on Tuesdays."]
      ], [
        question("Why is Nina cautious about the initial result?", ["The rooms are too small.", "The booking system shows incorrect names.", "The same participants may be switching days.", "The Tuesday group has more empty seats."], 2, "Нина допускает, что прежние участники просто сменили день, и общий охват не вырос."),
        question("What will Sam measure next?", ["How many different people attend over a month", "How long each booking takes", "How many seats are taken on one Tuesday", "What regular Thursday attendees pay"], 0, "Сэм собирается сравнить число разных посетителей за месяц.")
      ])
    ],
    [
      recording("pilot-feedback", "Обратная связь после пилота", [
        ["Sam", "The pilot got glowing feedback. I was going to ask the organisers to roll it out across all the groups."],
        ["Nina", "I'd be careful about treating that as a verdict. We invited people who'd already asked for this exact format. Their feedback tells us it worked for them. It says rather less about the people it was meant to bring in."],
        ["Sam", "So we keep the format available but try a second round with people who haven't attended before?"],
        ["Nina", "Precisely. I'd also speak to a couple who tried it and didn't return. A survey of people who stayed won't tell us why anyone left."]
      ], [
        question("Why does Nina distinguish the pilot audience from the intended audience?", ["Regular participants were unable to complete the feedback form.", "The pilot audience was already unusually receptive to the format.", "New participants were invited but rated the test badly.", "The pilot format differed from the one the organisers requested."], 1, "Отклики отражают опыт людей, которые уже хотели именно этот формат. Они мало говорят о новых участниках."),
        question("What would speaking to people who left add to the evaluation?", ["An estimate of how many organisers are needed", "Ways to persuade the current audience to attend more", "Evidence about barriers the remaining participants may never mention", "A direct comparison of questionnaire scores"], 2, "Те, кто не вернулся, могут назвать причины ухода, которых не увидишь в опросе оставшихся.")
      ]),
      recording("room-metrics", "Как измерять участие", [
        ["Nina", "The dashboard puts our smallest room at the bottom again. It counts contributions, so a group of four was always going to look slow next to a group of twelve."],
        ["Sam", "We could divide by the number of people. Would that settle it?"],
        ["Nina", "It would settle that particular comparison. It still wouldn't tell us whether everybody participated or whether one person supplied nearly every contribution. Keep the count for planning, but don't turn it into a ranking of hosts."],
        ["Sam", "Then the report should say what the number can actually support, and leave the judgement about the discussion to the hosts."]
      ], [
        question("What does Nina concede about Sam’s proposal?", ["It would capture how evenly people participated.", "It would make the contribution count irrelevant.", "It would address the size difference, but leave another problem.", "It would accurately measure how well each host performed."], 2, "Расчёт на человека учитывает размер группы, но не показывает, распределены ли реплики между участниками."),
        question("What role does Nina want the dashboard to play?", ["Guide planning without judging the hosts’ performance", "Detect which hosts need retraining", "Replace the contribution count with a host ranking", "Report only on the busiest groups"], 0, "Нина предлагает использовать число для планирования, не превращая его в рейтинг ведущих.")
      ])
    ],
    [
      recording("open-hours", "Публичное обсуждение доступа", [
        ["Nina", "The director's account isn't inaccurate, as far as it goes. The community centre is open more hours than it was before. The extension, though, is mostly on weekday mornings. The evening hours people could actually use have quietly disappeared."],
        ["Sam", "In other words, the centre is technically more open, provided nobody asks to come in when they're free."],
        ["Nina", "Quite. But I wouldn't press the charge that the new hours are useless. Some of the retired visitors have been asking for them for years. What I object to is the suggestion that adding one kind of access entitles us to count the other kind as though it never mattered. If we don't tell those stories separately, the total will do the arguing for us."]
      ], [
        question("What is Sam’s reply doing in the exchange?",
          ["Treating the loss of evening access as a necessary administrative compromise.", "Satirising the use of opening hours as a substitute for practical availability.", "Suggesting the director may have recorded the hours inaccurately.", "Questioning whether the community has any use for weekday mornings."], 1,
          "Сэм иронически доводит цифру до абсурда: формально центр открыт дольше, но многие люди не могут прийти в доступные часы."),
        question("What is the distinction Nina insists the report preserve?",
          ["Whether the director’s account is intentionally misleading or merely incomplete.", "Whether weekday visitors have used the centre long enough to influence the schedule.", "Whether the expanded hours create new access for some while removing useful access for others.", "Whether additional hours cost more than restoring the original schedule."], 2,
          "Нина признаёт пользу утренних часов для одних и отдельно подчёркивает потерю вечернего доступа для других. Общая сумма скрывает это различие.")
      ])
    ]
  ];

  const extraClips = Object.fromEntries(listeningTiers.flat().map(({ id, label, lines }) => [id, { label, lines }]));
  const questionsByType = [
    readingTiers,
    listeningTiers.map(tier => tier.flatMap(clip => clip.questions.map(item => ({ ...item, clip: clip.id }))))
  ];
  const banks = sections.map((section, index) => ({
    id: section.id,
    label: section.label,
    tiers: questionsByType[index].map((tier, level) => tier.map((item, position) => ({
      ...item,
      id: section.id + "-" + levels[level] + "-" + (position + 1),
      level: levels[level],
      difficulty: Math.floor(level / 2) + 1
    })))
  }));

  globalThis.LesichiAdaptiveBank = { levels, banks, clips: { ...originalClips, ...extraClips } };
})();
