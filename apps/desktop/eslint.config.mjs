import config from "../web/eslint.config.mjs"
export default [...config, { files: ["app/**/*.ts","app/**/*.tsx"], rules: {"react-hooks/rules-of-hooks":"error"} }]
