import { GrammarSourceFile } from '../types';

export interface PtPtWebAuthority {
  id: string;
  name: string;
  domain: string;
  url: string;
  role: string;
}

export const PT_PT_WEB_AUTHORITIES: PtPtWebAuthority[] = [
  {
    id: 'academia',
    name: 'Dicionário da Língua Portuguesa – Academia das Ciências de Lisboa',
    domain: 'academia.pt',
    url: 'https://dicionario.acad-ciencias.pt/',
    role: 'Codified European Portuguese standard & Lisbon pronunciation',
  },
  {
    id: 'cetempublico',
    name: 'CETEMPúblico (Linguateca)',
    domain: 'linguateca.pt',
    url: 'https://www.linguateca.pt/CETEMPublico/',
    role: 'Authentic contemporary PT-PT usage corpus (Público newspaper)',
  },
  {
    id: 'portal-iltec',
    name: 'Portal da Língua Portuguesa (ILTEC, Lisbon)',
    domain: 'portaldalinguaportuguesa.org',
    url: 'https://www.portaldalinguaportuguesa.org/',
    role: 'Official Portuguese linguistic norm & orthographic legislation',
  },
  {
    id: 'infopedia',
    name: 'Infopédia (Porto Editora)',
    domain: 'infopedia.pt',
    url: 'https://www.infopedia.pt/',
    role: 'Standard PT-PT definitions, conjugations & pronunciation (flags brasileirismos)',
  },
];

const IDB_NAME = 'ptpt_trainer_grammar_sources_v1';
const IDB_STORE = 'uploaded_sources';

function openGrammarDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const request = indexedDB.open(IDB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open IndexedDB.'));
  });
}

export async function loadUploadedGrammarSources(): Promise<GrammarSourceFile[]> {
  try {
    const db = await openGrammarDb();
    return await new Promise<GrammarSourceFile[]>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = (req.result || []) as GrammarSourceFile[];
        items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveUploadedGrammarSource(file: GrammarSourceFile): Promise<void> {
  const db = await openGrammarDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(file);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to save uploaded grammar file.'));
  });
}

export async function deleteUploadedGrammarSource(id: string): Promise<void> {
  const db = await openGrammarDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to delete uploaded grammar file.'));
  });
}

export async function fetchFolderGrammarSources(): Promise<GrammarSourceFile[]> {
  const endpoints = ['/api/grammar-sources', '/grammar-sources-manifest.json'];
  for (const url of endpoints) {
    try {
      const response = await fetch(url, { cache: 'no-store' });
      if (!response.ok) continue;
      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) continue;
      const data = (await response.json()) as { files?: GrammarSourceFile[] };
      if (Array.isArray(data.files)) {
        return data.files;
      }
    } catch {
      // Try next endpoint
    }
  }
  return [];
}

export async function loadAllGrammarSources(): Promise<GrammarSourceFile[]> {
  const [folderFiles, uploadedFiles] = await Promise.all([
    fetchFolderGrammarSources(),
    loadUploadedGrammarSources(),
  ]);
  return [...folderFiles, ...uploadedFiles];
}

export async function readBrowserGrammarFile(file: File): Promise<GrammarSourceFile> {
  const lower = file.name.toLowerCase();
  const isMd = lower.endsWith('.md') || file.type === 'text/markdown' || file.type === 'text/plain';
  const isPdf = lower.endsWith('.pdf') || file.type === 'application/pdf';

  if (!isMd && !isPdf) {
    throw new Error('Only .md (Markdown) and .pdf grammar source files are supported.');
  }

  const id = `uploaded::${Date.now()}::${file.name}`;
  const updatedAt = new Date().toISOString();

  if (isMd && !lower.endsWith('.pdf')) {
    const textContent = await file.text();
    return {
      id,
      name: file.name,
      relativePath: file.name,
      kind: 'md',
      mimeType: 'text/markdown',
      origin: 'uploaded',
      sizeBytes: file.size,
      updatedAt,
      textContent,
    };
  }

  const base64Data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const commaIdx = dataUrl.indexOf(',');
      resolve(commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : dataUrl);
    };
    reader.onerror = () => reject(new Error('Failed to read PDF file.'));
    reader.readAsDataURL(file);
  });

  return {
    id,
    name: file.name,
    relativePath: file.name,
    kind: 'pdf',
    mimeType: 'application/pdf',
    origin: 'uploaded',
    sizeBytes: file.size,
    updatedAt,
    base64Data,
  };
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
