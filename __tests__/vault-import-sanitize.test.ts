/**
 * Vault import routing + document/STEP identity purge (pure JS).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  detectVaultImportKind,
  listZipEntryNames,
} from '../src/vault/import/detectMediaKind';
import {
  dropOfficeMetaEntry,
  hasTechIdentityTraces,
  purgeGcodeIdentity,
  purgeStepIdentity,
  purgeStlIdentity,
  rebuildZipWithoutEntries,
  parseZipLocalEntries,
} from '../src/vault/sanitize/documentPurge';
import {
  isVaultAudioFormatSanitizable,
  stripMp3Tags,
  stripWavInfoChunks,
} from '../src/vault/sanitize/audioPurge';

function enc(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i += 1) {
    out[i] = s.charCodeAt(i) & 0xff;
  }
  return out;
}

function u32le(n: number): number[] {
  return [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
}

/** Minimal stored ZIP local + central + EOCD for one or more entries. */
function buildStoreZip(entries: Array<{ name: string; data: string }>): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;

  for (const e of entries) {
    const name = enc(e.name);
    const data = enc(e.data);
    const local = new Uint8Array(30 + name.byteLength + data.byteLength);
    local.set([0x50, 0x4b, 0x03, 0x04], 0);
    local.set([0x14, 0x00], 4); // version
    local.set([0x00, 0x00], 6); // flags
    local.set([0x00, 0x00], 8); // method store
    local.set([0x00, 0x00, 0x00, 0x00], 10); // time/date
    // crc left 0 for test
    local.set(u32le(data.byteLength), 18);
    local.set(u32le(data.byteLength), 22);
    local[26] = name.byteLength & 0xff;
    local[27] = (name.byteLength >>> 8) & 0xff;
    local.set(name, 30);
    local.set(data, 30 + name.byteLength);
    locals.push(local);

    const central = new Uint8Array(46 + name.byteLength);
    central.set([0x50, 0x4b, 0x01, 0x02], 0);
    central.set([0x14, 0x00], 4);
    central.set([0x14, 0x00], 6);
    central.set(u32le(data.byteLength), 20);
    central.set(u32le(data.byteLength), 24);
    central[28] = name.byteLength & 0xff;
    central[29] = (name.byteLength >>> 8) & 0xff;
    central.set(u32le(offset), 42);
    central.set(name, 46);
    centrals.push(central);
    offset += local.byteLength;
  }

  const centralLen = centrals.reduce((n, c) => n + c.byteLength, 0);
  const end = new Uint8Array(22);
  end.set([0x50, 0x4b, 0x05, 0x06], 0);
  end[8] = entries.length & 0xff;
  end[10] = entries.length & 0xff;
  end.set(u32le(centralLen), 12);
  end.set(u32le(offset), 16);

  const total =
    locals.reduce((n, l) => n + l.byteLength, 0) + centralLen + end.byteLength;
  const out = new Uint8Array(total);
  let o = 0;
  for (const l of locals) {
    out.set(l, o);
    o += l.byteLength;
  }
  for (const c of centrals) {
    out.set(c, o);
    o += c.byteLength;
  }
  out.set(end, o);
  return out;
}

describe('detectVaultImportKind', () => {
  it('routes JPEG magic to IMAGE', () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const d = detectVaultImportKind(bytes);
    assert.equal(d.route, 'IMAGE');
    assert.equal(d.format, 'jpeg');
    assert.equal(d.kind, 'image');
  });

  it('routes PNG magic to IMAGE', () => {
    const bytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const d = detectVaultImportKind(bytes);
    assert.equal(d.route, 'IMAGE');
    assert.equal(d.format, 'png');
  });

  it('routes ISO BMFF video brand to VIDEO', () => {
    const bytes = new Uint8Array(32);
    bytes.set([0x00, 0x00, 0x00, 0x20], 0);
    bytes.set(enc('ftyp'), 4);
    bytes.set(enc('isom'), 8);
    const d = detectVaultImportKind(bytes);
    assert.equal(d.route, 'VIDEO');
    assert.equal(d.format, 'mp4');
  });

  it('routes M4A brand to AUDIO', () => {
    const bytes = new Uint8Array(32);
    bytes.set([0x00, 0x00, 0x00, 0x20], 0);
    bytes.set(enc('ftyp'), 4);
    bytes.set(enc('M4A '), 8);
    const d = detectVaultImportKind(bytes);
    assert.equal(d.route, 'AUDIO');
    assert.equal(d.format, 'm4a');
  });

  it('routes PDF to DOCUMENT_OR_TECH', () => {
    const d = detectVaultImportKind(enc('%PDF-1.4\n%âãÏÓ\n'));
    assert.equal(d.route, 'DOCUMENT_OR_TECH');
    assert.equal(d.format, 'pdf');
  });

  it('routes ASCII STL to DOCUMENT_OR_TECH', () => {
    const stl = enc(
      'solid Cube\n  facet normal 0 0 1\n    outer loop\n      vertex 0 0 0\n    endloop\n  endfacet\nendsolid Cube\n',
    );
    const d = detectVaultImportKind(stl);
    assert.equal(d.route, 'DOCUMENT_OR_TECH');
    assert.equal(d.format, 'stl');
  });

  it('routes STEP header to DOCUMENT_OR_TECH', () => {
    const step = enc(
      "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION((''),'2;1');\nFILE_NAME('C:\\\\Users\\\\alice\\\\part.stp','','','','','','','','','');\nENDSEC;\nDATA;\n#1=CARTESIAN_POINT('',(0.,0.,0.));\nENDSEC;\nEND-ISO-10303-21;\n",
    );
    const d = detectVaultImportKind(step);
    assert.equal(d.route, 'DOCUMENT_OR_TECH');
    assert.equal(d.format, 'step');
  });

  it('routes G-code to DOCUMENT_OR_TECH', () => {
    const gcode = enc(
      '; Generated by Ultimaker Cura\n; C:\\Users\\bob\\model.stl\nG21\nG90\nG1 X10 Y10 F3000\nG1 Z0.2\n',
    );
    const d = detectVaultImportKind(gcode);
    assert.equal(d.route, 'DOCUMENT_OR_TECH');
    assert.equal(d.format, 'gcode');
  });

  it('routes OOXML word ZIP to docx', () => {
    const zip = buildStoreZip([
      { name: '[Content_Types].xml', data: '<Types/>' },
      { name: 'word/document.xml', data: '<w:document/>' },
      { name: 'docProps/core.xml', data: '<cp:coreProperties/>' },
    ]);
    const d = detectVaultImportKind(zip);
    assert.equal(d.route, 'DOCUMENT_OR_TECH');
    assert.equal(d.format, 'docx');
  });

  it('routes xlsx ZIP via xl/ entries', () => {
    const zip = buildStoreZip([
      { name: '[Content_Types].xml', data: '<Types/>' },
      { name: 'xl/workbook.xml', data: '<workbook/>' },
      { name: 'docProps/app.xml', data: '<Properties/>' },
    ]);
    const d = detectVaultImportKind(zip);
    assert.equal(d.format, 'xlsx');
  });

  it('rejects unknown binary', () => {
    assert.throws(() => detectVaultImportKind(new Uint8Array([0x00, 0x01, 0x02, 0x03])));
  });
});

describe('document / STEP identity purge', () => {
  it('purges STL solid name and identity comments', () => {
    const raw = enc(
      'solid Created by alice on C:\\Users\\alice\\a.stl\n  facet normal 0 0 1\n    outer loop\n      vertex 0 0 0\n      vertex 1 0 0\n      vertex 0 1 0\n    endloop\n  endfacet\nendsolid Created by alice\n',
    );
    const cleaned = purgeStlIdentity(raw);
    const text = Buffer.from(cleaned).toString('latin1');
    assert.match(text, /^solid\n/);
    assert.match(text, /endsolid/);
    assert.doesNotMatch(text, /alice|Users|Created by/i);
    assert.match(text, /vertex 0 0 0/);
    assert.equal(hasTechIdentityTraces(cleaned), false);
  });

  it('purges binary STL header identity', () => {
    const buf = new Uint8Array(84 + 50);
    const header = enc('Exported by MeshLab /Users/eve/secret.stl!!!!!!!!!!');
    buf.set(header.subarray(0, Math.min(80, header.byteLength)), 0);
    buf[80] = 1; // one triangle
    const cleaned = purgeStlIdentity(buf);
    const head = Buffer.from(cleaned.subarray(0, 80)).toString('latin1');
    assert.doesNotMatch(head, /MeshLab|Users|eve/i);
    assert.equal(cleaned[80], 1);
  });

  it('purges G-code comments with paths and usernames', () => {
    const raw = enc(
      '; Generated by PrusaSlicer\n; C:\\Users\\carol\\plate.gcode\nG21 ; mm\nG1 X1 Y2\n',
    );
    const cleaned = purgeGcodeIdentity(raw);
    const text = Buffer.from(cleaned).toString('latin1');
    assert.doesNotMatch(text, /PrusaSlicer|Users|carol/i);
    assert.match(text, /G21/);
    assert.match(text, /G1 X1 Y2/);
    assert.equal(hasTechIdentityTraces(cleaned), false);
  });

  it('purges STEP FILE_NAME path traces while keeping geometry', () => {
    const raw = enc(
      "ISO-10303-21;\nHEADER;\nFILE_NAME('/Users/dave/part.stp','2020-01-01','dave','','','','','','','');\nENDSEC;\nDATA;\n#1=CARTESIAN_POINT('',(1.,2.,3.));\nENDSEC;\nEND-ISO-10303-21;\n",
    );
    const cleaned = purgeStepIdentity(raw);
    const text = Buffer.from(cleaned).toString('latin1');
    assert.doesNotMatch(text, /dave|Users|part\.stp/);
    assert.match(text, /CARTESIAN_POINT/);
    assert.match(text, /1\.,2\.,3\./);
    assert.equal(hasTechIdentityTraces(cleaned), false);
  });

  it('rebuilds ZIP without docProps entries', () => {
    const zip = buildStoreZip([
      { name: 'word/document.xml', data: '<w:document/>' },
      { name: 'docProps/core.xml', data: '<dc:creator>alice</dc:creator>' },
      { name: 'docProps/app.xml', data: '<Application>Word</Application>' },
    ]);
    assert.ok(listZipEntryNames(zip).some((n) => n.startsWith('docProps/')));
    const cleaned = rebuildZipWithoutEntries(zip, (n) =>
      n.toLowerCase().startsWith('docprops/'),
    );
    const names = listZipEntryNames(cleaned);
    assert.deepEqual(names, ['word/document.xml']);
    assert.equal(parseZipLocalEntries(cleaned).length, 1);
    assert.equal(hasTechIdentityTraces(cleaned), false);
  });
});

describe('audio tag strip (pure)', () => {
  it('strips ID3v2 header from MP3', () => {
    // ID3v2.3 with size 10 (syncsafe) → 10 byte payload after 10-byte header
    const id3 = new Uint8Array(10 + 10);
    id3.set(enc('ID3'), 0);
    id3[3] = 3;
    id3[9] = 10; // syncsafe size
    id3.set(enc('ARTISTxxxx'), 10);
    const frame = new Uint8Array([0xff, 0xfb, 0x90, 0x00, 0x00, 0x00]);
    const input = new Uint8Array(id3.byteLength + frame.byteLength);
    input.set(id3, 0);
    input.set(frame, id3.byteLength);
    const out = stripMp3Tags(input);
    assert.equal(out[0], 0xff);
    assert.equal(out[1], 0xfb);
    assert.ok(!Buffer.from(out).toString('latin1').includes('ID3'));
  });

  it('strips WAV LIST/INFO while keeping fmt/data', () => {
    const fmtChunk = new Uint8Array(8 + 16);
    fmtChunk.set(enc('fmt '), 0);
    fmtChunk.set(u32le(16), 4);

    const listBody = enc('INFOIART' + '\x08\x00\x00\x00' + 'Lavf5800');
    // even-sized LIST body so RIFF word-align does not swallow the next chunk id
    assert.equal(listBody.byteLength % 2, 0);
    const listChunk = new Uint8Array(8 + listBody.byteLength);
    listChunk.set(enc('LIST'), 0);
    listChunk.set(u32le(listBody.byteLength), 4);
    listChunk.set(listBody, 8);

    const pcm = new Uint8Array([1, 2, 3, 4]);
    const dataChunk = new Uint8Array(8 + pcm.byteLength);
    dataChunk.set(enc('data'), 0);
    dataChunk.set(u32le(pcm.byteLength), 4);
    dataChunk.set(pcm, 8);

    const parts = [fmtChunk, listChunk, dataChunk];
    const bodyLen = parts.reduce((n, p) => n + p.byteLength, 0);
    const wav = new Uint8Array(12 + bodyLen);
    wav.set(enc('RIFF'), 0);
    wav.set(u32le(4 + bodyLen), 4);
    wav.set(enc('WAVE'), 8);
    let o = 12;
    for (const p of parts) {
      wav.set(p, o);
      o += p.byteLength;
    }

    const cleaned = stripWavInfoChunks(wav);
    const text = Buffer.from(cleaned).toString('latin1');
    assert.ok(text.startsWith('RIFF'));
    assert.ok(text.includes('WAVE'));
    assert.ok(text.includes('fmt '));
    assert.ok(!text.includes('LIST'));
    assert.ok(!text.includes('Lavf'));
    // PCM payload retained (last 4 bytes of original data chunk).
    assert.deepEqual(
      Array.from(cleaned.subarray(cleaned.byteLength - 4)),
      [1, 2, 3, 4],
    );
    assert.ok(cleaned.byteLength < wav.byteLength);
  });

  it('refuses Ogg for vault sanitize (no demuxer / PCM re-encode)', () => {
    assert.equal(isVaultAudioFormatSanitizable('ogg'), false);
    assert.equal(isVaultAudioFormatSanitizable('wav'), true);
    assert.equal(isVaultAudioFormatSanitizable('mp3'), true);
    assert.equal(isVaultAudioFormatSanitizable('m4a'), true);
  });
});

describe('OOXML meta entry drop policy', () => {
  it('drops docProps and VBA project parts', () => {
    assert.equal(dropOfficeMetaEntry('docProps/core.xml'), true);
    assert.equal(dropOfficeMetaEntry('word/vbaProject.bin'), true);
    assert.equal(dropOfficeMetaEntry('xl/vbaProject.bin'), true);
    assert.equal(dropOfficeMetaEntry('word/document.xml'), false);
    assert.equal(dropOfficeMetaEntry('[Content_Types].xml'), false);
  });
});

describe('Ogg routing still detects but sanitize gate is closed', () => {
  it('routes OggS magic to AUDIO/ogg', () => {
    const bytes = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02]);
    const d = detectVaultImportKind(bytes);
    assert.equal(d.route, 'AUDIO');
    assert.equal(d.format, 'ogg');
    assert.equal(isVaultAudioFormatSanitizable(d.format), false);
  });
});
