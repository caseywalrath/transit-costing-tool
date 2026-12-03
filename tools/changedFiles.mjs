// Decision 0094 item 2: the file-list rule of the work cards ("change only the files the card lists") as a check.
// `check-changed-files.mjs` is the command; these are its pure parts.

/** A regular expression for a repository path pattern: `**` matches any number of folders, `*` and `?` stay inside one folder. */
export function globToRegExp(pattern) {
  let source = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i];
    if (c === '*' && pattern[i + 1] === '*') {
      const slash = pattern[i + 2] === '/';
      source += slash ? '(?:.*/)?' : '.*';
      i += slash ? 2 : 1;
    } else if (c === '*') source += '[^/]*';
    else if (c === '?') source += '[^/]';
    else source += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${source}$`);
}

/** The paths in `git status --porcelain=v1 -z` output, with both sides of a rename or copy. */
export function parsePorcelain(output) {
  const entries = output.split('\0').filter(Boolean);
  const paths = [];
  for (let i = 0; i < entries.length; i += 1) {
    const status = entries[i].slice(0, 2);
    paths.push(entries[i].slice(3));
    if (status.includes('R') || status.includes('C')) {
      i += 1;
      if (entries[i]) paths.push(entries[i]);
    }
  }
  return paths;
}

/** The file-list patterns in a list file: one per line; blank lines and lines starting with `#` are skipped. */
export function parseListFile(text) {
  return text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
}

/** The changed files no pattern allows, sorted and without duplicates. */
export function filesOutsideList(changed, patterns) {
  const expressions = patterns.map((pattern) => globToRegExp(pattern.replace(/^\.\//, '')));
  return [...new Set(changed)].filter((path) => !expressions.some((expression) => expression.test(path))).sort();
}
