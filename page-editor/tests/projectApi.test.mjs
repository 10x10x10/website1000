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
