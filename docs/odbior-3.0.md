# Odbiór NutriChef 3.0

## Decyzja o wydaniu

3.0.0 pozostaje w przygotowaniu. Poniższe wyniki dotyczą kodu odbiorczego z numerem 2.37.0 i izolowanych danych. Adres Sites, wiązanie bazy i produkcyjne rekordy pozostały bez zmian. Zewnętrzny audyt bazowej wersji potwierdził 44 narzędzia MCP, API 3.0, schemat 5 i połączenie z bazą. Lokalne testy porównały kontrakty HTTP i MCP.

| Zgłoszenie | Wynik odbioru |
| --- | --- |
| 1–2. Generator | Pusta baza daje 10 z 10 pozycji, a znany katalog z cenami i wartościami odżywczymi daje 35 z 35 i pozwala zapisać plan. Przy ograniczeniach wykluczających cały katalog brakujące sloty blokują zapis. Obiady mają kategorię obiadu, a powtórzenia ogranicza limit profilu i kolejność wyboru. |
| 3–4. Walidacja | 17 min rano, niedozwolone II śniadanie i błędna kategoria dają `ERROR` i `valid=false`. Pięć niezależnych statusów opisuje zakres, dane, budżet i gotowość. |
| 5. Katalog zewnętrzny | Otwarte. `external_catalog=false`. Brak zweryfikowanego połączenia z dostawcą w zasobach Sites. |
| 6–7. Metadane | Dodane pola opcjonalne. Starszy zapis nadal działa. Masa po odsączeniu i część jadalna są informacyjne, bez automatycznej konwersji bilansu. Harmonogram rozdziela etap wieczorny i poranny oraz czasy czynności, pracując zachowawczo bez nakładania działań. |
| 8. README | Dodano w katalogu głównym wraz z dokumentacją architektury, migracji i kontraktów. |

## Wykonane testy

- `npm test`: 53 z 53 testów. Zakres obejmuje funkcje domenowe, integrację workera i SQLite, kontrakt 44 narzędzi, migrację starszego rekordu, odrzucenie żądań anonimowych i cross-site, izolację kont, rewizje, idempotencję i wycofanie transakcji.
- Rolling Menu sprawdzono przy zapisie dwóch tygodni, zmianie rewizji drugiego tygodnia i wymuszonej awarii zapisu historii. Zamiennik z niezgodnej grupy jest odrzucany, a ilość dozwolonego zamiennika przelicza wartości i koszt pełnych opakowań.
- Przeglądarkowy E2E w Chrome, podgląd 390 px: pusty plan, dolna nawigacja, przełączenie motywu oraz podgląd 10 pozycji na niedzielę i poniedziałek bez możliwości zapisu z brakującymi danymi.
- Przeglądarkowy E2E OCR: syntetyczny PNG → OCR w przeglądarce → edytowalny formularz → zapis w bazie podglądu. Formularz odczytał nazwę sklepu, datę, pozycję i sumę 8,00 zł.

## Otwarte kryteria

| Priorytet | Kryterium | Jak zamknąć |
| --- | --- | --- |
| P0 | Próba infrastruktury używanej w wydaniu | Uruchomić izolowany test Sites z D1 i rzeczywistą autoryzacją. Porównać macierz kontraktów i sprawdzić transakcję dwóch tygodni bez użycia rekordów użytkownika. |
| P0 | iPhone i pełny odbiór interfejsu | Sprawdzić Safari, aparat, format zdjęcia, działanie trybu samolotowego oraz synchronizację po powrocie sieci na koncie testowym. |
| P1 | Zewnętrzne źródło katalogowe | Zweryfikować egress Sites i warunki dostawcy. Mierzyć timeout, odpowiedź błędną oraz awarię dostawcy. |
| P1 | Materiał paragonowy | Sprawdzić realne zdjęcia z nieostrością, rabatami i towarami ważonymi. Pozostaje ręczne potwierdzenie kwoty. |

## Szczegółowa macierz

| Scenariusze | Stan | Dowód lub brak |
| --- | --- | --- |
| T01–T02 | Częściowo | Migracja zachowuje przykładowy wcześniejszy rekord. Spis MCP potwierdza obecność kontraktów, pełne porównanie odpowiedzi historycznych pozostaje otwarte. |
| T03–T05 | Pokrycie automatyczne | 35 posiłków, różnice zakupów i rezerwacji, skalowanie wartości odżywczych. |
| T06–T08 | Pokrycie automatyczne | FEFO, rozchód i odrzucenie partii przeterminowanej w planie przygotowania poprzedniego wieczoru. |
| T09–T10 | Pokrycie automatyczne | Podział partii między tygodnie i zwolnienie po usunięciu posiłku. |
| T11–T13 | Pokrycie automatyczne | Warianty opakowań, terminy po otwarciu, trwały zapas rozdzielany między tygodnie. |
| T14–T15 | Pokrycie automatyczne | Jednokrotne rozliczenie wydatku, blokada ponownego przyjęcia oraz wykrycie duplikatu. |
| T16–T17 | Częściowo | Parser pozycji ważonej oraz rzeczywisty OCR syntetycznego PNG. Rabaty i nieczytelne realne zdjęcie wymagają dalszych prób. |
| T18–T19 | Częściowo | Wyszukiwanie w prywatnym katalogu EAN jest testowane. Zewnętrzny import pozostaje poza wdrożonym zakresem. |
| T20–T21 | Pokrycie automatyczne | Niepełne wartości, sumy makroskładników i koszt rozchodu. |
| T22 | Pokrycie automatyczne | Wydatek 4 zł i pełne opakowanie za 8 zł przekraczają limit 10 zł. Plan pozostaje bez zmian. |
| T23–T25 | Pokrycie automatyczne | Reguły śniadań oraz walidacja produktów z alkoholem. |
| T26 | Pokrycie automatyczne | Nieustalony status blokuje plan i zachowuje się po aktualizacji starszym kontraktem. |
| T27–T29 | Pokrycie automatyczne | Konflikty, podgląd bez zmiany planu i atomowe zatwierdzenie. |
| T30 | Pokrycie automatyczne | Wymuszona awaria historii cofa zapis tygodnia i klucza zatwierdzenia. Ponowienie tej samej operacji zapisuje plan jednokrotnie. |
| T31–T32 | Pokrycie automatyczne | Cofanie bez utraty niezależnej zmiany i zapis zużycia partii. |
| T33 | Częściowo | Pozostałe porcje trafiają do meal prep. Odrębna partia gotowego jedzenia pozostaje otwarta. |
| T34 | Pokrycie automatyczne | Niezależne oznaczenia gotowania i spożycia. |
| T35–T36 | Częściowo | Scalanie i konflikt przetestowane automatycznie. Pełny przebieg z trybem samolotowym na iPhonie pozostaje otwarty. |
| T37–T38 | Pokrycie automatyczne | Brak dostępu bez logowania i izolacja kont. |
| T39 | Częściowo | Tesseract rozpoznał plik PNG w Chrome. Próba sieciowa i OCR na iPhonie pozostają otwarte. |
| T40 | Pokrycie automatyczne | Prywatny eksport, podgląd, import i konflikt. |
| T41–T44 | Częściowo | Chrome 390 px, puste konto, przełącznik motywu, nawigacja i podgląd. Brakuje pełnych prób szerokości i Safari. |
| T45–T46 | Częściowo | Granice miesiąca i rezerwacje między tygodniami testowane. Potrzebny test przejścia daty w Warszawie i cyklu zakupowego na granicy tygodni. |
| T47 | Pokrycie automatyczne | Deduplikacja powiadomień. |
| T48–T49 | Częściowo | Izolacja i neutralizacja formuł CSV. Brak pełnego odbioru logów i importowanych dokumentów. |
| T50 | Pokrycie automatyczne | Odtworzenie kopii i przywrócenie zarchiwizowanej wersji przepisu. |
