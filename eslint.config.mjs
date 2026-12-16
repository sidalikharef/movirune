import ts from 'typescript-eslint'
export default [...ts.configs.recommended, {ignores:['**/dist/**','**/src-tauri/**','target/**','**/.next/**','**/out/**','**/next-env.d.ts']}]
