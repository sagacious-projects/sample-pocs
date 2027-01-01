// qrcode.js — local QR Code generation, no dependencies, no external service.
// Written for Sagacious Projects (MIT). Byte mode, error-correction level M,
// automatic version selection (1–10, up to 213 UTF-8 bytes — plenty for URLs).
// API: QRCode.modules(text) -> {size, version, modules:boolean[][]}
//      QRCode.toSvg(text, pixelSize) -> inline SVG string (with quiet zone)
(function (global) {
  'use strict';

  // [ecCodewordsPerBlock, [[numBlocks, dataCodewordsPerBlock], ...]] for level M
  var BLOCKS_M = [
    null,
    [10, [[1, 16]]], [16, [[1, 28]]], [26, [[1, 44]]], [18, [[2, 32]]],
    [24, [[2, 43]]], [16, [[4, 27]]], [18, [[4, 31]]],
    [22, [[2, 38], [2, 39]]], [22, [[3, 36], [2, 37]]], [26, [[4, 43], [1, 44]]]
  ];
  var ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
    [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
  var REMAINDER_BITS = [0, 0, 7, 7, 7, 7, 7, 0, 0, 0, 0];

  // ---- GF(256) arithmetic, primitive polynomial 0x11D ----
  var EXP = new Array(512), LOG = new Array(256);
  (function () {
    var x = 1;
    for (var i = 0; i < 255; i++) {
      EXP[i] = x; LOG[x] = i;
      x <<= 1; if (x & 0x100) x ^= 0x11d;
    }
    for (var j = 255; j < 512; j++) EXP[j] = EXP[j - 255];
  })();
  function gfMul(a, b) { return a && b ? EXP[LOG[a] + LOG[b]] : 0; }

  // Reed–Solomon error-correction codewords for one block.
  function ecCodewords(data, ecLen) {
    // Generator polynomial prod_{i=0}^{ecLen-1} (x + alpha^i), highest coeff first.
    var gen = [1];
    for (var i = 0; i < ecLen; i++) {
      var next = new Array(gen.length + 1).fill(0);
      for (var j = 0; j < gen.length; j++) {
        next[j] ^= gen[j];
        next[j + 1] ^= gfMul(gen[j], EXP[i]);
      }
      gen = next;
    }
    var msg = data.concat(new Array(ecLen).fill(0));
    for (var k = 0; k < data.length; k++) {
      var coef = msg[k];
      if (coef) for (var m = 1; m < gen.length; m++) msg[k + m] ^= gfMul(gen[m], coef);
    }
    return msg.slice(data.length);
  }

  function utf8Bytes(text) {
    var bytes = [], encoded = unescape(encodeURIComponent(text));
    for (var i = 0; i < encoded.length; i++) bytes.push(encoded.charCodeAt(i));
    return bytes;
  }

  function dataCapacity(version) {
    return BLOCKS_M[version][1].reduce(function (s, g) { return s + g[0] * g[1]; }, 0);
  }

  // Build the interleaved data + EC codeword stream for the smallest fitting version.
  function encodeCodewords(bytes) {
    var version = 0;
    for (var v = 1; v <= 10; v++) {
      var headerBits = 4 + (v < 10 ? 8 : 16);
      if (headerBits + bytes.length * 8 <= dataCapacity(v) * 8) { version = v; break; }
    }
    if (!version) throw new Error('Text too long for QR code (max 213 bytes)');

    var bits = [];
    function push(value, len) { for (var i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1); }
    push(0x4, 4); // byte mode
    push(bytes.length, version < 10 ? 8 : 16);
    bytes.forEach(function (b) { push(b, 8); });
    var capBits = dataCapacity(version) * 8;
    push(0, Math.min(4, capBits - bits.length)); // terminator
    while (bits.length % 8) bits.push(0);
    var data = [];
    for (var i = 0; i < bits.length; i += 8) {
      var byte = 0;
      for (var j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
      data.push(byte);
    }
    for (var pad = 0xec; data.length < dataCapacity(version); pad ^= 0xec ^ 0x11) data.push(pad);

    // Split into blocks, compute EC per block, interleave.
    var ecLen = BLOCKS_M[version][0], blocks = [], offset = 0;
    BLOCKS_M[version][1].forEach(function (group) {
      for (var n = 0; n < group[0]; n++) {
        var block = data.slice(offset, offset + group[1]);
        offset += group[1];
        blocks.push({ data: block, ec: ecCodewords(block, ecLen) });
      }
    });
    var out = [];
    var maxData = Math.max.apply(null, blocks.map(function (b) { return b.data.length; }));
    for (var a = 0; a < maxData; a++)
      blocks.forEach(function (b) { if (a < b.data.length) out.push(b.data[a]); });
    for (var e = 0; e < ecLen; e++)
      blocks.forEach(function (b) { out.push(b.ec[e]); });
    return { version: version, codewords: out };
  }

  function modules(text) {
    var encoded = encodeCodewords(utf8Bytes(String(text)));
    var version = encoded.version, size = version * 4 + 17;
    var mod = [], fn = [];
    for (var y = 0; y < size; y++) { mod.push(new Array(size).fill(false)); fn.push(new Array(size).fill(false)); }
    function set(x, yy, dark) {
      if (0 <= x && x < size && 0 <= yy && yy < size) { mod[yy][x] = !!dark; fn[yy][x] = true; }
    }
    function bit(value, i) { return ((value >>> i) & 1) !== 0; }

    // Timing patterns
    for (var i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    // Finder patterns with separators
    [[3, 3], [size - 4, 3], [3, size - 4]].forEach(function (c) {
      for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
        var dist = Math.max(Math.abs(dx), Math.abs(dy));
        set(c[0] + dx, c[1] + dy, dist !== 2 && dist !== 4);
      }
    });
    // Alignment patterns
    var centers = ALIGN[version];
    centers.forEach(function (cy) {
      centers.forEach(function (cx) {
        var nearFinder = (cx === centers[0] && cy === centers[0]) ||
          (cx === centers[0] && cy === centers[centers.length - 1]) ||
          (cx === centers[centers.length - 1] && cy === centers[0]);
        if (nearFinder && centers.length > 1) return;
        for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++)
          set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      });
    });
    // Version information (versions 7+)
    if (version >= 7) {
      var rem = version;
      for (var k = 0; k < 12; k++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
      var vbits = (version << 12) | rem;
      for (var n = 0; n < 18; n++) {
        set(size - 11 + (n % 3), Math.floor(n / 3), bit(vbits, n));
        set(Math.floor(n / 3), size - 11 + (n % 3), bit(vbits, n));
      }
    }
    // Reserve format-information modules (drawn for real after masking)
    function drawFormat(mask) {
      var data = mask; // EC level M format bits are 00, so data = (0 << 3) | mask
      var r = data;
      for (var t = 0; t < 10; t++) r = (r << 1) ^ ((r >>> 9) * 0x537);
      var bits = ((data << 10) | r) ^ 0x5412;
      var i;
      for (i = 0; i <= 5; i++) set(8, i, bit(bits, i));
      set(8, 7, bit(bits, 6)); set(8, 8, bit(bits, 7)); set(7, 8, bit(bits, 8));
      for (i = 9; i < 15; i++) set(14 - i, 8, bit(bits, i));
      for (i = 0; i < 8; i++) set(size - 1 - i, 8, bit(bits, i));
      for (i = 8; i < 15; i++) set(8, size - 15 + i, bit(bits, i));
      set(8, size - 8, true); // dark module
    }
    drawFormat(0);

    // Data placement: zigzag in 2-column strips from bottom-right, mask 0
    // (checkerboard). Any mask is valid; format bits declare which was used.
    var bitsStream = [];
    encoded.codewords.forEach(function (cw) {
      for (var b = 7; b >= 0; b--) bitsStream.push((cw >>> b) & 1);
    });
    for (var r2 = 0; r2 < REMAINDER_BITS[version]; r2++) bitsStream.push(0);
    var idx = 0;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < size; vert++) {
        for (var j = 0; j < 2; j++) {
          var x = right - j;
          var upward = ((right + 1) & 2) === 0;
          var yy = upward ? size - 1 - vert : vert;
          if (!fn[yy][x] && idx < bitsStream.length) {
            var dark = bitsStream[idx++] === 1;
            if ((x + yy) % 2 === 0) dark = !dark; // mask 0
            mod[yy][x] = dark;
          }
        }
      }
    }
    drawFormat(0);
    return { size: size, version: version, modules: mod };
  }

  function toSvg(text, pixelSize) {
    var qr = modules(text), quiet = 4, total = qr.size + quiet * 2;
    var path = '';
    for (var y = 0; y < qr.size; y++) for (var x = 0; x < qr.size; x++)
      if (qr.modules[y][x]) path += 'M' + (x + quiet) + ' ' + (y + quiet) + 'h1v1h-1z';
    var px = pixelSize || 180;
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + px + '" height="' + px +
      '" viewBox="0 0 ' + total + ' ' + total + '" role="img" aria-label="QR code">' +
      '<rect width="' + total + '" height="' + total + '" fill="#fff"/>' +
      '<path d="' + path + '" fill="#000"/></svg>';
  }

  var api = { modules: modules, toSvg: toSvg };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.QRCode = api;
})(typeof window !== 'undefined' ? window : globalThis);
