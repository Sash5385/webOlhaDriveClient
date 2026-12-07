import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'

// Лінтер ловить лише реальні помилки (невизначені змінні, порушення правил хуків тощо).
// Стильові речі — попередження, щоб не блокувати деплой.
export default [
  { ignores: ['dist', 'dist-e2e', 'public', 'android', 'ios', 'node_modules'] },
  {
    files: ['src/**/*.{js,jsx}', 'tests/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...js.configs.recommended.rules,
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'no-unused-vars': 'off',
      'no-empty': 'warn',
    },
  },
]
