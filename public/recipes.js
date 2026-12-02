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

recipes.push(
  {
    id:"owsianka-nocna", name:"Nocna owsianka z bananem", slot:0, minutes:7,
    preparation:{eveningActive:5,eveningPassive:0,morningActive:2,morningPassive:0,overnightStorage:"fridge",
      instructions:"Wieczorem wymieszaj płatki ze skyrem i od razu przykryj oraz wstaw do lodówki. Rano dodaj banana."},
    allergens:"owies, mleko", ingredients:[["Płatki owsiane",55,"g"],["Skyr naturalny",150,"g"],["Banan",100,"g"]],
    steps:["Wieczorem połącz płatki i skyr. Przykryj i od razu wstaw do lodówki.", "Rano pokrój banana i dodaj do owsianki."]
  },
  {
    id:"chleb-twarog", name:"Chleb żytni z twarogiem i rzodkiewką", slot:0, minutes:6,
    allergens:"gluten, żyto, mleko", ingredients:[["Chleb żytni",75,"g"],["Twaróg",100,"g"],["Rzodkiewka",60,"g"]],
    steps:["Rozgnieć twaróg widelcem.", "Rozłóż na kromkach i dodaj umyte plasterki rzodkiewki."]
  },
  {
    id:"kanapka-ser", name:"Kanapka z serem i papryką", slot:1, minutes:3, portable:true,
    allergens:"gluten, żyto, mleko", ingredients:[["Chleb żytni",70,"g"],["Ser żółty",35,"g"],["Papryka",60,"g"]],
    steps:["Umyj i osusz paprykę. Ułóż plasterki sera i papryki na pieczywie.", "Zapakuj kanapkę i przechowuj w chłodzie."]
  },
  {
    id:"wrap-hummus", name:"Wrap z hummusem i sałatą", slot:1, minutes:3, portable:true,
    allergens:"gluten, pszenica, sezam", ingredients:[["Tortilla pszenna",60,"g"],["Hummus",65,"g"],["Sałata",30,"g"]],
    steps:["Umyj i osusz sałatę. Posmaruj tortillę hummusem, dodaj sałatę i ciasno zwiń.", "Zapakuj i przechowuj w chłodzie."]
  },
  {
    id:"kanapka-awokado", name:"Kanapka z awokado i pestkami", slot:1, minutes:3, portable:true,
    allergens:"gluten, żyto", ingredients:[["Chleb żytni",70,"g"],["Awokado",70,"g"],["Pestki dyni",15,"g"]],
    steps:["Rozgnieć miąższ awokado, posmaruj kromki i posyp pestkami.", "Złóż kanapkę, zapakuj i przechowuj w chłodzie."]
  },
  {
    id:"ryz-soczewica", name:"Ryż z soczewicą i marchewką", slot:2, minutes:25,
    ingredients:[["Ryż",75,"g"],["Soczewica odsączona",150,"g"],["Marchew",140,"g"],["Oliwa",10,"ml"]],
    steps:["Ugotuj ryż według etykiety.", "Podsmaż cienko pokrojoną marchew na oliwie, dodaj odsączoną soczewicę i podgrzej. Podaj z ryżem."]
  },
  {
    id:"makaron-fasola", name:"Makaron z białą fasolą i pomidorami", slot:2, minutes:22,
    allergens:"gluten, pszenica", ingredients:[["Makaron pszenny",80,"g"],["Biała fasola odsączona",120,"g"],["Passata",160,"g"],["Oliwa",10,"ml"]],
    steps:["Ugotuj makaron według etykiety.", "Zagotuj passatę z fasolą i oliwą. Wymieszaj z odsączonym makaronem."]
  },
  {
    id:"jablko-pestki", name:"Jabłko z pestkami dyni", slot:3, minutes:4,
    ingredients:[["Jabłko",170,"g"],["Pestki dyni",25,"g"]],
    steps:["Umyj jabłko i pokrój na cząstki. Podaj z pestkami."]
  },
  {
    id:"banan-twarog", name:"Twaróg z bananem", slot:3, minutes:4,
    allergens:"mleko", ingredients:[["Twaróg",100,"g"],["Banan",110,"g"]],
    steps:["Rozgnieć banana i wymieszaj z twarogiem."]
  },
  {
    id:"salatka-ciecierzyca", name:"Sałatka z ciecierzycą i ogórkiem", slot:4, minutes:9,
    ingredients:[["Ciecierzyca odsączona",150,"g"],["Ogórek",120,"g"],["Papryka",80,"g"],["Oliwa",10,"ml"]],
    steps:["Opłucz i odsącz ciecierzycę. Umyj i pokrój warzywa.", "Wymieszaj z oliwą."]
  },
  {
    id:"kanapka-jajko", name:"Kanapki z jajkiem i szczypiorkiem", slot:4, minutes:16,
    allergens:"gluten, żyto, jaja", ingredients:[["Chleb żytni",80,"g"],["Jajko",2,"szt."],["Szczypiorek",8,"g"]],
    steps:["Ugotuj jajka na twardo, obierz i pokrój. Ułóż na pieczywie i posyp umytym, posiekanym szczypiorkiem."]
  }
);
