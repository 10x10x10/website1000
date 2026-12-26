import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import App from '../src/App.tsx';
import OpenProjectPicker from '../src/components/OpenProjectPicker.tsx';
import ProjectPanel from '../src/components/ProjectPanel.tsx';
import ProjectTreeEditor from '../src/components/ProjectTreeEditor.tsx';
import MetadataPanel from '../src/components/MetadataPanel.tsx';

const project = (id = 'metadata-id') => ({ metadata: {
  id, title: 'Imported title', order: 0, cover: '', hover: '', tags: ['default'],
}, tree: [{ type: 'Section', children: [] }] });
const ok = (data) => ({ ok: true, json: async () => data });
const fail = (message) => ({ ok: false, json: async () => ({ message }) });
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
const picker = (r) => r.root.findByType(OpenProjectPicker);
const panel = (r) => r.root.findByType(ProjectPanel);
const tree = (r) => r.root.findByType(ProjectTreeEditor);
const alerts = (r) => r.root.findAllByProps({ role: 'alert' }).map((n) => n.children.join(' ')).join('\n');
const button = (r, text) => r.root.findAllByType('button').find((n) => n.children.includes(text));
const open = async (r) => { await act(async () => panel(r).props.onOpenProject()); };
const upload = async (r, name, content) => {
  await act(async () => r.root.findByProps({ type: 'file' }).props.onChange({ currentTarget: {
    files: content === undefined ? [] : [{ name, text: typeof content === 'function' ? content : async () => content }], value: name,
  } }));
};
function mockGlobal(t, key, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  t.after(() => descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]);
}
async function setup(t, fetcher = async () => ok([])) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => { calls.push({ url, options }); return fetcher(url, options); });

  let r;
  await act(async () => { r = TestRenderer.create(React.createElement(App)); });
  t.after(() => act(() => r.unmount()));
  await open(r);
  return { r, calls };
}

test('valid JSON import loads metadata/tree and never writes before manual save', async (t) => {
  const { r, calls } = await setup(t);
  await act(async () => tree(r).props.onSelect([0]));
  await upload(r, 'source-name.JSON', JSON.stringify(project()));
  assert.equal(picker(r).props.isOpen, false);
  assert.deepEqual(tree(r).props.tree, project().tree);
  assert.equal(tree(r).props.selectedPath, null);
  assert.deepEqual(r.root.findByType(MetadataPanel).props.metadata, project().metadata);
  assert.equal(calls.some((c) => c.options?.method === 'PUT'), false);
});

test('illegal names require explicit correction; cancel and empty file selection preserve current project', async (t) => {
  const { r, calls } = await setup(t);
  await upload(r, 'original.json', JSON.stringify(project('original')));
  await act(async () => tree(r).props.onSelect([0]));
  await open(r);
  await upload(r, 'invalid name.json', JSON.stringify(project('replacement')));
  assert.equal(r.root.findByType(MetadataPanel).props.metadata.id, 'original');
  await act(async () => button(r, 'Import').props.onClick());
  assert.match(alerts(r), /file name/);
  await act(async () => button(r, 'Cancel import').props.onClick());
  assert.equal(alerts(r), '');
  await upload(r, '', undefined);
  assert.deepEqual(tree(r).props.selectedPath, [0]);
  await upload(r, 'invalid name.json', JSON.stringify(project('replacement')));
  await act(async () => r.root.findByProps({ id: 'import-file-name' }).props.onChange({ target: { value: 'corrected' } }));
  await act(async () => button(r, 'Import').props.onClick());
  assert.equal(r.root.findByType(MetadataPanel).props.metadata.id, 'replacement');
  await act(async () => panel(r).props.onSaveProject());
  const saved = JSON.parse(calls.find((c) => c.options?.method === 'PUT').options.body);
  assert.equal(saved.sourceFileName, 'corrected');
});

for (const [name, content, expected] of [
  ['read failure', async () => { throw new Error('File cannot be read'); }, /File cannot be read/],
  ['broken JSON', '{', /JSON|position|property/i],
  ['unknown component', JSON.stringify({ ...project(), tree: [{ type: 'Unknown' }] }), /tree/],
  ['illegal tags', JSON.stringify({ ...project(), metadata: { ...project().metadata, tags: ['illegal'] } }), /metadata.tags.0/],
]) {
  test(`${name} reports an error and preserves content, selection and source name`, async (t) => {
    const { r, calls } = await setup(t);
    await upload(r, 'original-source.json', JSON.stringify(project('original')));
    await act(async () => tree(r).props.onSelect([0]));
    await open(r);
    await upload(r, 'bad.json', content);
    assert.match(alerts(r), expected);
    assert.equal(picker(r).props.isOpen, true);
    assert.equal(r.root.findByType(MetadataPanel).props.metadata.id, 'original');
    assert.deepEqual(tree(r).props.tree, project().tree);
    assert.deepEqual(tree(r).props.selectedPath, [0]);
    await act(async () => picker(r).props.onClose());
    await act(async () => panel(r).props.onSaveProject());
    assert.equal(JSON.parse(calls.find((c) => c.options?.method === 'PUT').options.body).sourceFileName, 'original-source');
  });
}

test('list/load errors remain visible in picker; retries clear errors and close only after success', async (t) => {
  let listFailed = true;
  let loadFailed = true;
  const { r } = await setup(t, async (url) => url === '/api/projects'
    ? (listFailed ? fail('List offline') : ok([{ name: 'existing' }]))
    : (loadFailed ? fail('Load offline') : ok(project('existing'))));
  assert.match(alerts(r), /List offline/);
  listFailed = false;
  await act(async () => picker(r).props.onRefreshProjects());
  assert.equal(alerts(r), '');
  await act(async () => picker(r).props.onLoadProjectByName('existing'));
  assert.match(alerts(r), /Load offline/);
  assert.equal(picker(r).props.isOpen, true);
  loadFailed = false;
  await act(async () => picker(r).props.onLoadProjectByName('existing'));
  assert.equal(picker(r).props.isOpen, false);
  assert.equal(picker(r).props.operationError, null);
});

test('manual save checks current disk list, confirms overwrite, preserves filename, and exposes retryable failures', async (t) => {
  let saveFailed = true;
  let confirm = false;
  const { r, calls } = await setup(t, async (_url, options) => options?.method === 'PUT'
    ? (saveFailed ? fail('Disk is full') : ok({ message: 'Saved' }))
    : ok([{ name: 'existing' }]));
  await upload(r, 'existing.json', JSON.stringify(project()));
  mockGlobal(t, 'window', { confirm: (message) => { assert.match(message, /existing.json/); return confirm; } });
  await act(async () => panel(r).props.onSaveProject());
  assert.equal(calls.some((c) => c.options?.method === 'PUT'), false);
  confirm = true;
  await act(async () => panel(r).props.onSaveProject());
  assert.match(alerts(r), /Disk is full/);
  assert.equal(r.root.findAllByProps({ 'aria-label': 'Success' }).length, 0);
  assert.equal(r.root.findByType(MetadataPanel).props.metadata.title, 'Imported title');
  saveFailed = false;
  await act(async () => panel(r).props.onSaveProject());
  assert.equal(alerts(r), '');
  assert.equal(r.root.findAllByProps({ 'aria-label': 'Success' }).length, 1);
  assert.equal(JSON.parse(calls.find((c) => c.options?.method === 'PUT').options.body).sourceFileName, 'existing');
});

test('duplicate loads are blocked; closed picker and stale list responses cannot replace newer results', async (t) => {
  const oldLoad = deferred();
  const oldList = deferred();
  let listCalls = 0;
  const { r, calls } = await setup(t, async (url) => {
    if (url === '/api/projects') return ++listCalls === 2 ? oldList.promise : ok([{ name: 'latest' }]);
    if (url.endsWith('/old')) return oldLoad.promise;
    return ok(project('new'));
  });
  let pendingLoad;
  await act(async () => { pendingLoad = picker(r).props.onLoadProjectByName('old'); });
  assert.equal(picker(r).props.loadingProject, true);
  await act(async () => picker(r).props.onLoadProjectByName('duplicate'));
  assert.equal(calls.some((c) => c.url.endsWith('/duplicate')), false);
  await act(async () => picker(r).props.onClose());
  await open(r);
  await act(async () => picker(r).props.onLoadProjectByName('new'));
  await act(async () => { oldLoad.resolve(ok(project('old'))); await pendingLoad; });
  assert.equal(r.root.findByType(MetadataPanel).props.metadata.id, 'new');
  let pendingList;
  await act(async () => { pendingList = picker(r).props.onRefreshProjects(); });
  await act(async () => picker(r).props.onRefreshProjects());
  await act(async () => { oldList.resolve(fail('Stale error')); await pendingList; });
  assert.deepEqual(picker(r).props.localProjects, ['latest']);
  assert.equal(picker(r).props.operationError, null);
});

test('closing while file read is pending ignores stale import and errors', async (t) => {
  const { r } = await setup(t);
  const read = deferred();
  await upload(r, 'slow.json', () => read.promise);
  await act(async () => picker(r).props.onClose());
  await open(r);
  await upload(r, 'new.json', JSON.stringify(project('new')));
  await act(async () => read.resolve(JSON.stringify(project('old'))));
  assert.equal(r.root.findByType(MetadataPanel).props.metadata.id, 'new');
});

test('import → edit → save → export keeps edited content and source filename', async (t) => {
  const { r, calls } = await setup(t);
  await upload(r, 'source.json', JSON.stringify(project()));
  await act(async () => r.root.findByType(MetadataPanel).props.onChange({ ...project().metadata, title: 'Edited title' }));
  await act(async () => panel(r).props.onSaveProject());
  const saved = JSON.parse(calls.find((c) => c.options?.method === 'PUT').options.body);
  assert.equal(saved.metadata.title, 'Edited title');
  assert.equal(saved.sourceFileName, 'source');
  let exported;
  const link = { click() {}, href: '', download: '' };
  mockGlobal(t, 'document', { createElement: () => link, body: { appendChild() {}, removeChild() {} } });
  t.mock.method(URL, 'createObjectURL', (blob) => { exported = blob; return 'blob:export'; });
  t.mock.method(URL, 'revokeObjectURL', () => {});
  await act(async () => button(r, 'Export').props.onClick());
  const json = JSON.parse(await exported.text());
  assert.equal(json.metadata.title, 'Edited title');
  assert.deepEqual(json.tree, saved.tree);
  assert.equal('sourceFileName' in json, false);
});

test('a new project whose name differs only in case asks first and then replaces the existing file', async (t) => {
  let confirm = false;
  const { r, calls } = await setup(t, async (_url, options) => options?.method === 'PUT'
    ? ok({ message: 'Saved', contentHash: 'h1' }) : ok([{ name: 'DAMN-logo' }]));
  await upload(r, 'damn-logo.json', JSON.stringify(project()));
  mockGlobal(t, 'window', { confirm: (message) => { assert.match(message, /DAMN-logo.json/); return confirm; } });
  const puts = () => calls.filter((c) => c.options?.method === 'PUT').map((c) => JSON.parse(c.options.body));
  await act(async () => panel(r).props.onSaveProject());
  assert.equal(puts().length, 0);
  confirm = true;
  await act(async () => panel(r).props.onSaveProject());
  assert.equal(puts()[0].sourceFileName, 'DAMN-logo');
  assert.equal(puts()[0].overwrite, true);
  await act(async () => panel(r).props.onSaveProject());
  assert.equal(puts()[1].baseHash, 'h1');
  assert.equal(puts()[1].overwrite, false);
});

test('a disk conflict is explained, keeps the edits, and is replaced only after consent', async (t) => {
  let confirm = false;
  const messages = [];
  const { r, calls } = await setup(t, async (url, options) => {
    if (options?.method === 'PUT') {
      return JSON.parse(options.body).overwrite ? ok({ message: 'Saved', contentHash: 'h2' })
        : { ...fail('demo.json was changed on disk after it was opened here.'), status: 409 };
    }
    return url === '/api/projects' ? ok([{ name: 'demo' }]) : ok({ ...project(), contentHash: 'h1' });
  });
  await act(async () => picker(r).props.onLoadProjectByName('demo'));
  await act(async () => r.root.findByType(MetadataPanel).props.onChange({ ...project().metadata, title: 'My edit' }));
  mockGlobal(t, 'window', { confirm: (message) => { messages.push(message); return confirm; } });
  const puts = () => calls.filter((c) => c.options?.method === 'PUT').map((c) => JSON.parse(c.options.body));
  await act(async () => panel(r).props.onSaveProject());
  assert.equal(puts().length, 1);
  assert.equal(puts()[0].baseHash, 'h1');
  assert.equal('contentHash' in puts()[0], false);
  assert.match(messages[0], /changed on disk/);
  assert.match(alerts(r), /Not saved.*changed on disk/);
  assert.equal(r.root.findByType(MetadataPanel).props.metadata.title, 'My edit');
  confirm = true;
  await act(async () => panel(r).props.onSaveProject());
  assert.equal(puts().at(-1).overwrite, true);
  assert.equal(puts().at(-1).metadata.title, 'My edit');
  assert.equal(alerts(r), '');
  await act(async () => panel(r).props.onSaveProject());
  assert.equal(puts().at(-1).baseHash, 'h2');
});

test('a save that finishes after another project was opened does not affect the new project', async (t) => {
  const pendingSave = deferred();
  const { r, calls } = await setup(t, async (_url, options) => options?.method === 'PUT' ? pendingSave.promise : ok([{ name: 'second' }]));
  await upload(r, 'first.json', JSON.stringify(project('first')));
  mockGlobal(t, 'window', { confirm: () => false });
  let saving;
  await act(async () => { saving = panel(r).props.onSaveProject(); });
  await open(r);
  await upload(r, 'second.json', JSON.stringify(project('second')));
  await act(async () => { pendingSave.resolve(ok({ message: 'Saved', contentHash: 'first-hash' })); await saving; });
  await act(async () => panel(r).props.onSaveProject());
  // "second" exists on disk and the user declined, so only the first save was sent.
  assert.equal(calls.filter((c) => c.options?.method === 'PUT').length, 1);
});

const puts = (calls) => calls.filter((c) => c.options?.method === 'PUT').map((c) => JSON.parse(c.options.body));
const setTree = (r, next) => act(async () => tree(r).props.onTreeChange(next));
const setMetadata = (r, extra) => act(async () => r.root.findByType(MetadataPanel).props.onChange({ ...project().metadata, ...extra }));

for (const [name, change, expected] of [
  ['unknown component', (r) => setTree(r, [{ type: 'constructor' }]), /tree\.0\.type: Unknown component/],
  ['wrong props', (r) => setTree(r, [{ type: 'Section', children: [{ type: 'Title', props: { content: 1 } }] }]), /tree\.0\.children\.0\.props\.content: .*expected string/],
  ['child that is not allowed', (r) => setTree(r, [{ type: 'Card', children: [{ type: 'Section' }] }]), /tree\.0\.children\.0\.type: .*Expected one of: Title/],
  ['unsupported tag', (r) => setMetadata(r, { tags: ['nope'] }), /metadata\.tags\.0/],
  ['order that is not a number', (r) => setMetadata(r, { order: Number.NaN }), /metadata\.order/],
]) {
  test(`saving is stopped before any request, and works after a fix: ${name}`, async (t) => {
    const { r, calls } = await setup(t, async (url, options) => options?.method === 'PUT' ? ok({ message: 'Saved', contentHash: 'h2' })
      : url === '/api/projects' ? ok([{ name: 'opened-file' }]) : ok({ ...project(), contentHash: 'h1' }));
    await act(async () => picker(r).props.onLoadProjectByName('opened-file'));
    await change(r);
    const edited = { tree: tree(r).props.tree, metadata: r.root.findByType(MetadataPanel).props.metadata };
    const callsBefore = calls.length;
    await act(async () => panel(r).props.onSaveProject());
    assert.equal(calls.length, callsBefore);
    assert.match(alerts(r), /Not saved/);
    assert.match(alerts(r), expected);
    assert.equal(tree(r).props.tree, edited.tree);
    assert.equal(r.root.findByType(MetadataPanel).props.metadata, edited.metadata);

    await setTree(r, project().tree);
    await setMetadata(r, {});
    await act(async () => panel(r).props.onSaveProject());
    assert.equal(alerts(r), '');
    const [saved] = puts(calls);
    assert.equal(saved.sourceFileName, 'opened-file');
    assert.equal(saved.baseHash, 'h1');
    assert.equal(saved.overwrite, false);
  });
}

test('an unknown component is shown as a problem and can be selected and deleted', async (t) => {
  const { r } = await setup(t);
  await upload(r, 'source.json', JSON.stringify(project()));
  await setTree(r, [{ type: 'Nope' }, { type: 'Title' }]);
  await act(async () => tree(r).props.onSelect([0]));
  assert.match(JSON.stringify(r.toJSON()), /Unknown component\. Delete it before saving/);
  await act(async () => r.root.findByProps({ className: 'deleteButton' }).props.onClick());
  assert.deepEqual(tree(r).props.tree, [{ type: 'Title' }]);
});

test('field errors from the API are shown when saving and when opening', async (t) => {
  const refused = (message, path) => ({ ok: false, status: 400, json: async () => ({ message, issues: [{ path, message: 'Wrong value' }] }) });
  const { r } = await setup(t, async (url, options) => options?.method === 'PUT' ? refused('Invalid project JSON', 'tree.0.props')
    : url === '/api/projects' ? ok([]) : refused('Invalid project content on disk', 'metadata.tags.0'));
  await act(async () => picker(r).props.onLoadProjectByName('broken'));
  assert.match(alerts(r), /Invalid project content on disk\nmetadata\.tags\.0: Wrong value/);
  await upload(r, 'source.json', JSON.stringify(project()));
  await act(async () => panel(r).props.onSaveProject());
  assert.match(alerts(r), /Invalid project JSON\ntree\.0\.props: Wrong value/);
});

test('import errors name the exact field inside nested components', async (t) => {
  const { r } = await setup(t);
  await upload(r, 'bad.json', JSON.stringify({ ...project(), tree: [{ type: 'Section', children: [{ type: 'Title', props: { type: 'h9' } }, { type: 'Nope' }] }] }));
  assert.match(alerts(r), /tree\.0\.children\.0\.props\.type: .*h1.*\ntree\.0\.children\.1\.type: Unknown component/);
});
