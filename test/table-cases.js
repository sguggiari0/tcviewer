/* The cases of test/tables.sh, run in the page: JSON texts and the tables that are to be found
   in them, and CSV texts and their rows. A table is said as
       title: column,column = cell|cell ; cell|cell
   (a column under a heading as heading/column; several tables with ## between them; then what
   is in no table as "notes:", and "mostly" if the text is mostly tables).
   Besides what a case expects, every plain value and every key of a text must be somewhere in
   what is said of it: nothing may be left out. (No line comments here: the script is handed
   over as one line.) */
(() => {
  const J = tcvJsonTable, failed = [], shown = [];
  const read = text => { const doc = J.tabulate(J.parse(text)); for (const table of doc.tables) table.built = table.build(); return doc; };
  const titles = (columns, over = '') => columns.flatMap(column => column.columns ? titles(column.columns, over + column.title + '/') : [over + column.title]);
  const leaves = columns => columns.flatMap(column => column.columns ? leaves(column.columns) : [column]);
  const rowsOf = table => table.built.data.map(record => leaves(table.built.columns).map(column => record[column.field] === undefined ? '' : String(record[column.field])).join('|'));
  const say = doc => doc.tables.map(table => `${table.title}: ${titles(table.built.columns).join(',')} = ${rowsOf(table).join(' ; ')}`).join(' ## ') +
    (doc.notes.length ? ' ## notes: ' + doc.notes.map(note => note.path + '=' + note.text).join(' ; ') : '') + (doc.mostly ? ' ## mostly' : '');
  /* Every plain value and every key of a value: what must be found again. */
  const parts = (value, into = []) => {
    if (Array.isArray(value)) value.forEach(item => parts(item, into));
    else if (value instanceof J.Obj) value.keys.forEach((key, at) => { into.push(key); parts(value.values[at], into); });
    else into.push(value instanceof J.Num ? value.text : String(value));
    return into;
  };
  const json = [
    /* --- an array of objects --- */
    ['records', '[{"id":1,"name":"a"},{"id":2,"name":"b"}]', 'root: #,id,name = 0|1|a ; 1|2|b ## mostly'],
    ['numbers as they are written', '[{"a":1.10,"b":12345678901234567890,"c":1e3,"d":-0,"e":0.1},{"a":2,"b":3,"c":4,"d":5,"e":6}]', 'root: #,a,b,c,d,e = 0|1.10|12345678901234567890|1e3|-0|0.1 ; 1|2|3|4|5|6 ## mostly'],
    ['a key that is there twice', '[{"a":1,"a":2,"b":0},{"a":3,"b":4}]', 'root: #,a,a (2),b = 0|1|2|0 ; 1|3||4 ## mostly'],
    ['keys in the order of the file', '[{"a":1,"b":2},{"a":1,"x":9,"b":2},{"c":5},{"y":0,"a":7}]', 'root: #,y,a,x,b,c = 0||1||2| ; 1||1|9|2| ; 2|||||5 ; 3|0|7||| ## mostly'],
    ['keys that look like numbers stay where they are', '[{"10":"x","2":"y"},{"10":"z","2":"w"}]', 'root: #,10,2 = 0|x|y ; 1|z|w ## mostly'],
    ['missing, null and empty', '[{"a":null,"b":""},{"b":"x"},{"a":0}]', 'root: #,a,b = 0|null| ; 1||x ; 2|0| ## mostly'],
    ['something else among the objects', '[{"a":1},{"a":2},{"a":3},"text",null]', 'root: #,a,value = 0|1| ; 1|2| ; 2|3| ; 3||text ; 4||null ## mostly'],
    ['objects among other things are no table', '[{"a":1},5,"text",null]', 'root: name,value = value|[{"a": 1}, 5, "text", null]'],
    ['one object in an array', '[{"a":1,"b":[1,2,3]}]', 'root: #,a,b/[0],b/[1],b/[2] = 0|1|1|2|3'],
    /* --- values with parts: vectors, objects, and what is written as JSON --- */
    ['a vector in every row', '[{"n":"a","pos":[1,2,3]},{"n":"b","pos":[4.5,-5,6e2]}]', 'root: #,n,pos/[0],pos/[1],pos/[2] = 0|a|1|2|3 ; 1|b|4.5|-5|6e2 ## mostly'],
    ['vectors of two lengths', '[{"pos":[1,2,3]},{"pos":[4,5]}]', 'root: #,pos = 0|[1, 2, 3] ; 1|[4, 5] ## mostly'],
    ['a vector, and null where there is none', '[{"pos":[1,2]},{"pos":null},{"x":1}]', 'root: #,pos/[0],pos/[1],x = 0|1|2| ; 1|null|| ; 2|||1 ## mostly'],
    ['arrays of texts stay in one cell', '[{"tags":["a","b"]},{"tags":[]},{"tags":["c"]}]', 'root: #,tags = 0|["a", "b"] ; 1|[] ; 2|["c"] ## mostly'],
    ['objects in the rows', '[{"id":1,"at":{"x":1,"y":2}},{"id":2,"at":{"x":3,"y":4,"z":5}},{"id":3,"at":null}]', 'root: #,id,at/x,at/y,at/z = 0|1|1|2| ; 1|2|3|4|5 ; 2|3|null|| ## mostly'],
    ['objects in objects', '[{"a":{"b":{"c":1,"d":{"e":2}}}},{"a":{"b":{"c":3,"d":{"e":4}}}}]', 'root: #,a/b/c,a/b/d = 0|1|{"e": 2} ; 1|3|{"e": 4} ## mostly'],
    ['an object here, a number there', '[{"v":{"min":1,"max":2}},{"v":5},{"v":"5"}]', 'root: #,v = 0|{"min": 1, "max": 2} ; 1|5 ; 2|5 ## mostly'],
    ['objects with nothing in common stay in one cell', '[{"o":{"a":1,"b":2,"c":3,"d":4}},{"o":{"e":1,"f":2,"g":3,"h":4}},{"o":{"i":1,"j":2,"k":3,"l":4}},{"o":{"m":1}}]',
      'root: #,o = 0|{"a": 1, "b": 2, "c": 3, "d": 4} ; 1|{"e": 1, "f": 2, "g": 3, "h": 4} ; 2|{"i": 1, "j": 2, "k": 3, "l": 4} ; 3|{"m": 1} ## mostly'],
    /* --- tables inside the rows --- */
    ['a table in every row', '[{"n":"x","parts":[{"p":1},{"p":2}]},{"n":"y","parts":[{"p":3}]},{"n":"z","parts":[]}]',
      'root: #,n,parts = 0|x|[{"p": 1}, {"p": 2}] ; 1|y|[{"p": 3}] ; 2|z|[] ## [].parts: row #,#,p = 0|0|1 ; 0|1|2 ; 1|0|3 ## mostly'],
    ['a table in the rows of a table in the rows', '{"levels":[{"name":"one","rooms":[{"id":1,"doors":[{"to":2},{"to":3}]},{"id":2,"doors":[{"to":1}]}]},{"name":"two","rooms":[]}]}',
      'levels: #,name,rooms = 0|one|[{"id": 1, "doors": [{"to": 2}, {"to": 3}]}, {"id": 2, "doors": [{"to": 1}]}] ; 1|two|[] ## levels[].rooms: levels #,#,id,doors = 0|0|1|[{"to": 2}, {"to": 3}] ; 0|1|2|[{"to": 1}] ## levels[].rooms[].doors: levels #,rooms #,#,to = 0|0|0|2 ; 0|0|1|3 ; 0|1|0|1 ## mostly'],
    /* --- an object of objects --- */
    ['objects by their keys', '{"sword":{"dmg":5,"w":2},"bow":{"dmg":3,"w":1,"range":20}}', 'root: key,dmg,w,range = sword|5|2| ; bow|3|1|20 ## mostly'],
    ['objects by their keys, and a note', '{"_about":"units","items":{"a":{"x":1},"b":{"x":2},"c":{"x":3}}}', 'items: key,x = a|1 ; b|2 ; c|3 ## notes: _about="units" ## mostly'],
    ['objects that have nothing in common are no table', '{"a":{"x":1},"b":{"y":2}}', 'root: name,value = a.x|1 ; b.y|2'],
    ['data by columns, in objects', '{"price":{"r0":1,"r1":2,"r2":3,"r3":4,"r4":5,"r5":6,"r6":7,"r7":8,"r8":9,"r9":10},"qty":{"r0":5,"r1":5,"r2":5,"r3":5,"r4":5,"r5":5,"r6":5,"r7":5,"r8":5,"r9":0}}',
      'root: key,price,qty = r0|1|5 ; r1|2|5 ; r2|3|5 ; r3|4|5 ; r4|5|5 ; r5|6|5 ; r6|7|5 ; r7|8|5 ; r8|9|5 ; r9|10|0 ## mostly'],
    ['a table in the rows of objects by their keys', '{"orc":{"hp":9,"drops":[{"i":1},{"i":2}]},"elf":{"hp":5,"drops":[{"i":3}]}}',
      'root: key,hp,drops = orc|9|[{"i": 1}, {"i": 2}] ; elf|5|[{"i": 3}] ## *.drops: row key,#,i = orc|0|1 ; orc|1|2 ; elf|0|3 ## mostly'],
    /* --- arrays of arrays, and data by columns --- */
    ['arrays of arrays', '[[1,2,3],[4,5,6],[7,8]]', 'root: #,[0],[1],[2] = 0|1|2|3 ; 1|4|5|6 ; 2|7|8| ## mostly'],
    ['arrays of arrays, the first with the names', '[["id","name"],[1,"a"],[2,"b"]]', 'root: #,id,name = 1|1|a ; 2|2|b ## mostly'],
    ['arrays of arrays, the names beside them', '{"columns":["id","name"],"rows":[[1,"a"],[2,"b"],[3,"c"]],"total":3}', 'rows: #,id,name = 0|1|a ; 1|2|b ; 2|3|c ## notes: columns=["id", "name"] ; total=3 ## mostly'],
    ['data by columns, in arrays', '{"x":[1,2,3,4,5],"y":["a","b","c","d","e"]}', 'root: #,x,y = 0|1|a ; 1|2|b ; 2|3|c ; 3|4|d ; 4|5|e ## mostly'],
    ['two vectors are no columns', '{"min":[0,0,0],"max":[1,1,1]}', 'root: name,value/[0],value/[1],value/[2] = min|0|0|0 ; max|1|1|1'],
    /* --- what is in no table --- */
    ['a version before the table', '{"version":3,"items":[{"a":1},{"a":2}]}', 'items: #,a = 0|1 ; 1|2 ## notes: version=3 ## mostly'],
    ['two tables and what is around them', '{"version":"1.2","one":[{"a":1},{"a":2}],"meta":{"by":"me","tags":["x","y"]},"two":{"k1":{"b":1},"k2":{"b":2}},"empty":{},"none":[]}',
      'one: #,a = 0|1 ; 1|2 ## two: key,b = k1|1 ; k2|2 ## notes: version="1.2" ; meta.by="me" ; meta.tags=["x", "y"] ; empty={} ; none=[] ## mostly'],
    ['much that is in no table', '{"a":1,"b":2,"c":3,"d":4,"e":5,"f":6,"g":7,"h":8,"i":9,"rows":[{"x":1},{"x":2}]}',
      'rows: #,x = 0|1 ; 1|2 ## other values: name,value = a|1 ; b|2 ; c|3 ; d|4 ; e|5 ; f|6 ; g|7 ; h|8 ; i|9'],
    ['no table at all', '{"name":"x","opts":{"on":true,"n":null},"list":["a","b"],"odd key":1}', 'root: name,value = name|x ; opts.on|true ; opts.n|null ; list|["a", "b"] ; ["odd key"]|1'],
    ['a long list', '{"n":[1,2,3,4,5,6,7,8,9,10,11,12,13],"t":"x"}', 'n: #,value = 0|1 ; 1|2 ; 2|3 ; 3|4 ; 4|5 ; 5|6 ; 6|7 ; 7|8 ; 8|9 ; 9|10 ; 10|11 ; 11|12 ; 12|13 ## notes: t="x"'],
    ['a text alone', '"just a text"', 'root: name,value = value|just a text'],
    ['nothing in it', '{}', 'root: name,value = value|{}'],
    /* --- how it is written --- */
    ['comments, commas and names as in JSON5', '// c\n[{a: \'x\', /* y */ b: 2,}, {a: "z", b: .5,},]', 'root: #,a,b = 0|x|2 ; 1|z|.5 ## mostly'],
    ['one value to a line', '{"a":1,"b":"x"}\n{"a":2,"b":"y"}\n', 'root: #,a,b = 0|1|x ; 1|2|y ## mostly'],
    ['what is escaped, and what is not an escape', '[{"a":"tab\\tnew\\nline \\u00e9 \\"q\\" C:\\\\dir C:\\Program"},{"a":"b"}]', 'root: #,a = 0|tab\tnew\nline é "q" C:\\dir C:\\Program ; 1|b ## mostly'],
  ];
  for (const [name, text, expected] of json) {
    let said;
    try {
      const doc = read(text);
      said = say(doc);
      const all = said + ' ' + doc.tables.map(table => table.built.data.map(record => record.t).join('')).join('');
      for (const part of parts(J.parse(text))) if (!said.includes(part) && !said.includes(JSON.stringify(part).slice(1, -1))) failed.push(`${name} (left out: ${part})`);
    } catch (e) {
      said = 'ERROR ' + (e && e.message);
    }
    if (expected === null) shown.push(`${name} => ${said}`);
    else if (said !== expected) failed.push(`${name} (said: ${said})`);
  }
  /* Texts made up at random (the same ones every time), of all the shapes there are: whatever is in them, nothing may fail and nothing may be left out. */
  let seed = 20261215, unique = 0;
  const random = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const some = most => Math.floor(random() * most), pick = list => list[some(list.length)];
  const KEYS = ['id', 'name', 'pos', 'kind', 'tags', 'more', 'x', 'y', 'a b', '', '10'];
  const keysOf = share => { const keys = KEYS.filter(() => random() < share); return random() < 0.1 && keys.length ? [...keys, keys[0]] : keys; };
  const plain = () => { const n = ++unique; return pick([`"v${n}"`, `${n}.5`, `${n}e2`, `-${n}`, `[${n},${n}.25,-${n}]`, 'true', 'false', 'null', `"line ${n}\\nnext"`, '""']); };
  const object = (keys, depth) => '{' + keys.map(key => JSON.stringify(key) + ':' + make(depth)).join(',') + '}';
  const make = depth => {
    const kind = depth > 3 ? 0 : some(9);
    if (kind <= 2) return plain();
    if (kind === 3) return '[' + Array.from({ length: some(5) }, () => make(depth + 1)).join(',') + ']';
    if (kind === 4) return object(keysOf(0.4), depth + 1);
    if (kind === 5 || kind === 6) { const keys = keysOf(0.5); return '[' + Array.from({ length: 1 + some(5) }, () => random() < 0.1 ? plain() : object(keys.filter(() => random() < 0.8), depth + 2)).join(',') + ']'; }
    if (kind === 7) { const keys = keysOf(0.5); return '{' + Array.from({ length: 2 + some(4) }, (unused, at) => `"k${at}":` + object(keys, depth + 2)).join(',') + '}'; }
    return '[' + Array.from({ length: 2 + some(4) }, () => '[' + Array.from({ length: 1 + some(4) }, plain).join(',') + ']').join(',') + ']';
  };
  for (let round = 0; round < 500; round++) {
    const text = make(0);
    try {
      const said = say(read(text));
      for (const part of parts(J.parse(text))) if (!said.includes(part) && !said.includes(JSON.stringify(part).slice(1, -1))) { failed.push(`made up ${round} (left out: ${part} of ${text.slice(0, 400)})`); break; }
    } catch (e) {
      failed.push(`made up ${round} (${e && e.message}: ${text.slice(0, 400)})`);
    }
  }
  /* What a cell is like is told to the grid: s text, e empty text, n number, b true or false, z null, j written as JSON, - nothing. */
  const kinds = text => read(text).tables[0].built.data.map(record => record.t).join(' ');
  for (const [name, text, expected] of [
    ['kinds of cells', '[{"a":"x","b":1,"c":true,"d":null,"e":[1,"x"],"f":""},{"a":1}]', 'snbzje n-----'],
  ]) if (kinds(text) !== expected) failed.push(`${name} (said: ${kinds(text)})`);
  const quoted = leaves(read('[{"v":1,"w":"a"},{"v":"1","w":"b"}]').tables[0].built.columns).map(column => `${column.title}:${!!column.numeric}:${!!column.quoted}`).join(' ');
  if (quoted !== '#:true:false v:false:true w:false:false') failed.push(`texts among numbers are told apart (said: ${quoted})`);
  /* A text that cannot be read to its end has no tables, and says where it stops. */
  for (const [name, text, expected] of [
    ['a value is missing', '[{"a": 1}, {"a": ]', '"]" where a value belongs (line 1, column 18)'],
    ['a comma is missing', '{"a": 1\n "b": 2}', 'A comma or } is missing (line 2, column 2)'],
    ['it ends too early', '[{"a": 1}, {"a": "x', 'A string does not end (line 1, column 20)'],
    ['a word that is no value', '[1, yes]', '"yes" is not a value (line 1, column 5)'],
    ['nothing at all', '  \n ', 'There is nothing in it (line 2, column 2)'],
  ]) {
    let said = 'read';
    try { J.parse(text); } catch (e) { said = e.message; }
    if (said !== expected) failed.push(`${name} (said: ${said})`);
  }
  /* A large table: all of its rows, and soon. */
  const large = '[' + Array.from({ length: 20000 }, (unused, at) => `{"id":${at},"name":"item ${at}","pos":[${at},0,${-at}],"more":{"a":${at % 7},"b":"x"}}`).join(',') + ']';
  const began = performance.now(), big = read(large), took = performance.now() - began;
  if (big.tables[0].built.data.length !== 20000 || big.tables[0].built.leaves !== 7 || took > 3000) failed.push(`a large table (${big.tables[0].built.data.length} rows, ${big.tables[0].built.leaves} columns, ${Math.round(took)} ms)`);
  /* CSV: the rows as they are in the text, whatever it is like. */
  const csv = [
    ['a table', 'a,b\n1,2\n3,4\n', 'csv', 'a|b ; 1|2 ; 3|4'],
    ['a row with more cells, a row with fewer', 'a,b\n1,2,3,4\n5\n', 'csv', 'a|b ; 1|2|3|4 ; 5'],
    ['lines with nothing in them', 'a,b\n\n1,2\n\n\n', 'csv', 'a|b ;  ; 1|2'],
    ['a row of nothing but commas', 'a,b\n,\n1,2', 'csv', 'a|b ; | ; 1|2'],
    ['spaces stay', 'a,b\n  1 , 2\n', 'csv', 'a|b ;   1 | 2'],
    ['quotes, and a line in a cell', 'a,b\n"x, y","two\nlines"\n"say ""hi""",z\n', 'csv', 'a|b ; x, y|two\nlines ; say "hi"|z'],
    ['a row of nothing but commas at the end', 'a,b\n1,2\n,\n', 'csv', 'a|b ; 1|2 ; |'],
    ['a quote that never ends', 'a,b\n1,"open\n2,3\n', 'csv', 'a|b ; 1|"open ; 2|3'],
    ['two quotes that never end, and cells in quotes', 'a,b\n"x, y","two\nlines"\n1,"open one\n"z",3\n"open two,4\n5,6\n', 'csv', 'a|b ; x, y|two\nlines ; 1|open one\n"z|3 ; "open two|4 ; 5|6'],   /* (the first is closed by the next quote there is) */
    ['quotes that are none all over', 'size\tname\n' + Array.from({ length: 60 }, (unused, at) => `"${at}\tscrew ${at}`).join('\n') + '\n', 'tsv', 'size|name ; ' + Array.from({ length: 60 }, (unused, at) => `"${at}|screw ${at}`).join(' ; ')],
    ['a quote in the middle of a cell', 'a,b\n1,it"s\n2,3\n', 'csv', 'a|b ; 1|it"s ; 2|3'],
    ['text after a closing quote', 'a,b\n"x"y,2\n3,4\n', 'csv', 'a|b ; "x"y|2 ; 3|4'],
    ['semicolons', 'a;b\n1;2\n', 'csv', 'a|b ; 1|2'],
    ['tabs', 'a\tb\n1,5\t2\n', 'tsv', 'a|b ; 1,5|2'],
    ['no table at all', 'just a line of text\nand another, with a comma\n', 'csv', 'just a line of text ; and another| with a comma'],
  ];
  for (const [name, text, ext, expected] of csv) {
    const rows = tcv.csvRows(text, ext), said = rows.map(row => row.join('|')).join(' ; ');
    for (const word of text.split(/[\s,;"]+/).filter(Boolean)) if (!said.includes(word)) failed.push(`${name} (left out: ${word})`);
    if (expected === null) shown.push(`${name} => ${said}`);
    else if (said !== expected) failed.push(`${name} (said: ${said})`);
  }
  return (shown.length ? 'SHOWN ' + shown.join(' @@ ') + ' ' : '') + (failed.length ? 'FAILED ' + failed.join(' @@ ') : `ok ${json.length + csv.length + 8} cases`);
})()
