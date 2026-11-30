(function () {
  "use strict";

  const clips = {
    "club-room": {
      label: "Сообщение из клуба",
      lines: [
        ["Nina", "Hi, Sam. It's Nina from the club. We usually meet in room six, but today we'll be in room nine. The meeting starts at six thirty. You don't need to bring your book. See you there!"]
      ]
    },
    "cafe-order": {
      label: "Заказ в кафе",
      lines: [
        ["Sam", "Hi. Can I have a tea and a cheese sandwich, please?"],
        ["Nina", "I'm afraid we're out of cheese. We have chicken sandwiches."],
        ["Sam", "Chicken's fine. And could I have the tea without milk?"]
      ]
    },
    "tram-plan": {
      label: "Поездка в старый город",
      lines: [
        ["Sam", "We were going to take the bus to the old town, weren't we?"],
        ["Nina", "The buses aren't running because of roadworks. The tram is running, but it doesn't stop by the museum."],
        ["Sam", "Let's take the tram anyway. We can walk for ten minutes from the station."]
      ]
    },
    "library-slot": {
      label: "Планы на выходные",
      lines: [
        ["Sam", "We can still use the library for English practice on Saturday, right?"],
        ["Nina", "Only if we finish by noon. The film club needs it after that. I told our group to arrive at eleven thirty, so that gives us half an hour."],
        ["Sam", "That's barely enough time for introductions. Let's keep Saturday for the new members, and move the longer discussion online on Sunday."]
      ]
    },
    "club-news": {
      label: "Разговор о рассылке",
      lines: [
        ["Sam", "So should we stop sending the weekly newsletter? Hardly anybody clicks the links."],
        ["Nina", "I wouldn't go that far. The links are optional, but the reminders seem to work. Several people told me they came to the last meeting because they'd seen the date in the newsletter."],
        ["Sam", "Fair point. I'll try a shorter version for a month. If attendance drops, we'll know what we lost."]
      ]
    }
  };

  const sections = [
    {
      id: "reading",
      label: "Чтение и язык",
      questions: [
        {
          difficulty: 1, type: "Грамматика", prompt: "My friends ___ from Spain.",
          options: ["am", "is", "are", "be"], correct: 2,
          explanation: "С подлежащим во множественном числе friends нужна форма are."
        },
        {
          difficulty: 1, type: "Словарь", prompt: "It’s raining. Can I borrow your ___?",
          options: ["umbrella", "notebook", "wallet", "sunglasses"], correct: 0,
          explanation: "Umbrella — зонт. Borrow your umbrella значит «взять твой зонт на время»."
        },
        {
          difficulty: 1, type: "Чтение",
          context: "Hi, Dan! The lesson starts at 5. Bring a pen. You can leave your book at home. See you, Eva.",
          prompt: "What does Dan need to bring?",
          options: ["His book", "A phone", "A bag", "A pen"], correct: 3,
          explanation: "Эва просит принести ручку. Книгу можно оставить дома."
        },
        {
          difficulty: 1, type: "Грамматика", prompt: "Yesterday we ___ a film at the club.",
          options: ["watch", "watched", "are watching", "will watch"], correct: 1,
          explanation: "Yesterday указывает на завершённое действие в прошлом. Здесь подходит Past Simple — watched."
        },
        {
          difficulty: 2, type: "Грамматика", prompt: "I’ve lived in this neighbourhood ___ 2022.",
          options: ["during", "for", "since", "until"], correct: 2,
          explanation: "Since указывает на момент, когда началось действие. For используется с периодом времени."
        },
        {
          difficulty: 2, type: "Словарь",
          context: "Mia: Do you want to join us for dinner? Alex: I’d love to, but I’m working late.",
          prompt: "What does Alex mean?",
          options: ["He wants them to bring dinner to work.", "He has already eaten.", "He suggests having dinner later.", "He likes the idea but can’t go."], correct: 3,
          explanation: "I’d love to, but … — вежливый отказ. Алекс хотел бы прийти, но будет работать допоздна."
        },
        {
          difficulty: 2, type: "Чтение",
          context: "The club’s book exchange is open to everyone. You can take one book for free. If you want another, bring a book to swap. Cookbooks and textbooks are welcome too.",
          prompt: "What can a visitor who brings no books do?",
          options: ["Take one book", "Borrow only a textbook", "Take two books", "Look at the books but take none"], correct: 0,
          explanation: "Любой посетитель может взять одну книгу бесплатно. Своя книга нужна для обмена на следующую."
        },
        {
          difficulty: 3, type: "Грамматика", prompt: "Had you told me about the change, I ___ the tickets.",
          options: ["wouldn’t book", "wouldn’t have booked", "didn’t book", "haven’t booked"], correct: 1,
          explanation: "Had you told me … равно If you had told me … . Для нереального результата в прошлом нужна форма would have + причастие."
        },
        {
          difficulty: 3, type: "Словарь",
          context: "The hostel has some great reviews, but I’d take the oldest ones with a pinch of salt.",
          prompt: "What is the speaker suggesting?",
          options: ["Read only the oldest reviews.", "Book before the hostel gets busy.", "Treat the oldest reviews with some doubt.", "Ignore all reviews of the hostel."], correct: 2,
          explanation: "Take something with a pinch of salt — отнестись к чему-то с долей сомнения."
        },
        {
          difficulty: 3, type: "Чтение",
          context: "The new booking system is certainly faster. Whether it’s more convenient is another matter. Every change still has to be approved, and if the organiser is away, a two-minute edit can take a day.",
          prompt: "What is the writer’s main point?",
          options: ["A faster system can still leave people waiting.", "The organiser should make all bookings.", "Small edits should take longer.", "The old system approved changes more quickly."], correct: 0,
          explanation: "Автор признаёт, что система быстрее, но подчёркивает: согласование изменений всё ещё может задержать работу."
        }
      ]
    },
    {
      id: "listening",
      label: "Аудирование",
      questions: [
        {
          difficulty: 1, clip: "club-room", prompt: "Which room should Sam go to today?",
          options: ["Room 6", "Room 7", "Room 9", "Room 10"], correct: 2,
          explanation: "Обычно встречаются в кабинете 6, но сегодня встреча в кабинете 9."
        },
        {
          difficulty: 1, clip: "club-room", prompt: "When does the meeting start?",
          options: ["At 5:30", "At 6:00", "At 7:00", "At 6:30"], correct: 3,
          explanation: "Нина говорит The meeting starts at six thirty."
        },
        {
          difficulty: 1, clip: "cafe-order", prompt: "Which sandwich does the customer finally choose?",
          options: ["Chicken", "Cheese", "Tuna", "Egg"], correct: 0,
          explanation: "Сыра нет, поэтому покупатель соглашается на сэндвич с курицей: Chicken’s fine."
        },
        {
          difficulty: 1, clip: "cafe-order", prompt: "How does the customer want the tea?",
          options: ["With milk", "Without milk", "With ice", "With lemon"], correct: 1,
          explanation: "В конце заказа покупатель просит чай without milk — без молока."
        },
        {
          difficulty: 2, clip: "tram-plan", prompt: "Why can’t they take the bus?",
          options: ["The fare is too high.", "They missed the last bus.", "There are roadworks.", "The museum stop is too far away."], correct: 2,
          explanation: "Автобусы не ходят из-за работ на дороге — because of roadworks."
        },
        {
          difficulty: 2, clip: "tram-plan", prompt: "How will they get to the museum?",
          options: ["Take the tram, then walk.", "Wait for a different bus.", "Take a taxi from the station.", "Walk all the way."], correct: 0,
          explanation: "Они садятся на трамвай, а от станции идут пешком десять минут."
        },
        {
          difficulty: 2, clip: "library-slot", prompt: "Why do they have to leave the library by noon?",
          options: ["The library closes.", "The new members arrive at noon.", "The organiser has a meeting.", "Another club needs the room."], correct: 3,
          explanation: "После полудня помещение нужно киноклубу."
        },
        {
          difficulty: 3, clip: "library-slot", prompt: "Why does Sam suggest moving part of the session online?",
          options: ["Most members can’t come to the library.", "There isn’t enough time for both activities on Saturday.", "The film club wants a joint meeting.", "The new members prefer a longer discussion."], correct: 1,
          explanation: "Полчаса едва хватит на знакомство. Поэтому Сэм оставляет субботу для новых участников, а длинное обсуждение переносит на воскресенье онлайн."
        },
        {
          difficulty: 3, clip: "club-news", prompt: "Why does Nina think the newsletter is worth keeping?",
          options: ["It helps her write better emails.", "People find the links useful.", "The reminders may bring people to meetings.", "It is quicker than making announcements."], correct: 2,
          explanation: "Нина приводит пример людей, которые пришли на встречу, потому что увидели её дату в письме."
        },
        {
          difficulty: 3, clip: "club-news", prompt: "What will Sam pay attention to during the trial?",
          options: ["Whether fewer people show up to meetings", "Whether more people subscribe", "How long each email takes to write", "How often people forward the links"], correct: 0,
          explanation: "Сэм попробует более короткую рассылку и проверит, снизится ли посещаемость."
        }
      ]
    }
  ];

  const bands = [
    { label: "A1–A2", key: "beginner", summary: "Попробуй встречи с короткими репликами, знакомыми темами и временем на ответ." },
    { label: "B1", key: "intermediate", summary: "Попробуй группу, где обсуждают повседневные темы, уточняют детали и объясняют своё мнение." },
    { label: "B2+", key: "advanced", summary: "Попробуй группу со свободными обсуждениями, аргументами и разными точками зрения." }
  ];

  function score(answers) {
    let offset = 0;
    const breakdown = sections.map(section => {
      const byDifficulty = [0, 0, 0];
      section.questions.forEach((question, index) => {
        if (answers[offset + index] === question.correct) byDifficulty[question.difficulty - 1] += 1;
      });
      offset += section.questions.length;
      const [basic, middle, advanced] = byDifficulty;
      const correct = basic + middle + advanced;
      let level = 0;
      if (correct >= 6 && basic >= 3 && middle >= 2) level = 1;
      if (correct >= 8 && basic >= 3 && middle >= 2 && advanced >= 2) level = 2;
      return { label: section.label, total: section.questions.length, correct, level };
    });
    const level = Math.min(...breakdown.map(section => section.level));
    const correct = breakdown.reduce((sum, section) => sum + section.correct, 0);
    return { band: bands[level], correct, breakdown };
  }

  globalThis.LesichiLevelTest = { sections, clips, score };
})();
