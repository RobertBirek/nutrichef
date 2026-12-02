# NutriChef

Prywatny planer kuchni i serwer MCP. Repozytorium zawiera interfejs PWA, worker Sites i migracje D1. Aplikacja produkcyjna ma własną, istniejącą instancję Sites. Podgląd deweloperski używa wyłącznie bazy SQLite w pamięci.

## Uruchomienie lokalne

Wymagany Node.js 24. Projekt nie potrzebuje instalowania zależności npm.

```sh
npm test
npm run dev
```

Otwórz `http://127.0.0.1:4173/`. Ścieżka `/__mobile` pokazuje widok 390 px. Testowa tożsamość w `tests/preview.mjs` służy wyłącznie do lokalnego podglądu.

## Dokumentacja

- [Kontrakty 44 narzędzi MCP](docs/mcp.md)
- [Architektura, migracje i droga do wydania 3.0](docs/architektura.md)
- [Raport odbiorczy](docs/odbior-3.0.md)
- [Dalszy rozwój](docs/rozwoj.md)

## Paragony

W module Paragony wybierz skan zdjęcia JPEG albo PNG. Aplikacja uruchamia lokalny silnik OCR, a następnie otwiera edytowalny formularz. Sprawdź datę, nazwę sklepu, gramatury, rabaty i sumę przed zapisem. Jeśli OCR nie odczyta zdjęcia lub urządzenie używa formatu HEIC, użyj JPEG/PNG albo wpisz pozycje w tym samym formularzu. Zapis paragonu i przyjęcie do zapasów są osobnymi operacjami.
