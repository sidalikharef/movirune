import ts from 'typescript-eslint'
export default [...ts.configs.recommended, {ignores:['**/dist/**','**/dist-fixture/**','**/src-tauri/**','target/**','**/.next/**','**/.astro/**','**/out/**','**/next-env.d.ts']}]
