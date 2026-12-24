import assert from 'node:assert/strict';
import { test } from 'node:test';
import React, { useState } from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { ComponentDefinitions } from '@1000website/shared';
import MediaListEditor from '../../shared/src/components/editor-inspector/MediaListEditor.tsx';

function mount(t, element) {
  let r;
  act(() => { r = TestRenderer.create(element); });
  t.after(() => act(() => r.unmount()));
  return r;
}

// Like the real App, every change creates new props and a new callback.
function mountInspector(t, type, props) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.window = globalThis;
  t.after(() => { delete globalThis.window; });
  const changes = [];
  function Host() {
    const [current, setCurrent] = useState(props);
    const Inspector = ComponentDefinitions[type].inspectorComponent;
    return React.createElement(Inspector, {
      node: { type, props: current ?? {} },
      onChangeProps: (next) => { changes.push(next); setCurrent(next); },
    });
  }
  return { r: mount(t, React.createElement(Host)), changes };
}
const wait = (t, ms) => act(() => t.mock.timers.tick(ms));

for (const [type, props] of [
  ['Text', { content: ['one\ntwo'] }], ['Text', undefined],
  ['Credits', { content: ['one\ntwo'] }], ['Credits', undefined],
  ['Title', { type: 'h2', content: 'A' }], ['Title', undefined],
]) {
  test(`selecting ${type} ${JSON.stringify(props)} without typing changes nothing`, (t) => {
    const { r, changes } = mountInspector(t, type, props);
    for (let i = 0; i < 5; i += 1) wait(t, 400);
    act(() => r.root.findByType('textarea').props.onBlur());
    assert.deepEqual(changes, []);
  });
}

test('leaving an untouched EmbedVideo link does not add a link', (t) => {
  const { r, changes } = mountInspector(t, 'EmbedVideo', undefined);
  act(() => r.root.findByType('input').props.onBlur());
  act(() => r.root.findByType('input').props.onKeyDown({ key: 'Enter' }));
  assert.deepEqual(changes, []);
  act(() => r.root.findByType('input').props.onChange({ target: { value: 'https://a' } }));
  act(() => r.root.findByType('input').props.onBlur());
  assert.deepEqual(changes, [{ link: 'https://a' }]);
});

for (const [type, typed, expected] of [
  ['Text', 'x\ny', ['x', 'y']], ['Credits', 'x\ny', ['x', 'y']], ['Title', 'x', 'x'],
]) {
  test(`${type} commits typing once, after a pause or at once on blur`, (t) => {
    const { r, changes } = mountInspector(t, type, undefined);
    const type_ = (value) => act(() => r.root.findByType('textarea').props.onChange({ target: { value } }));
    type_('draft');
    wait(t, 200);
    type_(typed);
    wait(t, 200);
    assert.deepEqual(changes, []);
    wait(t, 100);
    assert.deepEqual(changes, [{ content: expected }]);
    for (let i = 0; i < 5; i += 1) wait(t, 400);
    assert.equal(changes.length, 1);
    type_('again');
    act(() => r.root.findByType('textarea').props.onBlur());
    wait(t, 400);
    assert.equal(changes.length, 2);
  });
}

function mountMediaList(t, initial) {
  const state = { links: initial, changes: 0 };
  function Host() {
    const [links, setLinks] = useState(initial);
    state.links = links;
    return React.createElement(MediaListEditor, {
      value: links, itemHeight: 100, col: 1, onChange: (next) => { state.changes += 1; setLinks(next); },
    });
  }
  const r = mount(t, React.createElement(Host));
  const byLabel = (label) => r.root.findAllByType('button').filter((n) => n.props['aria-label'] === label);
  return {
    r, state, byLabel,
    edit: (index) => act(() => byLabel('Edit item')[index].props.onClick()),
    type: (value) => act(() => r.root.findByType('input').props.onChange({ target: { value } })),
    remove: (index) => act(() => byLabel('Remove item')[index].props.onClick()),
    // React bubbles blur, so the handler sits on the element around the input and its buttons.
    blur: (inside) => act(() => {
      let node = r.root.findByType('input');
      while (node && !node.props.onBlur) node = node.parent;
      node?.props.onBlur({ currentTarget: { contains: () => inside }, relatedTarget: null });
    }),
  };
}

test('removing an item keeps the edit on the same link', (t) => {
  // While b is edited it has no remove button, so the button list is a, c, d.
  const before_ = mountMediaList(t, ['a', 'b', 'c', 'd']);
  before_.edit(1);
  before_.type('B-NEW');
  before_.remove(0);
  act(() => before_.byLabel('Save edit')[0].props.onClick());
  assert.deepEqual(before_.state.links, ['B-NEW', 'c', 'd']);

  const after_ = mountMediaList(t, ['a', 'b', 'c', 'd']);
  after_.edit(1);
  after_.type('B-NEW');
  after_.remove(1);
  act(() => after_.byLabel('Save edit')[0].props.onClick());
  assert.deepEqual(after_.state.links, ['a', 'B-NEW', 'd']);
});

test('leaving the link field saves it; cancel and untouched fields change nothing', (t) => {
  const m = mountMediaList(t, ['a', 'b']);
  m.edit(1);
  m.type('B-NEW');
  m.blur(true);
  assert.deepEqual(m.state.links, ['a', 'b']);
  m.blur(false);
  assert.deepEqual(m.state.links, ['a', 'B-NEW']);
  assert.equal(m.r.root.findAllByType('input').length, 0);

  m.edit(0);
  m.type('dropped');
  act(() => m.byLabel('Cancel edit')[0].props.onClick());
  assert.deepEqual(m.state.links, ['a', 'B-NEW']);
  m.edit(0);
  m.blur(false);
  assert.equal(m.state.changes, 1);
});
