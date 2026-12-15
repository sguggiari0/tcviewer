/* The cases of test/markdown.sh, run in the page: Markdown texts and what the preview must
   make of each. A check is "see:<text>" (the text is on screen), "no:<text>" (it is not),
   "has:<selector>" (the preview holds such an element) or "none:<selector>".
   Every case ends with the same tail, which must always be seen: nothing in a file may make
   what follows it disappear. (No line comments here: the script is handed over as one line.) */
(() => {
  const TAIL = '\n\nMIDDLE paragraph.\n\n## Later heading\n\n- an item\n\n| k | v |\n|---|---|\n| 1 | CELL |\n\nLAST marker\n';
  const cases = [
    /* stray tags in a sentence: shown as they are written, and nothing after them is lost */
    ['title in a sentence', 'Set the page <title> to the name, TAIL1.', ['see:<title>', 'see:TAIL1']],
    ['script in a sentence', 'Never put a <script> into it, TAIL1.', ['see:<script>', 'see:TAIL1']],
    ['style in a sentence', 'A <style> element is dropped, TAIL1.', ['see:<style>', 'see:TAIL1']],
    ['textarea in a sentence', 'Type into the <textarea> below, TAIL1.', ['see:<textarea>', 'see:TAIL1']],
    ['iframe in a sentence', 'Shown in an <iframe> of its own, TAIL1.', ['see:<iframe>', 'see:TAIL1']],
    ['select in a sentence', 'Pick one from the <select> list, TAIL1.', ['see:<select>', 'see:TAIL1']],
    ['template in a sentence', 'Kept in a <template> for later, TAIL1.', ['see:<template>', 'see:TAIL1']],
    ['placeholders', 'Usage: tool <input> <output> and copy <source> to <target>, TAIL1.', ['see:<input>', 'see:<output>', 'see:<source>', 'see:<target>', 'see:TAIL1', 'none:input']],
    ['generic types', 'An Array<S> of List<String> and a Map<K, V>, TAIL1.', ['see:Array<S>', 'see:List<String>', 'see:Map<K, V>', 'see:TAIL1', 'none:s']],
    ['placeholders named like elements', 'An Option<A> or a List<B>, a Component<P>, a Callable<RT>, the <Head> and <Html> parts, TAIL1.', ['see:Option<A>', 'see:List<B>', 'see:Component<P>', 'see:Callable<RT>', 'see:<Head>', 'see:<Html>', 'see:TAIL1']],
    ['unclosed bold', 'Some <b>bold that never ends, TAIL1.', ['see:<b>bold', 'see:TAIL1', 'none:b']],
    ['unclosed link', 'A <a href="https://example.com">link that never ends, TAIL1.', ['see:<a href="https://example.com">link', 'none:a[href]']],
    ['unclosed svg', 'Drawn as <svg> in the page, TAIL1.', ['see:<svg>', 'see:TAIL1']],
    ['unclosed video', 'Played in a <video> element, TAIL1.', ['see:<video>', 'see:TAIL1']],
    ['unclosed option', 'Each <option> of the list, TAIL1.', ['see:<option>', 'see:TAIL1']],
    ['upper case', 'Set the <TITLE> and a <SCRIPT>, TAIL1.', ['see:<TITLE>', 'see:<SCRIPT>', 'see:TAIL1']],
    ['in a heading', '## The <title> of a page TAIL1', ['see:<title>', 'see:TAIL1', 'has:h2']],
    ['in a list', '- the <script> tag TAIL1\n- next TAIL2', ['see:<script>', 'see:TAIL1', 'see:TAIL2']],
    ['in a table', '| a | b |\n|---|---|\n| <select> TAIL1 | TAIL2 |', ['see:<select>', 'see:TAIL1', 'see:TAIL2']],
    ['in a quote', '> the <title> tag TAIL1\n> goes on TAIL2', ['see:<title>', 'see:TAIL1', 'see:TAIL2', 'has:blockquote']],
    /* tags that stand by themselves */
    ['title by itself', '<title>\n\nTAIL1 follows.', ['see:<title>', 'see:TAIL1']],
    ['closed script by itself', '<script>\nalert(1)\n</script>\n\nTAIL1 follows.', ['see:alert(1)', 'see:TAIL1', 'none:script']],
    ['script that never ends', '<script>\nvar a = 1;\n\nTAIL1 follows, **TAIL2**.', ['see:<script>', 'see:TAIL1', 'has:strong']],
    ['style that never ends', '<style>\nbody { display: none }\n\nTAIL1 follows.', ['see:<style>', 'see:TAIL1', 'none:style']],
    ['textarea that never ends', '<textarea>\nsome words\n\nTAIL1 follows.', ['see:<textarea>', 'see:TAIL1', 'none:textarea']],
    ['pre that never ends', '<pre>\nsome words\n\nTAIL1 follows, **TAIL2**.', ['see:<pre>', 'see:TAIL1', 'has:strong']],
    ['details that never ends', '<details>\n\nTAIL1 follows.', ['see:<details>', 'see:TAIL1', 'none:details']],
    ['div that never ends', '<div align="center">\n\nTAIL1 follows.', ['see:<div align="center">', 'see:TAIL1']],
    ['placeholder by itself', 'Run it on\n\n  <path>\n\nTAIL1 follows.', ['see:<path>', 'see:TAIL1']],
    ['self-closing placeholder', '<path/>\n\nTAIL1 follows.', ['see:<path/>', 'see:TAIL1']],
    ['option by itself', '<option>\n\nTAIL1 follows.', ['see:<option>', 'see:TAIL1']],
    ['video by itself', '<video src="a.mp4">\n\nTAIL1 follows.', ['see:<video src="a.mp4">', 'see:TAIL1']],
    ['dialog', '<dialog>\nTAIL1 inside\n</dialog>', ['see:TAIL1', 'none:dialog']],
    ['closed video', '<video src="a.mp4">\nTAIL1 instead\n</video>', ['see:TAIL1', 'none:video']],
    /* comments and the like */
    ['comment', 'Before <!-- hidden words --> after, TAIL1.\n\n<!-- more hidden\nwords -->\n\nTAIL2', ['no:hidden', 'see:TAIL1', 'see:TAIL2']],
    ['comment that never ends', '<!-- a comment that never ends\n\nTAIL1 follows.', ['see:<!-- a comment that never ends', 'see:TAIL1']],
    ['comment that never ends, in a sentence', 'A comment <!-- that never ends, TAIL1.', ['see:<!-- that never ends', 'see:TAIL1']],
    ['comment that never ends, in a block', '<div>\nwords <!-- cut off\n</div>\n\nTAIL1 follows.', ['see:<!-- cut off', 'see:TAIL1']],
    ['instruction that never ends', '<?php echo 1;\n\nTAIL1 follows.', ['see:<?php echo 1;', 'see:TAIL1']],
    ['CDATA that never ends', '<![CDATA[ never closed\n\nTAIL1 follows.', ['see:<![CDATA[ never closed', 'see:TAIL1']],
    ['declaration that never ends', '<!ELEMENT note\n\nTAIL1 follows.', ['see:<!ELEMENT note', 'see:TAIL1']],
    ['many comments that never end', Array.from({ length: 60 }, (_, i) => `<!-- open ${i}`).join('\n\n') + '\n\nTAIL1 follows.', ['see:<!-- open 59', 'see:TAIL1']],
    ['many instructions that never end, then HTML that does', Array.from({ length: 25 }, (_, i) => `<?php echo ${i}`).join('\n\n') + '\n\n<!-- hidden A\n\nhidden B -->\n\n<pre>\nx *y* z\n</pre>\n\nTAIL1 follows.', ['see:<?php echo 24', 'no:hidden A', 'has:pre', 'none:pre em', 'see:TAIL1']],
    ['thousands of scripts that never end', Array.from({ length: 4000 }, () => '<script src="a.js">').join('\n') + '\n\nTAIL1 follows.', ['see:TAIL1']],
    /* tags that are cut off */
    ['less-than in preformatted HTML', '<pre>\nstd::vector<int> v;\nfor (size_t i = 0; i<v.size(); i++) sum += v[i];\n</pre>\n\nTAIL1 follows.', ['has:pre', 'see:std::vector<int> v;', 'see:i<v.size(); i++) sum += v[i];', 'see:TAIL1']],
    ['less-than in a block', '<div align="center">\nMore a<b\n</div>\n\nTAIL1 follows.', ['has:div[align=center]', 'see:More a<b', 'see:TAIL1']],
    ['less-than in a table', '<table>\n<tr><td>x<y\n</table>\n\nTAIL1 follows.', ['has:table td', 'see:x<y', 'see:TAIL1']],
    ['a tag after a less-than', '<img src="logo.png" alt="logo">\nworks when x<y, folds with <details> here\n\nTAIL1 follows.', ['none:details', 'see:<details> here', 'see:TAIL1']],
    ['quote that never ends', '<div align="center>\nwords\n\nTAIL1 follows.', ['see:<div align="center>', 'see:TAIL1']],
    ['tag that never ends', '<div>\nwords\n<span class=\n\nTAIL1 follows.', ['see:<span class=', 'see:TAIL1']],
    ['end tag that is none', '<div>\nwords </ and more\n</div>\n\nTAIL1 follows.', ['see:TAIL1']],
    /* text after a tag that marked takes as the start of code */
    ['kbd that never ends', 'Press <kbd>Ctrl+C to copy, TAIL1.\n\nThen a<b and c>d holds, TAIL2.', ['see:<kbd>Ctrl+C', 'see:TAIL1', 'see:a<b and c>d', 'see:TAIL2']],
    ['code that never ends', 'The <code>value is set, TAIL1.\n\nIf x<y then z, TAIL2 & more.', ['see:<code>value', 'see:x<y then z', 'see:TAIL2 & more']],
    ['a tag marked does not know, in code', 'Text <code>a <title 1> b</code> after, TAIL1.', ['has:code', 'see:a <title 1> b', 'see:TAIL1']],
    ['an attribute marked does not know, in code', 'Vue: <code><div @click="go"></code> and TAIL1.', ['has:code', 'see:<div @click="go">', 'see:TAIL1']],
    ['a closing tag in the text for a picture', 'A <details> ![</details>](x.png) and TAIL1.', ['none:details', 'see:<details>', 'see:TAIL1']],
    /* HTML that is HTML stays HTML */
    ['details after text, closed further down', '1. Step one <details><summary>More</summary>\n\n   Folded **words**\n\n   </details>\n\nTAIL1', ['has:details > summary', 'has:details strong', 'no:<details>', 'see:TAIL1']],
    ['small over paragraphs', '<small>First paragraph\n\nSecond paragraph TAIL1</small>', ['has:small', 'no:<small>', 'see:TAIL1']],
    ['ruby', '<ruby>漢<rp>(<rt>kan<rp>)</ruby> TAIL1', ['has:ruby > rt', 'has:ruby > rp', 'no:<rp>', 'see:TAIL1']],
    ['columns', '<table>\n<colgroup><col><col></colgroup>\n<tr><td>TAIL1</td><td>x</td></tr>\n</table>', ['has:table col + col', 'no:<col>', 'see:TAIL1']],
    ['anchor that is closed nowhere', '## <a name="sec">Section TAIL1', ['has:h2 a[name]', 'see:TAIL1']],
    ['a link that is no anchor', '<div>\n<a/href="https://example.com">link TAIL1\n</div>', ['none:a[href]', 'see:TAIL1']],
    ['details', '<details>\n<summary>More</summary>\n\nFolded **words**.\n\n</details>', ['has:details > summary', 'has:details strong', 'see:More']],
    ['open details', '<details open>\n<summary>More</summary>\n\nTAIL1 inside.\n\n</details>', ['has:details[open]', 'see:TAIL1']],
    ['centred', '<div align="center">\n\n**TAIL1**\n\n</div>', ['has:div[align=center] strong', 'see:TAIL1']],
    ['centred picture', '<p align="center">\n  <img src="logo.png" width="20" alt="logo">\n</p>', ['has:p[align=center] > img[width="20"]']],
    ['heading with a picture', '<h1 align="center">\n  <img src="logo.png" width="20"><br>\n  TAIL1\n</h1>', ['has:h1 > img', 'has:h1 > br', 'see:TAIL1']],
    ['keys', 'Press <kbd>Ctrl</kbd>+<kbd>C</kbd>, H<sub>2</sub>O, x<sup>2</sup>, TAIL1.', ['has:kbd + kbd', 'has:sub', 'has:sup', 'see:TAIL1']],
    ['line break', 'One<br>two<br/>three<br />TAIL1\n\n<hr>', ['has:br + br', 'has:hr', 'see:TAIL1']],
    ['badge', '<a href="https://example.com"><img src="badge.svg" alt="badge"></a> TAIL1', ['has:a[href] > img', 'see:TAIL1']],
    ['anchor', '<a name="top"></a>TAIL1 and <a id="here">TAIL2', ['has:a[name]', 'see:TAIL1', 'see:TAIL2']],
    ['picture', '<picture>\n  <source srcset="dark.png" media="(prefers-color-scheme: dark)">\n  <img src="light.png" alt="logo">\n</picture>', ['has:picture > source[srcset]', 'has:picture > img']],
    ['table', '<table>\n<tr><th>a<th>b\n<tr><td>TAIL1<td>TAIL2\n</table>', ['has:table td + td', 'see:TAIL1', 'see:TAIL2']],
    ['list', '<ul>\n<li>TAIL1\n<li>TAIL2\n</ul>', ['has:ul > li + li', 'see:TAIL1']],
    ['span over lines', 'A <span>word\nand TAIL1</span> more.', ['has:span', 'see:TAIL1']],
    ['bold over emphasis', 'A <b>bold *and slanted* TAIL1</b> word.', ['has:b > em', 'see:TAIL1']],
    ['drawing', '<svg width="20" height="20" viewBox="0 0 20 20"><circle cx="10" cy="10" r="8"/><path d="M2 2h4"/></svg> TAIL1', ['has:svg > circle', 'has:svg > path', 'see:TAIL1']],
    ['drawing by itself', '<svg width="20" height="20">\n<rect width="20" height="20"/>\n</svg>\n\nTAIL1', ['has:svg > rect', 'see:TAIL1']],
    ['code in tags', 'Inline <code>a < b</code> and TAIL1.', ['has:code', 'see:TAIL1']],
    ['ticks', '- [x] done TAIL1\n- [ ] open TAIL2', ['has:input[type=checkbox][checked]', 'see:TAIL1', 'see:TAIL2']],
    ['links in brackets', 'See <https://example.com/a> or <someone@example.com>, TAIL1.', ['has:a[href="https://example.com/a"]', 'has:a[href^="mailto:"]', 'see:TAIL1']],
    ['code span', 'The `<title>` and `<script>` tags, TAIL1.\n\n```html\n<title>x</title>\n```', ['has:p > code', 'see:<title>', 'has:pre', 'see:TAIL1']],
    ['no scripts', '<img src="x.png" onerror="alert(1)"> <a href="javascript:alert(1)">TAIL1</a>', ['none:[onerror]', 'none:a[href^="javascript"]', 'see:TAIL1']],
    ['headings named like parts of an object', '## constructor\n\n## toString\n\n## constructor\n\n[TAIL1](#constructor)', ['has:#user-content-constructor', 'has:#user-content-tostring', 'has:#user-content-constructor-1', 'see:TAIL1']],
  ];
  const article = document.getElementById('article');
  const seen = text => {
    const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      if (!node.data.includes(text)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      if (range.getClientRects().length) return true;
    }
    return false;
  };
  const failed = [];
  for (const [name, text, checks] of cases) {
    article.innerHTML = tcv.markdownHtml(text + TAIL);
    tcv.markdownAnchors(article);
    for (const check of [...checks, 'see:MIDDLE paragraph', 'see:Later heading', 'see:an item', 'see:CELL', 'see:LAST marker']) {
      const at = check.indexOf(':'), what = check.slice(at + 1);
      const kind = check.slice(0, at);
      const ok = kind === 'see' ? seen(what) : kind === 'no' ? !seen(what) : kind === 'has' ? !!article.querySelector(what) : !article.querySelector(what);
      if (!ok) failed.push(`${name} (${check})`);
    }
  }
  article.innerHTML = '';
  return failed.length ? 'FAILED ' + failed.join('; ') : `ok ${cases.length} cases`;
})()
