(function (scope) {
  'use strict';
  const MAX_FILE = 20 * 1024 * 1024;
  const MAX_PHOTOS = 20;
  const MAX_ENVELOPE = 50 * 1024 * 1024 + 65536;
  const ORPHAN_MS = 10 * 60 * 1000;
  const DB = 'wfs-pdf-share-v1';
  function open() {
    return new Promise((resolve, reject) => {
      const request = scope.indexedDB.open(DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('shares');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Share storage blocked.'));
    });
  }
  async function transaction(action) {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('shares', 'readwrite');
        let result = null;
        tx.oncomplete = () => resolve(result);
        tx.onerror = tx.onabort = () => reject(tx.error || new Error('Share storage unavailable.'));
        action(tx.objectStore('shares'), (value) => {
          result = value;
        });
      });
    } finally {
      db.close();
    }
  }
  function valid(file) {
    return (
      file &&
      typeof file !== 'string' &&
      file.name.toLowerCase().endsWith('.pdf') &&
      file.type.toLowerCase() === 'application/pdf' &&
      file.size > 0 &&
      file.size <= MAX_FILE
    );
  }
  function validImage(file) {
    return (
      file &&
      typeof file !== 'string' &&
      typeof file.type === 'string' &&
      file.type.toLowerCase().startsWith('image/') &&
      file.size > 0 &&
      file.size <= MAX_FILE
    );
  }
  async function stage(file) {
    if (!valid(file)) throw new Error('Invalid shared PDF.');
    const token = scope.crypto.randomUUID();
    await transaction((store) => {
      store.put({ token, file, createdAt: Date.now() }, 'pending');
    });
    return token;
  }
  async function stagePhotos(files) {
    if (!Array.isArray(files) || files.length === 0 || files.length > MAX_PHOTOS) {
      throw new Error('Invalid shared photos.');
    }
    if (!files.every(validImage)) throw new Error('Invalid shared photos.');
    const token = scope.crypto.randomUUID();
    await transaction((store) => {
      store.put({ token, files, createdAt: Date.now() }, 'pending-photos');
    });
    return token;
  }
  async function claim(token) {
    return transaction((store, result) => {
      const read = store.get('pending');
      read.onsuccess = () => {
        const entry = read.result;
        if (!entry || entry.token !== token) return;
        store.delete('pending');
        if (Date.now() - entry.createdAt <= ORPHAN_MS && valid(entry.file))
          result({ token, file: entry.file });
      };
    });
  }
  async function claimPhotos(token) {
    return transaction((store, result) => {
      const read = store.get('pending-photos');
      read.onsuccess = () => {
        const entry = read.result;
        if (!entry || entry.token !== token) return;
        store.delete('pending-photos');
        if (
          Date.now() - entry.createdAt <= ORPHAN_MS &&
          Array.isArray(entry.files) &&
          entry.files.length > 0 &&
          entry.files.length <= MAX_PHOTOS &&
          entry.files.every(validImage)
        ) {
          result({ token, files: entry.files });
        }
      };
    });
  }
  async function discard(token) {
    await transaction((store) => {
      const read = store.get('pending');
      read.onsuccess = () => {
        if (read.result?.token === token) store.delete('pending');
      };
    });
  }
  async function discardPhotos(token) {
    await transaction((store) => {
      const read = store.get('pending-photos');
      read.onsuccess = () => {
        if (read.result?.token === token) store.delete('pending-photos');
      };
    });
  }
  async function cleanup() {
    await transaction((store) => {
      for (const key of ['pending', 'pending-photos']) {
        const read = store.get(key);
        read.onsuccess = () => {
          if (read.result && Date.now() - read.result.createdAt > ORPHAN_MS) store.delete(key);
        };
      }
    });
  }
  async function formWithinBound(request) {
    const declared = Number(request.headers.get('content-length'));
    if (declared > MAX_ENVELOPE) throw new Error('Share envelope too large.');
    const reader = request.body?.getReader();
    if (!reader) throw new Error('Share body missing.');
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_ENVELOPE) {
        await reader.cancel();
        throw new Error('Share envelope too large.');
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new Response(bytes, {
      headers: { 'Content-Type': request.headers.get('content-type') || '' },
    }).formData();
  }
  const api = {
    stage,
    stagePhotos,
    claim,
    claimPhotos,
    discard,
    discardPhotos,
    cleanup,
    matches(request) {
      const url = new URL(request.url);
      return (
        request.method === 'POST' &&
        url.origin === scope.location.origin &&
        url.pathname === '/share-target'
      );
    },
    async handle(request) {
      let sawImage = false;
      try {
        const form = await formWithinBound(request);
        const files = [...form.values()].filter((value) => typeof value !== 'string');
        if (files.length === 0) {
          const params = new URLSearchParams();
          for (const key of ['title', 'text', 'url']) {
            const value = form.get(key);
            if (typeof value === 'string') params.set(key, value);
          }
          return new Response(null, {
            status: 303,
            headers: { Location: '/capture?' + params.toString() },
          });
        }
        sawImage = files.some(
          (file) => typeof file.type === 'string' && file.type.toLowerCase().startsWith('image/')
        );
        const namedFiles = form.getAll('files').filter((value) => typeof value !== 'string');
        if (namedFiles.length !== files.length) {
          throw new Error('Unexpected share field.');
        }
        if (files.length === 1 && valid(files[0])) {
          const token = await api.stage(files[0]);
          return new Response(null, {
            status: 303,
            headers: { Location: '/capture?share=' + encodeURIComponent(token) },
          });
        }
        if (files.length <= MAX_PHOTOS && files.every(validImage)) {
          const token = await api.stagePhotos(files);
          return new Response(null, {
            status: 303,
            headers: { Location: '/capture?photoShare=' + encodeURIComponent(token) },
          });
        }
        throw new Error('Unsupported shared file.');
      } catch {
        const errorParam = sawImage ? 'photoShareError=restart' : 'pdfShareError=restart';
        return new Response(null, {
          status: 303,
          headers: { Location: '/capture?' + errorParam },
        });
      }
    },
  };
  scope.WfsPdfShare = api;
})(globalThis);
