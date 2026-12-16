const MAX_KEYWORDS = 12;
/** A path with slashes, or a bare file name with an extension. */
const PATH_RE = /[\w.@~-]*(?:\/[\w.@-]+)+|[\w-]+(?:\.[\w-]+)*\.[A-Za-z]\w{0,5}/g;
const HAS_EXTENSION = /\.[A-Za-z]\w{0,5}$/;
/** Korean particles at the end of a word, kept only when at least two letters remain in front. */
const PARTICLE_RE = /(?<=[\p{L}\p{N}]{2})(?:으로|에서|에게|까지|부터|처럼|보다|이라|은|는|이|가|을|를|의|에|로|와|과|도|만)$/u;

/** Words to search a run by: the file names it mentions first, then the words of the text. */
export function keywordsOf(text) {
  const files = [];
  const prose = text.replace(PATH_RE, (match) => {
    const name = match.split('/').at(-1).replace(/\.+$/, '');
    // `PASS/FAIL` is two words, not a path.
    if (!HAS_EXTENSION.test(name) && !/^[~./]/.test(match)) return match;
    files.push(name);
    return ' ';
  });
  const words = prose
    .split(/[^\p{L}\p{N}_-]+/u)
    .map((word) => word.replace(/^[-_]+|[-_]+$/g, '').replace(PARTICLE_RE, ''))
    .filter((word) => word.length >= 2 && !/^\d+$/.test(word));
  const seen = new Set();
  const isNew = (word) => !seen.has(word.toLowerCase()) && seen.add(word.toLowerCase());
  return [...files, ...words].filter(isNew).slice(0, MAX_KEYWORDS);
}
