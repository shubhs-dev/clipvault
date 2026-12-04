import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['dist', 'coverage', '.agents'] },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, ...tseslint.configs.recommended, reactHooks.configs.flat.recommended],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-refresh': reactRefresh },
    rules: {
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
    },
  },
  // shadcn copies components in and owns them; they export variants next to components.
  { files: ['src/components/ui/**'], rules: { 'react-refresh/only-export-components': 'off' } },
  // The route tree file defines its root layout next to the routes on purpose.
  { files: ['src/router.tsx'], rules: { 'react-refresh/only-export-components': 'off' } },
)
