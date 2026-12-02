# Architektura i migracje

- `public/` zawiera interfejs PWA, katalog wbudowanych receptur, wspólną logikę obliczeń oraz zasoby OCR.
- `worker/` udostępnia prywatne endpointy HTTP, JSON-RPC MCP, walidację, przepływy i zapis.
- `scripts/build.mjs` tworzy worker ESM z zasobami statycznymi. `.openai/hosting.json` wskazuje istniejący projekt Sites i wiązanie `DB`.
- `drizzle/` zawiera pięć migracji: tygodnie, rejestry, historię, symulacje i wersje przepisów.

## Dane i zgodność

Przechowywanie pozostaje zgodne ze schematem 5. Metadane dodano opcjonalnie do istniejących rekordów JSON. Puste pola starszych wpisów nie otrzymują pozornie potwierdzonych cen, alergenów i wartości odżywczych. Receptura bez przypisanej kategorii pozostaje dostępna do ręcznego użycia. Generator wybiera receptury z jawną kategorią.

Tygodnie, stan rejestru, historia zmian i identyfikatory symulacji są partycjonowane po tożsamości Sites. Środowisko testowe wstrzykuje syntetyczną tożsamość i osobną bazę. Przed produkcyjnym wydaniem potrzebny jest test na izolowanej instancji z rzeczywistym uwierzytelnieniem Sites.

Zapis planu stosuje kontrolę rewizji, idempotencję i sekwencję D1 batch. Dwa tygodnie Rolling Menu trafiają do jednej transakcji. Przywracanie kodu wymaga uwzględnienia opcjonalnych metadanych w klientach, które w starszej wersji nie znały tych pól.

## Katalog zewnętrzny

`external_catalog=false` opisuje faktyczną dostępność funkcji. Prywatne wyszukiwanie EAN korzysta z lokalnej kartoteki. Uruchomienie dostawcy wymaga osobnego sprawdzenia połączenia wychodzącego w Sites, licencji danych oraz warunków bezpiecznego ograniczenia zapytań do kodu EAN. Produkty z zewnątrz powinny trafiać do weryfikacji etykiety przed użyciem w regułach bezpieczeństwa.
