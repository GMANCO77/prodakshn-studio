# Продакшн Студио 0.20.0

[Быстрый запуск](../README.md) · [Сборка](../docs/setup.md) · [Библиотека графики](../docs/styles.md)

Веб-версия и приложение Electron опираются на общие контракты. [Сборщик](apps/worker/run.mjs) работает отдельно, получает задание и вызывает [рендер](../tools/studio_render.py).

В каталоге `studio` выполните `npm ci --ignore-scripts`, затем `npm run ui:mock`. Тестовый интерфейс откроется на [localhost:5199](http://localhost:5199/).
