const creatorImageTypes = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
  webp: 'image/webp', gif: 'image/gif', avif: 'image/avif'
};
const creatorImageType = name => {
  const extension = name.split('.').pop().toLowerCase();
  return Object.hasOwn(creatorImageTypes, extension) ? creatorImageTypes[extension] : undefined;
};
const creatorNameOrder = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

function openCreatorDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('manhwaspicy-creator', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('drafts');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function accessCreatorDrafts(write, drafts) {
  const database = await openCreatorDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction('drafts', write ? 'readwrite' : 'readonly');
      const store = transaction.objectStore('drafts');
      const request = write ? store.put(drafts, 'all') : store.get('all');
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

async function importCreatorZip(file) {
  const archiveLimit = 300 * 1024 * 1024;
  const pageLimit = 20 * 1024 * 1024;
  if (file.size > archiveLimit) throw Error('Choose a ZIP smaller than 300 MB.');
  const archive = await file.arrayBuffer();
  const view = new DataView(archive);
  let end = archive.byteLength - 22;
  while (end >= Math.max(0, archive.byteLength - 65557)) {
    if (view.getUint32(end, true) === 0x06054b50 && end + 22 + view.getUint16(end + 20, true) === archive.byteLength) break;
    end--;
  }
  if (end < Math.max(0, archive.byteLength - 65557)) throw Error('This file is not a valid ZIP archive.');
  const count = view.getUint16(end + 10, true);
  const start = view.getUint32(end + 16, true);
  const centralSize = view.getUint32(end + 12, true);
  if (view.getUint16(end + 4, true) || view.getUint16(end + 6, true) ||
      view.getUint16(end + 8, true) !== count || count === 65535 || start + centralSize > end) {
    throw Error('Use a standard ZIP without multiple volumes or ZIP64.');
  }
  const decoder = new TextDecoder();
  const groups = new Map();
  let position = start;
  let totalSize = 0;
  for (let index = 0; index < count; index++) {
    if (position + 46 > end || view.getUint32(position, true) !== 0x02014b50) throw Error('The ZIP directory is damaged.');
    const nameLength = view.getUint16(position + 28, true);
    const next = position + 46 + nameLength + view.getUint16(position + 30, true) + view.getUint16(position + 32, true);
    if (next > end) throw Error('The ZIP directory is damaged.');
    const path = decoder.decode(new Uint8Array(archive, position + 46, nameLength)).replaceAll('\\', '/').split('/');
    const name = path.pop();
    const type = creatorImageType(name);
    if (type && !path.some(part => part === '__MACOSX' || part.startsWith('.')) && !name.startsWith('.')) {
      const size = view.getUint32(position + 24, true);
      const compressedSize = view.getUint32(position + 20, true);
      const offset = view.getUint32(position + 42, true);
      const method = view.getUint16(position + 10, true);
      if (view.getUint16(position + 8, true) & 1) throw Error('Encrypted ZIP files are unsupported.');
      if (method !== 0 && method !== 8) throw Error('Use a ZIP with standard compression.');
      if (size > pageLimit || (totalSize += size) > archiveLimit) throw Error('The extracted images exceed the import limit of 20 MB per page and 300 MB total.');
      if (offset + 30 > start || view.getUint32(offset, true) !== 0x04034b50) throw Error('An image entry in the ZIP is damaged.');
      const dataStart = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
      if (dataStart + compressedSize > start) throw Error('An image entry in the ZIP is incomplete.');
      const folder = path.filter(Boolean).join('/');
      if (!groups.has(folder)) groups.set(folder, []);
      groups.get(folder).push({ name, type, size, method, dataStart, compressedSize });
    }
    position = next;
  }
  if (!groups.size) throw Error('No supported page images were found in the ZIP.');
  const chapters = [];
  for (const [folder, entries] of [...groups].sort(([a], [b]) => creatorNameOrder.compare(a, b))) {
    const pages = [];
    for (const entry of entries.sort((a, b) => creatorNameOrder.compare(a.name, b.name))) {
      const source = new Blob([new Uint8Array(archive, entry.dataStart, entry.compressedSize)], { type: entry.type });
      if (entry.method === 0) {
        if (source.size !== entry.size) throw Error('A page image has an invalid size.');
        pages.push(source);
        continue;
      }
      const reader = source.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      const chunks = [];
      let decodedSize = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          decodedSize += value.byteLength;
          if (decodedSize > entry.size) throw Error('A page image has an invalid extracted size.');
          chunks.push(value);
        }
      } finally {
        await reader.cancel();
      }
      if (decodedSize !== entry.size) throw Error('A page image is incomplete.');
      pages.push(new Blob(chunks, { type: entry.type }));
    }
    chapters.push({ title: folder.split('/').pop() || 'Chapter 1', text: '', images: '', pages });
  }
  return chapters;
}
