import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

// Runs the real vite.config.ts from a temporary copy, so no test can touch content/projects.
const editorDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rootDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'page-editor-api-')));
const projectsDir = path.join(rootDir, 'content/projects');
const file = (name) => path.join(projectsDir, `${name}.json`);
const project = (title = 'Title') => ({
  metadata: { id: 'id', title, order: 0, cover: '', hover: '', tags: ['default'] },
  tree: [{ type: 'Section', children: [] }],
});
let vite;
let server;

before(async () => {
  const root = path.join(rootDir, 'page-editor');
  fs.mkdirSync(root);
  fs.copyFileSync(path.join(editorDir, 'vite.config.ts'), path.join(root, 'vite.config.ts'));
  fs.symlinkSync(path.join(editorDir, 'node_modules'), path.join(root, 'node_modules'));
  fs.symlinkSync(path.join(editorDir, '../shared'), path.join(rootDir, 'shared'));
  vite = await createServer({
    root,
    configFile: path.join(root, 'vite.config.ts'),
    cacheDir: path.join(rootDir, '.vite'),
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, ws: false },
  });
  server = http.createServer(vite.middlewares);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
});
after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await vite.close();
  fs.rmSync(rootDir, { recursive: true, force: true });
});
beforeEach(() => {
  fs.rmSync(projectsDir, { recursive: true, force: true });
  fs.mkdirSync(projectsDir, { recursive: true });
});

function request(method, name, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port: server.address().port, method, path: `/api/projects${name ? `/${name}` : ''}`, headers,
    }, (res) => {
      let text = '';
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}
const put = (name, extra, headers) => request('PUT', name, { ...project('New'), sourceFileName: name, ...extra }, headers);
const write = (name, title = 'Old') => {
  const text = `${JSON.stringify(project(title), null, 2)}\n`;
  fs.writeFileSync(file(name), text);
  return text;
};

test('opening and saving without edits keeps the file byte for byte', async () => {
  const text = write('demo');
  const { body: { contentHash, ...content } } = await request('GET', 'demo');
  const saved = await request('PUT', 'demo', { ...content, sourceFileName: 'demo', baseHash: contentHash });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.contentHash, contentHash);
  assert.equal(fs.readFileSync(file('demo'), 'utf8'), text);
});

test('saving twice in a row works with the hash returned by the first save', async () => {
  write('demo');
  const { body } = await request('GET', 'demo');
  const first = await put('demo', { baseHash: body.contentHash });
  const second = await put('demo', { baseHash: first.body.contentHash });
  assert.equal(second.status, 200);
});

test('a change made on disk after opening is reported and kept', async () => {
  write('demo');
  const { body } = await request('GET', 'demo');
  const external = write('demo', 'Changed outside');
  const conflict = await put('demo', { baseHash: body.contentHash });
  assert.equal(conflict.status, 409);
  assert.match(conflict.body.message, /demo\.json was changed on disk/);
  assert.equal(fs.readFileSync(file('demo'), 'utf8'), external);
  assert.equal((await put('demo', { baseHash: body.contentHash, overwrite: true })).status, 200);
  assert.match(fs.readFileSync(file('demo'), 'utf8'), /New/);
});

test('a file deleted after opening is not created again without consent', async () => {
  write('demo');
  const { body } = await request('GET', 'demo');
  fs.rmSync(file('demo'));
  const conflict = await put('demo', { baseHash: body.contentHash });
  assert.equal(conflict.status, 409);
  assert.match(conflict.body.message, /deleted or renamed/);
  assert.deepEqual(fs.readdirSync(projectsDir), []);
});

test('creating a project never replaces an existing file, also when only the case differs', async () => {
  const text = write('DAMN-logo');
  for (const name of ['DAMN-logo', 'damn-logo']) {
    const conflict = await put(name);
    assert.equal(conflict.status, 409, name);
    assert.match(conflict.body.message, /DAMN-logo\.json already exists/);
  }
  assert.equal(fs.readFileSync(file('DAMN-logo'), 'utf8'), text);
  assert.equal((await put('damn-logo', { overwrite: true })).status, 200);
  assert.deepEqual(fs.readdirSync(projectsDir), ['DAMN-logo.json']);
});

test('a new project is created, and no temporary file stays behind', async () => {
  assert.equal((await put('fresh')).status, 200);
  assert.equal(fs.readFileSync(file('fresh'), 'utf8').endsWith('}\n'), true);
  assert.deepEqual(fs.readdirSync(projectsDir), ['fresh.json']);
});

test('a failed write keeps the old file and removes the temporary file', async (t) => {
  const text = write('demo');
  const { body } = await request('GET', 'demo');
  t.mock.method(fs.promises, 'rename', async () => { throw new Error('Disk is full'); });
  const failed = await put('demo', { baseHash: body.contentHash });
  assert.equal(failed.status, 500);
  assert.equal(fs.readFileSync(file('demo'), 'utf8'), text);
  assert.deepEqual(fs.readdirSync(projectsDir), ['demo.json']);
});

test('requests with a foreign Host or Origin are rejected', async () => {
  const text = write('demo');
  for (const headers of [
    { Host: 'evil.example' },
    { Host: 'localhost.evil.example' },
    { Host: 'localhost:5175', Origin: 'http://evil.example' },
    { Host: 'localhost:5175', Origin: 'http://localhost:3000' },
    { Host: 'localhost:5175', Origin: 'null' },
  ]) {
    assert.equal((await put('demo', { overwrite: true }, headers)).status, 403, JSON.stringify(headers));
    assert.equal((await request('GET', 'demo', undefined, headers)).status, 403, JSON.stringify(headers));
    assert.equal((await request('GET', '', undefined, headers)).status, 403, JSON.stringify(headers));
  }
  assert.equal(fs.readFileSync(file('demo'), 'utf8'), text);
  for (const headers of [
    { Host: 'localhost:5175', Origin: 'http://localhost:5175' },
    { Host: '127.0.0.1:5175' },
    { Host: '[::1]:5175' },
  ]) {
    assert.equal((await request('GET', 'demo', undefined, headers)).status, 200, JSON.stringify(headers));
  }
});

const content = (tree, metadata = {}) => ({ metadata: { ...project().metadata, ...metadata }, tree });
const invalidContent = [
  ['unknown component', content([{ type: 'Nope' }]), 'tree.0.type', /Expected one of: Section, Title/],
  ['inherited object name as component', content([{ type: 'constructor' }]), 'tree.0.type', /Expected one of/],
  ['node without a type', content([{ props: {} }]), 'tree.0.type', /Expected one of/],
  ['array as node', content([[]]), 'tree.0', /expected object, string, number, boolean, null/],
  ['wrong prop value', content(['text', { type: 'Section', children: [{ type: 'Title', props: { type: 'h9' } }] }]), 'tree.1.children.0.props.type', /h1.*h2.*h3/],
  ['wrong item in a list prop', content([{ type: 'MediaList', props: { links: ['a', 1] } }]), 'tree.0.props.links.1', /expected string/],
  ['unknown prop', content([{ type: 'Title', props: { nope: 1 } }]), 'tree.0.props', /"nope"/],
  ['unknown node field', content([{ type: 'Title', nope: 1 }]), 'tree.0', /"nope"/],
  ['component that the parent does not allow', content([{ type: 'Card', children: [{ type: 'Section' }] }]), 'tree.0.children.0.type', /Expected one of: Title, Text, Space, EmbedVideo, MediaList$/],
  ['component inside a leaf', content([{ type: 'Title', children: [{ type: 'Text' }] }]), 'tree.0.children.0', /expected string, number, boolean, null/],
  ['children is not a list', content([{ type: 'Section', children: 'text' }]), 'tree.0.children', /expected array/],
  ['unsupported tag', content([], { tags: ['default', 'nope'] }), 'metadata.tags.1', /default.*uiux/],
  ['wrong metadata type', content([], { order: '1' }), 'metadata.order', /expected number/],
];

for (const [name, body, issuePath, message] of invalidContent) {
  test(`invalid content is refused on save and on open: ${name}`, async () => {
    const text = write('demo');
    const saved = await request('PUT', 'demo', { ...body, sourceFileName: 'demo', overwrite: true });
    assert.equal(saved.status, 400);
    assert.deepEqual(saved.body.issues.map((issue) => issue.path), [issuePath]);
    assert.match(saved.body.issues[0].message, message);
    assert.equal(fs.readFileSync(file('demo'), 'utf8'), text);
    assert.equal((await request('PUT', 'fresh', body)).status, 400);
    assert.deepEqual(fs.readdirSync(projectsDir), ['demo.json']);

    const invalidText = JSON.stringify(body);
    fs.writeFileSync(file('demo'), invalidText);
    const opened = await request('GET', 'demo');
    assert.equal(opened.status, 500);
    assert.deepEqual(opened.body.issues, saved.body.issues);
    assert.equal(fs.readFileSync(file('demo'), 'utf8'), invalidText);
  });
}

test('every problem is reported, not only the first one', async () => {
  const saved = await request('PUT', 'demo', content([{ type: 'Nope' }, { type: 'Title', props: { content: 1 } }], { title: 1 }));
  assert.deepEqual(saved.body.issues.map((issue) => issue.path), ['metadata.title', 'tree.0.type', 'tree.1.props.content']);
});

test('save options are checked apart from the content, and nothing is written', async () => {
  const text = write('demo');
  for (const [extra, issuePath] of [
    [{ sourceFileName: '../demo' }, 'sourceFileName'],
    [{ sourceFileName: 'a/b' }, 'sourceFileName'],
    [{ sourceFileName: 'two words' }, 'sourceFileName'],
    [{ sourceFileName: 1 }, 'sourceFileName'],
    [{ baseHash: 1 }, 'baseHash'],
    [{ overwrite: 'yes' }, 'overwrite'],
  ]) {
    const refused = await put('demo', { overwrite: true, ...extra });
    assert.equal(refused.status, 400, JSON.stringify(extra));
    assert.deepEqual(refused.body.issues.map((issue) => issue.path), [issuePath], JSON.stringify(extra));
  }
  for (const body of [undefined, null, [], 'text']) {
    assert.equal((await request('PUT', 'demo', body)).status, 400, JSON.stringify(body));
  }
  assert.equal(fs.readFileSync(file('demo'), 'utf8'), text);
  assert.deepEqual(fs.readdirSync(projectsDir), ['demo.json']);
});

test('save options and undeclared fields never reach the file', async () => {
  const saved = await put('demo', { overwrite: true, contentHash: 'x', extra: 1, metadata: { ...project('New').metadata, extra: 1 } });
  assert.equal(saved.status, 200);
  assert.deepEqual(JSON.parse(fs.readFileSync(file('demo'), 'utf8')), project('New'));
});

test('content that the website accepts stays accepted: primitives, empty text and empty containers', async () => {
  const tree = ['', 'text', 0, 1.5, true, false, null, { type: 'Section' }, { type: 'Section', children: [] },
    { type: 'Section', children: ['', null, 2, { type: 'Text', props: { content: [''] } }] },
    { type: 'Title', props: { content: '' } }, { type: 'Title', children: ['text'] }, { type: 'EmbedVideo', props: { link: 'not a url' } }];
  assert.equal((await request('PUT', 'demo', content(tree, { id: '', title: '', tags: [] }))).status, 200);
  const opened = await request('GET', 'demo');
  assert.equal(opened.status, 200);
  assert.deepEqual(opened.body.tree, tree);
});

test('all real projects can be opened and saved without changing a field or its position', async () => {
  const realDir = path.join(editorDir, '../content/projects');
  const names = fs.readdirSync(realDir).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5));
  assert.ok(names.length > 0);
  for (const name of names) {
    const text = fs.readFileSync(path.join(realDir, `${name}.json`), 'utf8');
    fs.writeFileSync(file(name), text);
    const { status, body: { contentHash, ...opened } } = await request('GET', name);
    assert.equal(status, 200, name);
    assert.equal((await request('PUT', name, { ...opened, sourceFileName: name, baseHash: contentHash })).status, 200, name);
    assert.equal(fs.readFileSync(file(name), 'utf8'), `${JSON.stringify(JSON.parse(text), null, 2)}\n`, name);
  }
});
