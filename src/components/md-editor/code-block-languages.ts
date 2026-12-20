export interface CodeLanguageOption {
  value: string | null;
  label: string;
  aliases: readonly string[];
  isCustom?: boolean;
}

export const COMMON_LANGUAGE_ALIASES: Readonly<
  Record<string, readonly string[]>
> = {
  arduino: ["ino"],
  bash: ["sh", "zsh", "shell-script", "bashrc"],
  c: ["h"],
  cpp: ["c++", "cc", "cxx", "hpp", "hh"],
  csharp: ["cs", "c#", "dotnet"],
  css: ["stylesheet"],
  diff: ["patch"],
  go: ["golang"],
  graphql: ["gql"],
  ini: ["toml", "conf", "cfg"],
  java: ["jsp"],
  javascript: ["js", "jsx", "mjs", "cjs", "node"],
  json: ["jsonc", "json5"],
  kotlin: ["kt", "kts"],
  less: [],
  lua: [],
  makefile: ["make", "mk"],
  markdown: ["md", "mdx", "gfm"],
  mermaid: ["mmd", "diagram", "flowchart", "sequence"],
  objectivec: ["objc", "obj-c", "mm"],
  perl: ["pl", "pm"],
  php: [],
  "php-template": [],
  plaintext: ["text", "txt", "none", "raw"],
  python: ["py", "py3"],
  "python-repl": ["pycon"],
  r: ["rlang"],
  ruby: ["rb"],
  rust: ["rs", "cargo"],
  scss: ["sass"],
  shell: ["console", "terminal", "cli"],
  sql: ["postgres", "postgresql", "mysql", "sqlite"],
  swift: [],
  typescript: ["ts", "tsx", "mts", "cts"],
  vbnet: ["vb"],
  wasm: ["wat", "webassembly"],
  xml: ["html", "xhtml", "svg", "vue", "svelte"],
  yaml: ["yml"],
};

const SUPPLEMENTAL_LANGUAGES = ["mermaid"] as const;

export function buildCodeLanguageOptions(
  registeredLanguages: readonly string[],
  plainLabel: string,
  currentLanguage: string | null | undefined,
): CodeLanguageOption[] {
  const normalizedCurrent = (currentLanguage ?? "").trim();
  const sorted = [
    ...new Set([...registeredLanguages, ...SUPPLEMENTAL_LANGUAGES]),
  ].sort((a, b) => a.localeCompare(b));

  const options: CodeLanguageOption[] = [
    {
      value: null,
      label: plainLabel,
      aliases: ["plain", "plaintext", "text", "txt", "none", "auto"],
    },
  ];

  if (
    normalizedCurrent.length > 0 &&
    !sorted.some(
      (lang) => lang.toLowerCase() === normalizedCurrent.toLowerCase(),
    )
  ) {
    options.push({
      value: normalizedCurrent,
      label: normalizedCurrent,
      aliases: [],
      isCustom: true,
    });
  }

  for (const lang of sorted) {
    if (lang === "plaintext") continue;
    options.push({
      value: lang,
      label: lang,
      aliases: COMMON_LANGUAGE_ALIASES[lang] ?? [],
    });
  }

  return options;
}

function scoreLanguageOption(
  option: CodeLanguageOption,
  query: string,
): number {
  const labelLower = option.label.toLowerCase();
  const valueLower = (option.value ?? "").toLowerCase();

  if (valueLower === query || labelLower === query) return 100;
  if (option.aliases.some((alias) => alias.toLowerCase() === query)) return 95;
  if (valueLower.startsWith(query) || labelLower.startsWith(query)) return 80;
  if (option.aliases.some((alias) => alias.toLowerCase().startsWith(query))) {
    return 75;
  }
  if (valueLower.includes(query) || labelLower.includes(query)) return 55;
  if (option.aliases.some((alias) => alias.toLowerCase().includes(query))) {
    return 45;
  }
  return 0;
}

export function filterCodeLanguageOptions(
  options: readonly CodeLanguageOption[],
  rawQuery: string,
): CodeLanguageOption[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return [...options];

  const scored = options
    .map((option) => ({
      option,
      score: scoreLanguageOption(option, query),
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.option.label.localeCompare(b.option.label);
    })
    .map((entry) => entry.option);

  const exactExists = scored.some(
    (opt) =>
      (opt.value ?? "").toLowerCase() === query ||
      opt.label.toLowerCase() === query,
  );
  if (!exactExists && /^[a-z0-9_+#.-]{1,32}$/i.test(rawQuery.trim())) {
    const customLang = rawQuery.trim().toLowerCase();
    scored.push({
      value: customLang,
      label: customLang,
      aliases: [],
      isCustom: true,
    });
  }

  return scored;
}
