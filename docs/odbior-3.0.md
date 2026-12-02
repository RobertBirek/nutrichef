# Odbiór NutriChef 3.0

Stan 2.37.0. W lokalnej bazie testowej przeszło 45 testów. Wzmocniony scenariusz paragon → zapasy → zmiana dania przez MCP → gotowanie sprawdza blokadę innego posiłku, rezerwację 200 g, saldo 250 g, koszt zużycia 2,00 zł i jednokrotny wydatek 4,50 zł.

| Scenariusze | Stan | Dowód lub brak |
| --- | --- | --- |
| T01–T02 | Częściowo | Migracja zachowuje przykładowy wcześniejszy rekord. Spis MCP potwierdza obecność kontraktów, pełne porównanie odpowiedzi historycznych pozostaje otwarte. |
| T03–T05 | Pokrycie automatyczne | 35 posiłków, różnice zakupów i rezerwacji, skalowanie wartości odżywczych. |
| T06–T08 | Częściowo | Testy FEFO i ograniczeń rozchodu. Potrzebne osobne przypadki graniczne dla partii przeterminowanej i nadmiernej ilości. |
| T09–T10 | Pokrycie automatyczne | Podział partii między tygodnie i zwolnienie po usunięciu posiłku. |
| T11–T13 | Pokrycie automatyczne | Warianty opakowań, terminy po otwarciu, trwały zapas rozdzielany między tygodnie. |
| T14–T15 | Pokrycie automatyczne | Jednokrotne rozliczenie wydatku, blokada ponownego przyjęcia oraz wykrycie duplikatu. |
| T16–T17 | Częściowo | Parser sprawdzony na tekście pozycji ważonej. Rabaty i weryfikacja nieczytelnego zdjęcia wymagają próby w aplikacji. |
| T18–T19 | Częściowo | Wyszukiwanie w prywatnym katalogu EAN jest testowane. Zewnętrzny import pozostaje poza wdrożonym zakresem. |
| T20–T21 | Pokrycie automatyczne | Niepełne wartości, sumy makroskładników i koszt rozchodu. |
| T22 | Pokrycie automatyczne | Wydatek 4 zł i pełne opakowanie za 8 zł przekraczają limit 10 zł. Plan pozostaje bez zmian. |
| T23–T25 | Pokrycie automatyczne | Reguły śniadań oraz walidacja produktów z alkoholem. |
| T26 | Otwarte | Odrębna obsługa statusu nieustalonego wymaga weryfikacji. |
| T27–T29 | Pokrycie automatyczne | Konflikty, podgląd bez zmiany planu i atomowe zatwierdzenie. |
| T30 | Pokrycie automatyczne | Wymuszona awaria historii cofa zapis tygodnia i klucza zatwierdzenia. Ponowienie tej samej operacji zapisuje plan jednokrotnie. |
| T31–T32 | Pokrycie automatyczne | Cofanie bez utraty niezależnej zmiany i zapis zużycia partii. |
| T33 | Częściowo | Pozostałe porcje trafiają do meal prep. Odrębna partia gotowego jedzenia pozostaje otwarta. |
| T34 | Pokrycie automatyczne | Niezależne oznaczenia gotowania i spożycia. |
| T35–T36 | Częściowo | Scalanie i konflikt przetestowane automatycznie. Pełny przebieg z trybem samolotowym na iPhonie pozostaje otwarty. |
| T37–T38 | Pokrycie automatyczne | Brak dostępu bez logowania i izolacja kont. |
| T39 | Częściowo | OCR zdjęcia działa lokalnie z założenia implementacji. Brak odbioru sieciowego na urządzeniu. |
| T40 | Pokrycie automatyczne | Prywatny eksport, podgląd, import i konflikt. |
| T41–T44 | Otwarte | Odbiór interfejsu w obu motywach, przy wymaganych szerokościach i z pustym kontem. |
| T45–T46 | Częściowo | Granice miesiąca i rezerwacje między tygodniami testowane. Potrzebny test przejścia daty w Warszawie i cyklu zakupowego na granicy tygodni. |
| T47 | Pokrycie automatyczne | Deduplikacja powiadomień. |
| T48–T49 | Częściowo | Izolacja i neutralizacja formuł CSV. Brak pełnego odbioru logów i importowanych dokumentów. |
| T50 | Pokrycie automatyczne | Odtworzenie kopii i przywrócenie zarchiwizowanej wersji przepisu. |
