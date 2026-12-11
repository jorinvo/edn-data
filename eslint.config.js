const tseslint = require('@typescript-eslint/eslint-plugin');
const eslintPluginPrettierRecommended = require('eslint-plugin-prettier/recommended');

module.exports = [
  {
    ignores: ['dist/'],
  },
  ...tseslint.configs['flat/recommended'],
  eslintPluginPrettierRecommended,
];
