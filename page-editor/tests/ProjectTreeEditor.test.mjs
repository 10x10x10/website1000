import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import ProjectTreeEditor from '../src/components/ProjectTreeEditor.tsx';

const dragContext = (renderer) => renderer.root.findAll((node) =>
  typeof node.props.onDragStart === 'function' && typeof node.props.onDragEnd === 'function')[0];

const title = { type: 'Title', props: {} };
const section = (...children) => ({ type: 'Section', children });

for (const [target, expected] of [
  ['before-0', [title, section(), section()]],
  ['after-0', [section(), title, section()]],
  ['inside-0', [section(title), section()]],
  ['drop-root', [section(), section(), title]],
]) {
  test(`drag end commits ${target} and clears selection`, () => {
    const changes = [];
    const selections = [];
    let renderer;
    act(() => {
      renderer = TestRenderer.create(React.createElement(ProjectTreeEditor, {
        tree: [section(), section(title)], selectedPath: [1, 0],
        onTreeChange: (tree) => changes.push(tree), onSelect: (path) => selections.push(path),
      }));
    });
    act(() => dragContext(renderer).props.onDragEnd({
      active: { id: 'drag-1,0' }, over: { id: target },
    }));
    assert.deepEqual(changes, [expected]);
    assert.deepEqual(selections, [null]);
    act(() => renderer.unmount());
  });
}

test('both drop entry points reject self/descendant moves and invalid inside targets', () => {
  let renderer;
  const changes = [];
  const selections = [];
  act(() => { renderer = TestRenderer.create(React.createElement(ProjectTreeEditor, {
    tree: [section(section(title))], selectedPath: [0],
    onTreeChange: (tree) => changes.push(tree), onSelect: (path) => selections.push(path),
  })); });
  act(() => dragContext(renderer).props.onDragStart({ active: { id: 'drag-0' } }));
  const dropTarget = () => renderer.root.findAll((node) => typeof node.type === 'function' && node.props.onDropTarget)[0].props.onDropTarget;
  for (const path of [[0], [0, 0], [9], [0, 0, 0]]) {
    act(() => dropTarget()(path, 'inside'));
    act(() => dragContext(renderer).props.onDragEnd({
      active: { id: 'drag-0' }, over: { id: `inside-${path.join(',')}` },
    }));
    act(() => dragContext(renderer).props.onDragStart({ active: { id: 'drag-0' } }));
  }
  assert.deepEqual(changes, []);
  assert.deepEqual(selections, []);
  act(() => renderer.unmount());
});

test('direct drop target uses the same lossless commit and selection reset', () => {
  let renderer;
  const changes = [];
  const selections = [];
  act(() => { renderer = TestRenderer.create(React.createElement(ProjectTreeEditor, {
    tree: [title, section()], selectedPath: [0],
    onTreeChange: (tree) => changes.push(tree), onSelect: (path) => selections.push(path),
  })); });
  act(() => dragContext(renderer).props.onDragStart({ active: { id: 'drag-0' } }));
  act(() => renderer.root.findAll((node) => typeof node.type === 'function' && node.props.onDropTarget)[0].props.onDropTarget([1], 'inside'));
  assert.deepEqual(changes, [[section(title)]]);
  assert.deepEqual(selections, [null]);
  act(() => renderer.unmount());
});

const alerts = (renderer) => renderer.root.findAllByProps({ role: 'alert' }).map((node) => node.children.join('')).join('\n');
function mount(t, tree) {
  const changes = [];
  const selections = [];
  const element = (nextTree) => React.createElement(ProjectTreeEditor, {
    tree: nextTree, selectedPath: null, onTreeChange: (next) => changes.push(next), onSelect: (path) => selections.push(path),
  });
  let renderer;
  act(() => { renderer = TestRenderer.create(element(tree)); });
  t.after(() => act(() => renderer.unmount()));
  const start = (from) => act(() => dragContext(renderer).props.onDragStart({ active: { id: `drag-${from}` } }));
  return {
    renderer, changes, selections, start,
    update: (nextTree) => act(() => renderer.update(element(nextTree))),
    entryPoints: {
      'drag end': (from, type, to) => {
        start(from);
        act(() => dragContext(renderer).props.onDragEnd({ active: { id: `drag-${from}` }, over: { id: type === 'root' ? 'drop-root' : `${type}-${to}` } }));
      },
      'direct drop': (from, type, to) => {
        start(from);
        const list = renderer.root.findAll((node) => typeof node.type === 'function' && node.props.onDropTarget)[0];
        act(() => list.props.onDropTarget(to === '' ? [] : to.split(',').map(Number), type));
        // The real drag always ends as well; without a target it must not change the result.
        act(() => dragContext(renderer).props.onDragEnd({ active: { id: `drag-${from}` }, over: null }));
      },
    },
  };
}

const card = (...children) => ({ type: 'Card', children });
const grid = (...children) => ({ type: 'GridLayout', children });
const unknown = { type: 'constructor' };
for (const entry of ['drag end', 'direct drop']) {
  for (const [name, tree, from, type, to, expected] of [
    ['a component into a container that allows it', [title, card()], '0', 'inside', '1', [card(title)]],
    ['a primitive into a container', ['text', card()], '0', 'inside', '1', [card('text')]],
    ['a primitive to the root', [card('text')], '0,0', 'before', '0', ['text', card()]],
    ['a primitive next to content that is already in a leaf', [{ type: 'Title', children: ['a', 'b'] }], '0,1', 'before', '0,0', [{ type: 'Title', children: ['b', 'a'] }]],
    ['any known component to the root', [section(card())], '0,0', 'root', '', [section(), card()]],
  ]) {
    test(`${entry} accepts ${name}`, (t) => {
      const editor = mount(t, tree);
      editor.entryPoints[entry](from, type, to);
      assert.deepEqual(editor.changes, [expected]);
      assert.equal(alerts(editor.renderer), '');
    });
  }

  for (const [name, tree, from, type, to, message] of [
    ['a section into a card', [section(), card()], '0', 'inside', '1', /Card cannot contain Section.*accepts: Title, Text/],
    ['a card into a card', [card(), card()], '0', 'inside', '1', /Card cannot contain Card/],
    ['a grid into a grid', [grid(), grid()], '0', 'inside', '1', /GridLayout cannot contain GridLayout/],
    ['a section before a child of a card', [section(), card(title)], '0', 'before', '1,0', /Card cannot contain Section/],
    ['a section after a child of a card', [section(), card(title)], '0', 'after', '1,0', /Card cannot contain Section/],
    ['a component into a leaf', [title, { type: 'Text' }], '0', 'inside', '1', /Text cannot contain Title.*does not accept other/],
    ['a component next to text in a leaf', [title, { type: 'Text', children: ['a'] }], '0', 'after', '1,0', /Text cannot contain Title/],
    ['a component into an unknown component', [title, unknown], '0', 'inside', '1', /constructor cannot contain Title/],
    ['an unknown component into a container', [unknown, section()], '0', 'inside', '1', /Section cannot contain constructor/],
    ['an unknown component to the root', [section(unknown)], '0,0', 'before', '0', /constructor is not a known component/],
  ]) {
    test(`${entry} rejects ${name}, explains why and keeps the tree`, (t) => {
      const editor = mount(t, tree);
      const original = structuredClone(tree);
      editor.entryPoints[entry](from, type, to);
      assert.deepEqual(editor.changes, []);
      assert.deepEqual(editor.selections, []);
      assert.deepEqual(tree, original);
      assert.match(alerts(editor.renderer), message);
    });
  }
}

test('the reason for a rejected drop disappears on the next drag and when the project changes', (t) => {
  const editor = mount(t, [section(), card()]);
  const reject = () => editor.entryPoints['drag end']('0', 'inside', '1');
  reject();
  assert.notEqual(alerts(editor.renderer), '');
  editor.start('0');
  assert.equal(alerts(editor.renderer), '');
  reject();
  editor.update([title]);
  assert.equal(alerts(editor.renderer), '');
});

test('dropping a node on itself or its own child is ignored without a message', (t) => {
  const editor = mount(t, [section(title), title]);
  for (const [from, type, to] of [['0', 'inside', '0'], ['0', 'inside', '0,0'], ['0', 'after', '0,0'], ['1', 'inside', '1'], ['1', 'after', '1']]) {
    editor.entryPoints['drag end'](from, type, to);
    assert.equal(alerts(editor.renderer), '', `${from} ${type} ${to}`);
  }
  assert.deepEqual(editor.changes, []);
});
