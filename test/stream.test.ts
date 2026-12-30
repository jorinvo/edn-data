import * as streamToArray from 'stream-to-array';
import test from 'ava';

import { parseEDNListStream } from '../src/stream';

test('stream', (t) => {
  const s = parseEDNListStream({ mapAs: 'object', keywordAs: 'string' });
  s.write(' ({:hello "world"} "how are you"');
  s.write('"my');
  s.write(' friend" :end false)');
  t.deepEqual(s.read(), { hello: 'world' });
  t.deepEqual(s.read(), 'how are you');
  t.deepEqual(s.read(), 'my friend');
  t.deepEqual(s.read(), 'end');
  t.deepEqual(s.read(), false);
});

test('stream-to-array', async (t) => {
  const s = parseEDNListStream({ mapAs: 'object', keywordAs: 'string' });
  s.write(' ({:hello "world"} "how are you"');
  s.write('"my');
  s.write(' friend" :end false)');
  t.deepEqual(await streamToArray(s), [
    { hello: 'world' },
    'how are you',
    'my friend',
    'end',
    false,
  ]);
});

test('readme example', (t) => {
  const s = parseEDNListStream();
  s.write('(1 2 3)');
  t.deepEqual(s.read(), 1);
  t.deepEqual(s.read(), 2);
  t.deepEqual(s.read(), 3);
});

test('unicode escape split across chunks', (t) => {
  const s = parseEDNListStream();
  s.write('("a\\u');
  s.write('00');
  s.write('e9b")');
  t.deepEqual(s.read(), 'aéb');
});

test('UTF-8 characters split across byte chunks', (t) => {
  const s = parseEDNListStream();
  const bytes = Buffer.from('("café 😀" :end)');

  for (const byte of bytes) {
    s.write(Buffer.from([byte]));
  }
  s.end();

  t.is(s.read(), 'café 😀');
  t.deepEqual(s.read(), { key: 'end' });
});

test('collection directly after a value', async (t) => {
  const read = (edn: string) => {
    const s = parseEDNListStream({ listAs: 'array', setAs: 'array' });
    s.write(edn);
    return streamToArray(s);
  };
  t.deepEqual(await read('(1[2])'), [1, [2]]);
  t.deepEqual(await read('(1[])'), [1, []]);
  t.deepEqual(await read('(hi())'), [{ sym: 'hi' }, []]);
  t.deepEqual(await read('(1#{2})'), [1, [2]]);
  t.deepEqual(await read('(1{})'), [1, { map: [] }]);
  t.deepEqual(await read('(#foo/bar[1])'), [{ tag: 'foo/bar', val: [1] }]);
});

test('collection directly after a value in separate chunks', async (t) => {
  const s = parseEDNListStream();
  for (const char of '(1[2]3)') {
    s.write(char);
  }
  t.deepEqual(await streamToArray(s), [1, [2], 3]);
});

test('input that ends before the list is closed', async (t) => {
  for (const input of ['(1 2', '(1 [2 3', '(1 "2)', '(']) {
    const s = parseEDNListStream();
    const result = streamToArray(s);
    s.end(input);
    await t.throwsAsync(result, {
      message: 'Unexpected end of EDN input',
    });
  }
});

test('invalid input is reported as a stream error', async (t) => {
  const s = parseEDNListStream();
  const result = streamToArray(s);
  t.notThrows(() => s.end('(1 2]'));
  await t.throwsAsync(result, {
    message: 'Unexpected closing delimiter: ]',
  });
});
