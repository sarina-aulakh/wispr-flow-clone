'use strict';

// Multi-word patterns matched longest-first (order is significant within same length)
const PATTERNS = [
  { w: ['open', 'square', 'bracket'],   out: '[' },
  { w: ['close', 'square', 'bracket'],  out: ']' },
  { w: ['console', 'dot', 'log'],       out: 'console.log(' },
  { w: ['triple', 'equals'],            out: '===' },
  { w: ['double', 'equals'],            out: '==' },
  { w: ['for', 'loop'],                 out: 'for (let i = 0; i < ; i++) {' },
  { w: ['if', 'statement'],             out: 'if () {' },
  { w: ['open', 'paren'],               out: '(' },
  { w: ['close', 'paren'],              out: ')' },
  { w: ['open', 'bracket'],             out: '{' },
  { w: ['close', 'bracket'],            out: '}' },
  { w: ['new', 'line'],                 out: '\n' },
];

// Single-word substitutions
const SINGLE = new Map([
  ['dot',       '.'],
  ['equals',    '='],
  ['arrow',     '=>'],
  ['semicolon', ';'],
  ['colon',     ':'],
  ['comma',     ','],
  ['return',    'return'],
]);

// All words that participate in pattern matching — used for keyword counting and
// as a stop signal when consuming words for camelCase
const KEYWORD_TRIGGERS = new Set([
  ...SINGLE.keys(),
  'function',
  'camel',
  ...PATTERNS.flatMap((p) => p.w),
]);

function toCamelCase(words) {
  return words
    .map((w, i) => {
      const lower = w.toLowerCase();
      return i === 0 ? lower : lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join('');
}

function isKeyword(word) {
  return KEYWORD_TRIGGERS.has(word.toLowerCase());
}

function applyCodeMap(text) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const tokens = [];
  let i = 0;

  while (i < words.length) {
    const w = words[i].toLowerCase();

    // "camel case" <one-or-more non-keyword words> → camelCaseIdentifier
    if (w === 'camel' && words[i + 1]?.toLowerCase() === 'case') {
      i += 2;
      const parts = [];
      while (i < words.length && !isKeyword(words[i].toLowerCase())) {
        parts.push(words[i]);
        i++;
      }
      tokens.push(parts.length ? toCamelCase(parts) : 'camelCase');
      continue;
    }

    // "function" <name> → "function name"  (user supplies parens/brace explicitly)
    if (w === 'function') {
      const name = words[i + 1];
      if (name && !isKeyword(name.toLowerCase())) {
        tokens.push(`function ${name}`);
        i += 2;
      } else {
        tokens.push('function');
        i++;
      }
      continue;
    }

    // Multi-word patterns
    let matched = false;
    for (const p of PATTERNS) {
      const len = p.w.length;
      if (i + len > words.length) continue;
      if (p.w.every((pw, k) => words[i + k].toLowerCase() === pw)) {
        tokens.push(p.out);
        i += len;
        matched = true;
        break;
      }
    }
    if (matched) continue;

    // Single-word substitutions
    const sub = SINGLE.get(w);
    if (sub !== undefined) {
      tokens.push(sub);
      i++;
      continue;
    }

    // Passthrough
    tokens.push(words[i]);
    i++;
  }

  return postProcess(tokens);
}

function postProcess(tokens) {
  let result = tokens.join(' ');
  result = result
    .replace(/ ([.;:,)\]}])/g, '$1')         // no space before these
    .replace(/([(\[]) /g, '$1')               // no space after ( and [
    .replace(/\. ([a-zA-Z_$0-9])/g, '.$1')   // no space after . in member access
    .replace(/([a-zA-Z_$0-9]) \(/g, '$1(')  // no space before ( after identifier
    .replace(/ \n/g, '\n')
    .replace(/\n /g, '\n');
  return result.trim();
}

// Count how many recognised code keywords appear in text (used for auto-detection)
function countCodeKeywords(text) {
  return text
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => KEYWORD_TRIGGERS.has(w)).length;
}

module.exports = { applyCodeMap, countCodeKeywords };
