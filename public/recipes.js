export const recipes = [
  {
    id: "owsianka", name: "Owsianka z jabłkiem i cynamonem", minutes: 12, slot: 0,
    note: "Kremowe płatki, świeże jabłko i chrupiące orzechy.", allergens: "owies, mleko, orzechy włoskie",
    ingredients: [["Płatki owsiane", 60, "g"], ["Mleko", 200, "ml"], ["Jabłko", 150, "g"], ["Orzechy włoskie", 15, "g"], ["Cynamon", 1, "g"]],
    steps: ["Gotuj płatki w mleku na małym ogniu przez 5–7 minut, mieszając.", "Pokrój jabłko w kostkę i posiekaj orzechy. Dodaj do owsianki i posyp cynamonem."]
  },
  {
    id: "skyr", name: "Skyr z borówkami i pestkami", minutes: 5, slot: 1,
    note: "Szybka miska z owocami i pestkami dyni.", allergens: "mleko",
    ingredients: [["Skyr naturalny", 150, "g"], ["Borówki", 100, "g"], ["Pestki dyni", 15, "g"]],
    steps: ["Umyj borówki i osusz je.", "Przełóż skyr do miski, dodaj borówki i posyp pestkami."]
  },
  {
    id: "kasza", name: "Kasza gryczana z ciecierzycą i cukinią", minutes: 25, slot: 2,
    note: "Kasza, rumiana cukinia i cytrynowa ciecierzyca.", allergens: "sprawdź etykiety produktów",
    ingredients: [["Kasza gryczana sucha", 70, "g"], ["Ciecierzyca odsączona", 130, "g"], ["Cukinia", 180, "g"], ["Oliwa", 10, "ml"], ["Sok z cytryny", 10, "ml"]],
    steps: ["Ugotuj kaszę według instrukcji na opakowaniu. Odsącz ciecierzycę.", "Pokrój cukinię w półplasterki i smaż na oliwie około 6 minut. Dodaj ciecierzycę i smaż kolejne 3 minuty.", "Wymieszaj z kaszą i dopraw sokiem z cytryny."]
  },
  {
    id: "gruszka", name: "Gruszka z jogurtem i orzechami", minutes: 5, slot: 3,
    note: "Świeża gruszka, jogurt naturalny i orzechy włoskie.", allergens: "mleko, orzechy włoskie",
    ingredients: [["Gruszka", 160, "g"], ["Jogurt naturalny", 120, "g"], ["Orzechy włoskie", 15, "g"]],
    steps: ["Pokrój gruszkę. Posiekaj orzechy.", "Wyłóż jogurt do miski i dodaj gruszkę oraz orzechy."]
  },
  {
    id: "tosty", portable: true, name: "Tosty z pastą z białej fasoli", minutes: 12, slot: 4,
    note: "Chrupiący chleb, kremowa pasta i świeży ogórek.", allergens: "gluten w pieczywie",
    ingredients: [["Chleb żytni", 80, "g"], ["Biała fasola odsączona", 120, "g"], ["Ogórek", 100, "g"], ["Oliwa", 10, "ml"], ["Sok z cytryny", 10, "ml"]],
    steps: ["Rozgnieć odsączoną fasolę widelcem z oliwą i sokiem z cytryny.", "Opiecz chleb, posmaruj pastą i ułóż na niej plasterki ogórka."]
  }
];
