import parser from "@typescript-eslint/parser"
import hooks from "eslint-plugin-react-hooks"
export default [{
  files: ["app/**/*.ts","app/**/*.tsx"],
  languageOptions: {parser},
  plugins: {"react-hooks":hooks},
  rules: {"react-hooks/rules-of-hooks":"error", "react-hooks/exhaustive-deps":"warn"}
}]
