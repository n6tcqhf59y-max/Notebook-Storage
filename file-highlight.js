(() => {
  const KW = {
    js: 'break case catch class const continue debugger default delete do else export extends finally for function if import in instanceof let new return static super switch this throw try typeof var void while with yield async await of from as',
    ts: 'break case catch class const continue debugger default delete do else export extends finally for function if import in instanceof let new return static super switch this throw try typeof var void while with yield async await of from as type interface enum implements private protected public readonly abstract declare namespace module satisfies keyof infer never unknown any',
    py: 'and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield None True False',
    java: 'abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while var record sealed permits yield',
    c: 'auto break case char const continue default do double else enum extern float for goto if inline int long register restrict return short signed sizeof static struct switch typedef union unsigned void volatile while',
    cpp: 'alignas alignof and and_eq asm auto bitand bitor bool break case catch char char8_t char16_t char32_t class compl concept const consteval constexpr constinit const_cast continue co_await co_return co_yield decltype default delete do double dynamic_cast else enum explicit export extern false float for friend goto if inline int long mutable namespace new noexcept not not_eq nullptr operator or or_eq private protected public register reinterpret_cast requires return short signed sizeof static static_assert static_cast struct switch template this thread_local throw true try typedef typeid typename union unsigned using virtual void volatile wchar_t while xor xor_eq',
    go: 'break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var true false nil',
    rs: 'as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while',
    sql: 'select from where and or not in is null like between join left right inner outer full on group by order having limit offset insert into values update set delete create table alter drop index primary key unique default as distinct union all case when then else end exists',
    sh: 'if then else elif fi for while until do done case esac in function select time coproc true false',
    bat: 'if else for in do goto call exit set setlocal endlocal echo pause rem exist defined equ neq lss leq gtr geq',
    ps1: 'begin break catch class continue data do dynamicparam else elseif end exit filter finally for foreach from function if in param process return switch throw trap try until using while param function $true $false $null',
    css: 'important media supports keyframes from to and or not only',
  };
  KW.jsx = KW.js; KW.tsx = KW.ts; KW.hpp = KW.cpp; KW.h = KW.c;

  const LANG_FROM_EXT = {
    '.txt': 'txt', '.log': 'txt', '.csv': 'txt',
    '.md': 'md', '.markdown': 'md',
    '.py': 'py', '.js': 'js', '.mjs': 'js', '.cjs': 'js',
    '.ts': 'ts', '.jsx': 'jsx', '.tsx': 'tsx',
    '.json': 'json', '.css': 'css', '.scss': 'css',
    '.html': 'html', '.htm': 'html', '.xml': 'html', '.vue': 'html',
    '.yml': 'yaml', '.yaml': 'yaml', '.toml': 'toml', '.ini': 'ini',
    '.sh': 'sh', '.bash': 'sh', '.bat': 'bat', '.cmd': 'bat', '.ps1': 'ps1',
    '.java': 'java', '.c': 'c', '.cpp': 'cpp', '.cc': 'cpp', '.h': 'c', '.hpp': 'cpp',
    '.go': 'go', '.rs': 'rs', '.sql': 'sql',
  };

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function wrap(cls, s) { return '<span class="fh-' + cls + '">' + esc(s) + '</span>'; }
  function setOf(s) { return new Set((s || '').split(/\s+/).filter(Boolean)); }

  function langFromExt(ext) {
    return LANG_FROM_EXT[String(ext || '').toLowerCase()] || 'txt';
  }

  function highlightMd(text) {
    const lines = String(text).split('\n');
    return lines.map((line) => {
      if (/^#{1,6}\s/.test(line)) return wrap('hd', line);
      if (/^(\s{0,3})([-*_]{3,})\s*$/.test(line)) return wrap('cm', line);
      if (/^\s*>/.test(line)) return wrap('cm', line);
      let out = '';
      const re = /(`[^`]*`)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*)|(\[[^\]]+\]\([^)]+\))/g;
      let last = 0, m;
      while ((m = re.exec(line))) {
        out += esc(line.slice(last, m.index));
        if (m[1]) out += wrap('str', m[1]);
        else if (m[2] || m[3]) out += wrap('kw', m[0]);
        else out += wrap('fn', m[0]);
        last = m.index + m[0].length;
      }
      out += esc(line.slice(last));
      return out;
    }).join('\n');
  }

  function highlightGeneric(text, lang) {
    const keywords = setOf(KW[lang] || '');
    const isPy = lang === 'py';
    const isCss = lang === 'css';
    const isYaml = lang === 'yaml' || lang === 'toml' || lang === 'ini';
    const lineCmt = isPy || isYaml ? '#' : (lang === 'bat' || lang === 'sql' ? null : (lang === 'sh' ? '#' : '//'));
    const lineCmt2 = lang === 'sql' || lang === 'bat' ? (lang === 'bat' ? /^(?:\s*)(?:rem\b|::)/i : /--/) : null;
    const block = !(isPy || isYaml || lang === 'sh' || lang === 'bat' || lang === 'ps1');
    const out = [];
    let i = 0;
    const s = String(text);
    const n = s.length;
    while (i < n) {
      if (block && s.startsWith('/*', i)) {
        let j = s.indexOf('*/', i + 2); if (j < 0) j = n - 2;
        out.push(wrap('cm', s.slice(i, j + 2))); i = j + 2; continue;
      }
      if (lineCmt && s.startsWith(lineCmt, i) && (i === 0 || s[i - 1] === '\n' || /[^\w$]/.test(s[i - 1]) || true)) {
        if (lineCmt === '//' || lineCmt === '#' || lineCmt === '--') {
          let j = s.indexOf('\n', i); if (j < 0) j = n;
          out.push(wrap('cm', s.slice(i, j))); i = j; continue;
        }
      }
      if (lang === 'sql' && s.startsWith('--', i)) {
        let j = s.indexOf('\n', i); if (j < 0) j = n;
        out.push(wrap('cm', s.slice(i, j))); i = j; continue;
      }
      if (lang === 'bat' && (s.startsWith('::', i) || /\brem\b/i.test(s.slice(i, i + 4)))) {
        if (s.startsWith('::', i) || /^(rem)\b/i.test(s.slice(i))) {
          let j = s.indexOf('\n', i); if (j < 0) j = n;
          out.push(wrap('cm', s.slice(i, j))); i = j; continue;
        }
      }
      const ch = s[i];
      if (ch === '"' || ch === "'" || (ch === '`' && (lang === 'js' || lang === 'ts' || lang === 'jsx' || lang === 'tsx' || lang === 'sh' || lang === 'ps1'))) {
        let j = i + 1, triple = isPy && s.startsWith(ch + ch + ch, i);
        if (triple) j = i + 3;
        const ender = triple ? ch + ch + ch : ch;
        while (j < n) {
          if (s.startsWith(ender, j)) { j += ender.length; break; }
          if (!triple && s[j] === '\\') j += 2;
          else j++;
        }
        out.push(wrap('str', s.slice(i, j))); i = j; continue;
      }
      if (isCss && ch === '#') {
        let j = i + 1;
        while (j < n && /[0-9a-fA-F]/.test(s[j])) j++;
        if (j - i === 4 || j - i === 7) { out.push(wrap('num', s.slice(i, j))); i = j; continue; }
      }
      if (/\d/.test(ch) && (i === 0 || /[^\w$]/.test(s[i - 1]))) {
        let j = i + 1;
        while (j < n && /[\w.]/.test(s[j])) j++;
        out.push(wrap('num', s.slice(i, j))); i = j; continue;
      }
      if (/[A-Za-z_$#]/.test(ch)) {
        let j = i + 1;
        while (j < n && /[\w$]/.test(s[j])) j++;
        const word = s.slice(i, j);
        const bare = word.startsWith('$') ? word : word;
        if (keywords.has(bare) || keywords.has(word.toLowerCase()) && (lang === 'sql' || lang === 'bat')) out.push(wrap('kw', word));
        else if (j < n && /^\s*\(/.test(s.slice(j))) out.push(wrap('fn', word));
        else out.push(esc(word));
        i = j; continue;
      }
      out.push(esc(ch));
      i++;
    }
    return out.join('');
  }

  function highlightHtml(text) {
    const s = String(text);
    const out = [];
    let i = 0, n = s.length;
    while (i < n) {
      if (s.startsWith('<!--', i)) {
        let j = s.indexOf('-->', i + 4); if (j < 0) j = n - 3;
        out.push(wrap('cm', s.slice(i, j + 3))); i = j + 3; continue;
      }
      if (s[i] === '<') {
        const close = s.indexOf('>', i);
        if (close < 0) { out.push(esc(s.slice(i))); break; }
        const tag = s.slice(i, close + 1);
        out.push(tag.replace(/^(<\/?)([\w:-]+)|("[\s\S]*?"|'[\s\S]*?')|([\w:-]+=)/g, (m, a, name, str, attr) => {
          if (str) return wrap('str', str);
          if (attr) return wrap('fn', attr);
          if (a) return esc(a) + wrap('kw', name);
          return esc(m);
        }));
        i = close + 1; continue;
      }
      out.push(esc(s[i])); i++;
    }
    return out.join('');
  }

  function highlightJson(text) {
    return highlightGeneric(text, 'js').replace(/<span class="fh-kw">(true|false|null)<\/span>/g, '<span class="fh-kw">$1</span>');
  }

  function highlight(text, lang) {
    const L = lang || 'txt';
    if (L === 'txt') return esc(text);
    if (L === 'md') return highlightMd(text);
    if (L === 'html') return highlightHtml(text);
    if (L === 'json') return highlightJson(text);
    return highlightGeneric(text, L);
  }

  window.fileHighlight = { highlight, langFromExt, esc };
})();
