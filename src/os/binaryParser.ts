import JSZip from 'jszip';
import { getExtension, formatBytes } from './constants';
import { md5Bytes, sha1Bytes, sha256Bytes } from './crypto';
import type { BinaryAnalysisResult } from './types';

interface MagicSig {
  hex: string;
  label: string;
  platform: BinaryAnalysisResult['platform'];
}

export const MAGIC_SIGNATURES: MagicSig[] = [
  { hex: '4d5a', label: 'DOS / Windows PE Executable (MZ)', platform: 'Windows' },
  { hex: 'd0cf11e0', label: 'OLE Compound Document (MSI / DOC / XLS)', platform: 'Windows' },
  { hex: '7f454c46', label: 'ELF Executable / Shared Object', platform: 'Linux' },
  { hex: '213c617263683e0a', label: 'Debian Package / Unix ar Archive', platform: 'Linux' },
  { hex: 'edabeedb', label: 'RPM Package Lead', platform: 'Linux' },
  { hex: 'feedfacf', label: 'Mach-O 64-bit Binary (little-endian)', platform: 'macOS' },
  { hex: 'cffaedfe', label: 'Mach-O 64-bit Binary (big-endian)', platform: 'macOS' },
  { hex: 'cafebabe', label: 'Mach-O Universal / Java Class', platform: 'macOS' },
  { hex: '7801730d626260', label: 'Apple Disk Image (DMG / zlib)', platform: 'macOS' },
  { hex: '504b0304', label: 'ZIP / Android APK / Office OOXML', platform: 'Archive' },
  { hex: '1f8b08', label: 'GZIP Compressed Archive', platform: 'Archive' },
  { hex: '25504446', label: 'PDF Document', platform: 'Document' },
  { hex: '89504e47', label: 'PNG Image', platform: 'Unknown' },
  { hex: 'ffd8ff', label: 'JPEG Image', platform: 'Unknown' },
  { hex: '47494638', label: 'GIF Image', platform: 'Unknown' },
  { hex: '52494646', label: 'RIFF (WAV / WebP / AVI)', platform: 'Unknown' },
  { hex: '1a45dfa3', label: 'Matroska / WebM Video', platform: 'Unknown' },
];

export function bytesToHex(bytes: Uint8Array, limit = 16): string {
  return Array.from(bytes.subarray(0, limit), (b) => b.toString(16).padStart(2, '0')).join(' ');
}

export function extractStrings(bytes: Uint8Array, minLen = 4, limit = 250): string[] {
  const out: string[] = [];
  let cur = '';
  for (let i = 0; i < bytes.length && out.length < limit; i++) {
    const c = bytes[i];
    if (c >= 32 && c <= 126) {
      cur += String.fromCharCode(c);
    } else {
      if (cur.length >= minLen) out.push(cur);
      cur = '';
    }
  }
  if (cur.length >= minLen && out.length < limit) out.push(cur);
  return out;
}

export function calculateEntropy(bytes: Uint8Array): number {
  if (bytes.length === 0) return 0;
  const freq = new Array<number>(256).fill(0);
  const sample = bytes.length > 65536 ? bytes.subarray(0, 65536) : bytes;
  for (let i = 0; i < sample.length; i++) freq[sample[i]]++;
  let entropy = 0;
  for (let i = 0; i < 256; i++) {
    if (freq[i] === 0) continue;
    const p = freq[i] / sample.length;
    entropy -= p * Math.log2(p);
  }
  return Number(entropy.toFixed(3));
}

export function formatHexDump(bytes: Uint8Array, maxBytes = 2048): string {
  const slice = bytes.subarray(0, maxBytes);
  const lines: string[] = [];
  for (let offset = 0; offset < slice.length; offset += 16) {
    const chunk = slice.subarray(offset, offset + 16);
    const addr = offset.toString(16).padStart(8, '0');
    const hexParts: string[] = [];
    let ascii = '';
    for (let i = 0; i < 16; i++) {
      if (i < chunk.length) {
        hexParts.push(chunk[i].toString(16).padStart(2, '0'));
        ascii += chunk[i] >= 32 && chunk[i] <= 126 ? String.fromCharCode(chunk[i]) : '.';
      } else {
        hexParts.push('  ');
      }
    }
    const left = hexParts.slice(0, 8).join(' ');
    const right = hexParts.slice(8).join(' ');
    lines.push(`${addr}  ${left}  ${right}  |${ascii}|`);
  }
  return lines.join('\n');
}

export function detectMagic(bytes: Uint8Array): { hex: string; match: string; platform: BinaryAnalysisResult['platform'] } {
  const compact = Array.from(bytes.subarray(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
  for (const sig of MAGIC_SIGNATURES) {
    if (compact.startsWith(sig.hex)) {
      return { hex: bytesToHex(bytes, 8), match: sig.label, platform: sig.platform };
    }
  }
  // Check ISO9660 signature "CD001" at offset 0x8001 or embedded text header
  if (bytes.length > 0x8006) {
    const isoSig = String.fromCharCode(...bytes.subarray(0x8001, 0x8006));
    if (isoSig === 'CD001') {
      return { hex: bytesToHex(bytes, 8), match: 'ISO 9660 Optical Disc Image (CD001)', platform: 'Linux' };
    }
  }
  // Check kol/koly footer for DMG
  if (bytes.length >= 512) {
    const tail = String.fromCharCode(...bytes.subarray(bytes.length - 512, bytes.length - 508));
    if (tail === 'koly') {
      return { hex: bytesToHex(bytes, 8), match: 'Apple UDIF Disk Image (koly)', platform: 'macOS' };
    }
  }
  return { hex: bytesToHex(bytes, 8), match: 'Unrecognized / Raw Binary Data', platform: 'Unknown' };
}

export async function analyzeBinaryFile(fileName: string, bytes: Uint8Array): Promise<BinaryAnalysisResult> {
  const ext = getExtension(fileName);
  const magic = detectMagic(bytes);
  const [sha1, sha256] = await Promise.all([sha1Bytes(bytes), sha256Bytes(bytes)]);
  const md5 = md5Bytes(bytes);
  const entropy = calculateEntropy(bytes);
  const strings = extractStrings(bytes, 4, 200);
  const headers: Array<{ label: string; value: string }> = [
    { label: 'File Size', value: `${bytes.length.toLocaleString()} bytes (${formatBytes(bytes.length)})` },
    { label: 'Shannon Entropy', value: `${entropy} / 8.000 bits/byte` },
  ];

  let platform: BinaryAnalysisResult['platform'] = magic.platform;
  let formatLabel = magic.match;
  let executable = false;
  let note = 'Inspection only — native OS binaries cannot execute directly inside a browser sandbox.';
  let archiveEntries: Array<{ name: string; size: number; dir: boolean }> | undefined;

  if (ext === 'posapp') {
    platform = 'ProanOS Native';
    formatLabel = 'ProanOS Application Bundle (.posapp)';
    executable = true;
    note = 'Native ProanOS package! Click Launch App to run this package inside a sandboxed OS window.';
  } else if (ext === 'exe' || ext === 'msi') {
    platform = 'Windows';
    formatLabel = ext === 'exe' ? 'Windows Portable Executable (.exe)' : 'Windows Installer Package (.msi)';
    if (bytes[0] === 0x4d && bytes[1] === 0x5a && bytes.length > 0x40) {
      const peOffset = bytes[0x3c] | (bytes[0x3d] << 8) | (bytes[0x3e] << 16) | (bytes[0x3f] << 24);
      headers.push({ label: 'MZ Signature', value: '0x5A4D (Valid DOS Header)' });
      headers.push({ label: 'PE Header Offset', value: `0x${peOffset.toString(16).toUpperCase()}` });
      if (peOffset + 6 < bytes.length && bytes[peOffset] === 0x50 && bytes[peOffset + 1] === 0x45) {
        const machine = bytes[peOffset + 4] | (bytes[peOffset + 5] << 8);
        const arch = machine === 0x8664 ? 'x86_64 (AMD64)' : machine === 0x014c ? 'x86 (i386)' : machine === 0xaa64 ? 'ARM64' : `0x${machine.toString(16)}`;
        headers.push({ label: 'COFF Machine', value: arch });
        const sections = bytes[peOffset + 6] | (bytes[peOffset + 7] << 8);
        headers.push({ label: 'Section Count', value: String(sections) });
      }
    }
  } else if (ext === 'apk') {
    platform = 'Android';
    formatLabel = 'Android Application Package (.apk)';
    try {
      const zip = await JSZip.loadAsync(bytes);
      archiveEntries = [];
      zip.forEach((relPath, entry) => {
        archiveEntries!.push({
          name: relPath,
          size: (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0,
          dir: entry.dir,
        });
      });
      headers.push({ label: 'Package Entries', value: `${archiveEntries.length} items` });
      headers.push({
        label: 'AndroidManifest.xml',
        value: archiveEntries.some((e) => e.name === 'AndroidManifest.xml') ? 'Present' : 'Not found',
      });
      headers.push({
        label: 'classes.dex',
        value: archiveEntries.some((e) => e.name.endsWith('.dex')) ? 'Present (Dalvik/ART bytecode)' : 'Not found',
      });
    } catch {
      headers.push({ label: 'ZIP Container', value: 'Could not enumerate entries (stub or non-ZIP APK)' });
    }
  } else if (ext === 'dmg' || ext === 'app') {
    platform = 'macOS';
    formatLabel = ext === 'dmg' ? 'Apple Disk Image (.dmg)' : 'macOS Application Bundle (.app)';
    if (bytes.length >= 4 && bytes[0] === 0xcf && bytes[1] === 0xfa && bytes[2] === 0xed && bytes[3] === 0xfe) {
      headers.push({ label: 'Binary Type', value: 'Mach-O 64-bit Executable' });
      const cpu = bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24);
      headers.push({ label: 'CPU Architecture', value: cpu === 0x0100000c ? 'ARM64 (Apple Silicon)' : cpu === 0x01000007 ? 'x86_64 (Intel)' : `0x${cpu.toString(16)}` });
    }
  } else if (ext === 'deb' || ext === 'rpm' || ext === 'appimage' || ext === 'elf') {
    platform = 'Linux';
    formatLabel =
      ext === 'deb'
        ? 'Debian Software Package (.deb)'
        : ext === 'rpm'
          ? 'Red Hat Package (.rpm)'
          : ext === 'appimage'
            ? 'Linux AppImage Bundle (.AppImage)'
            : 'Linux ELF Executable';
    if (bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) {
      const cls = bytes[4] === 2 ? 'ELF64' : 'ELF32';
      const endian = bytes[5] === 1 ? 'Little-endian' : 'Big-endian';
      const eMachine = bytes[18] | (bytes[19] << 8);
      const arch = eMachine === 62 ? 'x86_64' : eMachine === 183 ? 'AArch64 (ARM64)' : eMachine === 3 ? 'i386' : `Code ${eMachine}`;
      headers.push({ label: 'ELF Class', value: `${cls} (${endian})` });
      headers.push({ label: 'Target Architecture', value: arch });
    }
    if (ext === 'deb') {
      headers.push({ label: 'Container Format', value: 'Unix ar archive (control.tar + data.tar)' });
    }
  } else if (ext === 'iso') {
    platform = 'Linux';
    formatLabel = 'ISO 9660 Disc Image (.iso)';
    if (bytes.length > 0x8048) {
      const volId = String.fromCharCode(...bytes.subarray(0x8028, 0x8048)).trim();
      if (volId) headers.push({ label: 'Volume Identifier', value: volId });
    }
  } else if (ext === 'bin') {
    platform = 'Unknown';
    formatLabel = 'Raw Binary Blob (.bin)';
  }

  return {
    fileName,
    extension: ext,
    size: bytes.length,
    platform,
    formatLabel,
    magicHex: magic.hex,
    magicMatch: magic.match,
    md5,
    sha1,
    sha256,
    entropy,
    headers,
    strings,
    archiveEntries,
    executable,
    note,
  };
}
