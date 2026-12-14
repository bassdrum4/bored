// Story Shelf: a .docx file to markdown, with no library.
//
// A .docx is a zip of XML files. This reads the zip's directory, inflates
// word/document.xml (and word/styles.xml for heading names) with the browser's
// own DecompressionStream, and walks the paragraphs: headings become #, bold and
// italic runs become ** and *, list paragraphs become "- " lines, and every other
// paragraph is separated by a blank line. Images, comments and footnotes are left
// out. Loaded only when an author imports a .docx.
(function () {
  'use strict';
  var W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

  function entries(bytes) {
    var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var end = -1;
    for (var i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
    }
    if (end < 0) throw new Error('That file is not a .docx I can read.');
    var count = view.getUint16(end + 10, true), at = view.getUint32(end + 16, true), out = {};
    var decoder = new TextDecoder();
    for (var n = 0; n < count; n++) {
      if (view.getUint32(at, true) !== 0x02014b50) break;
      var method = view.getUint16(at + 10, true), size = view.getUint32(at + 20, true);
      var nameLength = view.getUint16(at + 28, true), extraLength = view.getUint16(at + 30, true), commentLength = view.getUint16(at + 32, true);
      var local = view.getUint32(at + 42, true);
      var name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
      out[name] = { method: method, size: size, local: local };
      at += 46 + nameLength + extraLength + commentLength;
    }
    return out;
  }

  async function read(bytes, entry) {
    var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var start = entry.local + 30 + view.getUint16(entry.local + 26, true) + view.getUint16(entry.local + 28, true);
    var data = bytes.subarray(start, start + entry.size);
    if (entry.method === 0) return new TextDecoder().decode(data);
    if (entry.method !== 8 || typeof DecompressionStream !== 'function') throw new Error('This browser cannot open that .docx.');
    var stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return await new Response(stream).text();
  }

  // Style ids are per document (and per language), so headings and lists are
  // found by the style's name and its own numbering, not by its id.
  function headingStyles(xml) {
    var map = { lists: {} };
    if (!xml) return map;
    var doc = new DOMParser().parseFromString(xml, 'application/xml');
    Array.prototype.forEach.call(doc.getElementsByTagNameNS(W, 'style'), function (style) {
      var id = style.getAttributeNS(W, 'styleId');
      var nameNode = style.getElementsByTagNameNS(W, 'name')[0];
      var name = nameNode ? String(nameNode.getAttributeNS(W, 'val')).toLowerCase() : '';
      var outline = style.getElementsByTagNameNS(W, 'outlineLvl')[0];
      var level = 0;
      var m = name.match(/heading\s*(\d)/);
      if (m) level = Number(m[1]);
      else if (name === 'title') level = 1;
      else if (outline) level = Number(outline.getAttributeNS(W, 'val')) + 1;
      if (id && level >= 1 && level <= 6) map[id] = level;
      if (id && (/list/.test(name) || style.getElementsByTagNameNS(W, 'numPr')[0])) map.lists[id] = true;
    });
    return map;
  }

  function on(props, tag) {
    var node = props && props.getElementsByTagNameNS(W, tag)[0];
    if (!node) return false;
    var val = node.getAttributeNS(W, 'val');
    return !(val === '0' || val === 'false' || val === 'none');
  }
  function escape(text) { return text.replace(/([\\*_`])/g, '\\$1'); }
  function wrap(text, mark) {
    if (!mark || !text.trim()) return text;
    var lead = text.match(/^\s*/)[0], trail = text.match(/\s*$/)[0];
    return lead + mark + text.trim() + mark + trail;
  }

  function paragraph(p, styles) {
    var pPr = p.getElementsByTagNameNS(W, 'pPr')[0];
    var styleNode = pPr && pPr.getElementsByTagNameNS(W, 'pStyle')[0];
    var style = styleNode ? styleNode.getAttributeNS(W, 'val') : '';
    var level = styles[style] || (/^heading\s*(\d)$/i.test(style) ? Number(style.replace(/\D/g, '')) : /^title$/i.test(style) ? 1 : 0);
    var list = !!(pPr && pPr.getElementsByTagNameNS(W, 'numPr')[0]) || !!styles.lists[style];
    var spans = [];
    Array.prototype.forEach.call(p.getElementsByTagNameNS(W, 'r'), function (run) {
      var props = run.getElementsByTagNameNS(W, 'rPr')[0];
      var bold = on(props, 'b'), italic = on(props, 'i');
      var text = '';
      Array.prototype.forEach.call(run.childNodes, function (node) {
        if (node.namespaceURI !== W) return;
        if (node.localName === 't') text += node.textContent;
        else if (node.localName === 'tab') text += '\t';
        else if (node.localName === 'br' || node.localName === 'cr') {
          if (node.getAttributeNS(W, 'type') !== 'page') text += '\n';
        }
      });
      if (!text) return;
      var last = spans[spans.length - 1];
      if (last && last.bold === bold && last.italic === italic) last.text += text;
      else spans.push({ text: text, bold: bold, italic: italic });
    });
    var out = spans.map(function (span) {
      var mark = level ? '' : span.bold && span.italic ? '***' : span.bold ? '**' : span.italic ? '*' : '';
      return wrap(escape(span.text), mark).replace(/\n/g, '  \n');
    }).join('');
    if (!out.trim()) return null;
    if (level) return { text: '#'.repeat(level) + ' ' + out.replace(/\s+/g, ' ').trim(), list: false };
    out = out.replace(/^(\s*)([#>]|\d+\.\s|[-+]\s)/, '$1\\$2');
    return { text: list ? '- ' + out.trim() : out, list: list };
  }

  async function toMarkdown(file) {
    var bytes = new Uint8Array(await file.arrayBuffer());
    var files = entries(bytes);
    if (!files['word/document.xml']) throw new Error('That file is not a .docx I can read.');
    var styles = headingStyles(files['word/styles.xml'] ? await read(bytes, files['word/styles.xml']) : '');
    var doc = new DOMParser().parseFromString(await read(bytes, files['word/document.xml']), 'application/xml');
    var body = doc.getElementsByTagNameNS(W, 'body')[0];
    if (!body) throw new Error('That .docx has no text in it.');
    var blocks = [];
    Array.prototype.forEach.call(body.getElementsByTagNameNS(W, 'p'), function (p) {
      var block = paragraph(p, styles);
      if (block) blocks.push(block);
    });
    var out = '';
    blocks.forEach(function (block, i) {
      if (i) out += block.list && blocks[i - 1].list ? '\n' : '\n\n';
      out += block.text;
    });
    return out;
  }

  window.StoryShelfDocx = { toMarkdown: toMarkdown };
})();
