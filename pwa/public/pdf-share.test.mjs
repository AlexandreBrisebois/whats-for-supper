import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

function helper(stage = async () => 'opaque', stagePhotos = async () => 'photo-opaque') {
  const context = vm.createContext({
    URL,
    URLSearchParams,
    Request,
    Response,
    File,
    crypto,
    Date,
    console,
    location: { origin: 'https://supper.example' },
  });
  vm.runInContext(fs.readFileSync(new URL('./pdf-share.js', import.meta.url), 'utf8'), context);
  context.WfsPdfShare.stage = stage;
  context.WfsPdfShare.stagePhotos = stagePhotos;
  return context.WfsPdfShare;
}
function request(file, extra = false) {
  const form = new FormData();
  if (file) form.append('files', file);
  if (extra) form.append('files', new File(['pdf'], 'second.pdf', { type: 'application/pdf' }));
  return new Request('https://supper.example/share-target', { method: 'POST', body: form });
}
test('only exact same-origin share-target POST is handled', () => {
  const share = helper();
  assert.equal(share.matches(request()), true);
  assert.equal(
    share.matches(new Request('https://elsewhere.example/share-target', { method: 'POST' })),
    false
  );
  assert.equal(share.matches(new Request('https://supper.example/api/stream')), false);
  assert.equal(share.matches(new Request('https://supper.example/share-target')), false);
});
test('PDF stage precedes 303 handoff without API upload', async () => {
  let staged;
  const share = helper(async (file) => {
    staged = file;
    return 'opaque-token';
  });
  const result = await share.handle(
    request(new File(['bad PDF'], 'supper.pdf', { type: 'application/pdf' }))
  );
  assert.equal(staged.name, 'supper.pdf');
  assert.equal(result.status, 303);
  assert.equal(result.headers.get('Location'), '/capture?share=opaque-token');
});
test('invalid count/type/bytes and staging failure require restart', async () => {
  for (const req of [
    request(new File(['x'], 'x.txt', { type: 'text/plain' })),
    request(new File(['x'], 'x.pdf', { type: 'application/pdf' }), true),
    request(new File([new Uint8Array(20971521)], 'x.pdf', { type: 'application/pdf' })),
  ]) {
    const share = helper(async () => {
      throw new Error('must not stage');
    });
    assert.equal(
      (await share.handle(req)).headers.get('Location'),
      '/capture?pdfShareError=restart'
    );
  }
  const share = helper(async () => {
    throw new Error('IndexedDB unavailable');
  });
  assert.equal(
    (
      await share.handle(request(new File(['x'], 'x.pdf', { type: 'application/pdf' })))
    ).headers.get('Location'),
    '/capture?pdfShareError=restart'
  );
});
test('shared photos (single or multiple) stage and redirect to /capture?photoShare=', async () => {
  let stagedPhotos;
  const share = helper(
    async () => {
      throw new Error('must not stage PDF');
    },
    async (files) => {
      stagedPhotos = files;
      return 'photo-token-1';
    }
  );
  const form = new FormData();
  form.append('files', new File(['img1'], 'page1.jpg', { type: 'image/jpeg' }));
  form.append('files', new File(['img2'], 'page2.png', { type: 'image/png' }));
  const result = await share.handle(
    new Request('https://supper.example/share-target', { method: 'POST', body: form })
  );
  assert.equal(stagedPhotos.length, 2);
  assert.equal(stagedPhotos[0].name, 'page1.jpg');
  assert.equal(stagedPhotos[1].name, 'page2.png');
  assert.equal(result.status, 303);
  assert.equal(result.headers.get('Location'), '/capture?photoShare=photo-token-1');
});

test('oversized or mixed image share redirects to photoShareError=restart', async () => {
  const mixed = new FormData();
  mixed.append('files', new File(['img1'], 'page1.jpg', { type: 'image/jpeg' }));
  mixed.append('files', new File(['pdf'], 'doc.pdf', { type: 'application/pdf' }));
  const share = helper(
    async () => {
      throw new Error('must not stage');
    },
    async () => {
      throw new Error('must not stage');
    }
  );
  const res = await share.handle(
    new Request('https://supper.example/share-target', { method: 'POST', body: mixed })
  );
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('Location'), '/capture?photoShareError=restart');
});

test('text-only POST keeps link review', async () => {
  const form = new FormData();
  form.append('text', 'https://recipes.example/supper');
  const result = await helper().handle(
    new Request('https://supper.example/share-target', { method: 'POST', body: form })
  );
  assert.equal(result.status, 303);
  assert.equal(
    new URL(result.headers.get('Location'), 'https://supper.example').searchParams.get('text'),
    'https://recipes.example/supper'
  );
});

test('sw.js bypasses cache lookup for ordinary GET requests while retaining share-target POST and activation cleanup', async () => {
  const listeners = new Map();
  let cacheMatchCalls = 0;
  let cacheOpenCalls = 0;
  const deletedCaches = [];
  let cleanupCalls = 0;
  let shareHandleCalls = 0;
  let claimCalls = 0;
  const context = vm.createContext({
    URL,
    Request,
    Response,
    Promise,
    fetch: async () => new Response('ok'),
    self: null,
    importScripts: () => {},
    caches: {
      open: async () => {
        cacheOpenCalls++;
        return {};
      },
      match: async () => {
        cacheMatchCalls++;
        return undefined;
      },
      keys: async () => ['supper-v1'],
      delete: async (name) => {
        deletedCaches.push(name);
        return true;
      },
    },
  });
  context.self = context;
  context.clients = {
    claim: async () => {
      claimCalls++;
    },
  };
  context.addEventListener = (type, fn) => {
    listeners.set(type, fn);
  };
  context.WfsPdfShare = {
    matches: (req) => req.method === 'POST' && new URL(req.url).pathname === '/share-target',
    handle: async () => {
      shareHandleCalls++;
      return new Response(null, { status: 303, headers: { Location: '/capture?share=1' } });
    },
    cleanup: async () => {
      cleanupCalls++;
    },
  };

  vm.runInContext(fs.readFileSync(new URL('./sw.js', import.meta.url), 'utf8'), context);

  let responded = false;
  listeners.get('fetch')({
    request: new Request('https://supper.example/home', { method: 'GET' }),
    respondWith: () => {
      responded = true;
    },
  });
  assert.equal(responded, false);
  assert.equal(cacheMatchCalls, 0);
  assert.equal(cacheOpenCalls, 0);

  let shareResponsePromise = null;
  listeners.get('fetch')({
    request: new Request('https://supper.example/share-target', { method: 'POST' }),
    respondWith: (p) => {
      shareResponsePromise = p;
    },
  });
  assert.ok(shareResponsePromise);
  const shareResponse = await shareResponsePromise;
  assert.equal(shareResponse.status, 303);
  assert.equal(shareHandleCalls, 1);

  let activatePromise = null;
  listeners.get('activate')({
    waitUntil: (p) => {
      activatePromise = p;
    },
  });
  await activatePromise;
  assert.equal(claimCalls, 1);
  assert.equal(cleanupCalls, 1);
  assert.ok(deletedCaches.includes('supper-v1'));
});
