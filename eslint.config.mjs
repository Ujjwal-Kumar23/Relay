import js from '@eslint/js'
import react from 'eslint-plugin-react'
import globals from 'globals'

export default [
  { ignores: ['**/dist/**'] },
  js.configs.recommended,
  { files: ['server/**/*.js', 'client/vite.config.js'], languageOptions: { globals: globals.node } },
  { files: ['server/browser/**/*.js'], languageOptions: { globals: { ...globals.node, ...globals.browser } } },
  {
    files: ['client/src/**/*.{js,jsx}'],
    languageOptions: { globals: globals.browser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { react },
    rules: { 'react/jsx-uses-vars': 'error' },
  },
]
