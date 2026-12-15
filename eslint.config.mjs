import obsidian from 'eslint-plugin-obsidianmd';

export default [
  { ignores: ['release/**'] },
  ...obsidian.configs.recommended,
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ['eslint.config.mjs', 'test/*.mjs', 'tools/*.mjs'] },
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
];
