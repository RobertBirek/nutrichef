# NutriChef 2.0 – API MCP

Punkt końcowy to `POST /mcp`, JSON-RPC 2.0 i wersja protokołu `2026-07-28`. Payload `tools/list` oraz `GET /docs/mcp.json` zawierają aktualne schematy wejściowe w JSON Schema. Daty kalendarzowe mają format `RRRR-MM-DD` i odnoszą się do czasu w Polsce. `week` to poniedziałek wskazanego tygodnia, a sloty posiłków to `sniadanie`, `drugie_sniadanie`, `obiad`, `podwieczorek` i `kolacja`.

Sites uwierzytelnia wywołanie. Rekordy są przypisane do tożsamości Sites. Żądania edycji nie przyjmują identyfikatora właściciela. Odczyt i zapis wpisów o masie lub aktywności należy wykonywać wyłącznie na wyraźne polecenie użytkownika.

| Operacja | Parametry i rezultat |
| --- | --- |
| `get_week` | Opcjonalne `week`. Zwraca dotychczasowe menu, składniki, zakupy, budżet, wydatki listy oraz rewizję tygodnia. |
| `list_recipes` | Bez parametrów. Zwraca dotychczasowe wbudowane przepisy i ich identyfikatory. |
| `update_meals` | `week`, `expected_revision`, `changes`. Aktualizuje wskazane pola istniejącego kalendarza; `remove=true` usuwa wpis. |
| `update_shopping` | `week`, `expected_revision`, `action` i pola pozycji lub limit. Obsługuje dotychczasowe operacje `add`, `edit`, `remove`, `set_budget`. |
| `get_registry` | `collection` oraz opcjonalne `id`, `limit`, `offset`. Zwraca rewizję rejestru, pełną liczbę dopasowań i stronę rekordów. |
| `write_registry` | `collection`, `expected_revision`, `operation`. Dla `upsert` podaj pełny `record` oraz `id` dla edycji. Dla `delete` podaj `id`. |
| `get_overview` | Opcjonalne `week` i `view`. Zwraca wyliczenia oraz rewizje. Widoki: `dashboard`, `shopping`, `inventory`, `budget` i `prices`. |
| `consume_stock` | `product_id`, `quantity`, `expected_revision`, opcjonalne `date`. Zwraca użyte partie i pozostałe ilości. Ilość w jednostce bazowej produktu. |
| `schedule_recipe` | `week`, `expected_revision`, `date`, `meal`, `recipe_id`, `servings`. Zapisuje porcje własnego przepisu jako wpis kalendarza i zwraca tydzień. |

## Rejestry

| Kolekcja | Pola rekordu |
| --- | --- |
| `products` | Nazwa, aliasy, jednostka (`g`, `ml`, `szt.`), rodzaj, wielkość i cena opakowania, MIN/MAX, oznaczenie dodanego alkoholu. |
| `stocks` | Produkt, miejsce (`fridge`, `pantry`, `freezer`), ilość, przyjęcie, otwarcie, termin z etykiety, termin po otwarciu, oznaczenie partii. |
| `recipes` | Nazwa, liczba porcji, czas, forma na wynos, oznaczenie alkoholu, alergeny, składniki z ilością dla całego przepisu, kroki, opcjonalne wartości odżywcze na porcję i ocena 1–5. |
| `prep` | Nazwa, daty przygotowania i użycia, termin, porcje, czas, miejsce, opcjonalny przepis, status i notatki. |
| `receipts` | Data, sklep, numer, znacznik wydatku ujętego już na liście, pozycje z jednostką, łączną ilością, ceną, opcjonalną liczbą opakowań i pozycją katalogową. |
| `logs` | Data, masa, aktywność, minuty, kroki, notatki. Każdy wpis wymaga co najmniej jednej wartości pomiarowej lub opisu aktywności. |
| `profile` | Jeden rekord o ID `profile`. Nazwa, posiłki dziennie, domyślny budżet, preferowana długość cyklu, wyprzedzenie listy, limit dla świeżych i otwartych, limit poranny, reguła II śniadania. |

Rewizja rejestru i rewizja tygodnia są niezależne. Użyj rewizji z bieżącego odczytu. Po konflikcie odczytaj aktualny rekord i uzgodnij zmianę z nowym stanem przed ponowną próbą. Rozchód FEFO zapisuje wszystkie zmiany partii razem. Brak oznaczeń na opakowaniu i brak danych odżywczych są jawnie sygnalizowane w interfejsie. Szacunek zakupów korzysta z ceny katalogowej lub ostatniej porównywalnej ceny z paragonu. Wydatki z paragonów oznaczonych jako ujęte na liście są pomijane przy doliczaniu kosztu rzeczywistego.

## Sprawdzenie

`npm test` uruchamia testy HTTP i MCP na osobnej, pustej bazie SQLite z kontrolowanym rekordem w starszym schemacie. `npm run dev` uruchamia lokalny podgląd z osobną bazą w pamięci. Ścieżka `/__mobile` podglądu osadza aplikację w widoku 390 px.

### NutriChef 2.1

Schematy pól i ograniczeń zwraca zalogowany endpoint GET /docs/mcp.json i MCP tools/list.
receive_receipt przyjmuje wybrane pozycje zapisanego paragonu do zapasu i opcjonalnie rozlicza wskazane wiersze listy zakupów. Indeksy są liczone od zera. Każdą pozycję można przyjąć raz. cook_meal rejestruje rzeczywiste ilości zużyte z wybranych partii i porcje odłożone na następny dzień. Obie operacje wymagają rewizji tygodnia i rejestru. Zapis jest transakcyjny. get_history odczytuje do 100 ostatnich zmian bieżącego użytkownika. undo_change przyjmuje id zdarzenia i sprawdza aktualne wartości przed przywróceniem wpisów.

## Zmiany w 2.2.0

Kontrakty 13 istniejących narzędzi pozostają dostępne. Narzędzia planowania mają sekcje success, api_version, request_id i data albo error. Aktualne schematy wejściowe zwracają tools/list oraz /docs/mcp.json.

| Narzędzie | Wynik |
| --- | --- |
| get_capabilities | Wersje i obsługiwane funkcje |
| health_check | Sprawdzenie tabeli symulacji |
| get_schema_info | Schematy rejestrów i wersja bazy |
| validate_plan | Ocena zmian bez zapisu |
| simulate_plan | Ocena i identyfikator poprawnej symulacji ważny przez godzinę |
| commit_plan | Atomowy zapis po weryfikacji rewizji tygodnia i rejestru |

Ponowienie commit_plan z tą samą symulacją i tym samym kluczem idempotencji zwraca wcześniej zapisaną rewizję. Dry Run zachowuje stan tygodnia i zapasów. Osobna tabela przechowuje tymczasowy wynik symulacji. Migracja 0003 dodaje tabelę i indeks czasu wygaśnięcia.

### Kopia danych

W widoku Profil wybierz Eksport JSON. Plik obejmuje tygodnie, rejestr i historię zmian. Włączenie pola dotyczącego pomiarów dołącza monitoring. Eksport pomija tymczasowe symulacje. Odtworzenie tygodni i rejestru sprawdza test w osobnej bazie SQLite. Aplikacja nie udostępnia importu kopii do produkcji.

### Rezerwacje FEFO w 2.2.2

Widok inventory narzędzia get_overview zwraca dodatkowe pole reservations z rozkładem partii na dni i posiłki oraz wolną ilością. Rezerwacje wynikają z zapisanych jadłospisów od bieżącego dnia i są przeliczane chronologicznie między tygodniami. cook_meal może użyć ilości przydzielonej danemu posiłkowi oraz wolnej ilości. consume_stock korzysta z wolnej ilości. Zapis chroni rewizję planów i rejestru. Usunięcie posiłku zwalnia przydział.

### NutriChef 2.3

Produkty przyjmują opcjonalne packageVariants z rozmiarem i ceną. Analiza zakupów zwraca packageOrders z porównaniem wielokrotności każdego wariantu dla wyliczonego braku. Ceny z paragonów są stosowane jako szacunek. generate_menu przyjmuje start i days (2 lub 3) oraz rewizje tygodnia i rejestru. Wypełnia puste miejsca i zwraca symulację do zatwierdzenia przez commit_plan.

W Profilu można sprawdzić kopię JSON do 200 KB i 90 tygodni, a następnie dodać brakujące tygodnie i rekordy. Konflikty blokują zapis. Odtworzenie zachowuje identyfikatory rekordów i pomija historię audytu. Rewizje są lokalne dla docelowej bazy. Monitoring wymaga zaznaczenia opcji importu.

### NutriChef 2.4

generate_menu przyjmuje teraz od 2 do 7 kolejnych dni w obrębie jednego tygodnia. Pełny tydzień zaczyna się w poniedziałek. Odpowiedź unfilled podaje dzień, indeks posiłku i przyczynę braku propozycji. W dni robocze generator wybiera drugie śniadanie przed pierwszym, gdy profil wymaga przenośnego posiłku. Zapis nadal wymaga potwierdzenia symulacji.

### NutriChef 2.5

lookup_barcode przyjmuje barcode jako tekst i sprawdza cyfrę kontrolną GTIN. Zwraca revision i product z prywatnego katalogu albo product o wartości null. Formularz produktu pozwala przypisać kod, a wyszukiwarka w widoku Zapasy obsługuje też odczyt zdjęcia przy dostępnej funkcji BarcodeDetector. Odczyt zdjęcia odbywa się w przeglądarce. Nie jest wymagana zewnętrzna baza produktów.

### NutriChef 2.6

Profil może zawierać dashboardLayout. Każdy wpis ma unikatowy identyfikator sekcji key i widoczność visible. Kolejność tablicy odpowiada kolejności sekcji pulpitu. Starsze klienty zapisujące profil bez dashboardLayout zachowują zapisany układ.

### NutriChef 2.7

Tryb gotowania używa zapisanych instrukcji przepisu, skaluje gramatury i pozwala uruchomić równoległe minutniki. Komunikaty o końcu czasu są wyświetlane w otwartym widoku gotowania. Utrzymanie ekranu zależy od obsługi Screen Wake Lock. Rozliczenie zaplanowanego posiłku nadal używa cook_meal i kontroli rezerwacji.

### NutriChef 2.8

Profil przyjmuje opcjonalne noticeMuted. Tablica określa wyłączone typy przypomnień w aplikacji: deadlines, shopping, prep, budget, restock, plan. Stan przeczytania i odłożenia działa w obrębie sesji przeglądarki.

### NutriChef 2.9

log_food_waste zapisuje stratę konkretnej partii i pomniejsza zapas w tej samej transakcji. Parametry obejmują lot_id, quantity, date, reason, expected_revision i opcjonalnie cost, preventable oraz notes. Koszt oznacza wartość całej straconej ilości w PLN. get_waste_report zwraca podsumowanie tygodnia, liczbę nieznanych kosztów i do 100 wpisów. Zmianę można cofnąć przez undo_change z kontrolą późniejszych zmian partii.

### NutriChef 2.10

Manifest pozwala zainstalować planer w obsługiwanej przeglądarce. Tryb offline wymaga jawnego zapisania wybranego tygodnia z widoku Zakupy. Kopia zawiera listę i odhaczenia z ważnością 24 godzin. Service Worker przechowuje tylko statyczne zasoby. Synchronizacja wymaga tego samego konta i rewizji, działa po wybraniu Synchronizuj offline, a przy konflikcie pokazuje odhaczenia do ręcznego uzgodnienia.

### NutriChef 2.11

Migracja 0004 dodaje tabelę wersji przepisów. get_recipe_versions udostępnia prywatne archiwum danego recipe_id, z paginacją według before_revision. restore_recipe_version wymaga version_revision i expected_revision. Przywrócenie archiwizuje poprzednią treść i zachowuje identyfikator przepisu. Archiwizacja działa od chwili wdrożenia. Eksport JSON schematu 4 nadal obejmuje bieżące przepisy.

### NutriChef 2.12

search_products wyszukuje według nazwy, aliasów i kodu. search_recipes uwzględnia nazwę oraz składniki własnych i wbudowanych przepisów. Oba narzędzia przyjmują query oraz opcjonalne limit i offset, zwracają liczbę dopasowań i bieżącą rewizję. Wyszukiwanie toleruje wpisywanie bez polskich znaków.

### NutriChef 2.13

record_meal_consumption przyjmuje tydzień, date, slot (0–4), week_revision, expected_revision i portions. Wartość null usuwa oznaczenie. Operacja dotyczy istniejącego posiłku z datą dzisiejszą lub wcześniejszą. get_meal_consumption zwraca oznaczenia odpowiadające zapisanym posiłkom. Przygotowanie i spożycie zapisują się niezależnie.

### NutriChef 2.14

get_consumed_nutrition zwraca szacunkowe sumy dla odnotowanych porcji w poszczególnych dniach tygodnia, liczbę zapisanych posiłków i liczbę posiłków z pełnym zestawem wartości. subtotal ma wartość null przy braku danych. Obliczenia skalują wartości zapisane w jadłospisie do liczby zjedzonych porcji.

### NutriChef 2.15

get_meal_locks zwraca blokady tygodnia i rewizje. set_meal_lock wymaga week, date, slot (0–4), locked, week_revision i expected_revision. Blokada chroni zawartość danego posiłku przy zapisie i w symulacji. Rozliczenie gotowania oraz oznaczenie spożycia nadal są dostępne.

### NutriChef 2.17

simulate_copy_day przyjmuje week, source, destination, week_revision i expected_revision. Uzupełnia puste miejsca w dniu docelowym w tym samym tygodniu i zwraca podgląd zakupów oraz kosztów. Zapis wymaga commit_plan.

### NutriChef 2.18

simulate_move_meal przyjmuje week, source, destination, source_slot, destination_slot i obie rewizje. Podgląd przenosi danie z gramaturą i porcjami na wolne miejsce w tym samym tygodniu. Blokady, zapis gotowania lub zapis spożycia uniemożliwiają przeniesienie. Zapis wymaga commit_plan.

### NutriChef 2.19

generate_menu przyjmuje opcjonalny priority. cost zachowuje dotychczasowe sortowanie. time premiuje krótsze przygotowanie, a stock większą liczbę różnych produktów pobranych z istniejących partii. Wynik zawiera priority i recommendations z czasem oraz liczbą wykorzystanych produktów dla proponowanych miejsc. Obowiązują dotychczasowe ograniczenia i zatwierdzenie podglądu.

### NutriChef 2.20

Podglądy jadłospisu zwracają changes z różnicami dla cykli zakupowych, rezerwacji według partii, dnia i pory oraz kosztu szacunkowego. Obliczenia porównują bieżący tydzień i propozycję na tym samym stanie zapasów. Koszty niepełne są jawnie oznaczone.

### NutriChef 2.21

Eksport JSON w formacie 5 obejmuje archiwum przepisów. Podgląd importu porównuje każdą wersję z istniejącą historią i blokuje zapis przy konflikcie. Format 4 nadal można zaimportować. Nowe wersje zapisywane po odtworzeniu zachowują kolejność i otrzymują kolejne identyfikatory archiwum.

### NutriChef 2.23

Synchronizacja nowo zapisanej listy offline może uwzględnić nowszą rewizję tygodnia, gdy wszystkie pozycje zakupowe i ich kolejność są identyczne. Odhaczenia są zapisywane z nowszą rewizją, więc równoległe zmiany jadłospisu i budżetu zostają zachowane. Zmiana checklisty nadal wymaga ręcznego uzgodnienia.

### NutriChef 2.25

preview_stock_transfer sprawdza przeniesienie całej partii i zwraca terminy oraz różnice rezerwacji. transfer_stock wymaga dodatkowo daty podglądu i rewizji kalendarza. Operacja zachowuje identyfikator i ilość partii. Zmiana lokalizacji nie wydłuża dotychczasowego terminu w planie.

### NutriChef 2.26

compare_shop_prices przyjmuje product_id i zwraca ceny jednostkowe z ostatniego zapisanego dnia zakupów w każdym sklepie. Dla kilku pozycji z tego samego dnia stosuje wartość całkowitą podzieloną przez sumę ilości. Bez jawnego powiązania rozpoznaje nazwę katalogową i alias w tej samej jednostce.

### NutriChef 2.27

preview_open_package przyjmuje lot_id, opened_on, after_opening_until (data z etykiety albo null) i expected_revision. Podgląd pokazuje wpływ na termin FEFO oraz rezerwacje. open_package wymaga dodatkowo daty podglądu i rewizji kalendarza.

### NutriChef 2.28

get_cooking_costs zwraca koszty zapisanego rozchodu składników z podziałem na partie. Przy zapisie gotowania kwota jest proporcjonalna do ilości z pozycji paragonu i zapisywana w groszach. Brak powiązania z paragonem skutkuje kosztem nieznanym. Starsze wpisy zachowują status kosztu nieustalonego. Budżet nadal odzwierciedla wydatki zakupowe.

### NutriChef 2.29

get_monthly_budget przyjmuje opcjonalny month w formacie RRRR-MM. Paragony są przypisane według daty zakupu, a ręczne pozycje według poniedziałku tygodnia, ponieważ nie mają własnej daty. Koszty gotowania i strat są prezentowane obok wydatków, bez ponownego doliczania.

### NutriChef 2.30

get_monthly_calendar przyjmuje opcjonalny month jako RRRR-MM. Zwraca wszystkie daty miesiąca wraz z poniedziałkiem tygodnia, indeksem dnia i wpisanymi posiłkami oraz ich blokadami. Wynik obejmuje tygodnie zaczynające się w poprzednim miesiącu.

### NutriChef 2.31

simulate_copy_week przyjmuje week i week_revision tygodnia docelowego, source_week i source_revision tygodnia źródłowego oraz expected_revision rejestru. Kopiuje posiłki od dzisiejszej daty do wolnych miejsc, zachowując istniejące wpisy, zakupowy budżet i listę zakupów. commit_plan sprawdza także aktualność źródła.

### NutriChef 2.32

Produkty przyjmują opcjonalne nutrition: kcal, protein, fat, carbs i fiber na 100 g, 100 ml lub 1 sztukę zgodnie z jednostką produktu. estimate_recipe_nutrition zwraca szacunek dla wskazanej liczby porcji, źródło i listę braków. Ręczne wartości w przepisie mają pierwszeństwo. Podczas planowania zapisywany jest wyłącznie kompletny szacunek.

### NutriChef 2.33

generate_menu obsługuje priority=weighted oraz weights z polami cost, time i stock od 0 do 100. Co najmniej jedna waga musi być dodatnia. Suma wag jest dowolna. Kryteria są skalowane względem kandydatów danego posiłku. Dotychczasowe tryby zachowują kolejność i ograniczenia.

### NutriChef 2.34

Wagi generatora przyjmują opcjonalne variety i leftovers od 0 do 100. variety premiuje mniejszą liczbę wystąpień nazwy dania w planie. leftovers premiuje mniejszy udział niewykorzystanych ilości w zaplanowanych zakupach świeżych produktów. Starsze wywołania bez nowych pól przyjmują dla nich wagę zero.

### NutriChef 2.35

Profil przyjmuje menuWeights zgodne z polami weights generatora. Przekazanie null usuwa zapisane preferencje. Pominięcie pola w starszej edycji zachowuje ustawienia. generate_menu w trybie weighted może użyć zapisanych wag, jeśli wywołanie nie podaje własnych.

### NutriChef 2.36

Wynik generate_menu w trybie weighted zawiera weights_source o wartości profile lub request, zależnie od źródła wag.

### NutriChef 2.37

generate_menu zwraca coverage z liczbą planowanych miejsc (target), zachowanych posiłków (kept), nowych propozycji (added) i pustych miejsc (missing) w wybranym zakresie. Szczegóły braków nadal zwraca unfilled.

### NC-001-R1 · Powiązania receptur

`preview_recipe_links` przyjmuje poniedziałek w polu `week`. Zwraca
`changes`, `unresolved` oraz rewizje tygodnia i rejestru.
Po zatwierdzeniu podglądu wywołaj `apply_recipe_links` z `week`,
`week_revision` i `registry_revision`. Ponowne zatwierdzenie z aktualnymi
rewizjami zwraca `applied: false`, jeżeli nic nie zostało do zapisania.

`recipe_link_status`: `persisted` oznacza zapisany identyfikator, `inferred`
jednoznaczne dopasowanie starszego wpisu, `unresolved` brak dopasowania,
a `not_applicable` jawnie ręczne danie.

Rewizja wersji receptury powstaje przy archiwizacji, więc bieżąca receptura nie
ma identyfikatora wersji, który można zapisać podczas planowania. Nowy posiłek
zapisuje kopię składników, ilości, porcji, wartości odżywczych i instrukcji.
Migracja starszych posiłków dodaje wyłącznie UUID, ponieważ historycznych
instrukcji nie można odtworzyć z bieżącej receptury.

### NC-002 · Czas poranny

`morningMinutes` pozostaje sumą znanych efektywnych minut porannych.
`effective_morning_minutes` wynosi `null`, gdy nie da się ustalić całej sumy.
`planned_morning_minutes` przedstawia wariant po wykonaniu przygotowań.
`morning_conditional` sygnalizuje brak potwierdzenia etapu wieczornego.
Rozbicie `morning_meals` zawiera czas całkowity, aktywny, przewidywany i efektywny,
status przygotowań oraz źródło parametrów. Przy nierozpoznanym przygotowaniu
efektywny czas jest konserwatywnym oszacowaniem opartym na czasie całkowitym.
Starsze posiłki z UUID i zgodnymi nazwą, gramaturami, porcjami oraz czasem
całkowitym mogą odczytać bieżące parametry z oznaczeniem `legacy_recipe_estimate`.
Odczyt tego oszacowania nie uzupełnia historycznych danych.

### NC-003 · Propozycje Meal prep

`simulate_plan` i `validate_plan` przyjmują `meal_prep_only: true` jako
alternatywę dla zmiany posiłku. Wynik `meal_prep` obejmuje propozycje, partie
do wykorzystania, zadania spoza bieżącego planu, konflikty i poranny bilans.
Generator i symulacje kopiowania lub przenoszenia używają tego samego podglądu.
`get_overview` w widoku dashboard zwraca podgląd bez tworzenia symulacji.

`commit_plan` przyjmuje opcjonalne `meal_prep: [{key, location}]` i wymaga
`confirm_storage: true` przy zapisie wybranych propozycji. Brak wyboru
zachowuje poprzednie zachowanie zatwierdzania jadłospisu. W trybie
`meal_prep_only` zapis dotyczy rejestru, a rewizja jadłospisu nie rośnie.
Zapis korzysta z istniejącej transakcji, rewizji, klucza idempotencji i historii.
Liczba narzędzi MCP pozostaje równa 46.

Własna receptura może zawierać `prepDependencies: [{recipeId, portions}]`,
gdzie porcje dotyczą jednej porcji posiłku. Posiłek zapisuje powiązania w
metadanych. Rejestr przygotowań może zawierać `origin`, `generationKey`,
`targets`, `instructions` i `activeMinutes`. Każdy przydział w `targets`
wskazuje datę i slot posiłku, identyfikator jego receptury i liczbę porcji.
Starsze rekordy pozostają zgodne. Zadanie nie dodaje surowców do zakupów ani
nie rozlicza zapasów. Nadwyżka partii wymaga osobnego sprawdzenia składników.
Wydajność półproduktu pochodzi z bieżącej receptury, a powiązania są
jednopoziomowe. Termin po potwierdzeniu ogranicza się do daty posiłku.

### NC-003-R1 · Bilans partii i wolne porcje

`meal_prep.batch_balance.ingredients` zwraca wymagania pełnej partii
(`full`), gramaturę już ujętą w posiłkach (`covered`) oraz przyrost
(`additional`). `batch_balance.weeks` zwraca różnice rezerwacji i zakupów
według tygodnia przygotowania oraz koszt dodatkowy lub `null`.
Tylko zaakceptowane zadania w statusie planned wnoszą dodatkowy popyt.
Brak zgodnych gramatur dla jawnej zależności wyklucza propozycję i zgłasza konflikt.

Partia może zapisać `batchIngredients`, `batchSnapshot` i `consumedPortions`.
Wolna ilość to liczba porcji partii pomniejszona o przydziały oraz porównywalny
rozchód wolnych porcji. Posiłek używający wolnej porcji jest zapisywany wraz
z aktualizacją licznika w transakcji `commit_plan`. Historyczne rekordy used
nie są dostępne do planowania. Snapshoty przydziałów chronią przed ponownym
wykorzystaniem przy zmianie receptury pod tym samym identyfikatorem.
`meal_prep.assignment_changes` przedstawia proponowane zwolnienia.

### NC-003-R2 · Potwierdzenie rozchodu partii

- B04: starszy rekord z samym `plannedMeal` rezerwuje wszystkie porcje,
  ponieważ nie zawiera liczbowego przydziału. Jeśli istnieje `targets`,
  przydziały liczone są wyłącznie z tej listy.
- B05: istniejące narzędzie `cook_meal` obsługuje drugi wariant
  `{prep_id, expected_revision, idempotency_key}`. Rozlicza pełne gramatury
  z `batchIngredients` według FEFO, szanując cudze rezerwacje. Zapisuje
  `stockSettlement` i status ready w tej samej transakcji co rozchód i historia.
  Ponowienie tego samego klucza zwraca zapisany rozchód bez kolejnej mutacji.
  Starsze zadania bez znanych gramatur nie otrzymują wstecznego rozchodu.
- B06: zatwierdzenie wybranych przygotowań sprawdza budżet tygodnia jadłospisu
  i każdego tygodnia przygotowania, z rzeczywistymi wydatkami z tych tygodni.

### NC-003-R3 · Przydział rozliczonej partii i kopiowanie

W partii z `stockSettlement` pokrycie posiłku wynika z faktycznej
gramatury pełnej partii i liczby porcji aktualnego przydziału. Pominięcie
posiłku może zmienić przydziały. Rozchód oraz bilans rozliczonej partii
pozostają zapisane. Podgląd ponownego przydziału pokazuje zerowy przyrost
zapotrzebowania z tytułu już rozliczonych surowców.

`simulate_copy_day` oraz `simulate_copy_week` odłączają kopię posiłku
od źródłowej gotowej porcji. Resztka bez pełnego zapisu receptury i
gramatur pozostaje na dacie źródłowej, a podgląd zgłasza
`copy_prepared_meal_missing_recipe`. Kontrakty narzędzi MCP pozostają zgodne.

### NC-004 · Walidacja jadłospisu

Pole `valid` na głównym poziomie odpowiedzi nadal opisuje zgodność operacji
z dotychczasowymi kontrolami. Pole `validation.complete` opisuje pokrycie
slotów wskazanego zakresu, a `validation.ready_to_commit` warunki zapisu.
Pola `validation.issues` mają kod, poziom BLOCKER / ERROR / WARNING / INFO,
kategorię, komunikat i flagę `blocking`. Identyfikatory daty, slotu,
receptury i przygotowania zależą od konkretnego komunikatu.
`validation_changes` podaje problemy sprzed zmiany, rozwiązane, nowe i pozostające.

`validate_plan` może ocenić zapisany tydzień wyłącznie na podstawie `week`,
`week_revision` i `expected_revision`. Opcjonalne `validation_scope`
w walidacji, symulacji i generatorze przyjmuje `mode` (draft, partial,
complete, prep_only), daty `start` i `end` w obrębie tygodnia oraz
`slot` dla zakresu jednodniowego. Pojedyncza zmiana domyślnie ocenia jeden
slot. Generator domyślnie ocenia generowane daty. Do wskazania sumy 35 slotów
użyj wyraźnego zakresu siedmiu dni z profilem pięciu posiłków.

Wynik budżetu przy niepełnych cenach to `within_budget: null`, chyba że już
znane kwoty przekraczają limit. Wskaźniki poszczególnych składników
odżywczych podają liczbę znanych wartości, sumę częściową oraz pełną sumę
lub `null`. Niepotwierdzony skład oznacza nieustalone bezpieczeństwo.
Zatwierdzenie ponawia ocenę na aktualnych danych z wybranymi przygotowaniami,
zachowując kontrolę rewizji, izolację i atomowość.

### NC-004-R1 · Wykluczenia, czas zależny i dla jakiej ilości brakuje zapasów

- Powtórne włączenie posiłku, cofnięcie i import przyszłych aktywnych posiłków
  podlegają bieżącym wykluczeniom. Import dawnych posiłków zachowuje ich historię.
- Zakres jednego slotu ogranicza kompletność. Dla śniadań raport ocenia łączny
  czas obu śniadań, z zachowaniem rozróżnienia czasu planowanego i efektywnego.
  Symulacja oraz zatwierdzenie oceniają także dni, których poranne posiłki
  zmieniono poza zakresem kompletności. `get_overview` przyjmuje opcjonalny
  `validation_scope` dla widoku pulpitu.
- `purchases_required` wskazuje datę, slot lub partię, produkt, wymaganą ilość
  i pozostały niedobór. `reasons` może wskazać wyczerpanie wolnego zapasu,
  wcześniejsze rezerwacje, przeterminowaną partię lub zapas dostępny po dacie
  posiłku. `purchase_availability: "unknown"` oznacza, że zakup nie jest
  potwierdzony. `prep_ingredient_settled` dokumentuje pokrycie z rozliczonej
  partii. `ingredient_unit_mismatch` odróżnia niezgodność z katalogiem od błędu
  schematu wejściowego.
- `validation_changes.changed` podaje `before`, `after` i `worsened` dla
  problemów o zachowanej tożsamości. Pogłębienie przekroczenia obowiązującego
  limitu lub nowy status blokujący wpływa na gotowość do zatwierdzenia.

### Produkty ważone kupowane na sztuki

- Pozycja paragonu z bazową jednostką `g` może zawierać opcjonalne
  `pieceCount`, czyli policzoną liczbę sztuk. Przykład: `quantity:500`,
  `unit:"g"`, `purchase:{quantity:0.5,unit:"kg"}`, `total:5.7`, `pieceCount:3`.
- Szacunek masy sztuki to suma gramów podzielona przez sumę policzonych sztuk.
  Zakupy bez policzonej liczby sztuk nie wpływają na średnią.
- `update_meals` i symulacja dla własnego dania przeliczają składnik wpisany
  w `szt.` na gramy, gdy istnieje pomiar dla produktu. `get_week` nadal zwraca
  ilość i jednostkę używaną w bilansie, a dodatkowo `piece_count` oraz
  `weight_estimated`. Zapisana masa jest migawką dla posiłku. Gramatura z
  paragonu obejmuje produkt w formie zakupu i nie jest masą części jadalnej.

## NC-004A · Nawodnienie (2.42.0)

Lista zawiera 56 narzędzi, w tym 46 dotychczasowych. `get_capabilities` zwraca
`hydration: true`, a `get_schema_info.hydration` udostępnia schematy napoju,
wpisu i ustawień w wersji 1. Główna wersja formatu kopii pozostaje 5.

| Narzędzie | Argumenty operacji | Odpowiedź |
|---|---|---|
| `list_beverages` | Brak | `revision`, katalog z domyślną objętością, kolejnością i ulubionymi |
| `write_beverage` | Opcjonalne `id`, `beverage`, rewizja i klucz | Zapisana definicja, rewizja i ID zdarzenia |
| `record_beverage_intake` | 1–20 `entries`, rewizja i klucz | Wpisy z identyfikatorami, obliczeniami, migawkami i datami |
| `get_beverage_intake` | `start`, `end`, `category`, `status`, `limit`, `offset` (opcjonalne) | 0–100 rekordów, `next_offset`, `revision` |
| `update_beverage_intake` | `id`, `changes`, opcjonalne `replace`, rewizja i klucz | Wpis z korektą; `planned` → `drunk` zachowuje ID |
| `delete_beverage_intake` | `id`, rewizja i klucz | Rewizja i ID zdarzenia do cofnięcia |
| `undo_hydration_change` | `event_id`, rewizja i klucz | Odwrócone zmiany, o ile wpisy i partie nie były później edytowane |
| `get_hydration_report` | Opcjonalne `start` i `end`, maks. 366 dni | Dni, objętości, kategorie, pokrycie danych, cele i średnia z dni z danymi |
| `get_hydration_settings` | Brak | Datowane ustawienia i rewizja |
| `update_hydration_settings` | `settings`, rewizja i klucz | Wersja celu od określonej daty, rewizja i ID zdarzenia |

Pola zapisu to `expected_revision` z odczytu i `idempotency_key` tworzony raz
dla danej operacji. Po dwuznacznym wyniku sieci ponów identyczne żądanie z tym
samym kluczem. Wpisy przyjmują `at` ze strefą UTC lub przesunięciem,
`volume_ml` jako całkowite ml i `status` `planned`, `drunk` lub `zero`.
`zero` potwierdza dzień bez napojów. Daty raportu są w strefie Europe/Warsaw.

Przykład zapisu dwóch kaw i wody, 900 ml łącznie. Jeżeli rodzaj kawy jest nieznany,
użyj nazwy „Kawa” bez podawania kofeiny lub domniemanych dodatków.

```json
{"expected_revision":0,"idempotency_key":"napoje-20261203-01","entries":[
  {"name":"Kawa","category":"coffee","volume_ml":200,"at":"2026-12-03T08:00:00+01:00","status":"drunk"},
  {"name":"Kawa","category":"coffee","volume_ml":200,"at":"2026-12-03T10:00:00+01:00","status":"drunk"},
  {"beverage_id":"still","volume_ml":500,"at":"2026-12-03T11:00:00+01:00","status":"drunk"}
]}
```

Zwracany zapis zawiera `revision`, `event_id`, `records` i `replayed`.
`caffeine: null` oznacza brak danych, a `mg: 0` z jakością `known` oznacza
potwierdzone zero. Dodatki w ml mieszczą się w podanej objętości. Jawne
`meal.nutrition_in_meal` pomija powtórne dodanie wartości odżywczych do sumy,
jeśli powiązany zapis spożycia odpowiada migawce posiłku. `stock: true` wymaga
osobnego potwierdzenia, stosuje FEFO i chroni rezerwacje. `shopping: true`
pokazuje zapotrzebowanie produktu w raporcie planowanych napojów. Nie wpisuje
automatycznie wydatku ani pozycji na listę zakupów.

Historię przechowują trzy addytywne tabele D1. Kopia zawiera wpisy, migawki
i historię wyłącznie przy zaznaczeniu uwzględnienia danych monitoringu.
Przy odtwarzaniu należy przekazać `hydration_revision` z podglądu. Import
odrzuca różny dziennik na zajętym koncie. Samo odtworzenie nie realizuje rozchodu.
Systemowe powiadomienia zależą od zgody przeglądarki i od otwartej aplikacji.

### NutriChef 2.42.1 — kopie i wariant bazy

`get_capabilities` raportuje wersję aplikacji 2.42.1 oraz obsługę nawodnienia.
`get_schema_info.physical_schema_variant` zwraca `base`, `hydration-0005` albo `unknown`.
Numer schematu API pozostaje 5. MCP udostępnia 56 narzędzi po wdrożeniu.
Pełna kopia logiczna konta po migracji obejmuje osiem tabel.
Skrypt `scripts/recovery-restore.mjs` przyjmuje również zaszyfrowane kopie 2.41.3 i 2.41.4.

### NC-004B-R1 — rejestr osobisty

Wariant fizyczny `medications-0006` zawiera 11 tabel. Stare warianty pozostają odtwarzalne.
Nowe narzędzia: `list_medications`, `write_medication`, `get_medication_schedule`, `write_medication_schedule`, `record_medication_intake`, `update_medication_intake`, `get_medication_history`, `get_medication_stock`, `write_medication_stock`, `get_medication_report`, `check_medication_interactions`, `get_medication_settings`, `update_medication_settings` i `undo_medication_change`.

Przed użyciem MCP właściciel włącza ten dostęp w aplikacji. Każda mutacja wymaga rewizji i klucza operacji. Potwierdzenie wymaga jawnego wystąpienia, czasu, ilości i jednostki. Reguły użytkownika mają wskazać źródło i datę weryfikacji. Wynik ogólny pozostaje niezweryfikowany. Powiadomienia lekowe są wyświetlane tylko podczas korzystania z aplikacji.

W 2.43.2 zachowane są dotychczasowe identyfikatory wystąpień. Przesunięcie terminu w wersji rozpoczynającej się dzisiaj można potwierdzić przez `schedule.replacements` (pary `from`, `to`). `schedule.accept_new_times` oznacza świadome dodanie nowych terminów. Niejednoznaczna zmiana wymaga tej decyzji przed zapisem.

`get_medication_history` obsługuje `history_type: "intakes"` (plan i przyjęcia) oraz `"operations"` (historia operacji). Bez argumentów pozostaje odczytem technicznym. Filtry `start` i `end` są domknięte, a `limit`, `offset` i `next_offset` służą do stronicowania. Filtr daty operacji pomija wcześniejsze zdarzenia bez zapisanej daty. Dziennik używa daty przyjęcia, jeśli została zapisana, lub daty planowanej.

Przyjęcie może zawierać odwołania do posiłku i napoju. Zgodność porównuje zapisane rzeczywiste czasy, w tym `meal_actual_at` podane przez użytkownika. Brak danych daje `unknown`, a brak reguły `not_applicable`. Prognoza zapasów podaje horyzont w `horizon_days`. Przypomnienia są widoczne w aplikacji.

W 2.43.3 `get_medication_schedule.effective_as_needed` zwraca harmonogramy doraźne obowiązujące **teraz**, z pominięciem wersji historycznych i preparatów zarchiwizowanych. W zapisie nowego przyjęcia doraźnego obowiązywanie jest sprawdzane dla chwili zapisu i podanej chwili przyjęcia w tym dniu. Korekta istniejącego zapisu pozostaje dostępna po zawieszeniu lub archiwizacji.

Zmiana harmonogramu w minucie zaplanowanej dawki zachowuje dotychczasowe wystąpienie. Przy mapowaniu przesunięcia na godzinę bieżącą lub minioną `schedule.accept_elapsed_replacements: true` świadomie stosuje nową godzinę od kolejnych dni. Zapisane potwierdzenia pozostają bez zmian.

W korekcie przyjęcia pominięte pola powiązań zachowują zapisane wartości. `meal: null` i `beverage_id: null` usuwają identyfikator oraz jego migawkę czasową. `meal_actual_at: null` i `beverage_actual_at: null` usuwają wyłącznie migawkę czasową. Zmiana przelicza zgodność. Rzeczywista godzina napoju pochodzi z powiązanego wpisu spożycia i może zostać ponownie pobrana przez podanie `beverage_id`.
