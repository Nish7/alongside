import obsidian from 'eslint-plugin-obsidianmd';

export default [
  { ignores: ['release/**'] },
  ...obsidian.configs.recommended,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
];
