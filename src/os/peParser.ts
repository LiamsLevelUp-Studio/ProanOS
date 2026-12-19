import JSZip from 'jszip';

export interface PeIconEntry {
  width: number;
  height: number;
  bitCount: number;
  size: number;
  format: 'png' | 'dib';
  dataUrl: string;
}

export interface PeVersionInfo {
  productName?: string;
  fileDescription?: string;
  companyName?: string;
  productVersion?: string;
  fileVersion?: string;
  legalCopyright?: string;
  originalFilename?: string;
  internalName?: string;
  comments?: string;
}

export interface PeSectionInfo {
  name: string;
  virtualAddress: number;
  virtualSize: number;
  rawOffset: number;
  rawSize: number;
}

export interface PeAnalysis {
  validPe: boolean;
  isPe64: boolean;
  arch: string;
  subsystem: string;
  compileTimestamp?: number;
  entryPointRva?: number;
  imageBase?: string;
  sections: PeSectionInfo[];
  importedDlls: string[];
  versionInfo: PeVersionInfo;
  icons: PeIconEntry[];
  primaryIconDataUrl?: string;
  installerKind?: string;
  overlayOffset: number;
  overlaySize: number;
  embeddedZipOffset?: number;
  embeddedZipSize?: number;
  manifestXml?: string;
}

export interface PackageMetadata {
  platform: 'Windows' | 'Android' | 'macOS' | 'Linux' | 'Unknown';
  formatLabel: string;
  arch: string;
  productName?: string;
  publisher?: string;
  version?: string;
  description?: string;
  copyright?: string;
  installerKind?: string;
  iconDataUrl?: string;
  icons: PeIconEntry[];
  pe?: PeAnalysis;
  archiveEntries?: Array<{ name: string; size: number; dir: boolean }>;
}

function readU16(bytes: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 2 > bytes.length) return 0;
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readU32(bytes: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 4 > bytes.length) return 0;
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function readAscii(bytes: Uint8Array, offset: number, maxLen: number): string {
  let out = '';
  const end = Math.min(bytes.length, offset + maxLen);
  for (let i = offset; i < end; i++) {
    const c = bytes[i];
    if (c === 0) break;
    if (c >= 32 && c <= 126) out += String.fromCharCode(c);
  }
  return out.trim();
}

function readUtf16Le(bytes: Uint8Array, offset: number, maxBytes: number): string {
  const end = Math.min(bytes.length, offset + maxBytes);
  let out = '';
  for (let i = offset; i + 1 < end; i += 2) {
    const code = bytes[i] | (bytes[i + 1] << 8);
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, Math.min(i + chunk, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function rvaToOffset(rva: number, sections: PeSectionInfo[]): number {
  for (const s of sections) {
    const span = Math.max(s.virtualSize, s.rawSize);
    if (rva >= s.virtualAddress && rva < s.virtualAddress + span) {
      const off = rva - s.virtualAddress + s.rawOffset;
      return off;
    }
  }
  return -1;
}

function isPngSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  );
}

/**
 * Wraps a raw PE RT_ICON DIB resource (BITMAPINFOHEADER + pixels + mask)
 * into a standalone valid Windows .ico binary that browsers render natively in <img>.
 */
function buildSingleIcoDataUrl(
  iconBytes: Uint8Array,
  width: number,
  height: number,
  bitCount: number,
  planes = 1,
): PeIconEntry {
  if (isPngSignature(iconBytes)) {
    const b64 = bytesToBase64(iconBytes);
    let w = width;
    let h = height;
    if ((!w || !h) && iconBytes.length >= 24) {
      w =
        ((iconBytes[16] << 24) | (iconBytes[17] << 16) | (iconBytes[18] << 8) | iconBytes[19]) >>> 0;
      h =
        ((iconBytes[20] << 24) | (iconBytes[21] << 16) | (iconBytes[22] << 8) | iconBytes[23]) >>> 0;
    }
    return {
      width: w || 256,
      height: h || 256,
      bitCount: bitCount || 32,
      size: iconBytes.length,
      format: 'png',
      dataUrl: `data:image/png;base64,${b64}`,
    };
  }

  // DIB icon: derive dimensions from BITMAPINFOHEADER if needed
  let dibW = width;
  let dibH = height;
  let dibBpp = bitCount;
  if (iconBytes.length >= 16) {
    const headerSize = readU32(iconBytes, 0);
    if (headerSize >= 40) {
      const biW = readU32(iconBytes, 4);
      const biH = readU32(iconBytes, 8);
      const biPlanes = readU16(iconBytes, 12);
      const biBitCount = readU16(iconBytes, 14);
      if (biW > 0 && biW <= 512) dibW = biW;
      if (biH > 0 && biH <= 1024) dibH = Math.floor(biH / 2) || biH;
      if (biBitCount > 0) dibBpp = biBitCount;
      if (biPlanes > 0) planes = biPlanes;
    }
  }

  const ico = new Uint8Array(22 + iconBytes.length);
  const dv = new DataView(ico.buffer);
  // ICONDIR (6 bytes)
  dv.setUint16(0, 0, true); // reserved
  dv.setUint16(2, 1, true); // type = 1 (ICO)
  dv.setUint16(4, 1, true); // count = 1
  // ICONDIRENTRY (16 bytes)
  ico[6] = dibW >= 256 ? 0 : dibW;
  ico[7] = dibH >= 256 ? 0 : dibH;
  ico[8] = 0; // color count
  ico[9] = 0; // reserved
  dv.setUint16(10, planes || 1, true);
  dv.setUint16(12, dibBpp || 32, true);
  dv.setUint32(14, iconBytes.length, true);
  dv.setUint32(18, 22, true); // image offset
  ico.set(iconBytes, 22);

  return {
    width: dibW || 32,
    height: dibH || 32,
    bitCount: dibBpp || 32,
    size: iconBytes.length,
    format: 'dib',
    dataUrl: `data:image/x-icon;base64,${bytesToBase64(ico)}`,
  };
}

/**
 * Parses a Windows VS_VERSIONINFO binary resource (RT_VERSION) to extract
 * authentic ProductName, CompanyName, FileDescription, FileVersion, etc.
 */
function parseVersionResource(resBytes: Uint8Array): PeVersionInfo {
  const info: PeVersionInfo = {};
  if (resBytes.length < 64) return info;

  const keys: Array<[string, keyof PeVersionInfo]> = [
    ['ProductName', 'productName'],
    ['FileDescription', 'fileDescription'],
    ['CompanyName', 'companyName'],
    ['ProductVersion', 'productVersion'],
    ['FileVersion', 'fileVersion'],
    ['LegalCopyright', 'legalCopyright'],
    ['OriginalFilename', 'originalFilename'],
    ['InternalName', 'internalName'],
    ['Comments', 'comments'],
  ];

  // Decode the whole resource as UTF-16LE for robust StringTable lookup across alignment variations
  let fullText = '';
  try {
    const viewLen = resBytes.length - (resBytes.length % 2);
    fullText = new TextDecoder('utf-16le').decode(resBytes.subarray(0, viewLen));
  } catch {
    return info;
  }

  for (const [keyName, field] of keys) {
    // Pattern in String struct: <key>\0<padding \0s><value>\0
    const idx = fullText.indexOf(`${keyName}\0`);
    if (idx === -1) continue;
    let pos = idx + keyName.length + 1;
    // Skip DWORD alignment padding nulls (usually 0..3 chars)
    let skipped = 0;
    while (pos < fullText.length && fullText.charCodeAt(pos) === 0 && skipped < 4) {
      pos++;
      skipped++;
    }
    const end = fullText.indexOf('\0', pos);
    if (end === -1 || end === pos) continue;
    const val = fullText.slice(pos, end).replace(/[\x00-\x1f]/g, '').trim();
    if (val && val.length <= 240 && !keys.some(([k]) => val === k)) {
      info[field] = val;
    }
  }

  return info;
}

interface RawResourceEntry {
  typeId: number | string;
  nameId: number | string;
  langId: number | string;
  dataOffset: number;
  size: number;
}

function walkResourceDir(
  bytes: Uint8Array,
  rsrcBaseOffset: number,
  sections: PeSectionInfo[],
  dirOffset: number,
  depth: number,
  path: Array<number | string>,
  out: RawResourceEntry[],
  visited: Set<number>,
) {
  if (depth > 3 || dirOffset < 0 || dirOffset + 16 > bytes.length || visited.has(dirOffset)) return;
  visited.add(dirOffset);

  const numNamed = readU16(bytes, dirOffset + 12);
  const numId = readU16(bytes, dirOffset + 14);
  const total = numNamed + numId;
  if (total > 2048) return;

  for (let i = 0; i < total; i++) {
    const entryOff = dirOffset + 16 + i * 8;
    if (entryOff + 8 > bytes.length) break;
    const nameOrId = readU32(bytes, entryOff);
    const dataOrSub = readU32(bytes, entryOff + 4);

    let key: number | string;
    if ((nameOrId & 0x80000000) !== 0) {
      const strOff = rsrcBaseOffset + (nameOrId & 0x7fffffff);
      const len = readU16(bytes, strOff);
      key = readUtf16Le(bytes, strOff + 2, len * 2);
    } else {
      key = nameOrId;
    }

    if ((dataOrSub & 0x80000000) !== 0) {
      const subOff = rsrcBaseOffset + (dataOrSub & 0x7fffffff);
      walkResourceDir(bytes, rsrcBaseOffset, sections, subOff, depth + 1, [...path, key], out, visited);
    } else {
      const dataEntryOff = rsrcBaseOffset + dataOrSub;
      if (dataEntryOff + 8 > bytes.length) continue;
      const dataRva = readU32(bytes, dataEntryOff);
      const size = readU32(bytes, dataEntryOff + 4);
      const rawOff = rvaToOffset(dataRva, sections);
      if (rawOff >= 0 && rawOff + size <= bytes.length && size > 0 && size <= 16 * 1024 * 1024) {
        out.push({
          typeId: path[0] ?? 0,
          nameId: path[1] ?? key,
          langId: depth === 2 ? key : path[2] ?? 0,
          dataOffset: rawOff,
          size,
        });
      }
    }
  }
}

function findAsciiSignature(bytes: Uint8Array, sig: string, start: number, maxScan: number): boolean {
  const end = Math.min(bytes.length - sig.length, start + maxScan);
  const first = sig.charCodeAt(0);
  for (let i = Math.max(0, start); i <= end; i++) {
    if (bytes[i] !== first) continue;
    let ok = true;
    for (let j = 1; j < sig.length; j++) {
      if (bytes[i + j] !== sig.charCodeAt(j)) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

function findByteSequence(bytes: Uint8Array, seq: number[], start: number, maxScan: number): number {
  const end = Math.min(bytes.length - seq.length, start + maxScan);
  const first = seq[0];
  for (let i = Math.max(0, start); i <= end; i++) {
    if (bytes[i] !== first) continue;
    let ok = true;
    for (let j = 1; j < seq.length; j++) {
      if (bytes[i + j] !== seq[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return i;
  }
  return -1;
}

function detectInstallerKind(bytes: Uint8Array, overlayOffset: number, manifestXml?: string): { kind?: string; sevenZipOffset?: number; zipOffset?: number } {
  const overlayLen = Math.max(0, bytes.length - overlayOffset);
  // Check common Windows installer signatures near the overlay start and first 4 MB
  const scanStart = Math.max(0, overlayOffset - 256);
  const scanSpan = Math.min(4 * 1024 * 1024, bytes.length - scanStart);

  if (findAsciiSignature(bytes, 'NullsoftInst', scanStart, scanSpan)) {
    const has7z = findByteSequence(bytes, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c], scanStart, scanSpan);
    return {
      kind: 'NSIS (Nullsoft Scriptable Install System)',
      sevenZipOffset: has7z >= 0 ? has7z : undefined,
    };
  }
  if (manifestXml && /Nullsoft/i.test(manifestXml)) {
    return { kind: 'NSIS (Nullsoft Scriptable Install System)' };
  }
  if (findAsciiSignature(bytes, 'Inno Setup', scanStart, scanSpan) || findAsciiSignature(bytes, 'JR.Inno.Setup', 0, Math.min(512 * 1024, bytes.length))) {
    return { kind: 'Inno Setup Installer' };
  }
  if (findAsciiSignature(bytes, 'Squirrel', 0, Math.min(512 * 1024, bytes.length)) || (manifestXml && /Squirrel/i.test(manifestXml))) {
    return { kind: 'Squirrel / Electron Installer' };
  }
  if (findAsciiSignature(bytes, 'InstallShield', scanStart, scanSpan)) {
    return { kind: 'InstallShield Installer' };
  }
  if (findAsciiSignature(bytes, 'WiX', 0, Math.min(512 * 1024, bytes.length))) {
    return { kind: 'WiX Toolset Bundle' };
  }
  if (overlayLen > 0) {
    const sz = findByteSequence(bytes, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c], overlayOffset, Math.min(1024 * 1024, overlayLen));
    if (sz >= 0) {
      return { kind: '7-Zip Self-Extracting Archive (SFX)', sevenZipOffset: sz };
    }
    const zip = findByteSequence(bytes, [0x50, 0x4b, 0x03, 0x04], overlayOffset, Math.min(1024 * 1024, overlayLen));
    if (zip >= 0) {
      return { kind: 'ZIP Self-Extracting Archive (SFX)', zipOffset: zip };
    }
  }
  if (findAsciiSignature(bytes, 'BSJB', 0, Math.min(2 * 1024 * 1024, bytes.length))) {
    return { kind: '.NET Assembly / Installer' };
  }
  return {};
}

export function parsePeExecutable(bytes: Uint8Array): PeAnalysis {
  const empty: PeAnalysis = {
    validPe: false,
    isPe64: false,
    arch: 'Unknown',
    subsystem: 'Unknown',
    sections: [],
    importedDlls: [],
    versionInfo: {},
    icons: [],
    overlayOffset: 0,
    overlaySize: 0,
  };

  if (bytes.length < 0x80 || bytes[0] !== 0x4d || bytes[1] !== 0x5a) return empty;
  const peOffset = readU32(bytes, 0x3c);
  if (peOffset + 24 > bytes.length) return empty;
  if (
    bytes[peOffset] !== 0x50 ||
    bytes[peOffset + 1] !== 0x45 ||
    bytes[peOffset + 2] !== 0x00 ||
    bytes[peOffset + 3] !== 0x00
  ) {
    return empty;
  }

  const coffOff = peOffset + 4;
  const machine = readU16(bytes, coffOff);
  const numSections = readU16(bytes, coffOff + 2);
  const timestamp = readU32(bytes, coffOff + 4);
  const optSize = readU16(bytes, coffOff + 16);

  const arch =
    machine === 0x8664
      ? 'x86_64 (64-bit)'
      : machine === 0x014c
        ? 'x86 (32-bit)'
        : machine === 0xaa64
          ? 'ARM64'
          : `COFF 0x${machine.toString(16)}`;

  const optOff = coffOff + 20;
  const optMagic = readU16(bytes, optOff);
  const isPe64 = optMagic === 0x20b;
  const entryPointRva = readU32(bytes, optOff + 16);
  const subsystemVal = readU16(bytes, optOff + 68);
  const subsystem =
    subsystemVal === 2
      ? 'Windows GUI'
      : subsystemVal === 3
        ? 'Windows Console'
        : subsystemVal === 9
          ? 'Windows CE'
          : `Subsystem ${subsystemVal}`;

  const imageBase = isPe64
    ? `0x${readU32(bytes, optOff + 28).toString(16)}${readU32(bytes, optOff + 24).toString(16).padStart(8, '0')}`
    : `0x${readU32(bytes, optOff + 28).toString(16)}`;

  const dataDirOff = optOff + (isPe64 ? 112 : 96);
  const importRva = readU32(bytes, dataDirOff + 1 * 8);
  const resourceRva = readU32(bytes, dataDirOff + 2 * 8);

  const sectionTableOff = optOff + optSize;
  const sections: PeSectionInfo[] = [];
  let maxRawEnd = 0;
  for (let i = 0; i < numSections; i++) {
    const sOff = sectionTableOff + i * 40;
    if (sOff + 40 > bytes.length) break;
    const name = readAscii(bytes, sOff, 8);
    const virtualSize = readU32(bytes, sOff + 8);
    const virtualAddress = readU32(bytes, sOff + 12);
    const rawSize = readU32(bytes, sOff + 16);
    const rawOffset = readU32(bytes, sOff + 20);
    sections.push({ name, virtualAddress, virtualSize, rawOffset, rawSize });
    if (rawOffset + rawSize > maxRawEnd) maxRawEnd = rawOffset + rawSize;
  }

  const overlayOffset = Math.min(bytes.length, maxRawEnd);
  const overlaySize = Math.max(0, bytes.length - overlayOffset);

  // Extract imported DLL names
  const importedDlls: string[] = [];
  if (importRva > 0) {
    let impOff = rvaToOffset(importRva, sections);
    let safety = 0;
    while (impOff >= 0 && impOff + 20 <= bytes.length && safety < 256) {
      const nameRva = readU32(bytes, impOff + 12);
      if (nameRva === 0) break;
      const nameOff = rvaToOffset(nameRva, sections);
      if (nameOff >= 0) {
        const dll = readAscii(bytes, nameOff, 128);
        if (dll && !importedDlls.includes(dll)) importedDlls.push(dll);
      }
      impOff += 20;
      safety++;
    }
  }

  // Extract resources (RT_ICON=3, RT_GROUP_ICON=14, RT_VERSION=16, RT_MANIFEST=24)
  const icons: PeIconEntry[] = [];
  let versionInfo: PeVersionInfo = {};
  let manifestXml: string | undefined;

  if (resourceRva > 0) {
    const rsrcOff = rvaToOffset(resourceRva, sections);
    if (rsrcOff >= 0) {
      const entries: RawResourceEntry[] = [];
      walkResourceDir(bytes, rsrcOff, sections, rsrcOff, 0, [], entries, new Set());

      // Map RT_ICON (typeId === 3) by resource ID
      const rawIcons = new Map<number | string, Uint8Array>();
      for (const e of entries) {
        if (e.typeId === 3) {
          rawIcons.set(e.nameId, bytes.subarray(e.dataOffset, e.dataOffset + e.size));
        }
      }

      // Extract from RT_GROUP_ICON (typeId === 14) first for proper widths/heights/bit counts
      const seenIconIds = new Set<number | string>();
      const groupEntries = entries.filter((e) => e.typeId === 14);
      for (const ge of groupEntries) {
        const gBytes = bytes.subarray(ge.dataOffset, ge.dataOffset + ge.size);
        if (gBytes.length < 6) continue;
        const count = readU16(gBytes, 4);
        for (let i = 0; i < count; i++) {
          const itemOff = 6 + i * 14;
          if (itemOff + 14 > gBytes.length) break;
          const bWidth = gBytes[itemOff] || 256;
          const bHeight = gBytes[itemOff + 1] || 256;
          const wPlanes = readU16(gBytes, itemOff + 4);
          const wBitCount = readU16(gBytes, itemOff + 6);
          const nID = readU16(gBytes, itemOff + 12);
          const iconData = rawIcons.get(nID);
          if (iconData && !seenIconIds.has(nID)) {
            seenIconIds.add(nID);
            icons.push(buildSingleIcoDataUrl(iconData, bWidth, bHeight, wBitCount, wPlanes));
          }
        }
      }

      // Fallback if there were RT_ICON entries without a matching group
      if (icons.length === 0) {
        for (const [id, data] of rawIcons.entries()) {
          if (seenIconIds.has(id)) continue;
          icons.push(buildSingleIcoDataUrl(data, 0, 0, 32));
        }
      }

      // Sort best quality first (highest resolution, prefer PNG or 32-bit)
      icons.sort((a, b) => {
        const areaDiff = b.width * b.height - a.width * a.height;
        if (areaDiff !== 0) return areaDiff;
        if (a.format !== b.format) return a.format === 'png' ? -1 : 1;
        return b.bitCount - a.bitCount;
      });

      // Extract RT_VERSION (typeId === 16)
      const verEntry = entries.find((e) => e.typeId === 16);
      if (verEntry) {
        versionInfo = parseVersionResource(bytes.subarray(verEntry.dataOffset, verEntry.dataOffset + verEntry.size));
      }

      // Extract RT_MANIFEST (typeId === 24)
      const manEntry = entries.find((e) => e.typeId === 24);
      if (manEntry) {
        manifestXml = new TextDecoder('utf-8', { fatal: false }).decode(
          bytes.subarray(manEntry.dataOffset, Math.min(manEntry.dataOffset + manEntry.size, manEntry.dataOffset + 8192)),
        );
      }
    }
  }

  const detected = detectInstallerKind(bytes, overlayOffset, manifestXml);

  return {
    validPe: true,
    isPe64,
    arch,
    subsystem,
    compileTimestamp: timestamp > 0 && timestamp < 2500000000 ? timestamp * 1000 : undefined,
    entryPointRva,
    imageBase,
    sections,
    importedDlls,
    versionInfo,
    icons,
    primaryIconDataUrl: icons[0]?.dataUrl,
    installerKind: detected.kind,
    overlayOffset,
    overlaySize,
    embeddedZipOffset: detected.zipOffset,
    embeddedZipSize: detected.zipOffset !== undefined ? bytes.length - detected.zipOffset : undefined,
    manifestXml,
  };
}

export async function extractPackageMetadata(fileName: string, bytes: Uint8Array): Promise<PackageMetadata> {
  const ext = fileName.includes('.') ? fileName.split('.').pop()?.toLowerCase() || '' : '';

  if (ext === 'exe' || ext === 'msi' || (bytes.length > 2 && bytes[0] === 0x4d && bytes[1] === 0x5a)) {
    const pe = parsePeExecutable(bytes);
    return {
      platform: 'Windows',
      formatLabel: ext === 'msi' ? 'Windows Installer Package (.msi)' : 'Windows Portable Executable (.exe)',
      arch: pe.validPe ? pe.arch : 'Windows Installer',
      productName: pe.versionInfo.productName || pe.versionInfo.fileDescription,
      publisher: pe.versionInfo.companyName,
      version: pe.versionInfo.productVersion || pe.versionInfo.fileVersion,
      description: pe.versionInfo.fileDescription,
      copyright: pe.versionInfo.legalCopyright,
      installerKind: pe.installerKind,
      iconDataUrl: pe.primaryIconDataUrl,
      icons: pe.icons,
      pe,
    };
  }

  if (ext === 'apk') {
    const icons: PeIconEntry[] = [];
    let archiveEntries: Array<{ name: string; size: number; dir: boolean }> = [];
    try {
      const zip = await JSZip.loadAsync(bytes);
      const iconCandidates: Array<{ path: string; size: number }> = [];
      zip.forEach((relPath, entry) => {
        const size = (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0;
        archiveEntries.push({ name: relPath, size, dir: entry.dir });
        if (!entry.dir && /ic_launcher.*\.png$/i.test(relPath) && relPath.startsWith('res/')) {
          iconCandidates.push({ path: relPath, size });
        }
      });
      iconCandidates.sort((a, b) => b.size - a.size);
      for (const c of iconCandidates.slice(0, 4)) {
        const data = await zip.files[c.path].async('uint8array');
        icons.push(buildSingleIcoDataUrl(data, 0, 0, 32));
      }
    } catch {
      // stub APK
    }
    return {
      platform: 'Android',
      formatLabel: 'Android Application Package (.apk)',
      arch: 'Dalvik / ART',
      iconDataUrl: icons[0]?.dataUrl,
      icons,
      archiveEntries,
    };
  }

  if (ext === 'dmg') {
    return { platform: 'macOS', formatLabel: 'Apple Disk Image (.dmg)', arch: 'macOS Bundle', icons: [] };
  }
  if (ext === 'deb' || ext === 'rpm' || ext === 'appimage') {
    return {
      platform: 'Linux',
      formatLabel: ext === 'deb' ? 'Debian Package (.deb)' : ext === 'rpm' ? 'RPM Package (.rpm)' : 'Linux AppImage',
      arch: 'Linux ELF',
      icons: [],
    };
  }
  return { platform: 'Unknown', formatLabel: 'Package File', arch: 'Unknown', icons: [] };
}

export function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; mime: string } | null {
  const m = dataUrl.match(/^data:([^;,]+);base64,(.+)$/);
  if (!m) return null;
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, mime: m[1] };
}
