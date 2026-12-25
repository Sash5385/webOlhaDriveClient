/* global __TRAINER_V__ */
// Адреса тренажера з відбитком файлу (див. trainerHash у vite.config.js): нова версія тренажера — нова адреса,
// тож кеш service worker не показує стару після оновлення.
export const TRAINER_URL = '/trainer/index.html?v=' + (typeof __TRAINER_V__ === 'string' ? __TRAINER_V__ : 'dev')
