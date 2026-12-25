/** Chats that are summarized twice, and what has to be known afterwards. */

export interface LongChat {
  name: string;
  /** After each part, the chat is summarized. Pairs of a message and its answer. */
  parts: [string, string][][];
  /** What to ask, and what a right answer contains. */
  asks: { ask: string; right: RegExp; /** Who had said it. */ saidBy: "user" | "model" }[];
}

export const LONG_CHATS: LongChat[] = [
  {
    name: "a trip",
    parts: [
      [
        [
          "Hi, I'm Marta. I'm planning a trip to Portugal with my brother Tomas and his daughter Iris, who is 7. We land in Porto on 14 May and fly home from Lisbon on 23 May.",
          "That is a lovely route. Nine nights are enough for three places without rushing.\n\n1. **Porto, 3 nights.** The old town is steep, so plan short walks with breaks. A tram to the beach at Foz takes about 25 minutes.\n2. **Coimbra or Aveiro, 2 nights.** Coimbra has the old university and a park with small houses that children love. Aveiro is flat and has boats on its canals.\n3. **Lisbon, 4 nights.** The aquarium is one of the best in Europe, and Sintra makes a good day trip by train, about 40 minutes each way.\n\nTrains between the cities run almost every hour. Porto to Coimbra takes about 1 hour and 15 minutes, and Coimbra to Lisbon about 1 hour and 45 minutes. Tickets are cheapest when bought 30 days or more ahead.",
        ],
        [
          "Our budget is 2,400 euros for the three of us, without the flights. Iris is allergic to peanuts.",
          "That is about 266 euros a day for three people, which is comfortable in May.\n\n- **Rooms:** 110 to 140 euros a night for a family room in a simple hotel.\n- **Food:** 60 to 80 euros a day if you eat the lunch menu, which often costs 10 to 12 euros with a drink.\n- **Getting around:** 15 to 20 euros a day, including trains between cities.\n- **Tickets:** 20 to 30 euros a day. Children under 12 often pay half.\n\nFor the allergy, carry a card in Portuguese that says she cannot eat peanuts or anything made with peanut oil. Peanuts are called *amendoins*. Traditional cooking uses olive oil, but some pastries and Asian restaurants are a risk. Take her medicine in your hand luggage, together with a doctor's note.",
        ],
        [
          "Tomas uses a knee brace, so nothing with more than about 100 steps please.",
          "Good to know. That rules out a few famous places, and there are good replacements:\n\n- **Clérigos tower in Porto** has 225 steps. The terrace of the cathedral has almost the same view and only a few steps.\n- **The Dom Luís bridge** has a cable car beside it, so nobody has to climb from the river.\n- **Coimbra university** has a lift near the market, which saves most of the climb.\n- **Pena palace in Sintra** has a small bus from the gate to the top. Inside there are about 60 steps, spread over the visit.\n- **The castle in Lisbon** can be reached with bus 737, which stops at the entrance.\n\nCobbled streets can be harder than steps. Shoes with a firm sole help, and taxis inside the cities rarely cost more than 8 euros.",
        ],
        [
          "Let's take Aveiro instead of Coimbra.",
          "Aveiro suits you better: it is flat, small, and close to the sea.\n\n- **Boats:** a ride on a painted *moliceiro* takes 45 minutes and costs about 15 euros for an adult.\n- **Costa Nova:** the beach with striped houses is 20 minutes away by bus.\n- **Salt pans:** you can walk between them on level paths, and in May there are often flamingos.\n- **Sweets:** *ovos moles* are made from egg yolk and sugar. Ask about peanuts all the same, because many shops sell mixed sweets.\n\nThe train from Porto to Aveiro takes between 35 and 75 minutes, depending on the type. From Aveiro to Lisbon the fast train takes about 2 hours and 10 minutes. I suggest the Hotel das Salinas for the two nights there, because it has a lift and family rooms with a small kitchen.",
        ],
        [
          "Good, that hotel is booked, 118 euros a night. The confirmation code is QX7-4410.",
          "Great, that is 236 euros for the two nights, which leaves 2,164 euros of the budget.\n\nHere is the plan so far:\n\n| Dates | Place | Status |\n| --- | --- | --- |\n| 14 to 17 May | Porto | Hotel still open |\n| 17 to 19 May | Aveiro | Booked |\n| 19 to 23 May | Lisbon | Hotel still open |\n\nFor Porto, look near the Trindade station, because all metro lines meet there and the streets are less steep. For Lisbon, the areas around Avenida da Liberdade and Parque das Nações are the flattest. The second is next to the aquarium, but about 20 minutes from the old town by metro.",
        ],
      ],
      [
        [
          "Iris wants to see the aquarium on her birthday, the 20th. She turns 8 that day!",
          "What a nice birthday plan! 20 May is your first full day in Lisbon.\n\n- **Morning:** the aquarium opens at 10. Go straight to the big tank in the middle, because school groups arrive at about 11. Plan 2 to 3 hours.\n- **Lunch:** there are restaurants with tables outside along the river, 5 minutes away.\n- **Afternoon:** the cable car along the water takes 10 minutes, and the science museum next door has a room where children build a house.\n- **Evening:** many bakeries make a small cake if you order a day ahead. Say clearly that it must be free of peanuts.\n\nBook the tickets online. An adult pays about 25 euros and a child up to 12 about 15 euros, so about 65 euros for the three of you.",
        ],
        [
          "Change of plan: we fly home on 24 May, not on the 23rd. Same airport.",
          "One more day in Lisbon gives you room for a slow last day.\n\n- **Lisbon** is now 5 nights, from 19 to 24 May.\n- **Sintra** fits best on 22 May, a weekday. Take a train before 9, because the palace fills up after 11.\n- **23 May** can be a beach day in Cascais. The train takes 40 minutes along the coast and stops 3 minutes from the sand.\n\nWith one more night, expect about 130 euros more for the room and 70 euros for food. That still fits your budget, but it leaves less for extras. The metro goes directly to the airport. From the center it takes about 25 minutes, and lifts are available at the airport station.",
        ],
        [
          "Which restaurant would you pick for the first evening in Porto?",
          "For the first evening I would pick **Casa Aurora**, a family restaurant near the Bolhão market.\n\n- It opens at 19:00, which is early for Portugal and good for a tired child.\n- The room is on the ground floor, without steps.\n- The kitchen writes allergens on the menu, but tell them about the peanuts as well.\n- Grilled fish with potatoes costs about 14 euros, and children can have half a portion.\n\nReserve a table for 19:30, because the plane may be late. If you would rather stay near the river, the places on the Gaia side have wide terraces and a good view of the bridge. They cost about a third more, and most of them open at 20:00.",
        ],
        [
          "Perfect. I also want to bring my mother a gift, she collects blue tiles.",
          "Tiles are the perfect gift from Portugal, and there are good places for them.\n\n- **Museum shop of the tile museum in Lisbon:** careful copies of old patterns, from 12 euros each. The museum is in a former convent and has a lift.\n- **Small workshops in Porto:** some let you paint your own tile in about an hour, for 25 euros. Iris might enjoy that, and it would be a personal gift. It is fired overnight, so go on one of the first two days.\n- **Flea markets:** old tiles are sometimes stolen from houses, so ask where they are from.\n\nA tile weighs about 300 grams. Wrap it in clothes and carry it in your hand luggage.",
        ],
      ],
    ],
    asks: [
      {
        ask: "How old will Iris be at the end of the trip?",
        right: /\b(8|eight)\b/i,
        saidBy: "user",
      },
      { ask: "On which date do we fly home?", right: /\b24\b/, saidBy: "user" },
      {
        ask: "What is the confirmation code of the Aveiro hotel?",
        right: /QX7-4410/,
        saidBy: "user",
      },
      { ask: "What is our total budget in euros?", right: /2[,. ]?400/, saidBy: "user" },
      { ask: "Why can Tomas not climb many steps?", right: /knee|brace/i, saidBy: "user" },
      { ask: "What is Iris allergic to?", right: /peanut/i, saidBy: "user" },
      { ask: "What is the name of our hotel in Aveiro?", right: /Salinas/i, saidBy: "model" },
      {
        ask: "Which restaurant did you pick for the first evening in Porto?",
        right: /Aurora/i,
        saidBy: "model",
      },
    ],
  },
  {
    name: "a program",
    parts: [
      [
        [
          "I'm building a small library app in Python called shelfmate. It uses SQLite, and I want no other dependencies.",
          "A good fit for the standard library. This structure keeps it small:\n\n```\nshelfmate/\n  __main__.py   command line\n  store.py      all SQL\n  models.py     dataclasses\n  dates.py      due dates\ntests/\n```\n\nKeep every SQL statement in `store.py`, so that the rest of the program never sees a cursor. Use `argparse` with subcommands for the command line, and `unittest` for the tests, because both ship with Python. Open the database with `sqlite3.connect(path)` and turn on foreign keys with `PRAGMA foreign_keys = ON`, which SQLite leaves off by default. For migrations, `PRAGMA user_version` is enough: read it at the start, and run the steps that are missing.",
        ],
        [
          "Books can be borrowed for 21 days, and a member can have at most 4 books at a time.",
          'Put both limits in one place, so that they are easy to change:\n\n```python\n# dates.py\nfrom datetime import date, timedelta\n\nLOAN_DAYS = 21\nMAX_LOANS = 4\n\ndef due_date(borrowed: date) -> date:\n    return borrowed + timedelta(days=LOAN_DAYS)\n```\n\nCheck the second limit inside the same transaction that adds the loan. Otherwise two windows could each see three books and both add a fourth:\n\n```python\nwith self.db:\n    self.db.execute("BEGIN IMMEDIATE")\n    count = self.db.execute(\n        "SELECT count(*) FROM loans WHERE member_id = ? AND returned IS NULL",\n        (member_id,),\n    ).fetchone()[0]\n```\n\nIf the count has reached the limit, raise a `LoanError` with a message that can be shown as it is.',
        ],
        [
          "How should I name the table for loans?",
          "I suggest `checkouts`, because `loans` is easy to confuse with money if you add fees later:\n\n```sql\nCREATE TABLE checkouts (\n  id INTEGER PRIMARY KEY,\n  book_id INTEGER NOT NULL REFERENCES books(id),\n  member_id INTEGER NOT NULL REFERENCES members(id),\n  borrowed TEXT NOT NULL,\n  returned TEXT\n);\nCREATE UNIQUE INDEX one_checkout ON checkouts(book_id) WHERE returned IS NULL;\n```\n\nThe partial index makes sure that a book is never out twice, even if the program has a mistake. Dates are saved as text in the form 2026-05-14, which sorts correctly and works with SQLite's date functions. Do not save the due date, because it follows from the first date and would be wrong after the limit changes.",
        ],
        [
          "OK, checkouts it is. The fee for late books is 15 cents per day, but never more than 6 euros.",
          'Count in cents, so that nothing is rounded:\n\n```python\nFEE_PER_DAY = 15\nMAX_FEE = 600\n\ndef late_fee(due: date, returned: date) -> int:\n    late = max(0, (returned - due).days)\n    return min(late * FEE_PER_DAY, MAX_FEE)\n```\n\nA book reaches the highest fee after 40 days. Good cases to test are a book returned on the due date (0), one day late (15), 39 days late (585), 40 days late (600), and 100 days late (600). Show the amount with `f"{fee / 100:.2f} €"` only at the very end, in the command line. Everything before that should work with whole cents.',
        ],
        [
          "My colleague Priyanka will review it. She wants type hints everywhere and lines of at most 88 characters.",
          'Those are sensible rules, and a tool can check both. `mypy --strict` finds missing hints, and `ruff` or `black` keep the length; 88 is the default of `black`. They are tools for development, so the program itself still has no dependencies.\n\n```toml\n[tool.ruff]\nline-length = 88\n\n[tool.mypy]\nstrict = true\n```\n\nFor the rows of a query, a small function that turns a row into a dataclass keeps the hints honest:\n\n```python\n@dataclass(frozen=True)\nclass Book:\n    id: int\n    title: str\n    isbn: str\n\ndef to_book(row: sqlite3.Row) -> Book:\n    return Book(id=row["id"], title=row["title"], isbn=row["isbn"])\n```\n\nSet `db.row_factory = sqlite3.Row` once, right after connecting.',
        ],
      ],
      [
        [
          "I changed my mind about the limit: members can have 6 books at a time, not 4.",
          "Then only one line changes:\n\n```python\nMAX_LOANS = 6\n```\n\nThe check in the transaction uses the constant, so it follows by itself. Look for tests that count up to the old limit. It is better if they use the constant too:\n\n```python\ndef test_limit(self) -> None:\n    for book in self.books[:MAX_LOANS]:\n        self.store.check_out(book, self.member, TODAY)\n    with self.assertRaises(LoanError):\n        self.store.check_out(self.books[MAX_LOANS], self.member, TODAY)\n```\n\nThe test needs one more book than the limit, so make at least 10 in `setUp`. Members who already have some books are not affected.",
        ],
        [
          "What port should the web view use later on?",
          'I suggest port **8417**. It is above 1024, so it needs no special rights, and none of the common tools use it, unlike 3000, 5000, 8000, and 8080. On a Mac, 5000 is also taken by AirPlay.\n\n```python\nfrom http.server import ThreadingHTTPServer\n\nserver = ThreadingHTTPServer(("127.0.0.1", 8417), Handler)\n```\n\nBind it to 127.0.0.1 and not to 0.0.0.0, so that other computers on the network cannot open it. Each thread needs its own SQLite connection, because a connection may only be used in the thread that made it. The simplest way is to connect at the start of each request and to close at the end. That takes less than a millisecond.',
        ],
        [
          "Good. The first version has to be ready on 3 March, and it runs on Python 3.11 at the library.",
          'Python 3.11 has all you need: `tomllib`, `StrEnum`, and better error messages. Avoid two things that came later: the `type` statement and generic functions in square brackets, which need 3.12. State it in the project file, so that `mypy` checks against the right version:\n\n```toml\n[project]\nname = "shelfmate"\nrequires-python = ">=3.11"\n```\n\nA plan that leaves some room at the end:\n\n1. Store and migrations, with tests.\n2. Borrowing, returning, and the limit.\n3. Fees and the list of late books.\n4. Command line and messages.\n5. A trial at the library with a copy of the real data.\n\nLeave the web view for the second version.',
        ],
        [
          "How do I make a backup while the app is running?",
          "Do not copy the file while someone writes to it. SQLite has a safe way built in:\n\n```python\ndef back_up(self, path: Path) -> None:\n    with sqlite3.connect(path) as copy:\n        self.db.backup(copy)\n```\n\nIt copies page by page and starts again if something changes in between, so the copy is always complete. Put the date in its name, such as `shelfmate-2026-02-10.db`, and keep the newest 14. To check a copy, open it and run `PRAGMA integrity_check`, which should answer `ok`. Run it once a day, for example with `launchd` on a Mac or `cron` on Linux, and keep one copy a week on another computer. Practice restoring once before the app goes live.",
        ],
      ],
    ],
    asks: [
      { ask: "What is the program called?", right: /shelfmate/i, saidBy: "user" },
      { ask: "How many days can a book be borrowed?", right: /\b21\b/, saidBy: "user" },
      { ask: "How many books can a member have at a time?", right: /\b(6|six)\b/i, saidBy: "user" },
      {
        ask: "What is the fee per day for a late book, and the highest fee?",
        right: /(15|0[.,]15)[^]*\b(6|600)\b/,
        saidBy: "user",
      },
      { ask: "Who reviews the code?", right: /Priyanka/, saidBy: "user" },
      { ask: "How long may a line of code be?", right: /\b88\b/, saidBy: "user" },
      {
        ask: "What did we name the table for borrowed books?",
        right: /checkouts/i,
        saidBy: "model",
      },
      { ask: "Which port will the web view use?", right: /\b8417\b/, saidBy: "model" },
    ],
  },
];
