import { FileSystem, BaseDir, AppPlatform, ResolvedPath, FileItem } from '@/types/system';
import { DatabaseOpts, DatabaseService } from '@/types/database';
import { SchemaType } from '@/services/database/migrate';
import { getOSPlatform, isValidURL } from '@/utils/misc';
import { RemoteFile } from '@/utils/file';
import { detectViewTransitionGroup, detectViewTransitionsAPI } from '@/utils/viewTransition';
import { BaseAppService } from './appService';
import {
  DATA_SUBDIR,
  LOCAL_BOOKS_SUBDIR,
  LOCAL_DICTIONARIES_SUBDIR,
  LOCAL_FONTS_SUBDIR,
  LOCAL_IMAGES_SUBDIR,
} from './constants';

// 23.08 — real on-device storage for the Capacitor Android shell (Boubou
// Books), replacing the IndexedDB-blob `FileSystem` the plain web/PWA build
// uses. IndexedDB (and the OPFS-backed SQLite databases handled separately
// in openDatabase() below) live inside Chrome's own storage, which Android's
// "Clear browsing data" or low-storage eviction can wipe out from under the
// app — the whole reason this chantier exists. Capacitor's Filesystem plugin
// writes real files under the app's private data directory instead, which
// only an uninstall removes.
//
// Encoding note: Capacitor's Filesystem.readFile/writeFile only accept
// strings — UTF-8 text as-is, or base64 for anything binary (there is no
// direct ArrayBuffer/Blob parameter in the plugin's JS API). All binary
// read/write paths below go through the base64 helpers.

const arrayBufferToBase64 = (buffer: ArrayBuffer): string => {
  const bytes = new Uint8Array(buffer);
  // btoa() takes a binary string; String.fromCharCode(...bytes) blows the
  // call stack on large files (epubs can be tens of MB), so build it in
  // fixed-size chunks instead of one giant spread.
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
};

const base64ToArrayBuffer = (base64: string): ArrayBuffer => {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
};

const basePrefix = async () => '';

const resolvePath = (path: string, base: BaseDir): ResolvedPath => {
  switch (base) {
    case 'Data':
      return { baseDir: 0, basePrefix, fp: `${DATA_SUBDIR}/${path}`, base };
    case 'Books':
      return { baseDir: 0, basePrefix, fp: `${LOCAL_BOOKS_SUBDIR}/${path}`, base };
    case 'Fonts':
      return { baseDir: 0, basePrefix, fp: `${LOCAL_FONTS_SUBDIR}/${path}`, base };
    case 'Images':
      return { baseDir: 0, basePrefix, fp: `${LOCAL_IMAGES_SUBDIR}/${path}`, base };
    case 'Dictionaries':
      return { baseDir: 0, basePrefix, fp: `${LOCAL_DICTIONARIES_SUBDIR}/${path}`, base };
    case 'None':
      return { baseDir: 0, basePrefix, fp: path, base };
    default:
      return { baseDir: 0, basePrefix, fp: `${base}/${path}`, base };
  }
};

// Lazily imported so the plain web/PWA build (readest.sidounette.ch opened in
// a normal browser tab) never pulls in Capacitor's JS SDK — only the shell
// actually has `window.Capacitor` to talk to.
const getFilesystemPlugin = async () => {
  const { Filesystem, Directory } = await import('@capacitor/filesystem');
  return { Filesystem, Directory };
};

// 25.08, Sid — real bottleneck found live (coccinelle: "couvertures" phase
// dominating library-load time for a ~1030-book run). getBlobURL below used
// to do a full native Filesystem.readFile (base64 in, decoded to
// ArrayBuffer) PER BOOK just to build a throwaway blob: URL for an <img> —
// one real native round-trip (plus a full-file read+decode) for every single
// cover, every single cold load. Capacitor.convertFileSrc() does the same
// job with zero file I/O: it just rewrites an absolute native path into the
// `capacitor://localhost/_capacitor_file_/...` scheme the WebView already
// knows how to stream directly from disk. The only native call needed is
// resolving Directory.Data's real absolute URI once (not per book) — cached
// module-wide for the rest of the session.
let cachedDataDirUri: string | null = null;
const getDataDirUri = async (): Promise<string> => {
  if (cachedDataDirUri) return cachedDataDirUri;
  const { Filesystem, Directory } = await getFilesystemPlugin();
  const { uri } = await Filesystem.getUri({ path: '', directory: Directory.Data });
  cachedDataDirUri = uri.replace(/\/+$/, '');
  return cachedDataDirUri;
};

const capacitorFileSystem: FileSystem = {
  resolvePath,
  async getPrefix(base: BaseDir) {
    const { basePrefix, fp } = this.resolvePath('', base);
    const basePath = await basePrefix();
    const prefix = fp ? (basePath ? `${basePath}/${fp}` : fp) : basePath;
    return prefix.replace(/\/+$/, '');
  },
  getURL(path: string) {
    if (isValidURL(path)) {
      return path;
    }
    return URL.createObjectURL(new Blob([path]));
  },
  async getBlobURL(path: string, base: BaseDir) {
    try {
      const { fp } = this.resolvePath(path, base);
      const { Capacitor } = await import('@capacitor/core');
      const dataDirUri = await getDataDirUri();
      return Capacitor.convertFileSrc(`${dataDirUri}/${fp}`);
    } catch {
      // Fallback — a plugin/API failure here shouldn't lose the image
      // entirely, just fall back to the slower but more universally correct
      // read+blob path this replaced.
      try {
        const content = await this.readFile(path, base, 'binary');
        return URL.createObjectURL(new Blob([content]));
      } catch {
        return path;
      }
    }
  },
  async getImageURL(path: string) {
    return await this.getBlobURL(path, 'None');
  },
  async openFile(path: string, base: BaseDir, filename?: string) {
    if (isValidURL(path)) {
      return await new RemoteFile(path, filename).open();
    }
    const content = await this.readFile(path, base, 'binary');
    return new File([content], filename || path);
  },
  async copyFile(srcPath: string, srcBase: BaseDir, dstPath: string, dstBase: BaseDir) {
    const { fp: srcFp } = this.resolvePath(srcPath, srcBase);
    const { fp: dstFp } = this.resolvePath(dstPath, dstBase);
    const { Filesystem, Directory } = await getFilesystemPlugin();
    await Filesystem.copy({
      from: srcFp,
      to: dstFp,
      directory: Directory.Data,
      toDirectory: Directory.Data,
    });
  },
  async readFile(path: string, base: BaseDir, mode: 'text' | 'binary') {
    const { fp } = this.resolvePath(path, base);
    const { Filesystem, Directory } = await getFilesystemPlugin();
    if (mode === 'text') {
      const { Encoding } = await import('@capacitor/filesystem');
      const result = await Filesystem.readFile({
        path: fp,
        directory: Directory.Data,
        encoding: Encoding.UTF8,
      });
      return result.data as string;
    }
    const result = await Filesystem.readFile({ path: fp, directory: Directory.Data });
    // No `encoding` option → the plugin returns base64.
    return base64ToArrayBuffer(result.data as string);
  },
  async writeFile(path: string, base: BaseDir, content: string | ArrayBuffer | File) {
    const { fp } = this.resolvePath(path, base);
    const { Filesystem, Directory } = await getFilesystemPlugin();
    if (content instanceof File) {
      content = await content.arrayBuffer();
    }
    const { Encoding } = await import('@capacitor/filesystem');
    if (typeof content === 'string') {
      await Filesystem.writeFile({
        path: fp,
        directory: Directory.Data,
        recursive: true,
        data: content,
        encoding: Encoding.UTF8,
      });
    } else {
      await Filesystem.writeFile({
        path: fp,
        directory: Directory.Data,
        recursive: true,
        data: arrayBufferToBase64(content),
      });
    }
  },
  async removeFile(path: string, base: BaseDir) {
    const { fp } = this.resolvePath(path, base);
    const { Filesystem, Directory } = await getFilesystemPlugin();
    try {
      await Filesystem.deleteFile({ path: fp, directory: Directory.Data });
    } catch (error) {
      // Mirrors the other backends: removing something already gone is a no-op.
      if (!(error instanceof Error) || !/does not exist|not found/i.test(error.message)) {
        throw error;
      }
    }
  },
  async createDir(path: string, base: BaseDir, recursive = true) {
    const { fp } = this.resolvePath(path, base);
    const { Filesystem, Directory } = await getFilesystemPlugin();
    try {
      await Filesystem.mkdir({ path: fp, directory: Directory.Data, recursive });
    } catch (error) {
      // Directory already existing is not an error for callers here.
      if (!(error instanceof Error) || !/exist/i.test(error.message)) {
        throw error;
      }
    }
  },
  async removeDir(path: string, base: BaseDir, recursive = true) {
    const { fp } = this.resolvePath(path, base);
    const { Filesystem, Directory } = await getFilesystemPlugin();
    try {
      await Filesystem.rmdir({ path: fp, directory: Directory.Data, recursive });
    } catch (error) {
      if (!(error instanceof Error) || !/does not exist|not found/i.test(error.message)) {
        throw error;
      }
    }
  },
  async readDir(path: string, base: BaseDir): Promise<FileItem[]> {
    const { fp } = this.resolvePath(path, base);
    const { Filesystem, Directory } = await getFilesystemPlugin();
    try {
      const { files } = await Filesystem.readdir({ path: fp, directory: Directory.Data });
      return files
        .filter((f) => f.type === 'file')
        .map((f) => ({ path: f.name, size: f.size }));
    } catch (error) {
      if (error instanceof Error && /does not exist|not found/i.test(error.message)) {
        return [];
      }
      throw error;
    }
  },
  async exists(path: string, base: BaseDir) {
    const { fp } = this.resolvePath(path, base);
    const { Filesystem, Directory } = await getFilesystemPlugin();
    try {
      await Filesystem.stat({ path: fp, directory: Directory.Data });
      return true;
    } catch {
      return false;
    }
  },
  async stats(path: string, base: BaseDir) {
    const { fp } = this.resolvePath(path, base);
    const { Filesystem, Directory } = await getFilesystemPlugin();
    const info = await Filesystem.stat({ path: fp, directory: Directory.Data });
    return {
      isFile: info.type === 'file',
      isDirectory: info.type === 'directory',
      size: info.size,
      mtime: info.mtime ? new Date(info.mtime) : null,
      atime: null,
      birthtime: info.ctime ? new Date(info.ctime) : null,
    };
  },
};

export class CapacitorAppService extends BaseAppService {
  fs = capacitorFileSystem;
  override isMobile = true;
  override isAndroidApp = getOSPlatform() === 'android';
  override isMobileApp = true;
  override appPlatform = 'web' as AppPlatform;
  override supportsCanvasContext2DFilter = true;
  override supportsViewTransitionsAPI = detectViewTransitionsAPI();
  override supportsViewTransitionGroup = detectViewTransitionGroup();
  // The Capacitor shell always runs as an installed app (never a plain
  // browser tab), so unlike WebAppService these don't need an isPWA()/
  // isCapacitorNative() check — they're unconditionally true here.
  override hasSafeAreaInset = true;
  override hasOrientationLock = getOSPlatform() === 'android';
  override hasHaptics = true;

  override async init() {
    await this.loadSettings();
    await this.prepareBooksDir();
    await this.runMigrations();
  }

  override async runMigrations() {
    try {
      const settings = await this.loadSettings();
      const lastMigrationVersion = settings.migrationVersion || 0;

      await super.runMigrations(lastMigrationVersion, settings);

      if (lastMigrationVersion < this.CURRENT_MIGRATION_VERSION) {
        await this.saveSettings({
          ...settings,
          migrationVersion: this.CURRENT_MIGRATION_VERSION,
        });
      }
    } catch (error) {
      console.error('Failed to run migrations:', error);
    }
  }

  override resolvePath(fp: string, base: BaseDir): ResolvedPath {
    return this.fs.resolvePath(fp, base);
  }

  async setCustomRootDir() {
    // Not supported yet — the app's private data directory is the only
    // location used for now. Revisit if Sid ever wants a shared/visible
    // folder instead (would need Android's scoped-storage permissions).
  }

  async selectDirectory(): Promise<string> {
    throw new Error('selectDirectory is not supported in the Capacitor app yet');
  }

  async selectFiles(): Promise<string[]> {
    throw new Error('selectFiles is not supported in the Capacitor app yet');
  }

  async saveFile(
    filename: string,
    content: string | ArrayBuffer | null,
    options?: {
      filePath?: string;
      mimeType?: string;
      share?: boolean;
      sharePosition?: { x: number; y: number; preferredEdge?: 'top' | 'bottom' | 'left' | 'right' };
    },
  ): Promise<boolean> {
    // Not wired to a native share sheet yet — falls back to the same
    // browser download/share behavior WebAppService uses, since the
    // Capacitor WebView still supports navigator.share/download links.
    const mimeType = options?.mimeType || 'application/octet-stream';
    const body = content ?? '';
    try {
      const blob = new Blob([body], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      return true;
    } catch (error) {
      console.error('Failed to save file:', error);
      return false;
    }
  }

  // Not wired to Capacitor's native gallery plugin yet — see saveFile.
  async saveImageToGallery(): Promise<boolean> {
    return false;
  }

  async ask(message: string): Promise<boolean> {
    return window.confirm(message);
  }

  async openDatabase(
    schema: SchemaType,
    path: string,
    base: BaseDir,
    opts?: DatabaseOpts,
  ): Promise<DatabaseService> {
    const fullPath = await this.resolveFilePath(path, base);
    const { CapacitorDatabaseService } = await import('./database/capacitorDatabaseService');
    const db = await CapacitorDatabaseService.open(fullPath, opts);
    const { migrate } = await import('./database/migrate');
    const { getMigrations } = await import('./database/migrations');
    await migrate(db, getMigrations(schema));
    return db;
  }
}
