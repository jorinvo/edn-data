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
